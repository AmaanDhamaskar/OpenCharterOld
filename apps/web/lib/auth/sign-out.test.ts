import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { cookies, headers, readStartup } = vi.hoisted(() => ({
  cookies: vi.fn(),
  headers: vi.fn(),
  readStartup: vi.fn(),
}));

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

function useMarker(entry: string | null) {
  headers.mockResolvedValue(new Headers(entry ? { [marker]: entry } : {}));
}

async function proxyMarker(path: string) {
  const { proxy } = await import("../../proxy.ts");
  const request = new NextRequest(new URL(path, "http://127.0.0.1:3000"), {
    method: "POST",
    headers: { [marker]: "shared" },
  });
  expect((await proxy(request)).status).toBe(200);
  return request.headers.get(marker);
}

async function submitSignOut() {
  const { signOut } = await import("../../app/sign-in/actions.ts");
  await expect(signOut()).rejects.toThrow("redirect to /sign-in");
  expect([...jar.keys()]).toEqual(["other-cookie"]);
  expect(setCookie).toHaveBeenCalledTimes(4);
  for (const [, value, options] of setCookie.mock.calls) {
    expect(value).toBe("");
    expect(options).toMatchObject({ path: "/", maxAge: 0, httpOnly: true });
  }
}

function requests() {
  return gateway.mock.calls.map(([input, init]) => {
    const url = new URL(input);
    const headers = new Headers(init.headers);
    expect(url.origin).toBe(origin);
    expect(headers.get("apikey")).toBe("fixture-key");
    expect(init).toMatchObject({
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: expect.any(AbortSignal),
    });
    return {
      path: url.pathname + url.search,
      verified: headers.get("accept-encoding") === "identity",
      authorization: headers.get("authorization"),
      body: init.body,
    };
  });
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("APP_URL", "http://127.0.0.1:3000");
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
  useMarker("1");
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
  useMarker(await proxyMarker(path));
  await submitSignOut();
  expect(requests()).toEqual([
    {
      path: logoutPath,
      verified: true,
      authorization: "Bearer " + currentSession.access_token,
      body: "{}",
    },
  ]);
});

it("keeps ordinary sign-out and its pinned SDK request", async () => {
  useMarker(await proxyMarker("/equity"));
  vi.stubEnv("NODE_DEBUG", "http");
  await submitSignOut();
  expect(requests()).toEqual([
    {
      path: logoutPath,
      verified: false,
      authorization: "Bearer " + currentSession.access_token,
      body: undefined,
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

it.each([
  ["1", "NODE_TLS_REJECT_UNAUTHORIZED", "0"],
  [null, "NODE_DEBUG", "http"],
  ["unknown", "NODE_DEBUG", "http"],
  ["offline-question", "NODE_DEBUG", "http"],
])("refuses a %s marker with unsafe %s", async (entry, setting, value) => {
  useMarker(entry);
  useSession(fixtureSession(true));
  vi.stubEnv(setting, value);
  await submitSignOut();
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
  // Offline proxy binding is covered by T152.
  useMarker("offline-question");
  await submitSignOut();
  expect(requests()).toEqual([
    expect.objectContaining({ path: logoutPath, verified: true, body: "{}" }),
  ]);
});

it.each(["1", null, "offline-question"])(
  "keeps strict diagnostics without procfs for marker %s",
  async (entry) => {
    readStartup.mockReturnValue(undefined);
    useMarker(entry);
    await submitSignOut();
    expect(gateway).not.toHaveBeenCalled();
  },
);

it.each([
  ["NODE_TLS_REJECT_UNAUTHORIZED", "0"],
  ["NODE_DEBUG", "tls"],
])("refuses standalone dispatch with unsafe %s", async (setting, value) => {
  readStartup.mockReturnValue(undefined);
  vi.stubEnv("VAULT_WORKER_ORIGIN", undefined);
  useMarker("offline-question");
  vi.stubEnv(setting, value);
  await submitSignOut();
  expect(gateway).not.toHaveBeenCalled();
});

it("rechecks the offline mode after refresh", async () => {
  vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", "1");
  useMarker("offline-question");
  useSession(fixtureSession(true));
  gateway.mockImplementationOnce(async () => {
    vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", undefined);
    return Response.json(fixtureSession(false, true));
  });
  await submitSignOut();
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
