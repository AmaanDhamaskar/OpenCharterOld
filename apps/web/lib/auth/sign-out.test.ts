import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { cookies, headers, readStartup } = vi.hoisted(() => ({
  cookies: vi.fn(),
  headers: vi.fn(),
  readStartup: vi.fn(),
}));

vi.mock(
  "../../../../packages/core/src/verified-supabase-request.ts",
  () =>
    import("../../../../packages/core/src/verified-supabase-request.fixture.ts"),
);

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies, headers }));
vi.mock("next/navigation", () => ({
  redirect(path: string) {
    throw new Error("redirect to " + path);
  },
}));
vi.mock("../../../../packages/core/src/agent-startup-env.ts", () => ({
  readAgentStartupEnvironment: readStartup,
}));

const origin = "http://127.0.0.1:54321";
const appUrl = "http://127.0.0.1:3000";
const signOutPath = "/api/auth/sign-out";
const marker = "x-opencharter-agent-workspace-entry";
const storageKey = "sb-127-auth-token";
const refreshPath = "/auth/v1/token?grant_type=refresh_token";
const logoutPath = "/auth/v1/logout?scope=local";
const invitation = "opencharter-invitation";
const user = {
  id: "00000000-0000-4000-8000-000000000001",
  is_anonymous: false,
};

const jar = new Map<string, string>();
const setCookie = vi.fn(
  (name: string, value: string, options: { maxAge: number }) => {
    if (options.maxAge === 0) jar.delete(name);
    else jar.set(name, value);
  },
);
const cookieStore = {
  getAll: () => Array.from(jar, ([name, value]) => ({ name, value })),
  set: setCookie,
  delete: (name: string) => jar.delete(name),
};

type Gateway = (input: string | URL, init: RequestInit) => Promise<Response>;
const gateway = vi.fn<Gateway>();
let currentSession: ReturnType<typeof fixtureSession>;

function fixtureSession(expired = false, rotated = false) {
  const expiresAt = Math.floor(Date.now() / 1_000) + (expired ? -60 : 3_600);
  const header = Buffer.from(JSON.stringify({ alg: "HS256" })).toString(
    "base64url",
  );
  const claims = Buffer.from(
    JSON.stringify({ exp: expiresAt, sub: user.id, role: "authenticated" }),
  ).toString("base64url");
  return {
    access_token: [header, claims, rotated ? "rotated" : "fixture"].join("."),
    refresh_token: rotated ? "rotated-refresh" : "fixture-refresh",
    expires_at: expiresAt,
    expires_in: 3_600,
    token_type: "bearer",
    user,
  };
}

function useSession(session = fixtureSession()) {
  currentSession = session;
  const value =
    "base64-" + Buffer.from(JSON.stringify(session)).toString("base64url");
  jar.set(storageKey + ".0", value.slice(0, 80));
  jar.set(storageKey + ".1", value.slice(80));
  jar.set(storageKey + "-flow-example01-code-verifier", "fixture");
  jar.set(storageKey + "-flows-code-verifier", "fixture");
}

function signOutRequest(
  page: string | null = "/inbox",
  overrides: Record<string, string> = {},
) {
  return new NextRequest(new URL(signOutPath, appUrl), {
    method: "POST",
    headers: {
      Origin: appUrl,
      Host: new URL(appUrl).host,
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Dest": "document",
      ...(page && { Referer: new URL(page, appUrl).href }),
      ...overrides,
    },
    body: "workspace=shared",
  });
}

async function postSignOut(request = signOutRequest()) {
  const { POST } = await import("../../app/api/auth/sign-out/route.ts");
  return POST(request);
}

function expectCookieExpiry(remaining = ["other-cookie"], count = 4) {
  expect([...jar.keys()]).toEqual(remaining);
  expect(setCookie).toHaveBeenCalledTimes(count);
  for (const [, value, options] of setCookie.mock.calls) {
    expect(value).toBe("");
    expect(options).toMatchObject({ path: "/", maxAge: 0, httpOnly: true });
  }
}

async function submitSignOut(request = signOutRequest()) {
  const response = await postSignOut(request);
  expect(response.status).toBe(303);
  expect(response.headers.get("Location")).toBe(appUrl + "/sign-in");
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expectCookieExpiry();
}

function requests() {
  return gateway.mock.calls.map(([input, init]) => {
    const url = new URL(input);
    const headers = new Headers(init.headers);
    expect(url.origin).toBe(origin);
    expect(headers.get("apikey")).toBe("fixture-key");
    expect(init).toMatchObject({
      method: "POST",
      signal: expect.any(AbortSignal),
    });
    const verified = headers.get("accept-encoding") === "identity";
    if (verified) {
      expect(headers.get("cache-control")).toBe("no-store, no-cache");
    } else {
      expect(init).toMatchObject({ cache: "no-store", redirect: "error" });
    }
    return {
      path: url.pathname + url.search,
      verified,
      authorization: headers.get("authorization"),
      body: init.body,
    };
  });
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("APP_URL", appUrl);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", origin);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "fixture-key");
  vi.stubEnv("VAULT_WORKER_ORIGIN", "http://127.0.0.1:4000");
  vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", undefined);
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", undefined);
  vi.stubEnv("NODE_DEBUG", undefined);
  readStartup.mockReset().mockImplementation(() => Buffer.alloc(0));
  gateway
    .mockReset()
    .mockImplementation(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", gateway);
  cookies.mockReset().mockResolvedValue(cookieStore);
  headers.mockReset().mockResolvedValue(new Headers());
  setCookie.mockClear();
  jar.clear();
  jar.set("other-cookie", "retain");
  jar.set(invitation, "fixture-invitation");
  useSession();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each([
  "/inbox",
  "/agent-history",
  "/equity/findings",
  "/equity/findings/fixture",
  "/compliance/obligations/fixture?mode=propose",
  "/equity/simulator/question",
])("uses verified logout from %s", async (path) => {
  await submitSignOut(signOutRequest(path, { [marker]: "shared" }));
  expect(requests()).toEqual([
    {
      path: logoutPath,
      verified: true,
      authorization: "Bearer " + currentSession.access_token,
      body: "{}",
    },
  ]);
});

it("keeps verified Auth for ordinary-looking referrers", async () => {
  await submitSignOut(signOutRequest("/equity"));
  expect(requests()).toEqual([
    {
      path: logoutPath,
      verified: true,
      authorization: "Bearer " + currentSession.access_token,
      body: "{}",
    },
  ]);
});

it("verifies refresh and logout for an expired session", async () => {
  useSession(fixtureSession(true));
  const rotated = fixtureSession(false, true);
  gateway.mockResolvedValueOnce(Response.json(rotated));
  await submitSignOut();
  expect(requests()).toEqual([
    expect.objectContaining({
      path: refreshPath,
      verified: true,
      body: JSON.stringify({ refresh_token: "fixture-refresh" }),
    }),
    {
      path: logoutPath,
      verified: true,
      authorization: "Bearer " + rotated.access_token,
      body: "{}",
    },
  ]);
});

it("clears cookies when protected page preflight refuses Auth", async () => {
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
  const { config, proxy } = await import("../../proxy.ts");

  const signOutRunsThroughProxy = unstable_doesMiddlewareMatch({
    config,
    url: signOutPath,
  });
  expect(signOutRunsThroughProxy).toBe(false);
  expect(unstable_doesMiddlewareMatch({ config, url: "/inbox" })).toBe(true);
  const protectedPost = new NextRequest(new URL("/inbox", appUrl), {
    method: "POST",
    headers: { [marker]: "shared" },
  });
  expect((await proxy(protectedPost)).status).toBe(503);

  await submitSignOut(signOutRequest("/inbox", { [marker]: "shared" }));
  expect(gateway).not.toHaveBeenCalled();
});

it.each([
  [null, {}],
  ["/unrecognized", {}],
  ["/equity", {}],
  ["/compliance/obligations/fixture", {}],
  ["https://elsewhere.example/equity/simulator/question", {}],
  ["/equity/simulator/question", { "Sec-Fetch-Mode": "cors" }],
  ["/equity/simulator/question", { "Sec-Fetch-Dest": "empty" }],
] as const)(
  "keeps the Agent guard with misleading page metadata %#",
  async (page, metadata) => {
    vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", "1");
    readStartup.mockReturnValue(undefined);
    const request = signOutRequest(page, { ...metadata, [marker]: "shared" });
    await submitSignOut(request);
    expect(gateway).not.toHaveBeenCalled();
  },
);

const foreignRequests: Record<string, string>[] = [
  { Origin: "https://elsewhere.example" },
  { Origin: "null" },
  { Origin: "" },
  { Host: "elsewhere.example", "X-Forwarded-Host": new URL(appUrl).host },
  { "Sec-Fetch-Site": "same-site" },
];

it.each(foreignRequests)("rejects foreign POST %#", async (headers) => {
  const names = [...jar.keys()];
  const response = await postSignOut(signOutRequest("/inbox", headers));
  expect(response.status).toBe(403);
  expect(response.headers.get("Location")).toBeNull();
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect([...jar.keys()]).toEqual(names);
  expect(cookies).not.toHaveBeenCalled();
  expect(gateway).not.toHaveBeenCalled();
});

it.each([
  ["NODE_TLS_REJECT_UNAUTHORIZED", "0"],
  ["NODE_DEBUG", "http"],
])("clears cookies if %s changes in refresh", async (setting, value) => {
  useSession(fixtureSession(true));
  gateway.mockImplementationOnce(async () => {
    await Promise.resolve();
    vi.stubEnv(setting, value);
    return Response.json(fixtureSession(false, true));
  });
  await submitSignOut();
  expect(requests()).toEqual([
    expect.objectContaining({ path: refreshPath, verified: true }),
  ]);
});

it("checks the deadline before the cookie-store timer fires", async () => {
  let time = 0;
  vi.spyOn(performance, "now").mockImplementation(() => time);
  cookies.mockImplementationOnce(async () => {
    await Promise.resolve();
    time = 10_001;
    return cookieStore;
  });
  await submitSignOut();
  expect(gateway).not.toHaveBeenCalled();
});

it("clears cookies when the refresh exceeds the deadline", async () => {
  useSession(fixtureSession(true));
  const timeout = new AbortController();
  vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
  let completeRefresh = () => {};
  gateway.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        completeRefresh = () =>
          resolve(Response.json(fixtureSession(false, true)));
        timeout.abort();
      }),
  );
  await submitSignOut();
  completeRefresh();
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect([...jar.keys()]).toEqual(["other-cookie"]);
  expect(requests()).toEqual([
    expect.objectContaining({ path: refreshPath, verified: true }),
  ]);
});

it("signs out the offline question without procfs", async () => {
  readStartup.mockReturnValue(undefined);
  vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", "1");
  await submitSignOut(signOutRequest("/equity/simulator/question"));
  expect(requests()).toEqual([
    expect.objectContaining({ path: logoutPath, verified: true, body: "{}" }),
  ]);
});

it.each(["/inbox", null, "/equity/simulator/question"])(
  "keeps strict diagnostics without procfs for %s",
  async (page) => {
    readStartup.mockReturnValue(undefined);
    await submitSignOut(signOutRequest(page, { [marker]: "offline-question" }));
    expect(gateway).not.toHaveBeenCalled();
  },
);

it.each([
  ["NODE_TLS_REJECT_UNAUTHORIZED", "0"],
  ["NODE_DEBUG", "tls"],
])("refuses standalone dispatch with unsafe %s", async (setting, value) => {
  readStartup.mockReturnValue(undefined);
  vi.stubEnv("VAULT_WORKER_ORIGIN", undefined);
  vi.stubEnv(setting, value);
  await submitSignOut(signOutRequest("/equity/simulator/question"));
  expect(gateway).not.toHaveBeenCalled();
});

it("rechecks the offline mode after refresh", async () => {
  vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", "1");
  useSession(fixtureSession(true));
  gateway.mockImplementationOnce(async () => {
    vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", undefined);
    return Response.json(fixtureSession(false, true));
  });
  await submitSignOut(signOutRequest("/equity/simulator/question"));
  expect(requests()).toEqual([
    expect.objectContaining({ path: refreshPath, verified: true }),
  ]);
});

it("clears the local session when Auth rejects remote revocation", async () => {
  gateway.mockResolvedValueOnce(
    Response.json({ message: "unavailable" }, { status: 503 }),
  );
  await submitSignOut();
  expect(requests()).toEqual([
    expect.objectContaining({ path: logoutPath, verified: true }),
  ]);
});

it("clears local cookies with no Supabase configuration", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", undefined);
  await submitSignOut();
  expect(gateway).not.toHaveBeenCalled();
});

it("expires the literal IPv6 storage key and its SDK suffixes", async () => {
  const ipv6Key = "sb-[::1]-auth-token";
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://[::1]:54321");
  const remaining = [...jar.keys()].filter((name) => name !== invitation);
  for (const name of [
    ipv6Key + "-other.0",
    ipv6Key + "-flow-short-code-verifier",
    ipv6Key + ".2-extra",
    ipv6Key + "extra",
    "sb-[::2]-auth-token.0",
  ]) {
    jar.set(name, "retain");
    remaining.push(name);
  }
  const suffixes = [
    "",
    ".0",
    ".1",
    "-user.2",
    "-code-verifier",
    "-flows-code-verifier",
    "-flow-example01-code-verifier.0",
  ];
  for (const suffix of suffixes) jar.set(ipv6Key + suffix, "fixture");

  const response = await postSignOut();
  expect(response.status).toBe(303);
  expect(response.headers.get("Location")).toBe(appUrl + "/sign-in");
  expectCookieExpiry(remaining, suffixes.length);
  expect(gateway).not.toHaveBeenCalled();
});

it("revokes an ordinary workspace session on localhost", async () => {
  const { signOut } = await import("../../app/sign-in/actions.ts");
  const { proxy } = await import("../../proxy.ts");
  const localhostOrigin = "http://localhost:54321";
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", localhostOrigin);
  for (const [name, value] of [...jar]) {
    if (!name.startsWith(storageKey)) continue;
    jar.delete(name);
    jar.set(name.replace(storageKey, "sb-localhost-auth-token"), value);
  }
  const workspacePost = new NextRequest(new URL("/record", appUrl), {
    method: "POST",
    headers: { [marker]: "1" },
  });
  await proxy(workspacePost);
  headers.mockResolvedValue(workspacePost.headers);

  await expect(signOut()).rejects.toThrow("redirect to /sign-in");
  expectCookieExpiry();
  expect(gateway).toHaveBeenCalledTimes(1);
  const [input, init] = gateway.mock.calls[0];
  expect(String(input)).toBe(localhostOrigin + logoutPath);
  expect(init.method).toBe("POST");
  expect(init.body).toBeUndefined();
  expect(
    new Headers(init.headers).get("authorization") ===
      "Bearer " + currentSession.access_token,
  ).toBe(true);
});

it("keeps ordinary sign-out for users without a workspace", async () => {
  const { signOut } = await import("../../app/sign-in/actions.ts");
  vi.stubEnv("NODE_DEBUG", "http");
  headers.mockResolvedValue(new Headers({ [marker]: "shared" }));
  await expect(signOut()).rejects.toThrow("redirect to /sign-in");
  expectCookieExpiry();
  expect(requests()).toEqual([
    expect.objectContaining({
      path: logoutPath,
      verified: false,
      body: undefined,
    }),
  ]);
});
