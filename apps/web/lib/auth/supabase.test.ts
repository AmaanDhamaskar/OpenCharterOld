import { once } from "node:events";
import {
  createServer,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import { text } from "node:stream/consumers";
import { NextRequest } from "next/server";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { proxy } from "../../proxy";
import { getEquityLedgerSession, getVaultSession } from "./session";
import { createSessionClient } from "./supabase";

const { requestCookies } = vi.hoisted(() => ({ requestCookies: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: requestCookies }));

const apiKey = "synthetic-api-key";
const login = { email: "member@example.test", password: "synthetic-password" };
const user = { id: "00000000-0000-4000-8000-000000000001" };
const deadline = () => new AbortController().signal;

function session(sessionUser = user, expiresIn = 3_600) {
  const expiresAt = Math.floor(Date.now() / 1_000) + expiresIn;
  const header = Buffer.from(JSON.stringify({ alg: "HS256" })).toString(
    "base64url",
  );
  const claims = Buffer.from(
    JSON.stringify({
      exp: expiresAt,
      role: "authenticated",
      sub: sessionUser.id,
    }),
  ).toString("base64url");
  return {
    access_token: `${header}.${claims}.fixture`,
    refresh_token: "synthetic-refresh-token",
    expires_in: expiresIn,
    expires_at: expiresAt,
    token_type: "bearer",
    user: sessionUser,
  };
}

interface ObservedRequest {
  url: string;
  method: string;
  headers: IncomingHttpHeaders;
  body: string;
}

const requests: ObservedRequest[] = [];
const otherOriginRequests: ObservedRequest[] = [];
let reply: (request: ObservedRequest, response: ServerResponse) => void;

function fixture(observed: ObservedRequest[], respond: typeof reply): Server {
  return createServer(async (request, response) => {
    const entry = {
      url: request.url ?? "",
      method: request.method ?? "",
      headers: request.headers,
      body: await text(request),
    };
    observed.push(entry);
    respond(entry, response);
  });
}

function json(response: ServerResponse, payload: unknown) {
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(JSON.stringify(payload));
}

const api = fixture(requests, (request, response) => reply(request, response));
const otherApi = fixture(otherOriginRequests, (_request, response) =>
  json(response, {}),
);

async function localOrigin(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing test server address");
  return `http://127.0.0.1:${address.port}`;
}

let origin: string;
let otherOrigin: string;
beforeAll(async () => {
  [origin, otherOrigin] = await Promise.all([
    localOrigin(api),
    localOrigin(otherApi),
  ]);
});

afterAll(async () => {
  await Promise.all(
    [api, otherApi].map((server) => {
      const closed = once(server.close(), "close");
      server.closeAllConnections();
      return closed;
    }),
  );
});

beforeEach(() => {
  requestCookies.mockReset().mockResolvedValue({
    getAll: () => [],
    set: () => {},
  });
  requests.length = 0;
  otherOriginRequests.length = 0;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", origin);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", apiKey);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function clientForTest(signal?: AbortSignal) {
  const client = await createSessionClient(signal);
  if (!client) throw new Error("Missing fixture client");
  return client;
}

describe.each([
  { mode: "ordinary", makeSignal: () => undefined },
  { mode: "deadline-bound", makeSignal: deadline },
])("$mode session client", ({ makeSignal }) => {
  it("preserves Auth sign-in and authenticated PostgREST requests", async () => {
    const signedIn = session();
    reply = (request, response) =>
      json(response, request.url.startsWith("/auth/") ? signedIn : [user]);
    const fetcher = vi.spyOn(globalThis, "fetch");
    const signal = makeSignal();
    const client = await clientForTest(signal);

    const auth = await client.auth.signInWithPassword(login);
    expect(auth.error).toBeNull();
    expect(auth.data.user).toEqual(user);
    const data = await client.from("memberships").select("id");
    expect(data.error).toBeNull();
    expect(data.data).toEqual([user]);

    expect(requests.map(({ url }) => url)).toEqual([
      "/auth/v1/token?grant_type=password",
      "/rest/v1/memberships?select=id",
    ]);
    expect(requests.every(({ headers }) => headers.apikey === apiKey)).toBe(
      true,
    );
    expect(requests[1]?.headers.authorization).toBe(
      `Bearer ${signedIn.access_token}`,
    );
    expect(fetcher.mock.calls.map(([, init]) => init?.cache)).toEqual([
      signal ? "no-store" : undefined,
      signal ? "no-store" : undefined,
    ]);
  });

  it.each([
    { status: 307, destination: "same-origin" },
    { status: 308, destination: "different-origin" },
  ])(
    "blocks $status $destination redirects for Auth and PostgREST",
    async ({ status, destination }) => {
      const marker = "/unexpected?marker=redirect-fixture";
      const location =
        destination === "same-origin" ? marker : otherOrigin + marker;
      reply = (request, response) => {
        if (request.url.startsWith("/unexpected")) return json(response, {});
        response.writeHead(status, { Location: location }).end();
      };
      const client = await clientForTest(makeSignal());

      const auth = await client.auth.signInWithPassword(login);
      const data = await client.rpc("fixture_write", {
        fixture: "synthetic-body",
      });
      expect(auth.error?.status).toBe(0);
      expect(data.status).toBe(0);
      expect(data.error).not.toBeNull();
      expect(JSON.stringify([auth.error, data.error])).not.toContain(marker);
      expect(
        requests.map(({ method, url, body }) => [method, url, body]),
      ).toEqual([
        [
          "POST",
          "/auth/v1/token?grant_type=password",
          expect.stringContaining(login.password),
        ],
        ["POST", "/rest/v1/rpc/fixture_write", '{"fixture":"synthetic-body"}'],
      ]);
      expect(otherOriginRequests).toHaveLength(0);
    },
  );
});

it.each(["session deadline", "query signal"])(
  "cancels a pending request using the %s",
  async (source) => {
    const started = new Promise<void>((resolve) => {
      reply = () => resolve();
    });
    const controller = new AbortController();
    const client = await clientForTest(
      source === "session deadline" ? controller.signal : undefined,
    );
    const query = client.rpc("fixture_pending");
    if (source === "query signal") query.abortSignal(controller.signal);
    const pending = Promise.resolve(query);

    await started;
    controller.abort();

    const result = await pending;
    expect(result.error?.message).toContain("AbortError");
    expect(requests).toHaveLength(1);
  },
);

it.each(["direct", "same-origin", "different-origin"])(
  "keeps proxy Auth verification on the configured origin (%s)",
  async (destination) => {
    const signedIn = session();
    reply = (request, response) => {
      if (destination === "direct" || request.url !== "/auth/v1/user")
        return json(response, user);
      const target = destination === "same-origin" ? "" : otherOrigin;
      response.writeHead(302, { Location: `${target}/unexpected` }).end();
    };
    const cookie = Buffer.from(JSON.stringify(signedIn)).toString("base64url");
    const response = await proxy(
      new NextRequest("http://127.0.0.1/sign-in", {
        headers: { cookie: `sb-127-auth-token=base64-${cookie}` },
      }),
    );

    expect(requests.map(({ url }) => url)).toEqual(["/auth/v1/user"]);
    expect(requests[0]?.headers.authorization).toBe(
      `Bearer ${signedIn.access_token}`,
    );
    expect(requests[0]?.headers.apikey).toBe(apiKey);
    expect(otherOriginRequests).toHaveLength(0);
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors 'none'",
    );
  },
);

const member = { ...user, is_anonymous: false };
const companyId = "00000000-0000-4000-8000-000000000002";

function useCookieSession(signedIn: ReturnType<typeof session>) {
  const name = "sb-127-auth-token";
  const encoded = Buffer.from(JSON.stringify(signedIn)).toString("base64url");
  const jar = new Map([[name, `base64-${encoded}`]]);
  const set = vi.fn((name: string, value: string) => jar.set(name, value));
  requestCookies.mockResolvedValueOnce({
    getAll: () => Array.from(jar, ([name, value]) => ({ name, value })),
    set,
  });
  return set;
}

function workerTransport(
  signedIn: ReturnType<typeof session>,
  companyId: string,
) {
  return vi.fn<typeof fetch>(async (input) => {
    const { pathname } = new URL(String(input));
    switch (pathname) {
      case "/auth/v1/token":
        return Response.json(signedIn);
      case "/auth/v1/user":
        return Response.json(signedIn.user);
      case "/rest/v1/rpc/get_default_company_id":
        return Response.json(companyId);
      case "/rest/v1/memberships":
        return Response.json([
          {
            company_id: companyId,
            role: "member",
            workspace_scopes: ["record"],
            companies: { name: "Fictional company" },
          },
        ]);
      default:
        throw new Error("Unexpected fixture request");
    }
  });
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("request-local verified session transport", () => {
  it("uses one guarded fetch for refresh, Auth and tenant reads", async () => {
    const expired = session(member, -3_600);
    const refreshed = session(member);
    const setCookie = useCookieSession(expired);
    const signal = deadline();
    const check = vi.fn();
    const requestFetch = workerTransport(refreshed, companyId);
    const ambientFetch = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected platform fetch"));

    await expect(
      getEquityLedgerSession(signal, check, requestFetch),
    ).resolves.toEqual({
      status: "authorized",
      bearer: `Bearer ${refreshed.access_token}`,
      expiry: refreshed.expires_at * 1_000,
      companyId,
      userId: member.id,
    });

    expect(
      requestFetch.mock.calls.map(([input, init]) => [
        new URL(String(input)).pathname,
        init?.method,
      ]),
    ).toEqual([
      ["/auth/v1/token", "POST"],
      ["/auth/v1/user", "GET"],
      ["/auth/v1/user", "GET"],
      ["/rest/v1/rpc/get_default_company_id", "POST"],
      ["/rest/v1/memberships", "GET"],
    ]);
    expect(check.mock.invocationCallOrder).toEqual(
      requestFetch.mock.invocationCallOrder.map((order) => order - 1),
    );
    for (const [, init] of requestFetch.mock.calls) {
      expect(init).toMatchObject({ cache: "no-store", redirect: "error" });
      expect(init?.signal).toBe(signal);
      expect(new Headers(init?.headers).get("apikey")).toBe(apiKey);
    }
    expect(requestFetch.mock.calls[0]?.[1]?.body).toContain(
      expired.refresh_token,
    );
    for (const [, init] of requestFetch.mock.calls.slice(1)) {
      expect(new Headers(init?.headers).get("authorization")).toBe(
        `Bearer ${refreshed.access_token}`,
      );
    }
    const membershipUrl = new URL(String(requestFetch.mock.calls[4]?.[0]));
    expect(membershipUrl.searchParams.get("user_id")).toBe(`eq.${member.id}`);
    expect(membershipUrl.searchParams.get("company_id")).toBe(
      `eq.${companyId}`,
    );
    expect(setCookie).toHaveBeenCalledWith(
      "sb-127-auth-token",
      expect.stringMatching(/^base64-/u),
      expect.objectContaining({ httpOnly: true, sameSite: "lax" }),
    );
    expect(ambientFetch).not.toHaveBeenCalled();
  });

  it("refuses the next dispatch after an Auth wait", async () => {
    const signedIn = session(member);
    useCookieSession(signedIn);
    const started = deferred();
    const release = deferred();
    const requestFetch = workerTransport(signedIn, companyId);
    requestFetch.mockImplementationOnce(async () => {
      started.resolve();
      await release.promise;
      return Response.json(member);
    });
    let allowed = true;
    const check = vi.fn(() => {
      if (!allowed) throw new Error("Fixture dispatch blocked");
    });

    const pending = getVaultSession(deadline(), check, requestFetch);
    await started.promise;
    allowed = false;
    release.resolve();

    await expect(pending).resolves.toEqual({ status: "unauthenticated" });
    expect(check).toHaveBeenCalledTimes(2);
    expect(requestFetch).toHaveBeenCalledOnce();
  });

  it("isolates transports and cookies across overlapping calls", async () => {
    const otherMember = {
      id: "00000000-0000-4000-8000-000000000003",
      is_anonymous: false,
    };
    const otherCompanyId = "00000000-0000-4000-8000-000000000004";
    const firstSession = session(member);
    const secondSession = session(otherMember);
    useCookieSession(firstSession);
    useCookieSession(secondSession);
    const started = deferred();
    const release = deferred();
    const firstFetch = workerTransport(firstSession, companyId);
    const secondFetch = workerTransport(secondSession, otherCompanyId);
    const firstCheck = vi.fn();
    const secondCheck = vi.fn();
    firstFetch.mockImplementationOnce(async () => {
      started.resolve();
      await release.promise;
      return Response.json(member);
    });

    const first = getVaultSession(deadline(), firstCheck, firstFetch);
    await started.promise;
    try {
      await expect(
        getEquityLedgerSession(deadline(), secondCheck, secondFetch),
      ).resolves.toMatchObject({
        status: "authorized",
        userId: otherMember.id,
        companyId: otherCompanyId,
        bearer: `Bearer ${secondSession.access_token}`,
      });
    } finally {
      release.resolve();
    }
    await expect(first).resolves.toMatchObject({
      status: "authorized",
      userId: member.id,
      companyId,
      bearer: `Bearer ${firstSession.access_token}`,
    });
    expect(firstCheck).toHaveBeenCalledTimes(4);
    expect(secondCheck).toHaveBeenCalledTimes(4);
    for (const [transport, signedIn] of [
      [firstFetch, firstSession],
      [secondFetch, secondSession],
    ] as const) {
      expect(transport).toHaveBeenCalledTimes(4);
      for (const [, init] of transport.mock.calls) {
        expect(new Headers(init?.headers).get("authorization")).toBe(
          `Bearer ${signedIn.access_token}`,
        );
      }
    }
  });

  it("keeps fetch failures on the supplied transport", async () => {
    useCookieSession(session(member));
    const requestFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("Fixture transport failure"));
    const ambientFetch = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected platform fetch"));

    await expect(
      getVaultSession(deadline(), undefined, requestFetch),
    ).resolves.toEqual({ status: "unauthenticated" });

    expect(requestFetch).toHaveBeenCalledOnce();
    expect(ambientFetch).not.toHaveBeenCalled();
  });
});
