import {
  decideRequestSchema,
  decideResponseSchema,
  hasValidReviewState,
  matchesDecideResponse,
  matchesReviewResponse,
  reviewRequestSchema,
  reviewResponseSchema,
} from "@opencharter/core";
import { EventEmitter, once } from "node:events";
import {
  createServer,
  IncomingMessage,
  request as requestHttp,
  type ClientRequest,
} from "node:http";
import { request as requestHttps } from "node:https";
import { Socket } from "node:net";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { vaultDownload, vaultJson } from "./index";

vi.mock("server-only", () => ({}));
vi.mock("node:http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:http")>()),
  request: vi.fn(),
}));
vi.mock("node:https", () => ({ request: vi.fn() }));
vi.mock("../auth/supabase", () => ({ createSessionClient: vi.fn() }));
import { createSessionClient } from "../auth/supabase";

const userId = "00000000-0000-4000-8000-000000000001";
const companyId = "00000000-0000-4000-8000-000000000002";
const anotherId = "00000000-0000-4000-8000-000000000003";
const payloadSchema = z.object({
  query: z.string(),
  filters: z.strictObject({ tag: z.string() }).optional(),
});
const responseSchema = z.object({ matches: z.array(z.string()) });
const payload = { query: "fictional agreement" };
const fixture = { matches: ["fictional agreement"] };
const mib = 1024 * 1024;

const getUser = vi.fn();
const getSession = vi.fn();
const rpc = vi.fn();
const from = vi.fn();
const select = vi.fn();
const eq = vi.fn();
const maybeSingle = vi.fn();
const companyHeader = vi.fn();
const membershipHeader = vi.fn();
const httpVault = vi.mocked(requestHttp);
const httpsVault = vi.mocked(requestHttps);
const frameworkFetch = vi.fn<typeof fetch>();
let token: string;

function search(input: unknown = payload) {
  return vaultJson("search", input, payloadSchema, responseSchema);
}

function response(
  body: string | Buffer | null,
  headers: Record<string, string> = {},
  status = 200,
) {
  const incoming = new IncomingMessage(new Socket());
  incoming.statusCode = status;
  incoming.headers = {
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
    ...headers,
  };
  if (body !== null) {
    incoming.push(typeof body === "string" ? Buffer.from(body) : body);
    incoming.push(null);
  }
  return incoming;
}

function serve(incoming: IncomingMessage, transport = httpVault) {
  transport.mockImplementationOnce((_url, options, callback) => {
    const outgoing = new EventEmitter();
    const end = vi.fn(() => {
      options.signal?.addEventListener("abort", () => incoming.destroy(), {
        once: true,
      });
      callback?.(incoming);
    });
    return Object.assign(outgoing, { end }) as unknown as ClientRequest;
  });
}

function setCredential(claims: Record<string, unknown>, cookieExpiry: number) {
  const encodedClaims = Buffer.from(JSON.stringify(claims)).toString(
    "base64url",
  );
  token = `synthetic.${encodedClaims}.test`;
  getSession.mockResolvedValue({
    data: {
      session: {
        access_token: token,
        expires_at: cookieExpiry,
        user: { id: anotherId },
      },
    },
    error: null,
  });
}

function membership(id: string) {
  return {
    company_id: id,
    role: "member",
    workspace_scopes: ["record"],
    companies: { name: "Fictional company" },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("VAULT_WORKER_ORIGIN", "http://127.0.0.1:54826");
  vi.stubGlobal("fetch", frameworkFetch);
  vi.mocked(createSessionClient).mockImplementation(
    async () =>
      ({
        auth: { getUser, getSession },
        rpc,
        from,
      }) as unknown as NonNullable<
        Awaited<ReturnType<typeof createSessionClient>>
      >,
  );
  getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
  const expiry = Math.floor(Date.now() / 1000) + 60;
  setCredential({ sub: userId, exp: expiry }, expiry);
  rpc.mockReturnValue(
    Object.assign(Promise.resolve({ data: companyId, error: null }), {
      setHeader: companyHeader,
    }),
  );
  from.mockReturnValue({ select });
  select.mockReturnValue({ eq, maybeSingle });
  eq.mockReturnThis();
  maybeSingle.mockReturnValue(
    Object.assign(
      Promise.resolve({ data: membership(companyId), error: null }),
      { setHeader: membershipHeader },
    ),
  );
  httpVault.mockImplementation(() => {
    throw new Error("Unexpected HTTP request in the vault fixture");
  });
  httpsVault.mockImplementation(() => {
    throw new Error("Unexpected HTTPS request in the vault fixture");
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("checks the forwarded credential and reads the default company and current membership as that user", async () => {
  serve(response(JSON.stringify(fixture)));
  await expect(search()).resolves.toEqual(fixture);
  expect(getUser.mock.calls).toEqual([[], [token]]);
  expect(getSession).toHaveBeenCalledBefore(rpc);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("get_default_company_id");
  expect(from).toHaveBeenCalledExactlyOnceWith("memberships");
  expect(eq.mock.calls).toEqual([
    ["user_id", userId],
    ["company_id", companyId],
  ]);
  expect(companyHeader).toHaveBeenCalledExactlyOnceWith(
    "Authorization",
    `Bearer ${token}`,
  );
  expect(membershipHeader).toHaveBeenCalledExactlyOnceWith(
    "Authorization",
    `Bearer ${token}`,
  );
  const body = JSON.stringify({
    companyId,
    userId,
    operation: "search",
    payload,
  });
  expect(httpVault).toHaveBeenCalledExactlyOnceWith(
    new URL("http://127.0.0.1:54826/vault"),
    {
      method: "POST",
      agent: false,
      joinDuplicateHeaders: true,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
        Accept: "application/json",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-store",
      },
      signal: expect.any(AbortSignal),
    },
    expect.any(Function),
  );
  expect(httpVault.mock.results[0]?.value.end).toHaveBeenCalledExactlyOnceWith(
    body,
  );
  expect(frameworkFetch).not.toHaveBeenCalled();
});

it.each([
  ["https://vault.internal:8443/", "https://vault.internal:8443/vault"],
  ["https://vault.internal:", "https://vault.internal/vault"],
])(
  "returns raw download bytes through the private HTTPS origin %s",
  async (origin, endpoint) => {
    vi.stubEnv("VAULT_WORKER_ORIGIN", origin);
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
    const bytes = Uint8Array.of(0, 255, 128);
    serve(
      response(Buffer.from(bytes), {
        "content-type": "application/octet-stream",
        "content-length": "3",
      }),
      httpsVault,
    );
    const input = z.strictObject({ versionId: z.uuid() });
    await expect(
      vaultDownload({ versionId: anotherId }, input),
    ).resolves.toEqual(bytes);
    const [url, request] = httpsVault.mock.calls[0]!;
    expect(url).toEqual(new URL(endpoint));
    expect(request).toMatchObject({ agent: false, rejectUnauthorized: true });
    expect(request?.headers).toMatchObject({
      Accept: "application/octet-stream",
    });
    expect(
      httpsVault.mock.results[0]?.value.end,
    ).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({
        companyId,
        userId,
        operation: "download",
        payload: { versionId: anotherId },
      }),
    );
  },
);

describe("shared term review contract", () => {
  const identity = { companyId, userId };
  const version = { documentId: anotherId, versionId: anotherId };
  const request = { ...version, page: 1 };
  const ready = {
    ...identity,
    ...request,
    status: "ready",
    isCurrent: false,
    hasPdf: false,
    pageCount: 1,
    proposalCount: 0,
    pageText: "Fictional agreement",
    proposals: [],
    decisions: [],
  };
  const correction = {
    ...version,
    action: "correct",
    proposalIndex: 0,
    submissionId: "00000000-0000-4000-8000-000000000004",
    correction: "USD 5.00",
  };

  it("returns a typed review response for an exact historical version", async () => {
    serve(response(JSON.stringify(ready)));
    const result = await vaultJson(
      "review",
      request,
      reviewRequestSchema,
      reviewResponseSchema,
    );
    if (!hasValidReviewState(result) || result.status !== "ready")
      throw new Error("Expected a ready review");
    expect(matchesReviewResponse(result, request, identity)).toBe(true);
    expect(result.pageText.length).toBe(ready.pageText.length);
    expect(result).toEqual(ready);
  });

  it.each([
    { proposalCount: 1 },
    { status: "queued" },
    { envelope: "unexpected" },
  ])(
    "rejects an inconsistent or non-strict review response (%j)",
    async (change) => {
      serve(response(JSON.stringify({ ...ready, ...change })));
      await expect(
        vaultJson("review", request, reviewRequestSchema, reviewResponseSchema),
      ).rejects.toMatchObject({ code: "invalid_response" });
    },
  );

  it.each([
    { correction: undefined },
    { action: "dismiss" },
    { actorId: userId },
  ])(
    "rejects an inconsistent or non-strict decision request (%j)",
    async (change) => {
      await expect(
        vaultJson(
          "decide",
          { ...correction, ...change },
          decideRequestSchema,
          decideResponseSchema,
        ),
      ).rejects.toMatchObject({ code: "invalid_request" });
      expect(httpVault).not.toHaveBeenCalled();
    },
  );

  it("returns a typed decision acknowledgement bound to the verified session and submission", async () => {
    const input = decideRequestSchema.parse(correction);
    const ack = {
      ...version,
      companyId,
      actorId: userId,
      action: input.action,
      proposalIndex: input.proposalIndex,
      submissionId: input.submissionId,
      decisionId: "00000000-0000-4000-8000-000000000005",
    };
    serve(response(JSON.stringify(ack)));
    const result = await vaultJson(
      "decide",
      input,
      decideRequestSchema,
      decideResponseSchema,
    );
    expect(result).toEqual(ack);
    expect(matchesDecideResponse(result, input, identity)).toBe(true);
  });
});

describe("session denials", () => {
  it.each([
    [
      "missing session client",
      () => vi.mocked(createSessionClient).mockResolvedValue(null),
    ],
    [
      "unverified session user",
      () =>
        getUser.mockResolvedValueOnce({
          data: { user: null },
          error: new Error("private auth diagnostic"),
        }),
    ],
    [
      "missing token",
      () =>
        getSession.mockResolvedValue({ data: { session: null }, error: null }),
    ],
    [
      "expired token",
      () =>
        setCredential(
          { sub: userId, exp: 1 },
          Math.floor(Date.now() / 1000) + 60,
        ),
    ],
    ["missing JWT expiry", () => setCredential({ sub: userId }, 1)],
    [
      "invalid JWT expiry",
      () => setCredential({ sub: userId, exp: "future" }, 1),
    ],
    [
      "invalid token",
      () =>
        getUser
          .mockResolvedValueOnce({
            data: { user: { id: userId } },
            error: null,
          })
          .mockResolvedValueOnce({
            data: { user: null },
            error: new Error("private auth diagnostic"),
          }),
    ],
    [
      "token for another user",
      () =>
        getUser
          .mockResolvedValueOnce({
            data: { user: { id: userId } },
            error: null,
          })
          .mockResolvedValueOnce({
            data: { user: { id: anotherId } },
            error: null,
          }),
    ],
  ])("denies a %s before any company lookup", async (_label, setup) => {
    setup();
    await expect(search()).rejects.toMatchObject({
      code: "unauthenticated",
      message: "Sign in to access the vault.",
    });
    expect(rpc).not.toHaveBeenCalled();
    expect(httpVault).not.toHaveBeenCalled();
  });

  it("uses the verified JWT expiry even when the cookie expiry disagrees", async () => {
    const expiry = Math.floor(Date.now() / 1000) + 60;
    setCredential({ sub: userId, exp: expiry }, 1);
    serve(response(JSON.stringify(fixture)));
    await expect(search()).resolves.toEqual(fixture);
    expect(getUser).toHaveBeenLastCalledWith(token);
  });

  it("prevents forwarding when the verified JWT expires during membership lookup", async () => {
    vi.useFakeTimers();
    const now = Math.floor(Date.now() / 1000) * 1000;
    vi.setSystemTime(now);
    const expiry = now / 1000 + 1;
    setCredential({ sub: userId, exp: expiry }, expiry + 60);
    maybeSingle.mockImplementation(() =>
      Object.assign(
        new Promise((resolve) => {
          setTimeout(
            () => resolve({ data: membership(companyId), error: null }),
            1000,
          );
        }),
        { setHeader: membershipHeader },
      ),
    );

    const denied = expect(search()).rejects.toMatchObject({
      code: "unauthenticated",
    });
    await vi.advanceTimersByTimeAsync(1000);
    await denied;
    expect(membershipHeader).toHaveBeenCalledExactlyOnceWith(
      "Authorization",
      `Bearer ${token}`,
    );
    expect(httpVault).not.toHaveBeenCalled();
  });

  it("prevents forwarding when the verified JWT expires during serialization", async () => {
    vi.useFakeTimers();
    const now = Math.floor(Date.now() / 1000) * 1000;
    vi.setSystemTime(now);
    const expiry = now / 1000 + 1;
    setCredential({ sub: userId, exp: expiry }, expiry + 60);

    const serialize = vi.fn(() => {
      vi.setSystemTime(expiry * 1000);
      return payload.query;
    });
    const input = z.strictObject({
      query: z.string().transform(() => ({ toJSON: serialize })),
    });

    await expect(
      vaultJson("search", payload, input, responseSchema),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    expect(membershipHeader).toHaveBeenCalledBefore(serialize);
    expect(httpVault).not.toHaveBeenCalled();
  });

  it("denies a verified user without a default company", async () => {
    rpc.mockReturnValue(
      Object.assign(Promise.resolve({ data: null, error: null }), {
        setHeader: companyHeader,
      }),
    );
    await expect(search()).rejects.toMatchObject({ code: "forbidden" });
    expect(from).not.toHaveBeenCalled();
    expect(httpVault).not.toHaveBeenCalled();
  });

  it.each([null, membership(anotherId)])(
    "denies absent or mismatched membership (%j)",
    async (data) => {
      maybeSingle.mockReturnValue(
        Object.assign(Promise.resolve({ data, error: null }), {
          setHeader: membershipHeader,
        }),
      );
      await expect(search()).rejects.toMatchObject({ code: "forbidden" });
      expect(httpVault).not.toHaveBeenCalled();
    },
  );
});

it.each([
  undefined,
  "",
  "http://localhost:54826",
  "http://[::1]",
  "http://127.1",
  "http://2130706433",
  "http://0x7f000001",
  "http://vault.internal",
  "https://user:password@vault.internal",
  "https://@vault.internal",
  "https://vault.internal/private",
  "https://vault.internal/.",
  "https://vault.internal?",
  "https://vault.internal/#",
  "https://vault.internal\\",
  "https://vault.internal:99999",
  " https://vault.internal",
])(
  "prevents forwarding to an invalid or disabled origin (%s)",
  async (origin) => {
    vi.stubEnv("VAULT_WORKER_ORIGIN", origin);
    await expect(search()).rejects.toMatchObject({
      code: "unavailable",
      message: "The vault is unavailable.",
    });
    expect(getUser).not.toHaveBeenCalled();
    expect(httpVault).not.toHaveBeenCalled();
    expect(httpsVault).not.toHaveBeenCalled();
  },
);

it.each([
  { query: 5 },
  { query: "fixture", companyId, userId, endpoint: "https://fixture.invalid" },
  { query: "fixture", filters: { tag: "draft", extra: true } },
])(
  "rejects invalid action input before loading the session (%j)",
  async (input) => {
    await expect(search(input)).rejects.toMatchObject({
      code: "invalid_request",
    });
    expect(getUser).not.toHaveBeenCalled();
    expect(httpVault).not.toHaveBeenCalled();
  },
);

it("enforces the operation allowlist and measures the encoded request in bytes", async () => {
  await expect(
    // @ts-expect-error The runtime allowlist must also reject a call from untyped code.
    vaultJson("invalid", payload, payloadSchema, responseSchema),
  ).rejects.toMatchObject({ code: "invalid_request" });
  await expect(search({ query: "é".repeat(6 * mib) })).rejects.toMatchObject({
    code: "too_large",
  });
  expect(httpVault).not.toHaveBeenCalled();
});

it.each([
  [400, "invalid_request"],
  [401, "unauthenticated"],
  [403, "forbidden"],
  [404, "not_found"],
  [405, "unsupported_operation"],
  [409, "conflict"],
  [413, "too_large"],
  [415, "unsupported_format"],
  [503, "unavailable"],
  [500, "unavailable"],
  [201, "invalid_response"],
  [307, "invalid_response"],
])("maps status %d to %s without reading the body", async (status, code) => {
  const rawResponse = response(
    "private worker detail",
    { location: "https://fixture.invalid" },
    status,
  );
  const read = vi.spyOn(rawResponse, Symbol.asyncIterator);
  serve(rawResponse);
  await expect(search()).rejects.toMatchObject({ code });
  expect(read).not.toHaveBeenCalled();
  expect(rawResponse.socket.destroyed).toBe(true);
  expect(httpVault).toHaveBeenCalledOnce();
  expect(httpsVault).not.toHaveBeenCalled();
});

it("closes the socket if the worker attempts a protocol upgrade", async () => {
  const socket = new Socket();
  httpVault.mockImplementationOnce(() => {
    const outgoing = new EventEmitter();
    const end = () => outgoing.emit("upgrade", response(null, {}, 101), socket);
    return Object.assign(outgoing, { end }) as unknown as ClientRequest;
  });
  await expect(search()).rejects.toMatchObject({ code: "invalid_response" });
  expect(socket.destroyed).toBe(true);
});

it.each([
  ["JSON-only", response("[]")],
  ["malformed JSON", response("{private details")],
  ["unexpected shape", response(JSON.stringify({ matches: "bad" }))],
  [
    "unexpected fields",
    response(JSON.stringify({ ...fixture, private: "diagnostic" })),
  ],
  [
    "wrong media type",
    response(JSON.stringify(fixture), {
      "content-type": "application/octet-stream",
    }),
  ],
  [
    "compression",
    response(JSON.stringify(fixture), { "content-encoding": "gzip" }),
  ],
  [
    "cacheable response",
    response(JSON.stringify(fixture), {
      "cache-control": "public, max-age=600",
    }),
  ],
  [
    "no-store inside an extension value",
    response(JSON.stringify(fixture), {
      "cache-control": 'public, extension="a,no-store,b"',
    }),
  ],
  ["invalid UTF-8", response(Buffer.from([0xff, 0xff]))],
  [
    "misreported length",
    response(JSON.stringify(fixture), { "content-length": "1" }),
  ],
])("rejects %s with a fixed response error", async (_label, rawResponse) => {
  serve(rawResponse);
  await expect(search()).rejects.toMatchObject({
    code: "invalid_response",
    message: "The vault returned an invalid response.",
  });
});

it("rejects a structured response to a binary download", async () => {
  serve(response(JSON.stringify(fixture)));
  await expect(vaultDownload({}, z.strictObject({}))).rejects.toMatchObject({
    code: "invalid_response",
  });
});

it("rejects an oversized declared length before reading", async () => {
  const large = response(null, { "content-length": String(12 * mib + 1) });
  const read = vi.spyOn(large, Symbol.asyncIterator);
  serve(large);
  await expect(search()).rejects.toMatchObject({ code: "too_large" });
  expect(read).not.toHaveBeenCalled();
  expect(large.socket.destroyed).toBe(true);
});

it("accepts plain chunked downloads and rejects gzip transfer coding", async () => {
  const { request } =
    await vi.importActual<typeof import("node:http")>("node:http");
  const bytes = Buffer.from("fictional download");
  let compressed = false;
  const server = createServer((_request, response) => {
    response.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Cache-Control": "no-store",
      "Transfer-Encoding": compressed ? "gzip, chunked" : "chunked",
    });
    response.end(compressed ? gzipSync(bytes) : bytes);
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected a TCP address for the synthetic vault fixture");
    }
    vi.stubEnv("VAULT_WORKER_ORIGIN", `http://127.0.0.1:${address.port}`);
    const input = z.strictObject({});
    httpVault.mockImplementationOnce(request);
    await expect(vaultDownload({}, input)).resolves.toEqual(
      new Uint8Array(bytes),
    );

    compressed = true;
    httpVault.mockImplementationOnce(request);
    await expect(vaultDownload({}, input)).rejects.toMatchObject({
      code: "invalid_response",
    });
  } finally {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  }
});

it.each([
  ["application/json", 12],
  ["application/octet-stream", 8],
])("closes the socket on an oversized %s stream", async (kind, maxMib) => {
  const { request } =
    await vi.importActual<typeof import("node:http")>("node:http");
  httpVault.mockImplementationOnce(request);
  let finished: Promise<boolean> | undefined;
  const server = createServer((_request, response) => {
    finished = once(response, "close").then(() => response.writableFinished);
    response.writeHead(200, {
      "Content-Type": kind,
      "Cache-Control": "no-store",
    });
    response.write(Buffer.alloc(maxMib * mib + 1));
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected a TCP address for the synthetic vault fixture");
    }
    vi.stubEnv("VAULT_WORKER_ORIGIN", `http://127.0.0.1:${address.port}`);
    const pending =
      kind === "application/json"
        ? search()
        : vaultDownload({}, z.strictObject({}));
    await expect(pending).rejects.toMatchObject({ code: "too_large" });
    await expect(finished).resolves.toBe(false);
    expect(frameworkFetch).not.toHaveBeenCalled();
  } finally {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  }
});

it("aborts the request and closes a stalled response body at 30 seconds", async () => {
  vi.useFakeTimers();
  const stalled = response(null);
  serve(stalled);
  const result = expect(search()).rejects.toMatchObject({
    code: "timeout",
    message: "The vault request timed out.",
  });
  await vi.advanceTimersByTimeAsync(29_999);
  expect(httpVault.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
  expect(stalled.socket.destroyed).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await result;
  expect(httpVault.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(stalled.socket.destroyed).toBe(true);
});

it("masks network and auth exceptions", async () => {
  httpVault.mockImplementationOnce(() => {
    throw new Error("private network detail");
  });
  await expect(search()).rejects.toMatchObject({
    code: "unavailable",
    message: "The vault is unavailable.",
  });
  getUser.mockRejectedValueOnce(new Error("private auth detail"));
  await expect(search()).rejects.toMatchObject({
    code: "unavailable",
    message: "The vault is unavailable.",
  });
});
