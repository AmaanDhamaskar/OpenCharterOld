import { Buffer } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemberBearerVerifier } from "./member-bearer.ts";

const userId = "10000000-0000-4000-8000-000000000001";
const sessionId = "10000000-0000-4000-8000-000000000002";
const otherId = "10000000-0000-4000-8000-000000000003";
const now = 1_900_000_000_000;
const issuer = "https://auth.fixture.invalid/auth/v1";
const profile = {
  authOrigin: "https://auth.fixture.invalid",
  authIssuer: issuer,
  publicApiKey: "sb_publishable_synthetic_fixture",
};
const user = {
  id: userId,
  aud: "authenticated",
  role: "authenticated",
  is_anonymous: false,
  user_metadata: { private: "synthetic-private-profile" },
};
const claims = {
  iss: issuer,
  aud: "authenticated",
  role: "authenticated",
  sub: userId,
  session_id: sessionId,
  is_anonymous: false,
  iat: now / 1_000 - 1,
  exp: now / 1_000 + 1,
};
const encode = (value: string) => Buffer.from(value).toString("base64url");
function credential(
  payload = JSON.stringify(claims),
  header = '{"alg":"ES256","typ":"JWT"}',
) {
  return [encode(header), encode(payload), encode("synthetic-signature")].join(
    ".",
  );
}
function legacyKey(payload: string, header = '{"alg":"HS256","typ":"JWT"}') {
  const placeholderSignature = Buffer.alloc(32).toString("base64url");
  return [encode(header), encode(payload), placeholderSignature].join(".");
}
function input(bearer = credential()) {
  return { bearer, brokerSession: { userId, sessionId } };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function fixture(config: unknown = profile) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  fetch.mockImplementation(async () => Response.json(user));
  const createFetch = vi.fn(() => fetch);
  const verify = createMemberBearerVerifier(config, createFetch);
  return { verify, fetch, createFetch };
}

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(now);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("private signing member bearer", () => {
  it("returns frozen SQL inputs for the exact bearer", async () => {
    const { verify, fetch, createFetch } = fixture();
    const request = input(
      credential(
        JSON.stringify({
          ...claims,
          nbf: now / 1_000,
          aud: ["authenticated"],
        }),
      ),
    );

    const projection = await verify(request);
    expect(projection).toEqual({
      userId,
      sessionId,
      tokenExpiresAtMs: now + 1_000,
      tokenNotBeforeMs: now,
    });
    expect(Object.isFrozen(projection)).toBe(true);
    expect(createFetch).toHaveBeenCalledExactlyOnceWith(profile.authOrigin);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(issuer + "/user", {
      method: "GET",
      headers: {
        accept: "application/json",
        apikey: profile.publicApiKey,
        authorization: "Bearer " + request.bearer,
      },
      cache: "no-store",
      redirect: "error",
      signal: expect.any(AbortSignal),
    });
    const optionalClaims = credential(
      JSON.stringify({ ...claims, is_anonymous: undefined }),
    );
    expect((await verify(input(optionalClaims)))?.tokenNotBeforeMs).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("accepts a legacy anon API key for the fixed lookup", async () => {
    const publicApiKey = legacyKey(
      JSON.stringify({ iss: "supabase", role: "anon", exp: claims.exp }),
    );
    const { verify, fetch, createFetch } = fixture({
      ...profile,
      publicApiKey,
    });
    const request = input();

    expect(await verify(request)).toEqual({
      userId,
      sessionId,
      tokenExpiresAtMs: now + 1_000,
      tokenNotBeforeMs: null,
    });
    expect(createFetch).toHaveBeenCalledExactlyOnceWith(profile.authOrigin);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      issuer + "/user",
      expect.objectContaining({
        headers: expect.objectContaining({
          apikey: publicApiKey,
          authorization: "Bearer " + request.bearer,
        }),
      }),
    );
  });

  it.each([
    ["legacy service_role", legacyKey('{"role":"service_role"}')],
    ["legacy authenticated", legacyKey('{"role":"authenticated"}')],
    ["missing role", legacyKey("{}")],
    ["non-string role", legacyKey('{"role":["anon"]}')],
    ["duplicate role", legacyKey('{"role":"service_role","role":"anon"}')],
    [
      "escaped duplicate role",
      legacyKey('{"role":"service_role","r\\u006fle":"anon"}'),
    ],
    ["case-ambiguous role", legacyKey('{"Role":"service_role","role":"anon"}')],
    ["malformed claims", legacyKey("{")],
    [
      "unsupported legacy algorithm",
      legacyKey('{"role":"anon"}', '{"alg":"none"}'),
    ],
    ["short legacy signature", legacyKey('{"role":"anon"}').slice(0, -1)],
    ["noncanonical encoding", legacyKey('{"role":"anon"}') + "="],
    ["unclassified opaque key", "synthetic-opaque-key"],
    ["missing publishable suffix", "sb_publishable_"],
    ["invalid publishable suffix", "sb_publishable_fixture.key"],
    ["trailing newline", "sb_publishable_fixture\n"],
    ["oversized key", "sb_publishable_" + "x".repeat(4_096)],
  ])("denies %s before creating the transport", async (_name, publicApiKey) => {
    const { verify, createFetch, fetch } = fixture({
      ...profile,
      publicApiKey,
    });
    expect(await verify(input())).toBeNull();
    expect(createFetch).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["issuer", { iss: "https://unconfigured.fixture.invalid/auth/v1" }],
    ["issuer suffix", { iss: issuer + "/" }],
    ["audience", { aud: ["authenticated", "other"] }],
    ["wrong audience", { aud: "anon" }],
    ["role", { role: "service_role" }],
    ["subject", { sub: otherId }],
    ["session", { session_id: otherId }],
    [
      "empty session UUID",
      { session_id: "00000000-0000-0000-0000-000000000000" },
    ],
    ["noncanonical UUID", { sub: "{10000000-0000-4000-8000-000000000001}" }],
    ["anonymous token", { is_anonymous: true }],
    ["malformed anonymous token", { is_anonymous: "false" }],
    ["expired at equality", { exp: now / 1_000 }],
    ["future nbf", { nbf: now / 1_000 + 1 }],
    ["future iat", { iat: now / 1_000 + 1 }],
    ["millisecond expiry", { exp: now + 1_000 }],
    ["negative numeric date", { nbf: -1 }],
    ["fractional expiry", { exp: now / 1_000 + 1.5 }],
    ["quoted expiry", { exp: String(claims.exp) }],
  ])("denies %s after one configured lookup", async (_name, replacements) => {
    const { verify, fetch } = fixture();
    const bearer = credential(JSON.stringify({ ...claims, ...replacements }));
    expect(await verify(input(bearer))).toBeNull();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([issuer + "/user"]);
  });

  it.each([
    '"session_id":"10000000-0000-4000-8000-000000000002",',
    '"sessi\\u006fn_id":"10000000-0000-4000-8000-000000000002",',
    '"SeSsIoN_Id":"10000000-0000-4000-8000-000000000002",',
    '"iſs":"https://other.fixture.invalid",',
    '"app_metadata":{"nested":{"x":1,"x":2}},',
    '"metadata":"\\ud800",',
    '"metadata":' + "[".repeat(32) + "null" + "]".repeat(32) + ",",
  ])("denies ambiguous or excessive JSON", async (prefix) => {
    const { verify, fetch } = fixture();
    const payload = "{" + prefix + JSON.stringify(claims).slice(1);
    expect(await verify(input(credential(payload)))).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("denies malformed NumericDates and JWT headers", async () => {
    const { verify, fetch } = fixture();
    const raw = JSON.stringify(claims);
    const invalidTimes = [claims.exp + ".0000000001", "1900000001e0", "1e400"];
    for (const encodedTime of invalidTimes) {
      const payload = raw.replace(String(claims.exp), encodedTime);
      expect(await verify(input(credential(payload)))).toBeNull();
    }
    for (const header of ['{"alg":"ES256","alg":"ES256"}', "[]", "{"]) {
      expect(await verify(input(credential(raw, header)))).toBeNull();
    }
    expect(fetch).toHaveBeenCalledTimes(6);
  });

  it("rejects noncanonical encoding before lookup", async () => {
    const { verify, fetch } = fixture();
    for (const bearer of [
      credential() + "=",
      credential() + "\n",
      "Bearer " + credential(),
      "e30.e30.Zh",
      "x".repeat(16_385),
    ]) {
      expect(await verify(input(bearer))).toBeNull();
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("binds the user and session independently", async () => {
    const { verify, fetch } = fixture();
    const wrongUser = {
      ...input(),
      brokerSession: { userId: otherId, sessionId },
    };
    expect(await verify(wrongUser)).toBeNull();
    fetch.mockResolvedValueOnce(Response.json({ ...user, id: otherId }));
    expect(await verify(input())).toBeNull();
    const wrongSession = {
      ...input(),
      brokerSession: { userId, sessionId: otherId },
    };
    expect(await verify(wrongSession)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it.each([
    { ...profile, authOrigin: "http://127.0.0.1" },
    { ...profile, authOrigin: profile.authOrigin + "/rest/v1" },
    { ...profile, authIssuer: "https://other.fixture.invalid/auth/v1" },
    { ...profile, authIssuer: issuer + "?" },
    { ...profile, publicApiKey: "" },
    { ...profile, publicApiKey: "sb_secret_synthetic_fixture" },
    null,
  ])("closes admission for an invalid profile", async (config) => {
    const { verify, createFetch, fetch } = fixture(config);
    expect(await verify(input())).toBeNull();
    expect(createFetch).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects caller-supplied profile or company", async () => {
    const { verify, fetch } = fixture();
    const request = {
      ...input(),
      authOrigin: "https://other.fixture.invalid",
      publicApiKey: "synthetic-other-key",
      role: "authenticated",
      companyId: otherId,
    };
    expect(await verify(request)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    () => Response.json({ ...user, is_anonymous: true }),
    () => Response.json({ ...user, is_anonymous: undefined }),
    () => Response.json({ ...user, is_anonymous: "false" }),
    () => Response.json({ ...user, aud: "anon" }),
    () => Response.json({ ...user, role: "service_role" }),
    () => Response.json({ user }),
    () => Response.json({ code: "session_not_found" }, { status: 403 }),
    () => Response.redirect("https://other.fixture.invalid/user"),
    () => Response.json(user, { status: 201 }),
    () => new Response(JSON.stringify(user)),
    () =>
      new Response("{", { headers: { "content-type": "application/json" } }),
    () =>
      new Response('{"id":"duplicate",' + JSON.stringify(user).slice(1), {
        headers: { "content-type": "application/json" },
      }),
    () =>
      new Response(new Uint8Array([0xff]), {
        headers: { "content-type": "application/json" },
      }),
    () => Response.json({ ...user, excess: "x".repeat(65_536) }),
  ])("denies invalid Auth replies and keeps the fixed route", async (reply) => {
    const { verify, fetch } = fixture();
    fetch.mockImplementationOnce(async () => reply());
    expect(await verify(input())).toBeNull();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([issuer + "/user"]);
  });

  it("snapshots the bearer, broker session and profile", async () => {
    const config = { ...profile };
    const { verify, fetch } = fixture(config);
    const request = input();
    const originalBearer = request.bearer;
    const pending = deferred<Response>();
    fetch.mockReturnValueOnce(pending.promise);
    const result = verify(request);
    request.bearer = credential(JSON.stringify({ ...claims, sub: otherId }));
    request.brokerSession.userId = otherId;
    request.brokerSession.sessionId = otherId;
    config.authIssuer = "https://different.fixture.invalid";
    config.authOrigin = config.authIssuer;
    config.publicApiKey = "sb_publishable_other_fixture";
    pending.resolve(Response.json(user));
    expect(await result).toMatchObject({ userId, sessionId });
    expect(fetch.mock.calls[0]?.[0]).toBe(issuer + "/user");
    expect(fetch.mock.calls[0]?.[1]?.headers).toMatchObject({
      authorization: "Bearer " + originalBearer,
      apikey: profile.publicApiKey,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("rechecks expiry after a pending Auth response", async () => {
    const { verify, fetch } = fixture();
    const pending = deferred<Response>();
    fetch.mockReturnValueOnce(pending.promise);
    const result = verify(input());
    vi.mocked(Date.now).mockReturnValue(now + 1_000);
    pending.resolve(Response.json(user));
    expect(await result).toBeNull();
  });

  it("rejects prior and in-flight cancellation", async () => {
    const { verify, fetch } = fixture();
    const abort = new AbortController();
    expect(await verify(input(), AbortSignal.abort())).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    const pending = deferred<Response>();
    fetch.mockReturnValueOnce(pending.promise);
    const result = verify(input(), abort.signal);
    abort.abort("synthetic-private-cancel-reason");
    expect(await result).toBeNull();
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    pending.resolve(Response.json(user));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("ends a stalled response body at the fixed timeout", async () => {
    vi.useFakeTimers();
    const { verify, fetch } = fixture();
    const cancel = vi.fn();
    const started = deferred<void>();
    fetch.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          pull() {
            started.resolve();
          },
          cancel,
        }),
        { headers: { "content-type": "application/json" } },
      ),
    );
    const result = verify(input());
    await started.promise;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await result).toBeNull();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps detail out of denials and diagnostics", async () => {
    const { verify, fetch } = fixture();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const request = input();
    const detail = new Error("synthetic-private " + request.bearer);
    fetch.mockRejectedValueOnce(detail);
    expect(await verify(request)).toBeNull();
    fetch.mockResolvedValueOnce(
      Response.json({ ...user, id: otherId, token: request.bearer }),
    );
    expect(await verify(request)).toBeNull();
    for (const spy of [log, warn, error]) expect(spy).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
