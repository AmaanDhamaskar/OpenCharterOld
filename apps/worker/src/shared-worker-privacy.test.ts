import { EventEmitter } from "node:events";
import type { RequestOptions } from "node:https";
import { Readable } from "node:stream";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import type { VaultRpcInput } from "./documents/service-rpc.ts";

const { readAgentStartupEnvironment, request } = vi.hoisted(() => ({
  readAgentStartupEnvironment: vi.fn<() => Buffer | undefined>(),
  request: vi.fn<(url: URL, options: RequestOptions) => EventEmitter>(),
}));

vi.mock("../../../packages/core/src/agent-startup-env.ts", () => ({
  readAgentStartupEnvironment,
}));
vi.mock("node:http", async (original) => ({
  ...(await original<typeof import("node:http")>()),
  request,
}));
vi.mock("node:https", async (original) => ({
  ...(await original<typeof import("node:https")>()),
  request,
}));

const remote = "https://supabase.example.invalid";
const loopback = "http://127.0.0.1:1";
const publicKey = "sb_publishable_synthetic_shared_worker";
const companyId = "10000000-0000-4000-8000-000000000001";
const userId = "20000000-0000-4000-8000-000000000002";
const args = {
  p_document_id: "30000000-0000-4000-8000-000000000003",
  p_version_id: "40000000-0000-4000-8000-000000000004",
};
const vaultReads = [
  { procedure: "get_document_extraction_status", args },
  {
    procedure: "read_document_extraction_derivative",
    args: { ...args, p_purpose: "search", p_derivative: "text" },
  },
  { procedure: "read_document_term_decisions", args },
] satisfies VaultRpcInput[];
const sessionPaths = [
  "/auth/v1/user",
  "/rest/v1/memberships",
  "/rest/v1/documents",
] as const;

const user = { id: userId, is_anonymous: false };
const receipt = { fixture: true };
const schema = z.strictObject({ fixture: z.literal(true) });
const responseData = (url: URL) =>
  url.pathname === "/auth/v1/user" ? user : receipt;
const fetchFixture = vi.fn(async (url: URL) =>
  Response.json(responseData(url)),
);

async function setup(url: string) {
  // Load fresh transport modules after selecting the simulated startup state.
  const [
    { createJournalTransport },
    { createCommitOnlyVaultServiceRpc },
    { sendScenarioSupabase },
    { createVaultSessionRequest },
  ] = await Promise.all([
    import("./agent/journal/transport.ts"),
    import("./documents/service-rpc.ts"),
    import("./equity-rpc-transport.ts"),
    import("./vault-auth.ts"),
  ]);
  const token = (claims: object) =>
    [{ alg: "HS256" }, claims]
      .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
      .concat(Buffer.alloc(32).toString("base64url"))
      .join(".");
  const bearer = token({ role: "authenticated", exp: 4_000_000_000 });
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: url,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
    SUPABASE_SERVICE_ROLE_KEY: token({ role: "service_role" }),
    AGENT_VAULT_COMMIT_ONLY_GATEWAY: url,
  };
  const journal = createJournalTransport(env);
  const agentRpc = createCommitOnlyVaultServiceRpc(env, { agent: true });
  const standaloneRpc = createCommitOnlyVaultServiceRpc(env);
  const agentSession = createVaultSessionRequest(env, "agent");
  const standaloneSession = createVaultSessionRequest(env);
  if (
    !journal ||
    !agentRpc ||
    !standaloneRpc ||
    !agentSession ||
    !standaloneSession
  )
    throw new Error("Fixture transport is unavailable.");
  const signal = new AbortController().signal;

  return {
    agent: {
      auth: () => journal.verifyUser(bearer, userId, signal),
      session: (path: (typeof sessionPaths)[number]) =>
        agentSession(path, bearer, signal),
      vault: (input: VaultRpcInput) =>
        agentRpc({ companyId, userId }, input, schema, signal),
    },
    standalone: {
      auth: () =>
        sendScenarioSupabase(
          new URL(url),
          bearer,
          publicKey,
          "user",
          undefined,
          signal,
        ),
      session: () => standaloneSession("/auth/v1/user", bearer, signal),
      vault: () =>
        standaloneRpc({ companyId, userId }, vaultReads[1], schema, signal),
    },
  };
}

beforeEach(() => {
  vi.resetModules();
  readAgentStartupEnvironment.mockReturnValue(Buffer.alloc(0));
  vi.stubGlobal("fetch", fetchFixture);
  fetchFixture.mockClear();
  request.mockReset();
  request.mockImplementation((url) => {
    const outgoing = new EventEmitter();
    const payload = JSON.stringify(responseData(url));
    return Object.assign(outgoing, {
      setHeader: vi.fn(),
      writableFinished: true,
      end() {
        outgoing.emit(
          "response",
          Object.assign(Readable.from([Buffer.from(payload)]), {
            statusCode: 200,
            headersDistinct: { "content-type": ["application/json"] },
            complete: true,
            rawTrailers: [],
          }),
        );
        outgoing.emit("close");
      },
    });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each(["NODE_DEBUG", "NODE_DEBUG_NATIVE", "SSLKEYLOGFILE"])(
  "refuses inherited requests before dispatch when %s is set after setup",
  async (setting) => {
    const { agent } = await setup(remote);
    vi.stubEnv(setting, "fixture");

    await expect(agent.auth()).rejects.toMatchObject({ message: "" });
    for (const path of sessionPaths) {
      await expect(agent.session(path)).resolves.toEqual({ status: 503 });
    }
    for (const procedure of vaultReads) {
      await expect(agent.vault(procedure)).resolves.toEqual({
        ok: false,
        error: "unavailable",
      });
    }
    expect(request).not.toHaveBeenCalled();
    expect(fetchFixture).not.toHaveBeenCalled();
  },
);

it("requires startup verification only for Agent operations", async () => {
  readAgentStartupEnvironment.mockReturnValue(undefined);
  const { agent, standalone } = await setup(remote);

  await Promise.all([
    expect(agent.auth()).rejects.toMatchObject({ message: "" }),
    expect(agent.session("/auth/v1/user")).resolves.toEqual({ status: 503 }),
    expect(agent.vault(vaultReads[1])).resolves.toEqual({
      ok: false,
      error: "unavailable",
    }),
    expect(standalone.auth()).resolves.toMatchObject({ status: 200 }),
    expect(standalone.session()).resolves.toEqual({ status: 200, data: user }),
    expect(standalone.vault()).resolves.toEqual({ ok: true, data: receipt }),
  ]);
  expect(readAgentStartupEnvironment).toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(2);
  expect(fetchFixture).toHaveBeenCalledTimes(1);
});

it.each([loopback, remote])(
  "dispatches inherited sessions to %s through the verified transport",
  async (url) => {
    const { agent } = await setup(url);
    await expect(agent.auth()).resolves.toBeUndefined();
    await expect(agent.session("/auth/v1/user")).resolves.toEqual({
      status: 200,
      data: user,
    });
    await expect(agent.vault(vaultReads[1])).resolves.toEqual({
      ok: true,
      data: receipt,
    });
    if (url === loopback) {
      expect(request).toHaveBeenCalledTimes(1);
      expect(fetchFixture).toHaveBeenCalledTimes(2);
    } else {
      expect(request).toHaveBeenCalledTimes(3);
      expect(fetchFixture).not.toHaveBeenCalled();
      expect(
        request.mock.calls.map(([, options]) => options.rejectUnauthorized),
      ).toEqual([true, true, true]);
    }
  },
);

it("refuses insecure ambient TLS for remote session fetches", async () => {
  const hosted = await setup(remote);
  const local = await setup(loopback);
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");

  await expect(hosted.agent.auth()).rejects.toMatchObject({ message: "" });
  await expect(hosted.agent.session("/auth/v1/user")).resolves.toEqual({
    status: 503,
  });
  await expect(hosted.standalone.session()).resolves.toEqual({ status: 503 });
  expect(request).not.toHaveBeenCalled();
  expect(fetchFixture).not.toHaveBeenCalled();
  await expect(local.agent.auth()).resolves.toBeUndefined();
  await expect(local.standalone.session()).resolves.toMatchObject({
    status: 200,
  });
  await expect(hosted.standalone.auth()).resolves.toMatchObject({
    status: 200,
  });
  await expect(hosted.agent.vault(vaultReads[1])).resolves.toMatchObject({
    ok: true,
  });
  expect(
    request.mock.calls.map(([, options]) => options.rejectUnauthorized),
  ).toEqual([true, true]);
});
