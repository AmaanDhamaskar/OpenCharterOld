import {
  agentWireLimits,
  encodeAgentFrame,
  encodeAgentRequest,
  readAgentStream,
  type AgentWireEvent,
  type AgentWireRequest,
} from "@opencharter/core";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import {
  createServer as createHttpsServer,
  type Server as HttpsServer,
} from "node:https";
import type { AddressInfo, Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as equityAuth from "../../equity-auth.ts";
import { createHealthServer } from "../../health.ts";
import { agentRunPath, type AgentRouteOptions } from "./route.ts";
import { createAgentRouteSupabase } from "./supabase.ts";
import { interpretFinancingOffline } from "./worker.ts";

type Worker = NonNullable<AgentRouteOptions["worker"]>;
const uuid = (suffix: number) =>
  "e0000000-0000-4000-8000-" + suffix.toString().padStart(12, "0");
const companyId = uuid(1);
const userId = uuid(2);
const membershipId = uuid(3);
const sessionId = uuid(4);
const runId = uuid(5);
const requestId = uuid(6);
const membershipUpdatedAt = "2026-01-02T03:04:05.123456Z";
const brokerSecret = "fictional_agent_transport_secret_01";
const run = {
  kind: "interactive",
  companyId,
  userId,
  membershipId,
  membershipUpdatedAt,
  task: "compliance_obligations",
  workspace: "compliance",
} as const;
const request: AgentWireRequest = {
  version: 1,
  binding: { runId, requestId, run },
  command: { task: "compliance_obligations", question: "What is open?" },
};
const closure: AgentWireRequest = {
  ...request,
  binding: {
    ...request.binding,
    run: { ...run, task: "compliance_close" },
  },
  command: {
    task: "compliance_close",
    obligationId: uuid(7),
    obligationRevision: 1,
    evidence: { document_id: uuid(8), document_version_id: uuid(9) },
  },
};
const accepted = { type: "progress", step: "accepted" } as const;
const answer = {
  type: "final",
  result: { kind: "obligations_answer", obligations: [] },
} satisfies AgentWireEvent;

function token(session = sessionId, exp = Math.floor(Date.now() / 1000) + 60) {
  const segment = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return [
    segment({ alg: "HS256" }),
    segment({
      sub: userId,
      session_id: session,
      exp,
      role: "authenticated",
      is_anonymous: false,
    }),
    "fictional",
  ].join(".");
}

function frame(
  registered: AgentWireRequest,
  sequence: number,
  event: AgentWireEvent,
) {
  const bytes = encodeAgentFrame(registered, sequence, event);
  if (!bytes) throw new Error("Invalid test frame.");
  return bytes;
}

const servers = new Set<Server>();

function close(server: Server | HttpsServer) {
  return new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all([...servers].map(close));
  servers.clear();
});

async function listen(server: Server) {
  servers.add(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
}

async function fixture(overrides: Partial<Worker> = {}, deadlineMs?: number) {
  const state = {
    role: "member",
    company: companyId,
    membershipVersion: membershipUpdatedAt.replace("Z", "+00:00"),
    status: "queued",
    onMembership: undefined as (() => void) | undefined,
    registrations: new Map([[requestId, runId]]),
    calls: [] as { path: string; authorization?: string; args: unknown }[],
  };
  const upstream = await listen(
    createServer(async (incoming, response) => {
      const url = new URL(incoming.url ?? "/", "http://127.0.0.1");
      let args: Record<string, unknown> | undefined;
      const chunks: Buffer[] = [];
      for await (const chunk of incoming) chunks.push(chunk as Buffer);
      if (chunks.length) {
        args = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      }
      state.calls.push({
        path: url.pathname,
        authorization: incoming.headers.authorization,
        args,
      });
      const requestedId = args?.p_request_id;
      let returnedRunId = args?.p_run_id;
      // Model T07 writes to catch a worker replay with a fresh request ID.
      if (
        url.pathname === "/rest/v1/rpc/create_agent_run" &&
        typeof requestedId === "string"
      ) {
        const replayedRunId = state.registrations.get(requestedId) ?? uuid(99);
        state.registrations.set(requestedId, replayedRunId);
        returnedRunId = replayedRunId;
      }
      if (
        url.pathname === "/rest/v1/rpc/verify_agent_run_registration" &&
        (typeof requestedId !== "string" ||
          state.registrations.get(requestedId) !== returnedRunId ||
          (state.status !== "queued" && state.status !== "running"))
      ) {
        response.writeHead(403).end();
        return;
      }
      const documents: Record<string, unknown> = {
        "/auth/v1/user": { id: userId, is_anonymous: false },
        "/rest/v1/memberships": [
          {
            company_id: state.company,
            user_id: userId,
            id: membershipId,
            updated_at: state.membershipVersion,
            role: state.role,
            workspace_scopes: ["compliance"],
          },
        ],
      };
      const data = documents[url.pathname] ?? [
        {
          run_id: returnedRunId,
          workspace_scope: "compliance",
          task: args?.p_task,
          status: state.status,
          created_at: "2026-01-02T03:04:05.123456+00:00",
        },
      ];
      if (url.pathname === "/rest/v1/memberships") state.onMembership?.();
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(data));
    }),
  );
  const supabase = createAgentRouteSupabase({
    NEXT_PUBLIC_SUPABASE_URL: upstream,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "fictional-anon",
    SUPABASE_SERVICE_ROLE_KEY: "fictional-service",
  });
  if (!supabase) throw new Error("Test gateway setup failed.");
  const assistant = vi.fn<Worker["assistant"]>(async (input) => {
    const { registration, write } = input;
    write(frame(registration.request, 0, accepted));
    state.status = "succeeded";
    write(frame(registration.request, 1, answer));
  });
  const propose = vi.fn<Worker["closure"]>();
  const worker: Worker = {
    brokerSecret,
    confirmRegistration: supabase.confirmRegistration,
    assistant,
    closure: propose,
    ...overrides,
  };
  const origin = await listen(
    createHealthServer({}, {}, {}, {}, { worker, deadlineMs }),
  );

  function send(
    registered = request,
    headers: Record<string, string> = {},
    signal?: AbortSignal,
    body = Buffer.from(encodeAgentRequest(registered) ?? []).toString("utf8"),
  ) {
    return fetch(origin + agentRunPath, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token(),
        "Content-Type": "application/json",
        "x-opencharter-worker-secret": brokerSecret,
        "x-opencharter-agent-session": sessionId,
        "x-opencharter-agent-mode": "start",
        ...(registered.command.task === "compliance_obligations" && {
          "x-opencharter-agent-selection": '{"kind":"list","status":"open"}',
        }),
        ...headers,
      },
      body,
      signal,
    });
  }
  return { state, send, assistant, propose };
}

async function collect(response: Response, registered = request) {
  if (!response.body) throw new Error("Missing test stream.");
  const events: AgentWireEvent[] = [];
  for await (const event of readAgentStream(response.body, registered))
    events.push(event);
  return events;
}

describe("private agent run route", () => {
  it("uses the offline simulator interpreter in the worker", async () => {
    const result = await interpretFinancingOffline(
      "raise $1m at $10m pre-money",
      new AbortController().signal,
    );
    expect(result).toMatchObject({
      status: "proposal",
      proposal: {
        cash: "1000000",
        valuation: "10000000",
        valuationBasis: "pre-money",
      },
    });
  });

  it.each([
    ["NODE_DEBUG", "http"],
    ["NODE_TLS_REJECT_UNAUTHORIZED", "0"],
  ])("refuses a registration fetch after %s changes", async (key, value) => {
    const { send, state, assistant } = await fixture();
    state.onMembership = () => vi.stubEnv(key, value);

    const response = await send();
    expect(response.status).toBe(503);
    await response.body?.cancel();
    expect(state.calls.map(({ path }) => path)).toEqual([
      "/auth/v1/user",
      "/rest/v1/memberships",
    ]);
    expect(assistant).not.toHaveBeenCalled();

    vi.unstubAllEnvs();
    state.onMembership = undefined;
    const retry = await send();
    expect(retry.status).toBe(200);
    expect(await collect(retry)).toEqual([accepted, answer]);
    expect(assistant).toHaveBeenCalledOnce();
  });

  it("isolates Agent HTTPS reads from the unverified pool", async () => {
    const directory = mkdtempSync(join(tmpdir(), "opencharter-route-https-"));
    const defaultCAs = getCACertificates();
    const authorizer = vi
      .spyOn(equityAuth, "createSupabaseEquityAuthorizer")
      .mockReturnValue(async ({ company_id, actor_id }, accessToken) => ({
        status: 200,
        grant: {
          company_id,
          actor_id,
          accessToken,
          membership_id: membershipId,
          membership_updated_at: membershipUpdatedAt.replace("Z", "+00:00"),
          role: "member",
          workspace_scopes: ["compliance"],
        },
      }));
    let peer: HttpsServer | undefined;
    try {
      const keyPath = join(directory, "peer.key");
      const certPath = join(directory, "peer.crt");
      execFileSync(
        "openssl",
        [
          "req",
          "-x509",
          "-newkey",
          "rsa:2048",
          "-nodes",
          "-keyout",
          keyPath,
          "-out",
          certPath,
          "-days",
          "1",
          "-subj",
          "/CN=OpenCharter fixture",
          "-addext",
          "subjectAltName=IP:127.0.0.1",
        ],
        { stdio: "ignore", timeout: 5000 },
      );
      const cert = readFileSync(certPath, "utf8");
      const key = readFileSync(keyPath);
      const warmPath = "/probe";
      const authPath = "/auth/v1/user";
      const membershipPath = "/rest/v1/memberships";
      const registrationPath = "/rest/v1/rpc/verify_agent_run_registration";
      const finalPath = "/rest/v1/rpc/read_agent_run";
      const requests: { path: string; credentials: boolean }[] = [];
      const pool = new Set<Socket>();
      peer = createHttpsServer({ key, cert }, (incoming, response) => {
        incoming.resume();
        const path = incoming.url ?? "";
        const credentials = Boolean(
          incoming.headers.authorization || incoming.headers.apikey,
        );
        requests.push({ path, credentials });
        if (path === warmPath) {
          pool.add(incoming.socket);
          response.writeHead(204).end();
          return;
        }
        response.setHeader("Content-Type", "application/json");
        if (path === authPath) {
          response.end(JSON.stringify({ id: userId, is_anonymous: false }));
          return;
        }
        if (path.startsWith(membershipPath + "?")) {
          response.end(
            JSON.stringify([
              {
                company_id: companyId,
                user_id: userId,
                id: membershipId,
                updated_at: membershipUpdatedAt.replace("Z", "+00:00"),
                role: "member",
                workspace_scopes: ["compliance"],
              },
            ]),
          );
          return;
        }
        const status = path === registrationPath ? "queued" : "succeeded";
        const data = JSON.stringify([
          {
            run_id: runId,
            workspace_scope: run.workspace,
            task: run.task,
            status,
            created_at: membershipUpdatedAt,
          },
        ]);
        response.end(data);
      });
      key.fill(0);
      await once(peer.listen(0, "127.0.0.1"), "listening");
      const { port } = peer.address() as AddressInfo;
      const origin = "https://127.0.0.1:" + port;
      const env = {
        NEXT_PUBLIC_SUPABASE_URL: origin,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "fictional-anon",
        SUPABASE_SERVICE_ROLE_KEY: "fictional-service",
      };
      const supabase = createAgentRouteSupabase(env);
      if (!supabase) throw new Error("Test gateway setup failed.");
      const signal = new AbortController().signal;
      const accessToken = token();
      const register = () =>
        supabase.confirmRegistration(request, accessToken, sessionId, signal);
      const probe = async () => {
        const response = await fetch(origin + warmPath, { signal });
        expect(response.status).toBe(204);
        await setImmediate();
      };

      vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", undefined);
      setDefaultCACertificates([...defaultCAs, cert]);
      const recheck = await register();
      await recheck("succeeded");

      authorizer.mockRestore();
      const withSession = createAgentRouteSupabase(env);
      if (!withSession) throw new Error("Test session setup failed.");
      const registerWithSession = () =>
        withSession.confirmRegistration(
          request,
          accessToken,
          sessionId,
          signal,
        );
      const recheckWithSession = await registerWithSession();
      await recheckWithSession("succeeded");
      const trustedPaths = requests.map(({ path, credentials }) => ({
        path: path.split("?")[0],
        credentials,
      }));
      expect(trustedPaths).toEqual(
        [
          registrationPath,
          finalPath,
          authPath,
          membershipPath,
          registrationPath,
          authPath,
          membershipPath,
          finalPath,
        ].map((path) => ({ path, credentials: true })),
      );
      requests.length = 0;
      setDefaultCACertificates(defaultCAs);

      vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
      await probe();
      vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", undefined);
      // The next probe confirms that the unverified connection can be reused.
      await probe();
      expect(pool.size).toBe(1);

      const unavailable = { message: "Agent Supabase request unavailable" };
      await expect(recheck("succeeded")).rejects.toMatchObject(unavailable);
      await expect(register()).rejects.toMatchObject(unavailable);
      await expect(recheckWithSession("succeeded")).rejects.toThrow();
      await expect(registerWithSession()).rejects.toThrow();
      expect(requests).toEqual([
        { path: warmPath, credentials: false },
        { path: warmPath, credentials: false },
      ]);
    } finally {
      authorizer.mockRestore();
      vi.unstubAllEnvs();
      setDefaultCACertificates(defaultCAs);
      if (peer) await close(peer);
      rmSync(directory, { force: true, recursive: true });
    }
  }, 10_000);

  it("checks exact registration and verifies the final grant", async () => {
    const { send, state, assistant } = await fixture();
    const response = await send();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await collect(response)).toEqual([accepted, answer]);
    expect(assistant).toHaveBeenCalledOnce();
    expect(state.calls.map(({ path }) => path)).toEqual([
      "/auth/v1/user",
      "/rest/v1/memberships",
      "/rest/v1/rpc/verify_agent_run_registration",
      "/auth/v1/user",
      "/rest/v1/memberships",
      "/rest/v1/rpc/read_agent_run",
    ]);
    const scope = {
      p_company_id: companyId,
      p_actor_id: userId,
      p_membership_id: membershipId,
      p_membership_updated_at: membershipUpdatedAt,
      p_workspace_scope: "compliance",
      p_task: "compliance_obligations",
      p_run_id: runId,
    };
    expect(state.calls[2].args).toEqual({ ...scope, p_request_id: requestId });
    expect(state.calls[5].args).toEqual(scope);
    expect(
      state.calls.every(
        ({ authorization }) =>
          authorization === state.calls[0].authorization &&
          authorization !== "Bearer fictional-service",
      ),
    ).toBe(true);

    const terminalRetry = await send(request, {
      "x-opencharter-agent-mode": "recover",
    });
    expect(terminalRetry.status).toBe(403);
    expect(await terminalRetry.text()).toBe("");
    expect(assistant).toHaveBeenCalledOnce();
  });

  it("rejects invalid brokers, mixed sessions and expired tokens", async () => {
    const { send, state, assistant } = await fixture();
    const badBroker = await send(request, {
      "x-opencharter-worker-secret": "invalid",
    });
    expect(badBroker.status).toBe(401);
    expect(await badBroker.text()).toBe("");

    for (const mixed of [token(uuid(55)), token(sessionId, 1)]) {
      const response = await send(request, {
        Authorization: "Bearer " + mixed,
      });
      expect(response.status).toBe(403);
      expect(await response.text()).toBe("");
    }
    expect(state.calls).toEqual([]);
    expect(assistant).not.toHaveBeenCalled();
  });

  it("rejects mixed tenants, wrong runs and forbidden proposals", async () => {
    const { send, state, assistant, propose } = await fixture();
    state.company = uuid(90);
    expect((await send()).status).toBe(403);
    state.company = companyId;
    const wrongRun = {
      ...request,
      binding: { ...request.binding, runId: uuid(91) },
    };
    expect((await send(wrongRun)).status).toBe(403);
    state.role = "counsel";
    expect((await send(closure)).status).toBe(403);
    expect(assistant).not.toHaveBeenCalled();
    expect(propose).not.toHaveBeenCalled();
  });

  it("rejects an unknown request ID without creating a run", async () => {
    const { send, state, assistant, propose } = await fixture();
    const unknownId = uuid(92);
    const mismatch = {
      ...request,
      binding: { ...request.binding, requestId: unknownId },
    };
    const response = await send(mismatch);
    expect(response.status).toBe(403);
    expect(await response.text()).toBe("");
    expect(state.calls.map(({ path }) => path)).toEqual([
      "/auth/v1/user",
      "/rest/v1/memberships",
      "/rest/v1/rpc/verify_agent_run_registration",
    ]);
    expect(state.calls[2].args).toMatchObject({
      p_run_id: runId,
      p_request_id: unknownId,
    });
    expect([...state.registrations]).toEqual([[requestId, runId]]);
    expect(assistant).not.toHaveBeenCalled();
    expect(propose).not.toHaveBeenCalled();
  });

  it("isolates health, vault and holder handlers", async () => {
    const origin = await listen(createHealthServer());
    const response = await fetch(origin + agentRunPath, {
      method: "POST",
      headers: {
        Authorization: "Bearer fictional",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
    expect((await fetch(origin + "/health")).status).toBe(200);
    expect((await fetch(origin + "/vault")).status).toBe(405);
    expect((await fetch(origin + "/holder")).status).toBe(405);
  });

  it("rejects oversized bodies, invalid selections and approvals", async () => {
    const { send, state } = await fixture();
    const oversized = "x".repeat(agentWireLimits.requestBytes + 1);
    expect((await send(request, {}, undefined, oversized)).status).toBe(413);
    const selection = {
      "x-opencharter-agent-selection": '{"kind":"list","kind":"list"}',
    };
    expect((await send(request, selection)).status).toBe(400);
    const effect = JSON.stringify({
      ...closure,
      command: { ...closure.command, approved: true },
    });
    expect((await send(closure, {}, undefined, effect)).status).toBe(400);
    expect(state.calls).toEqual([]);
  });

  it("withholds the answer when the grant changes", async () => {
    const worker = vi.fn<Worker["assistant"]>();
    const { send, state } = await fixture({ assistant: worker });
    worker.mockImplementation(async ({ write, registration }) => {
      write(frame(registration.request, 0, accepted));
      write(frame(registration.request, 1, answer));
      state.membershipVersion = "2026-01-02T03:04:05.123457+00:00";
      state.status = "succeeded";
    });
    const reading = send().then((response) => collect(response));
    await expect(reading).rejects.toMatchObject({ code: "invalid_stream" });
  });

  it("rejects invalid frames without forwarding data", async () => {
    for (const invalid of [
      Buffer.from('{"internal":"private fixture detail"}\n'),
      Buffer.alloc(agentWireLimits.frameBytes + 2),
    ]) {
      const { send } = await fixture({
        assistant: async ({ write }) => write(invalid),
      });
      const response = await send();
      expect(response.status).toBe(503);
      expect(await response.text()).toBe("");
    }
  });

  it("aborts the producer at the deadline", async () => {
    const stopped = vi.fn();
    const started = vi.fn();
    const { send } = await fixture(
      {
        assistant: async ({ registration, write, cancellation }) => {
          started();
          write(frame(registration.request, 0, accepted));
          await once(cancellation, "abort");
          stopped();
        },
      },
      1_000,
    );
    const response = await send();
    const reading = collect(response);
    await expect(reading).rejects.toMatchObject({ code: "invalid_stream" });
    expect(started).toHaveBeenCalledOnce();
    expect(stopped).toHaveBeenCalledOnce();
  });

  it("retries the original pending proposal after disconnect", async () => {
    const producer = vi.fn<Worker["closure"]>();
    const { send, state } = await fixture({ closure: producer });
    const controller = new AbortController();
    const proposal = {
      kind: "paused",
      actionId: uuid(10),
      effect: "close_obligation",
      obligationId: uuid(7),
      obligationRevision: 1,
      evidence: { document_id: uuid(8), document_version_id: uuid(9) },
      proposedAt: "2026-01-02T03:04:05.123456Z",
      expiresAt: "2026-01-03T03:04:05.123456Z",
      checkpointId: uuid(11),
    } as const;
    let paused: typeof proposal | undefined;
    let acknowledgeStop!: () => void;
    const stopped = new Promise<void>((resolve) => {
      acknowledgeStop = resolve;
    });
    producer.mockImplementation(async ({ registration, cancellation }) => {
      expect(registration.request).toEqual(closure);
      if (!paused) {
        state.status = "running";
        paused = proposal;
        await once(cancellation, "abort");
        acknowledgeStop();
      }
      return paused;
    });

    const first = await send(closure, {}, controller.signal);
    const reader = first.body?.getReader();
    expect((await reader?.read())?.done).toBe(false);
    controller.abort();
    await stopped;
    await reader?.cancel().catch(() => {});

    const retry = await send(closure, {
      "x-opencharter-agent-mode": "recover",
    });
    const events = await collect(retry, closure);
    expect(events).toEqual([
      accepted,
      {
        type: "final",
        result: {
          kind: "pending_action",
          actionId: proposal.actionId,
          effect: proposal.effect,
          obligationId: proposal.obligationId,
          obligationRevision: proposal.obligationRevision,
          evidence: proposal.evidence,
          proposedAt: proposal.proposedAt,
          expiresAt: proposal.expiresAt,
        },
      },
    ]);
    expect(producer).toHaveBeenCalledTimes(2);
  });
});
