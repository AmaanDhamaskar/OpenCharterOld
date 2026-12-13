import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { vaultDownload, vaultJson } from "./index";

vi.mock("server-only", () => ({}));
vi.mock("../auth/supabase", () => ({ createSessionClient: vi.fn() }));
import { createSessionClient } from "../auth/supabase";

const userId = "00000000-0000-4000-8000-000000000001";
const companyId = "00000000-0000-4000-8000-000000000002";
const anotherId = "00000000-0000-4000-8000-000000000003";
const token = "synthetic.vault.test";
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
const fetchVault = vi.fn<typeof fetch>();

function search(input: unknown = payload) {
  return vaultJson("search", input, payloadSchema, responseSchema);
}

function response(
  body: BodyInit,
  headers: Record<string, string> = {},
  status = 200,
) {
  return new Response(body, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
      ...headers,
    },
    status,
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
  vi.stubGlobal("fetch", fetchVault);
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
  getSession.mockResolvedValue({
    data: {
      session: {
        access_token: token,
        expires_at: Math.floor(Date.now() / 1000) + 60,
        user: { id: anotherId },
      },
    },
    error: null,
  });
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
  fetchVault.mockResolvedValue(response(JSON.stringify(fixture)));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("checks the forwarded credential and reads the default company and current membership as that user", async () => {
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
  expect(fetchVault).toHaveBeenCalledExactlyOnceWith(
    new URL("http://127.0.0.1:54826/vault"),
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Encoding": "identity",
        "Cache-Control": "no-store",
      },
      body: JSON.stringify({ companyId, userId, operation: "search", payload }),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: expect.any(AbortSignal),
    },
  );
});

it("returns raw download bytes through the configured private HTTPS endpoint", async () => {
  vi.stubEnv("VAULT_WORKER_ORIGIN", "https://vault.internal:8443/");
  const bytes = Uint8Array.of(0, 255, 128);
  fetchVault.mockResolvedValue(
    response(bytes, {
      "Content-Type": "application/octet-stream",
      "Content-Length": "3",
    }),
  );
  const input = z.strictObject({ versionId: z.uuid() });
  await expect(vaultDownload({ versionId: anotherId }, input)).resolves.toEqual(
    bytes,
  );
  const [url, request] = fetchVault.mock.calls[0]!;
  expect(url).toEqual(new URL("https://vault.internal:8443/vault"));
  expect(request?.headers).toMatchObject({
    Accept: "application/octet-stream",
  });
  expect(JSON.parse(String(request?.body))).toEqual({
    companyId,
    userId,
    operation: "download",
    payload: { versionId: anotherId },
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
        getSession.mockResolvedValue({
          data: { session: { access_token: token, expires_at: 1 } },
          error: null,
        }),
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
    expect(fetchVault).not.toHaveBeenCalled();
  });

  it("denies a verified user without a default company", async () => {
    rpc.mockReturnValue(
      Object.assign(Promise.resolve({ data: null, error: null }), {
        setHeader: companyHeader,
      }),
    );
    await expect(search()).rejects.toMatchObject({ code: "forbidden" });
    expect(from).not.toHaveBeenCalled();
    expect(fetchVault).not.toHaveBeenCalled();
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
      expect(fetchVault).not.toHaveBeenCalled();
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
    expect(fetchVault).not.toHaveBeenCalled();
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
    expect(fetchVault).not.toHaveBeenCalled();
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
  expect(fetchVault).not.toHaveBeenCalled();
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
    { Location: "https://fixture.invalid" },
    status,
  );
  const read = vi.spyOn(rawResponse.body!, "getReader");
  fetchVault.mockResolvedValue(rawResponse);
  await expect(search()).rejects.toMatchObject({ code });
  expect(read).not.toHaveBeenCalled();
  expect(fetchVault).toHaveBeenCalledOnce();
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
      "Content-Type": "application/octet-stream",
    }),
  ],
  [
    "compression",
    response(JSON.stringify(fixture), { "Content-Encoding": "gzip" }),
  ],
  [
    "cacheable response",
    response(JSON.stringify(fixture), {
      "Cache-Control": "public, max-age=600",
    }),
  ],
  [
    "no-store inside an extension value",
    response(JSON.stringify(fixture), {
      "Cache-Control": 'public, extension="a,no-store,b"',
    }),
  ],
  ["invalid UTF-8", response(Uint8Array.of(0xff, 0xff))],
  [
    "misreported length",
    response(JSON.stringify(fixture), { "Content-Length": "1" }),
  ],
])("rejects %s with a fixed response error", async (_label, rawResponse) => {
  fetchVault.mockResolvedValue(rawResponse);
  await expect(search()).rejects.toMatchObject({
    code: "invalid_response",
    message: "The vault returned an invalid response.",
  });
});

it("rejects a structured response to a binary download", async () => {
  await expect(vaultDownload({}, z.strictObject({}))).rejects.toMatchObject({
    code: "invalid_response",
  });
});

it("rejects an oversized declared length before reading", async () => {
  const large = response("", { "Content-Length": String(12 * mib + 1) });
  const read = vi.spyOn(large.body!, "getReader");
  fetchVault.mockResolvedValue(large);
  await expect(search()).rejects.toMatchObject({ code: "too_large" });
  expect(read).not.toHaveBeenCalled();
});

it.each([
  ["application/json", 12],
  ["application/octet-stream", 8],
])("cancels an oversized %s stream", async (kind, maxMib) => {
  const cancel = vi.fn();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(maxMib * mib));
      controller.enqueue(Uint8Array.of(0));
    },
    cancel,
  });
  fetchVault.mockResolvedValue(response(stream, { "Content-Type": kind }));
  const request =
    kind === "application/json"
      ? search()
      : vaultDownload({}, z.strictObject({}));
  await expect(request).rejects.toMatchObject({ code: "too_large" });
  expect(cancel).toHaveBeenCalledOnce();
});

it("aborts the fetch and cancels a stalled response body at 30 seconds", async () => {
  vi.useFakeTimers();
  const cancel = vi.fn();
  fetchVault.mockResolvedValue(response(new ReadableStream({ cancel })));
  const result = expect(search()).rejects.toMatchObject({
    code: "timeout",
    message: "The vault request timed out.",
  });
  await vi.advanceTimersByTimeAsync(29_999);
  expect(fetchVault.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await result;
  expect(fetchVault.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(cancel).toHaveBeenCalledOnce();
});

it("masks network and auth exceptions", async () => {
  fetchVault.mockRejectedValueOnce(new Error("private network detail"));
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
