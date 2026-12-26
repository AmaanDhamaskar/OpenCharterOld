import { randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import {
  createServer,
  type IncomingHttpHeaders,
  type ServerResponse,
} from "node:http";
import { describe, expect, it, vi } from "vitest";
import { maxActionReceiptBytes } from "../actions/receipts.ts";
import { createAgentHistoryAccess } from "./index.ts";
import { maxReleaseReplyBytes, parseReleaseReply } from "./release.ts";

const run = {
  kind: "interactive",
  companyId: randomUUID(),
  userId: randomUUID(),
  membershipId: randomUUID(),
  membershipUpdatedAt: "2026-01-01T00:00:00.123456Z",
  workspace: "compliance",
  task: "compliance_close",
} as const;
const runId = randomUUID();
const requestId = randomUUID();
const originalSessionId = randomUUID();
const binding = {
  company_id: run.companyId,
  run_id: runId,
  actor_id: run.userId,
  membership_id: run.membershipId,
  membership_updated_at: "2026-01-01T00:00:00.123456+00:00",
  workspace_scope: run.workspace,
  task: run.task,
  request_id: requestId,
  invocation_session_id: originalSessionId,
};

const path = {
  user: "/auth/v1/user",
  binding: "/rest/v1/rpc/verify_agent_history_binding",
  actions: "/rest/v1/rpc/read_agent_history_action_receipts",
  record: "/rest/v1/rpc/record_agent_history_read",
  confirm: "/rest/v1/rpc/confirm_agent_history_read",
  release: "/rest/v1/rpc/verify_agent_history_release",
} as const;

function token(payload: object) {
  const parts = [{ alg: "HS256" }, payload].map((part) =>
    Buffer.from(JSON.stringify(part)).toString("base64url"),
  );
  return [...parts, Buffer.alloc(32).toString("base64url")].join(".");
}

const anon = token({ role: "anon" });
const service = token({ role: "service_role" });

function viewer(sessionId = randomUUID()) {
  const claims = {
    role: "authenticated",
    sub: run.userId,
    is_anonymous: false,
    session_id: sessionId,
    exp: Math.floor(Date.now() / 1000) + 60,
  } as const;
  return { accessToken: token(claims), claims };
}

type Call = {
  path: string | undefined;
  headers: IncomingHttpHeaders;
  args: Record<string, unknown>;
};
type Gateway = (call: Call, response: ServerResponse) => void;
type Access = NonNullable<ReturnType<typeof createAgentHistoryAccess>>;

const cancel = () => new AbortController();
const body = '{"actions":[]}';
const auditedAt = "2026-01-01T00:00:01.123456+00:00";

function json(response: ServerResponse, value: unknown) {
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify(value));
}

function audit(call: Call) {
  return {
    audit_id: call.args.p_audit_id,
    last_sequence: call.args.p_last_sequence,
    audited_at: auditedAt,
  };
}

function reply(call: Call, response: ServerResponse) {
  switch (call.path) {
    case path.user:
      return json(response, { id: run.userId, is_anonymous: false });
    case path.binding:
      return json(response, [binding]);
    case path.actions:
      response.setHeader("Content-Type", "application/json");
      return response.end(body);
    case path.record:
    case path.confirm:
      return json(response, [audit(call)]);
    default:
      response.statusCode = 404;
      response.end();
  }
}

async function withGateway(
  gateway: Gateway,
  work: (access: Access, calls: Call[]) => Promise<void>,
) {
  const calls: Call[] = [];
  const server = createServer(async (request, response) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const raw = Buffer.concat(chunks).toString("utf8");
      const call = {
        path: request.url,
        headers: request.headers,
        args: raw ? JSON.parse(raw) : {},
      };
      calls.push(call);
      gateway(call, response);
    } catch {
      response.destroy();
    }
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error();
    const access = createAgentHistoryAccess({
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:" + address.port,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: anon,
      SUPABASE_SERVICE_ROLE_KEY: service,
    });
    if (!access) throw new Error();
    await work(access, calls);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function lookup(claims: ReturnType<typeof viewer>["claims"]) {
  return {
    p_company_id: run.companyId,
    p_run_id: runId,
    p_actor_id: run.userId,
    p_membership_id: run.membershipId,
    p_membership_updated_at: run.membershipUpdatedAt,
    p_verified_claims: claims,
    p_request_id: requestId,
    p_action_id: randomUUID(),
    p_obligation_id: randomUUID(),
    p_obligation_revision: 1,
    p_evidence_document_id: randomUUID(),
    p_evidence_document_version_id: randomUUID(),
  };
}

describe("agent history access", () => {
  it("keeps the viewer and original sessions separate", async () => {
    await withGateway(reply, async (access, calls) => {
      const signal = cancel().signal;
      const current = viewer();
      const history = await access.verify(
        { run, runId },
        current.accessToken,
        signal,
      );
      expect(history.registration).toEqual({
        binding: { run, runId, requestId },
        originalSessionId,
      });
      expect(history.viewerClaims).toEqual(current.claims);
      await history.recheck(signal);
      const original = viewer(originalSessionId);
      await access.verify({ run, runId }, original.accessToken, signal);

      expect(calls.map((call) => call.path)).toEqual([
        path.user,
        path.binding,
        path.user,
        path.binding,
        path.user,
        path.binding,
      ]);
      expect(
        calls[0].headers.authorization === "Bearer " + current.accessToken,
      ).toBe(true);
      expect(calls[0].headers.apikey === anon).toBe(true);
      expect(calls[1].headers.authorization === "Bearer " + service).toBe(true);
      expect(calls[1].headers.apikey === service).toBe(true);
      expect(calls[1].headers.prefer).toBe("tx=commit");
      expect(calls[1].args).toEqual({
        p_company_id: run.companyId,
        p_run_id: runId,
        p_actor_id: run.userId,
        p_membership_id: run.membershipId,
        p_membership_updated_at: run.membershipUpdatedAt,
        p_workspace_scope: run.workspace,
        p_task: run.task,
        p_verified_claims: current.claims,
      });
      expect(calls[3].args).toEqual(calls[1].args);
      expect(calls[5].args.p_verified_claims).toEqual(original.claims);
    });
  });

  it.each([
    ["company", { companyId: randomUUID() }],
    ["membership", { membershipId: randomUUID() }],
    [
      "grant microsecond",
      { membershipUpdatedAt: "2026-01-01T00:00:00.123457Z" },
    ],
    ["workspace and task", { workspace: "equity", task: "equity_cap_table" }],
  ])("rejects substitution of the %s", async (_label, change) => {
    await withGateway(reply, async (access) => {
      await expect(
        access.verify(
          { run: { ...run, ...change }, runId },
          viewer().accessToken,
          cancel().signal,
        ),
      ).rejects.toMatchObject({ code: "denied" });
    });
  });

  it.each([
    { request_id: randomUUID() },
    { invocation_session_id: randomUUID() },
  ])("rejects changed registration provenance on recheck", async (change) => {
    let changed = false;
    await withGateway(
      (call, response) =>
        call.path === path.binding && changed
          ? json(response, [{ ...binding, ...change }])
          : reply(call, response),
      async (access) => {
        const signal = cancel().signal;
        const history = await access.verify(
          { run, runId },
          viewer().accessToken,
          signal,
        );
        changed = true;
        await expect(history.recheck(signal)).rejects.toMatchObject({
          code: "denied",
        });
      },
    );
  });

  it.each([path.user, path.binding])("denial at %s", async (endpoint) => {
    await withGateway(
      (call, response) => {
        if (call.path !== endpoint) return reply(call, response);
        response.statusCode = 403;
        json(response, { code: "42501" });
      },
      async (access, calls) => {
        await expect(
          access.verify({ run, runId }, viewer().accessToken, cancel().signal),
        ).rejects.toMatchObject({ code: "denied" });
        expect(calls.at(-1)?.path).toBe(endpoint);
      },
    );
  });

  it("rejects Auth's actor mismatch before service access", async () => {
    await withGateway(
      (_call, response) =>
        json(response, { id: randomUUID(), is_anonymous: false }),
      async (access, calls) => {
        await expect(
          access.verify({ run, runId }, viewer().accessToken, cancel().signal),
        ).rejects.toMatchObject({ code: "denied" });
        expect(calls.map((call) => call.path)).toEqual([path.user]);
      },
    );
  });

  it("pins receipt reads to the verified viewer", async () => {
    await withGateway(reply, async (access, calls) => {
      const signal = cancel().signal;
      const current = viewer();
      const history = await access.verify(
        { run, runId },
        current.accessToken,
        signal,
      );
      const args = lookup(current.claims);
      await expect(
        history.readReceipts(args, signal, maxActionReceiptBytes),
      ).resolves.toBe(body);
      expect(calls.at(-1)?.path).toBe(path.actions);
      expect(calls.at(-1)?.args).toEqual(args);
      const count = calls.length;
      for (const substitute of [
        { p_verified_claims: viewer().claims },
        { p_request_id: randomUUID() },
        { p_membership_updated_at: "2026-01-01T00:00:00.123457Z" },
      ]) {
        await expect(
          history.readReceipts(
            { ...args, ...substitute },
            signal,
            maxActionReceiptBytes,
          ),
        ).rejects.toMatchObject({ code: "denied" });
      }
      expect(calls).toHaveLength(count);
    });
  });

  it("closes a streaming receipt response on call abort", async () => {
    const stream = new EventEmitter();
    await withGateway(
      (call, response) => {
        if (call.path !== path.actions) return reply(call, response);
        response.socket?.once("close", () => stream.emit("closed"));
        response.setHeader("Content-Type", "application/json");
        response.write('{"actions":[', () => stream.emit("started"));
      },
      async (access) => {
        const release = cancel();
        const receipt = cancel();
        const current = viewer();
        const history = await access.verify(
          { run, runId },
          current.accessToken,
          release.signal,
        );

        // Require the socket to close before the transport's own timeout.
        const signal = AbortSignal.timeout(3_000);
        const started = once(stream, "started", { signal });
        const closed = once(stream, "closed", { signal });
        const read = history.readReceipts(
          lookup(current.claims),
          receipt.signal,
          maxActionReceiptBytes,
        );
        await Promise.all([
          started.then(() => receipt.abort()),
          expect(read).rejects.toMatchObject({ code: "cancelled" }),
          closed,
        ]);
        expect(release.signal.aborted).toBe(false);
      },
    );
  });

  it("accepts a response at the receipt byte ceiling", async () => {
    const exact = body.padEnd(maxActionReceiptBytes);
    await withGateway(
      (call, response) => {
        if (call.path !== path.actions) return reply(call, response);
        response.setHeader("Content-Type", "application/json");
        response.end(exact);
      },
      async (access) => {
        const signal = cancel().signal;
        const current = viewer();
        const history = await access.verify(
          { run, runId },
          current.accessToken,
          signal,
        );
        const received = await history.readReceipts(
          lookup(current.claims),
          signal,
          maxActionReceiptBytes,
        );
        expect(Buffer.byteLength(received)).toBe(maxActionReceiptBytes);
        expect(received).toBe(exact);
      },
    );
  });

  it.each([
    "declared oversize",
    "chunked oversize",
    "invalid UTF-8",
    "wrong media type",
    "rollback",
    "redirect",
  ])("rejects a receipt response with %s", async (fault) => {
    await withGateway(
      (call, response) => {
        if (call.path !== path.actions) return reply(call, response);
        response.setHeader("Content-Type", "application/json");
        switch (fault) {
          case "declared oversize":
            response.setHeader("Content-Length", maxActionReceiptBytes + 1);
            return response.end(body.padEnd(maxActionReceiptBytes + 1));
          case "chunked oversize":
            response.write(body.padEnd(maxActionReceiptBytes));
            return response.end(" ");
          case "invalid UTF-8":
            return response.end(Buffer.from([255]));
          case "wrong media type":
            response.setHeader("Content-Type", "text/plain");
            return response.end(body);
          case "rollback":
            response.setHeader("Preference-Applied", "tx=rollback");
            return response.end(body);
          case "redirect":
            response.statusCode = 307;
            response.setHeader("Location", "/followed");
            return response.end();
        }
      },
      async (access, calls) => {
        const signal = cancel().signal;
        const current = viewer();
        const history = await access.verify(
          { run, runId },
          current.accessToken,
          signal,
        );
        await expect(
          history.readReceipts(
            lookup(current.claims),
            signal,
            maxActionReceiptBytes,
          ),
        ).rejects.toMatchObject({ code: "unavailable" });
        expect(calls.at(-1)?.path).toBe(path.actions);
      },
    );
  });

  it("accepts a complete release snapshot with 32 linked actions", () => {
    const actionIds = Array.from({ length: 32 }, () => randomUUID());
    const obligationId = randomUUID();
    const start = Date.parse(auditedAt);
    const actions = actionIds.map((actionId, index) => {
      const proposed = start + index * 1000;
      const next = actionIds[index + 1] ?? null;
      const decided = next ? new Date(proposed + 1000).toISOString() : null;
      return {
        action_id: actionId,
        effect: "close_obligation",
        obligation_id: obligationId,
        obligation_revision: 1,
        evidence_document_id: randomUUID(),
        evidence_document_version_id: randomUUID(),
        proposed_at: new Date(proposed).toISOString(),
        expires_at: new Date(proposed + 86_400_000).toISOString(),
        status: next ? "edited" : "pending",
        review_id: next ? randomUUID() : null,
        reviewed_at: decided,
        decision_id: next ? randomUUID() : null,
        decision: next ? "edit" : null,
        decided_at: decided,
        decided_by: next ? run.userId : null,
        replacement_action_id: next,
        job_id: next ? randomUUID() : null,
        job_status: next ? "queued" : null,
        execution_id: null,
        executed_at: null,
        executed_obligation_revision: null,
      };
    });
    const scope = {
      company_id: run.companyId,
      run_id: runId,
      request_id: requestId,
    };
    const response = {
      ...scope,
      audit_id: randomUUID(),
      last_sequence: 10,
      run_status: "running",
      resource_state: "a".repeat(64),
      closure_receipt: { ...scope, actions },
    };
    expect(parseReleaseReply(JSON.stringify(response))).toEqual(response);
  });

  it.each(["valid", "oversize", "duplicate", "wrong audit", "wrong state"])(
    "checks a %s release snapshot at the private service boundary",
    async (outcome) => {
      const state = "a".repeat(64);
      await withGateway(
        (call, response) => {
          if (call.path !== path.release) return reply(call, response);
          const result = JSON.stringify({
            company_id: run.companyId,
            run_id: runId,
            request_id: requestId,
            last_sequence: call.args.p_last_sequence,
            audit_id:
              outcome === "wrong audit" ? randomUUID() : call.args.p_audit_id,
            run_status: "running",
            resource_state: outcome === "wrong state" ? "b".repeat(64) : state,
            closure_receipt: null,
          });
          response.setHeader("Content-Type", "application/json");
          if (outcome === "duplicate") {
            return response.end('{"last_sequence":6,' + result.slice(1));
          }
          const padding = outcome === "oversize" ? 1 : 0;
          return response.end(result.padEnd(maxReleaseReplyBytes + padding));
        },
        async (access, calls) => {
          const signal = cancel().signal;
          const current = viewer();
          const history = await access.verify(
            { run, runId },
            current.accessToken,
            signal,
          );
          const audit = await history.auditRead(6, signal);
          const read = history.verifyRelease(
            {
              audit,
              runStatus: "running",
              resources: { kind: "prefix" },
              expectedState: state,
            },
            signal,
          );
          if (outcome === "valid") {
            await expect(read).resolves.toMatchObject({
              resource_state: state,
            });
          } else {
            await expect(read).rejects.toThrow("Agent history access ");
          }
          expect(calls.at(-2)?.path).toBe(path.confirm);
          const release = calls.at(-1);
          expect(release?.path).toBe(path.release);
          expect(release?.headers.prefer).toBe("tx=commit");
          expect(release?.args).toMatchObject({
            p_audit_id: audit.audit_id,
            p_last_sequence: 6,
            p_run_status: "running",
            p_request_id: requestId,
            p_verified_claims: current.claims,
            p_resources: { kind: "prefix" },
            p_expected_resource_state: state,
          });
        },
      );
    },
  );

  it("records and confirms each audit independently", async () => {
    await withGateway(reply, async (access, calls) => {
      const signal = cancel().signal;
      const current = viewer();
      const history = await access.verify(
        { run, runId },
        current.accessToken,
        signal,
      );
      const first = await history.auditRead(1, signal);
      const second = await history.auditRead(0, signal);
      expect(first.audit_id).not.toBe(second.audit_id);
      expect(first.last_sequence).toBe(1);
      expect(second.last_sequence).toBe(0);
      const writes = calls.filter((call) => call.path === path.record);
      const confirmations = calls.filter((call) => call.path === path.confirm);
      expect(confirmations.map((call) => call.args)).toEqual(
        writes.map((call) => call.args),
      );
      expect(writes.map((call) => call.args.p_verified_claims)).toEqual([
        current.claims,
        current.claims,
      ]);
    });
  });

  it("checks diagnostics before confirming a lost audit reply", async () => {
    try {
      await withGateway(
        (call, response) => {
          if (call.path !== path.record) return reply(call, response);
          vi.stubEnv("NODE_DEBUG", "http");
          response.writeHead(503).end();
        },
        async (access, calls) => {
          const signal = cancel().signal;
          const history = await access.verify(
            { run, runId },
            viewer().accessToken,
            signal,
          );
          await expect(history.auditRead(6, signal)).rejects.toMatchObject({
            code: "unavailable",
          });
          expect(calls.at(-1)?.path).toBe(path.record);
          expect(calls.some((call) => call.path === path.confirm)).toBe(false);
        },
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(["committed", "rolled back"])(
    "confirms a lost %s write reply by the same audit UUID",
    async (outcome) => {
      let committed: ReturnType<typeof audit> | undefined;
      await withGateway(
        (call, response) => {
          if (call.path === path.record) {
            if (outcome === "committed") committed = audit(call);
            return response.destroy();
          }
          if (call.path !== path.confirm) return reply(call, response);
          if (committed) return json(response, [committed]);
          response.statusCode = 403;
          return json(response, { code: "42501" });
        },
        async (access, calls) => {
          const signal = cancel().signal;
          const history = await access.verify(
            { run, runId },
            viewer().accessToken,
            signal,
          );
          const read = history.auditRead(6, signal);
          if (outcome === "committed") {
            await expect(read).resolves.toMatchObject({ last_sequence: 6 });
          } else {
            await expect(read).rejects.toMatchObject({ code: "denied" });
          }
          expect(calls.at(-2)?.path).toBe(path.record);
          expect(calls.at(-1)?.path).toBe(path.confirm);
          expect(calls.at(-1)?.args).toEqual(calls.at(-2)?.args);
        },
      );
    },
  );

  it.each([
    ["changed head", { last_sequence: 7 }],
    ["unrelated audit", { audit_id: randomUUID() }],
    ["different audit time", { audited_at: "2026-01-01T00:00:01.123457Z" }],
    ["malformed receipt", { audited_at: "invalid" }],
  ])("rejects an independent confirmation with %s", async (_label, change) => {
    await withGateway(
      (call, response) =>
        call.path === path.confirm
          ? json(response, [{ ...audit(call), ...change }])
          : reply(call, response),
      async (access) => {
        const signal = cancel().signal;
        const history = await access.verify(
          { run, runId },
          viewer().accessToken,
          signal,
        );
        await expect(history.auditRead(6, signal)).rejects.toThrow(
          "Agent history access ",
        );
      },
    );
  });

  it("withholds confirmation after cancellation or bearer expiry", async () => {
    for (const outcome of ["cancelled", "denied"]) {
      const clock = vi.spyOn(Date, "now");
      const controller = cancel();
      const current = viewer();
      try {
        await withGateway(
          (call, response) => {
            if (call.path === path.record) {
              if (outcome === "cancelled") controller.abort();
              else clock.mockReturnValue(current.claims.exp * 1000);
            }
            reply(call, response);
          },
          async (access, calls) => {
            const history = await access.verify(
              { run, runId },
              current.accessToken,
              controller.signal,
            );
            await expect(
              history.auditRead(1, controller.signal),
            ).rejects.toMatchObject({ code: outcome });
            expect(calls.at(-1)?.path).toBe(path.record);
          },
        );
      } finally {
        clock.mockRestore();
      }
    }
  });
});
