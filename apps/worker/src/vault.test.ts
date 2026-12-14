import {
  decideRequestSchema,
  decideResponseSchema,
  hasValidDecideAction,
  reviewRequestSchema,
  reviewResponseSchema,
  type DecideRequest,
  type ReviewRequest,
} from "@opencharter/core";
import { once } from "node:events";
import {
  createServer,
  request,
  type Server,
  type ServerResponse,
} from "node:http";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { z } from "zod";
import { createHealthServer } from "./health.ts";
import { createSupabaseVaultAuthorizer } from "./vault-auth.ts";
import {
  createVaultRoute,
  defineVaultHandler,
  type VaultAuthorizer,
  type VaultIdentity,
  type VaultResult,
} from "./vault.ts";

const companyId = "aaaaaaaa-0000-4000-a000-000000000001";
const userId = "bbbbbbbb-0000-4000-a000-000000000001";
const otherId = "cccccccc-0000-4000-a000-000000000001";
const accessToken = "fictional-caller-token";
const publicKey = "fictional-public-key";
const search = {
  companyId,
  userId,
  operation: "search",
  payload: { text: "formation" },
};
const validBody = JSON.stringify(search);
const version = { documentId: otherId, versionId: companyId };
const decisionId = "dddddddd-0000-4000-a000-000000000001";
const submissionId = "eeeeeeee-0000-4000-a000-000000000001";
const correction = {
  ...version,
  proposalIndex: 0,
  action: "correct",
  correction: "USD 5.00",
  submissionId,
};
const download = JSON.stringify({
  ...search,
  operation: "download",
  payload: {},
});
const headers = {
  Authorization: `Bearer ${accessToken}`,
  "Content-Type": "application/json",
};
const MiB = 1024 * 1024;

async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Expected fixture on loopback");
  return new URL(`http://127.0.0.1:${address.port}`);
}

function close(server: Server) {
  return new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}

function reply(
  status: number,
  data: unknown,
): (response: ServerResponse) => void {
  return (response) =>
    response
      .writeHead(status, { "Content-Type": "application/json" })
      .end(JSON.stringify(data));
}

function config(url: URL | string) {
  return {
    NEXT_PUBLIC_SUPABASE_URL: url.toString(),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
    SUPABASE_SERVICE_ROLE_KEY: "fictional-service-key",
    APP_ENCRYPTION_KEY: "fictional-master-key",
  };
}

async function expectFailure(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Location")).toBeNull();
  await expect(response.text()).resolves.toBe("");
}

describe("worker vault HTTP boundary", () => {
  let authReply = reply(200, { id: userId });
  let membershipReply = reply(200, [
    { company_id: companyId, user_id: userId },
  ]);
  const calls =
    vi.fn<
      (
        path: string,
        bearer?: string,
        key?: string | string[],
        cookie?: string,
      ) => void
    >();
  const upstream = createServer((incoming, response) => {
    const path = incoming.url ?? "";
    calls(
      path,
      incoming.headers.authorization,
      incoming.headers.apikey,
      incoming.headers.cookie,
    );
    if (path === "/auth/v1/user") authReply(response);
    else if (path.startsWith("/rest/v1/memberships?"))
      membershipReply(response);
    else response.writeHead(404).end();
  });
  const runSearch = vi.fn<
    (
      _payload: { text: string },
      _identity: VaultIdentity,
      _signal: AbortSignal,
    ) => Promise<VaultResult>
  >(async () => ({ status: 200, body: { found: true } }));
  const runDownload = vi.fn(
    async () => ({ status: 200, body: Uint8Array.of(0, 1, 128, 255) }) as const,
  );
  const readReview = vi.fn<(payload: ReviewRequest) => void>();
  const recordDecision = vi.fn<(payload: DecideRequest) => void>();
  let worker: Server;
  let endpoint: URL;

  function post(body: BodyInit = validBody, init: RequestInit = {}) {
    return fetch(endpoint, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      ...init,
    });
  }

  beforeAll(async () => {
    worker = createHealthServer({
      authorize: createSupabaseVaultAuthorizer(config(await listen(upstream))),
      handlers: {
        search: defineVaultHandler(z.object({ text: z.string() }), runSearch),
        download: defineVaultHandler(z.object({}), runDownload),
        review: defineVaultHandler(
          reviewRequestSchema,
          async (payload, identity) => {
            readReview(payload);
            const body = reviewResponseSchema.parse({
              ...payload,
              companyId: identity.companyId,
              userId: identity.userId,
              status: "queued",
              isCurrent: true,
              hasPdf: false,
              pageCount: null,
              proposalCount: null,
              pageText: null,
              proposals: [],
              decisions: [],
            });
            return { status: 200, body };
          },
        ),
        decide: defineVaultHandler(
          decideRequestSchema,
          async (payload, identity) => {
            if (!hasValidDecideAction(payload))
              throw new Error("Expected a valid decision");
            recordDecision(payload);
            const body = decideResponseSchema.parse({
              ...version,
              actorId: identity.userId,
              companyId: identity.companyId,
              action: payload.action,
              proposalIndex: payload.proposalIndex,
              submissionId: payload.submissionId,
              decisionId,
            });
            return { status: 200, body };
          },
        ),
      },
    });
    endpoint = new URL("/vault", await listen(worker));
  });

  beforeEach(() => {
    authReply = reply(200, { id: userId, email: "fictional@example.test" });
    membershipReply = reply(200, [{ company_id: companyId, user_id: userId }]);
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await close(worker);
    await close(upstream);
  });

  it("verifies the bearer and scopes the membership query before dispatch", async () => {
    const response = await post(
      JSON.stringify({
        ...search,
        companyId: companyId.toUpperCase(),
        userId: userId.toUpperCase(),
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/json");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ found: true });

    expect(calls).toHaveBeenCalledTimes(2);
    expect(calls).toHaveBeenNthCalledWith(
      1,
      "/auth/v1/user",
      headers.Authorization,
      publicKey,
      undefined,
    );
    const [path, bearer, key, cookie] = calls.mock.calls[1];
    const url = new URL(path, endpoint);
    expect(url.pathname).toBe("/rest/v1/memberships");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      user_id: `eq.${userId}`,
      company_id: `eq.${companyId}`,
      select: "company_id,user_id",
      limit: "2",
    });
    expect([bearer, key, cookie]).toEqual([
      headers.Authorization,
      publicKey,
      undefined,
    ]);
    expect(runSearch).toHaveBeenCalledWith(
      search.payload,
      { userId, companyId, accessToken },
      expect.any(AbortSignal),
    );
  });

  it("returns exact uncached binary bytes for an authorized download", async () => {
    const response = await post(download);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "application/octet-stream",
    );
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.bytes()).resolves.toEqual(
      Uint8Array.of(0, 1, 128, 255),
    );
  });

  it("uses the shared review request schema before dispatch", async () => {
    const payload = { ...version, page: 1 };
    const input = { companyId, userId, operation: "review", payload };
    const response = await post(JSON.stringify(input));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ...payload,
      status: "queued",
    });
    for (const change of [{ page: 0 }, { actorId: userId }]) {
      await expectFailure(
        await post(
          JSON.stringify({
            ...input,
            payload: { ...payload, ...change },
          }),
        ),
        400,
      );
    }
    expect(readReview).toHaveBeenCalledExactlyOnceWith(payload);
  });

  it("uses the shared decision request schema without accepting caller authority", async () => {
    const input = {
      companyId,
      userId,
      operation: "decide",
      payload: correction,
    };
    const response = await post(JSON.stringify(input));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      ...version,
      companyId,
      actorId: userId,
      proposalIndex: correction.proposalIndex,
      action: correction.action,
      submissionId,
      decisionId,
    });
    for (const change of [
      { correction: undefined },
      { action: "confirm" },
      { submissionId: undefined },
      { decisionId },
      { actorId: otherId },
    ]) {
      await expectFailure(
        await post(
          JSON.stringify({
            ...input,
            payload: { ...correction, ...change },
          }),
        ),
        400,
      );
    }
    expect(recordDecision).toHaveBeenCalledExactlyOnceWith(correction);
  });

  it.each([undefined, "Basic token", "Bearer x, Bearer y", "Bearer"])(
    "denies unusable Authorization (%s)",
    async (authorization) => {
      const supplied = new Headers({ "Content-Type": "application/json" });
      if (authorization) supplied.set("Authorization", authorization);
      await expectFailure(await post(validBody, { headers: supplied }), 401);
      expect(calls).not.toHaveBeenCalled();
      expect(runSearch).not.toHaveBeenCalled();
    },
  );

  it("denies an expired or invalid bearer without exposing the Auth failure", async () => {
    authReply = reply(401, { detail: "fictional private Auth diagnostic" });
    await expectFailure(await post(), 401);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(runSearch).not.toHaveBeenCalled();
  });

  it("denies a claimed user mismatch before looking up membership", async () => {
    await expectFailure(
      await post(JSON.stringify({ ...search, userId: otherId })),
      403,
    );
    expect(calls).toHaveBeenCalledTimes(1);
    expect(runSearch).not.toHaveBeenCalled();
  });

  it.each([
    ["absent", []],
    ["different company", [{ company_id: otherId, user_id: userId }]],
    ["different user", [{ company_id: companyId, user_id: otherId }]],
  ])("denies %s membership", async (_case, rows) => {
    membershipReply = reply(200, rows);
    await expectFailure(await post(), 403);
    expect(calls).toHaveBeenCalledTimes(2);
    expect(runSearch).not.toHaveBeenCalled();
  });

  it("rechecks membership with the same bearer on every call", async () => {
    await (await post()).json();
    membershipReply = reply(200, []);
    await expectFailure(await post(), 403);
    expect(calls).toHaveBeenCalledTimes(4);
    expect(runSearch).toHaveBeenCalledTimes(1);
  });

  it.each(["Auth", "membership"])(
    "rejects redirects from %s",
    async (service) => {
      const redirect = (response: ServerResponse) =>
        response.writeHead(307, { Location: "/redirect-target" }).end();
      if (service === "Auth") authReply = redirect;
      else membershipReply = redirect;
      await expectFailure(await post(), 503);
      expect(calls).toHaveBeenCalledTimes(service === "Auth" ? 1 : 2);
      expect(runSearch).not.toHaveBeenCalled();
    },
  );

  it("rejects malformed or oversized upstream responses", async () => {
    authReply = reply(200, { missingId: true });
    await expectFailure(await post(), 503);
    authReply = (response) =>
      response
        .writeHead(200, { "Content-Type": "application/json" })
        .write(" ".repeat(65 * 1024));
    await expectFailure(await post(), 503);
    expect(runSearch).not.toHaveBeenCalled();
  });

  it.each([
    ["malformed JSON", "{"],
    ["invalid UTF-8", Buffer.from([0xff])],
    ["UTF-8 BOM", `\ufeff${validBody}`],
    ["array envelope", "[]"],
    ["unknown field", JSON.stringify({ ...search, role: "admin" })],
    [
      "unknown operation",
      JSON.stringify({ ...search, operation: "constructor" }),
    ],
    ["invalid company", JSON.stringify({ ...search, companyId: "company" })],
    ["invalid actor", JSON.stringify({ ...search, userId: "caller" })],
    ["array payload", JSON.stringify({ ...search, payload: [] })],
  ])("denies %s before Auth", async (_case, body) => {
    await expectFailure(await post(body), 400);
    expect(calls).not.toHaveBeenCalled();
    expect(runSearch).not.toHaveBeenCalled();
  });

  it("rejects invalid per-operation input and leaves unregistered handlers unavailable", async () => {
    await expectFailure(
      await post(
        JSON.stringify({
          ...search,
          payload: { text: "formation", companyId: otherId },
        }),
      ),
      400,
    );
    await expectFailure(
      await post(JSON.stringify({ ...search, operation: "upload" })),
      503,
    );
    expect(runSearch).not.toHaveBeenCalled();
  });

  it("rejects unsupported methods, query strings, cookies and compression", async () => {
    const method = await fetch(endpoint, { method: "PUT" });
    expect(method.headers.get("Allow")).toBe("POST");
    await expectFailure(method, 405);
    await expectFailure(
      await fetch(new URL("/vault?unexpected=1", endpoint), {
        method: "POST",
        headers,
        body: validBody,
      }),
      400,
    );
    await expectFailure(
      await post(validBody, { headers: { ...headers, Cookie: "fictional=1" } }),
      400,
    );
    await expectFailure(
      await post(validBody, {
        headers: { ...headers, "Content-Encoding": "gzip" },
      }),
      415,
    );
    await expectFailure(
      await post(validBody, {
        headers: {
          ...headers,
          "Content-Type": "application/json; charset=latin1",
        },
      }),
      415,
    );
    expect(calls).not.toHaveBeenCalled();
  });

  it("enforces the encoded byte cap with declared and streamed lengths", async () => {
    const allowed = Buffer.from(validBody.padEnd(12 * MiB));
    expect(await (await post(allowed)).json()).toEqual({ found: true });
    await expectFailure(await post(Buffer.alloc(12 * MiB + 1)), 413);

    for (const extra of [0, 1]) {
      const status = await new Promise<number | undefined>(
        (resolve, reject) => {
          const outgoing = request(
            endpoint,
            { method: "POST", headers },
            (response) => {
              response.resume();
              resolve(response.statusCode);
            },
          );
          outgoing.on("error", reject);
          outgoing.write(allowed.subarray(0, MiB));
          outgoing.end(
            extra
              ? Buffer.alloc(11 * MiB + extra, 0x20)
              : allowed.subarray(MiB),
          );
        },
      );
      expect(status).toBe(extra ? 413 : 200);
    }
    expect(calls).toHaveBeenCalledTimes(4);
    expect(runSearch).toHaveBeenCalledTimes(2);
  });

  it("bounds response bytes and checks the operation's response kind", async () => {
    runSearch.mockResolvedValueOnce({
      status: 200,
      body: { text: "é".repeat(6 * MiB) },
    });
    await expectFailure(await post(), 413);
    runDownload.mockResolvedValueOnce({
      status: 200,
      body: new Uint8Array(8 * MiB + 1),
    });
    await expectFailure(await post(download), 413);
    runSearch.mockResolvedValueOnce({ status: 200, body: Uint8Array.of(1) });
    await expectFailure(await post(), 503);
    runSearch.mockResolvedValueOnce({
      status: 200,
      body: { toJSON: () => "string" },
    });
    await expectFailure(await post(), 503);
  });

  it("maps handler failures to empty responses without exposing diagnostics", async () => {
    runSearch.mockResolvedValueOnce({ status: 409 });
    await expectFailure(await post(), 409);
    runSearch.mockRejectedValueOnce(
      new Error("fictional private handler diagnostic"),
    );
    await expectFailure(await post(), 503);
  });
});

describe("worker vault setup and deadlines", () => {
  it.each([
    "http://localhost:54321",
    "http://127.1:54321",
    "http://supabase.example.test",
    "https://user@supabase.example.test",
    "https://supabase.example.test/path",
    "https://supabase.example.test?",
    "https://supabase.example.test/#",
  ])("disables worker vault authorization for invalid origin %s", (origin) => {
    expect(createSupabaseVaultAuthorizer(config(origin))).toBeNull();
  });

  it("preserves liveness and disables vault dispatch with absent configuration", async () => {
    const authorize = createSupabaseVaultAuthorizer({});
    expect(authorize).toBeNull();
    const server = createHealthServer({ authorize });
    const origin = await listen(server);
    try {
      const health = await fetch(new URL("/health?probe=1", origin));
      await expect(health.json()).resolves.toEqual({ status: "ok" });
      await expectFailure(
        await fetch(new URL("/vault", origin), {
          method: "POST",
          body: validBody,
          headers,
        }),
        503,
      );
    } finally {
      await close(server);
    }
  });

  it("aborts in-flight work on timeout", async () => {
    const authorize: VaultAuthorizer = async (identity) => ({
      status: 200,
      identity,
    });
    const onAbort = vi.fn();
    const handler = defineVaultHandler(
      z.object({ text: z.string() }),
      async (_payload, _identity, signal) => {
        await once(signal, "abort");
        onAbort();
        return { status: 200, body: { found: true } };
      },
    );
    const server = createHealthServer({
      authorize,
      handlers: { search: handler },
      deadlineMs: 100,
    });
    const endpoint = new URL("/vault", await listen(server));
    try {
      await expectFailure(
        await fetch(endpoint, { method: "POST", body: validBody, headers }),
        503,
      );
      expect(onAbort).toHaveBeenCalledOnce();
    } finally {
      await close(server);
    }
  });

  it.each(["finish", "close", "deadline"])(
    "keeps the deadline through a queued response until %s",
    async (outcome) => {
      const deadlineMs = 100;
      const onAbort = vi.fn();
      const handler = defineVaultHandler(
        z.object({ text: z.string() }),
        async (_payload, _identity, signal) => {
          signal.addEventListener("abort", onAbort, { once: true });
          return { status: 200, body: { found: true } };
        },
      );
      const route = createVaultRoute({
        authorize: async (identity) => ({ status: 200, identity }),
        handlers: { search: handler },
        deadlineMs,
      });
      const server = createServer();
      const queued = new Promise<{
        response: ServerResponse;
        flush: () => void;
      }>((resolve) => {
        server.once("request", (incoming, response) => {
          const socket = incoming.socket;
          // Hold the bytes in Node's socket queue even after response.end().
          socket.cork();
          const uncork = vi
            .spyOn(socket, "uncork")
            .mockImplementation(() => {});
          response.once("close", () => uncork.mockRestore());
          const flush = () => {
            uncork.mockRestore();
            socket.uncork();
          };
          resolve(route(incoming, response).then(() => ({ response, flush })));
        });
      });
      const endpoint = new URL("/vault", await listen(server));
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const outgoing = request(endpoint, {
        method: "POST",
        headers,
        agent: false,
      });
      let clientStatus: number | undefined;
      const clientClosed = new Promise<void>((resolve) => {
        outgoing.on("error", () => {});
        outgoing.on("response", (response) => {
          clientStatus = response.statusCode;
          response.resume();
        });
        outgoing.once("close", resolve);
      });
      try {
        outgoing.end(validBody);
        const { response, flush } = await queued;
        expect(response.writableEnded).toBe(true);
        expect(response.writableFinished).toBe(false);
        expect(vi.getTimerCount()).toBe(1);

        const responseClosed = once(response, "close");
        if (outcome === "finish") flush();
        else if (outcome === "close") outgoing.socket?.resetAndDestroy();
        else {
          vi.advanceTimersByTime(deadlineMs - 1);
          expect(onAbort).not.toHaveBeenCalled();
          vi.advanceTimersByTime(1);
          expect(response.destroyed).toBe(true);
        }
        await responseClosed;
        await clientClosed;

        expect(response.writableFinished).toBe(outcome === "finish");
        expect(clientStatus).toBe(outcome === "finish" ? 200 : undefined);
        expect(onAbort).toHaveBeenCalledTimes(outcome === "finish" ? 0 : 1);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
        outgoing.destroy();
        server.closeAllConnections();
        await close(server);
      }
    },
  );
});
