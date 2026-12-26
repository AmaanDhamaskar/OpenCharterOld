// The Next test helpers share the server's AsyncLocalStorage runtime.
import "next/dist/server/node-environment-baseline";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  agentWorkspaceHeader,
  offlineQuestionEntry,
  sharedWorkspaceEntry,
} from "./lib/agent/workspace-entry.ts";
import { config, proxy } from "./proxy.ts";

vi.mock(
  "../../packages/core/src/verified-supabase-request.ts",
  () => import("../../packages/core/src/verified-supabase-request.fixture.ts"),
);

vi.mock("server-only", () => ({}));

const app = "http://127.0.0.1:3000";
const origin = "http://127.0.0.1:54321";
const question = "/equity/simulator/question";
const user = {
  id: "00000000-0000-4000-8000-000000000001",
  is_anonymous: false,
};
const key = "synthetic-public-key";
const authPath = "/auth/v1/user";
const refreshPath = "/auth/v1/token?grant_type=refresh_token";
const cookieName = "sb-127-auth-token";
const forwardedMarker = "x-middleware-request-" + agentWorkspaceHeader;
const forwardedCookie = "x-middleware-request-cookie";
const send = vi.fn<typeof fetch>();
let beforeReply: (path: string) => void;
let rotated: ReturnType<typeof session>;

function session(expiresIn: number, asymmetric = true) {
  const expiresAt = Math.floor(Date.now() / 1_000) + expiresIn;
  const header = asymmetric
    ? { alg: "ES256", kid: "synthetic-signing-key" }
    : { alg: "HS256" };
  const encode = (data: unknown) =>
    Buffer.from(JSON.stringify(data)).toString("base64url");
  const parts = [encode(header), encode({ exp: expiresAt }), "fixture"];
  return {
    access_token: parts.join("."),
    refresh_token:
      expiresIn > 0 ? "synthetic-next-refresh" : "synthetic-old-refresh",
    expires_at: expiresAt,
    expires_in: expiresIn,
    token_type: "bearer",
    user,
  };
}

function request(
  path: string,
  sessionData: ReturnType<typeof session> | null = rotated,
  headers?: HeadersInit,
  method = "GET",
) {
  const input = new Headers(headers);
  if (sessionData) {
    const serialized = Buffer.from(JSON.stringify(sessionData));
    input.set(
      "cookie",
      cookieName + "=base64-" + serialized.toString("base64url"),
    );
  }
  return new NextRequest(new URL(path, app), { headers: input, method });
}

function requestedPaths() {
  return send.mock.calls.map(([input]) => {
    const url = new URL(String(input));
    return url.pathname + url.search;
  });
}

function expectPolicy(response: Response) {
  const policy = response.headers.get("Content-Security-Policy");
  expect(policy).toMatch(/^default-src 'self'; script-src 'nonce-/u);
  expect(
    response.headers.get("x-middleware-request-content-security-policy"),
  ).toBe(policy);
}

function expectProtectedDispatches() {
  for (const [, init] of send.mock.calls) {
    const headers = new Headers(init?.headers);
    expect(headers.get("accept-encoding")).toBe("identity");
    expect(headers.get("cache-control")).toBe("no-store, no-cache");
    expect(init).toMatchObject({ cache: "no-store", redirect: "error" });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  }
}

beforeEach(() => {
  vi.stubEnv("APP_URL", app);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", origin);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", key);
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", undefined);
  vi.stubEnv("VAULT_WORKER_ORIGIN", "http://127.0.0.1:3001");
  vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", undefined);
  beforeReply = () => {};
  rotated = session(3_600);
  send.mockReset().mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    expect(url.origin).toBe(origin);
    expect(headers.get("apikey")).toBe(key);
    await Promise.resolve();
    beforeReply(url.pathname);
    if (url.pathname === authPath) return Response.json(user);
    if (url.pathname + url.search === refreshPath) {
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({
        refresh_token: "synthetic-old-refresh",
      });
      return Response.json(rotated);
    }
    throw new Error("Unexpected synthetic endpoint");
  });
  vi.stubGlobal("fetch", send);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each([
  "/agent-history",
  "/agent-history/",
  "/inbox",
  "/inbox/",
  "/%69nbox",
  "/inbox?_rsc=fixture",
  "/inbox.rsc",
  "/inbox.segments/_tree.segment.rsc",
  question,
  question + "/",
  question + "?_rsc=fixture",
  question + ".rsc",
  "/%65quity/simulator/%71uestion.rsc",
  question + ".segments/_tree.segment.rsc",
  "/equity/findings",
  "/%65quity/findings",
  "/equity/findings/fictional-row",
  "/equity/findings/fictional%2Drow",
  "/equity/findings/fictional.row",
  "/equity/findings?_rsc=fixture",
  "/equity/findings.rsc",
  "/agent-history.segments/_tree.segment.rsc",
  "/equity/findings/fictional-row.segments/_tree.segment.rsc",
  "/compliance/obligations/fictional-obligation?mode=propose",
  "/compliance/obligations/fictional-obligation/?m%6fde=prop%6fse&_rsc=fixture",
  "/compliance/obligations/fictional-obligation.rsc?mode=propose",
])("protects the proxy entry for %s", async (path) => {
  expect(unstable_doesMiddlewareMatch({ config, url: path })).toBe(true);
  const response = await proxy(
    request(path, rotated, {
      [agentWorkspaceHeader]: sharedWorkspaceEntry,
      "next-router-prefetch": "1",
      "Content-Security-Policy": "default-src *",
    }),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get(forwardedMarker)).toBe("1");
  expect(response.headers.has(agentWorkspaceHeader)).toBe(false);
  expectPolicy(response);
  expect(requestedPaths()).toEqual([authPath]);
  expectProtectedDispatches();
});

it.each([
  "/equity/findings/fictional-row.segments/_tree.segment",
  "/inbox.segments/_tree.segment",
  question + ".segments/_tree.segment",
])("protects %s after Next strips the RSC suffix", async (path) => {
  const response = await proxy(request(path));
  expect(response.status).toBe(200);
  expect(response.headers.get(forwardedMarker)).toBe("1");
  expect(requestedPaths()).toEqual([authPath]);
  expectProtectedDispatches();
});

it.each(["/agent-history", "/inbox", question, "/sign-in"])(
  "refreshes %s",
  async (path) => {
    const guarded = path !== "/sign-in";
    rotated = session(3_600, guarded);
    const input = request(path, session(-3_600, guarded));
    const oldCookie = input.headers.get("cookie");
    const response = await proxy(input);
    expect(response.status).toBe(200);
    expect(requestedPaths()).toEqual([refreshPath, authPath]);
    if (guarded) expectProtectedDispatches();
    const authHeaders = new Headers(send.mock.calls[1][1]?.headers);
    expect(authHeaders.get("authorization")).toBe(
      "Bearer " + rotated.access_token,
    );
    expectPolicy(response);
    const cookie = response.cookies.get(cookieName);
    expect(cookie).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
    });
    expect(response.headers.get("Set-Cookie")).not.toMatch(/; secure\b/iu);
    expect(response.headers.get(forwardedCookie)).toBe(
      cookieName + "=" + cookie?.value,
    );
    expect(response.headers.get(forwardedCookie)).not.toBe(oldCookie);
    expect(response.headers.get(forwardedMarker)).toBe(
      guarded ? "1" : sharedWorkspaceEntry,
    );
    expect(response.headers.get("Cache-Control")).toMatch(/no-store/u);
  },
);

it.each([
  ["/agent-history", "NODE_TLS_REJECT_UNAUTHORIZED", "0"],
  ["/agent-history", "NODE_DEBUG", "http"],
  ["/inbox", "NODE_TLS_REJECT_UNAUTHORIZED", "0"],
  ["/inbox", "NODE_DEBUG", "http"],
  [question, "NODE_TLS_REJECT_UNAUTHORIZED", "0"],
  [question, "NODE_DEBUG", "http"],
])("refuses %s refresh under %s before dispatch", async (path, env, value) => {
  vi.stubEnv(env, value);
  const response = await proxy(request(path, session(-3_600)));
  expect(response.status).toBe(503);
  expect(await response.text()).toBe("Agent page unavailable.");
  expect(response.headers.get("Content-Security-Policy")).toContain(
    "frame-ancestors 'none'",
  );
  expect(response.headers.has(forwardedCookie)).toBe(false);
  expect(send).not.toHaveBeenCalled();
});

it.each([
  ["/equity/findings", "NODE_DEBUG", "http"],
  ["/inbox", "NODE_DEBUG", "http"],
  ["/inbox", "NODE_TLS_REJECT_UNAUTHORIZED", "0"],
  [question, "NODE_DEBUG", "http"],
  [question, "NODE_TLS_REJECT_UNAUTHORIZED", "0"],
])("stops %s refresh when %s becomes unsafe", async (path, env, value) => {
  beforeReply = (endpoint) => {
    if (endpoint === "/auth/v1/token") vi.stubEnv(env, value);
  };
  const response = await proxy(request(path, session(-3_600)));
  expect(response.status).toBe(503);
  expect(requestedPaths()).toEqual([refreshPath]);
  expect(response.cookies.getAll()).toEqual([]);
  expect(response.headers.has(forwardedCookie)).toBe(false);
});

it.each(["/inbox", question])(
  "protects Auth on a %s action request",
  async (path) => {
    const action = request(
      path,
      rotated,
      {
        "next-action": "fixture",
        [agentWorkspaceHeader]: offlineQuestionEntry,
      },
      "POST",
    );
    const matches = unstable_doesMiddlewareMatch({ config, url: action.url });
    expect(matches).toBe(true);
    const response = await proxy(action);
    expect(response.status).toBe(200);
    expect(response.headers.get(forwardedMarker)).toBe("1");
    expectPolicy(response);
    expect(requestedPaths()).toEqual([authPath]);
    expectProtectedDispatches();

    send.mockClear();
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
    expect((await proxy(action)).status).toBe(503);
    expect(send).not.toHaveBeenCalled();
  },
);

it.each(["unset worker origin", "explicit offline configuration"])(
  "refreshes the offline question with %s",
  async (mode) => {
    if (mode === "unset worker origin")
      vi.stubEnv("VAULT_WORKER_ORIGIN", undefined);
    else vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", "1");

    const response = await proxy(
      request(question, session(-3_600), { [agentWorkspaceHeader]: "1" }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get(forwardedMarker)).toBe(offlineQuestionEntry);
    expectPolicy(response);
    expect(requestedPaths()).toEqual([refreshPath, authPath]);
    const cookie = response.cookies.get(cookieName);
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "lax" });
    expect(response.headers.get(forwardedCookie)).toBe(
      cookieName + "=" + cookie?.value,
    );
    expect(response.headers.get("Cache-Control")).toMatch(/no-store/u);
    expectProtectedDispatches();
  },
);

it("refreshes the offline question without a readable startup snapshot", async () => {
  vi.resetModules();
  vi.doMock("../../packages/core/src/agent-startup-env.ts", () => ({
    readAgentStartupEnvironment: () => undefined,
  }));
  try {
    const { proxy: proxyWithoutProcfs } = await import("./proxy.ts");
    const guarded = await proxyWithoutProcfs(
      request(question, session(-3_600), {
        [agentWorkspaceHeader]: offlineQuestionEntry,
      }),
    );
    expect(guarded.status).toBe(503);
    expect(send).not.toHaveBeenCalled();

    vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", "1");
    const offline = await proxyWithoutProcfs(
      request(question, session(-3_600)),
    );
    expect(offline.status).toBe(200);
    expect(offline.headers.get(forwardedMarker)).toBe(offlineQuestionEntry);
    expect(requestedPaths()).toEqual([refreshPath, authPath]);
    expectProtectedDispatches();
  } finally {
    vi.doUnmock("../../packages/core/src/agent-startup-env.ts");
    vi.resetModules();
  }
});

it.each([
  ["NODE_TLS_REJECT_UNAUTHORIZED", "0", false],
  ["NODE_TLS_REJECT_UNAUTHORIZED", "0", true],
  ["NODE_DEBUG", "http", false],
  ["NODE_DEBUG", "http", true],
])(
  "refuses offline refresh under %s=%s (during refresh: %s)",
  async (env, value, duringRefresh) => {
    vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", "1");
    if (duringRefresh) beforeReply = () => vi.stubEnv(env, value);
    else vi.stubEnv(env, value);

    const response = await proxy(request(question, session(-3_600)));
    expect(response.status).toBe(503);
    expect(await response.text()).toBe("Financing question unavailable.");
    expect(requestedPaths()).toEqual(duringRefresh ? [refreshPath] : []);
    expect(response.cookies.getAll()).toEqual([]);
    expect(response.headers.has(forwardedCookie)).toBe(false);
  },
);

it("checks the deadline again after Auth resolves", async () => {
  const expired = performance.now() + 20_000;
  beforeReply = () => {
    vi.spyOn(performance, "now").mockReturnValue(expired);
  };
  const response = await proxy(request("/agent-history"));
  expect(response.status).toBe(503);
  expect(requestedPaths()).toEqual([authPath]);
});

it("passes a signed-out protected request through to the existing redirect", async () => {
  const response = await proxy(request("/agent-history", null));
  expect(response.status).toBe(200);
  expect(response.headers.get(forwardedMarker)).toBe("1");
  expect(send).not.toHaveBeenCalled();
});

it.each([
  "/sign-in",
  "/settings",
  "/equity/changes",
  "/equity/simulator",
  "/equity/findings-archive",
  "/equity/findings/row/extra",
  "/compliance/obligations/fictional-obligation",
  "/compliance/obligations/fictional-obligation?mode=close",
  "/compliance/obligations/fictional-obligation?mode=edit",
  "/compliance/obligations/new?mode=propose",
])("keeps %s on the shared path and replaces the marker", async (path) => {
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
  vi.stubEnv("NODE_DEBUG", "http");
  const response = await proxy(
    request(path, session(3_600, false), { [agentWorkspaceHeader]: "1" }),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get(forwardedMarker)).toBe(sharedWorkspaceEntry);
  expectPolicy(response);
  expect(requestedPaths()).toEqual([authPath]);
  const headers = new Headers(send.mock.calls[0][1]?.headers);
  expect(headers.has("accept-encoding")).toBe(false);
  expect(send.mock.calls[0][1]?.signal).toBeUndefined();
});

it.each([
  "/_next/static/app.js",
  "/_next/image?url=fixture",
  "/favicon.ico",
  "/auth/confirm",
  "/api/health",
  "/public-file.txt",
])("keeps %s outside the proxy matcher", (url) => {
  expect(unstable_doesMiddlewareMatch({ config, url })).toBe(false);
});
