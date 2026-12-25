import { EventEmitter } from "node:events";
import type { RequestOptions } from "node:https";
import { Readable } from "node:stream";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  createCommitOnlyVaultServiceRpc,
  type VaultRpcInput,
} from "./documents/service-rpc.ts";
import { sendScenarioSupabase } from "./equity-rpc-transport.ts";
import { createVaultSessionRequest } from "./vault-auth.ts";

const { request } = vi.hoisted(() => ({
  request: vi.fn<(url: URL, options: RequestOptions) => EventEmitter>(),
}));

vi.mock(
  "@opencharter/core/server/agent-network-diagnostics",
  () => import("../../../packages/core/src/agent-startup.fixture.ts"),
);
vi.mock("node:http", async (original) => ({
  ...(await original<typeof import("node:http")>()),
  request,
}));
vi.mock("node:https", () => ({ request }));

const remote = "https://supabase.example.invalid";
const loopback = "http://127.0.0.1:1";
const publicKey = "fixture-anon";
const bearer = "fixture-bearer";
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

const receipt = { fixture: true };
const schema = z.strictObject({ fixture: z.literal(true) });
const payload = JSON.stringify(receipt);
const fetchFixture = vi.fn(async () => Response.json(receipt));

function setup(url: string) {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: url,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
    SUPABASE_SERVICE_ROLE_KEY: [
      encode({ alg: "HS256" }),
      encode({ role: "service_role" }),
      Buffer.alloc(32).toString("base64url"),
    ].join("."),
    AGENT_VAULT_COMMIT_ONLY_GATEWAY: url,
  };
  const rpc = createCommitOnlyVaultServiceRpc(env);
  const session = createVaultSessionRequest(env);
  if (!rpc || !session) throw new Error("Fixture transport is unavailable.");
  const signal = new AbortController().signal;

  return {
    auth: () =>
      sendScenarioSupabase(
        new URL(url),
        bearer,
        publicKey,
        "user",
        undefined,
        signal,
      ),
    session: (path: (typeof sessionPaths)[number]) =>
      session(path, bearer, signal),
    vault: (input: VaultRpcInput) =>
      rpc({ companyId, userId }, input, schema, signal),
  };
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchFixture);
  fetchFixture.mockClear();
  request.mockReset();
  request.mockImplementation(() => {
    const outgoing = new EventEmitter();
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
    const clients = setup(remote);
    vi.stubEnv(setting, "fixture");

    await expect(clients.auth()).rejects.toMatchObject({ message: "" });
    for (const path of sessionPaths) {
      await expect(clients.session(path)).resolves.toEqual({ status: 503 });
    }
    for (const procedure of vaultReads) {
      await expect(clients.vault(procedure)).resolves.toEqual({
        ok: false,
        error: "unavailable",
      });
    }
    expect(request.mock.calls.length).toBe(0);
    expect(fetchFixture.mock.calls.length).toBe(0);
  },
);

it.each([loopback, remote])(
  "allows ordinary shared transport requests to %s",
  async (url) => {
    const clients = setup(url);
    await expect(clients.auth()).resolves.toEqual({
      status: 200,
      bytes: Buffer.from(payload),
    });
    await expect(clients.session("/auth/v1/user")).resolves.toEqual({
      status: 200,
      data: receipt,
    });
    await expect(clients.vault(vaultReads[1])).resolves.toEqual({
      ok: true,
      data: receipt,
    });
    expect(request.mock.calls.length).toBe(2);
    expect(fetchFixture.mock.calls.length).toBe(1);
  },
);

it("requires verified remote TLS and preserves loopback fetch", async () => {
  const hosted = setup(remote);
  const local = setup(loopback);
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");

  await expect(hosted.session("/auth/v1/user")).resolves.toEqual({
    status: 503,
  });
  expect(fetchFixture.mock.calls.length).toBe(0);
  await expect(local.session("/auth/v1/user")).resolves.toMatchObject({
    status: 200,
  });
  await expect(hosted.auth()).resolves.toMatchObject({ status: 200 });
  await expect(hosted.vault(vaultReads[1])).resolves.toMatchObject({
    ok: true,
  });
  expect(
    request.mock.calls.map(([, options]) => options.rejectUnauthorized),
  ).toEqual([true, true]);
});
