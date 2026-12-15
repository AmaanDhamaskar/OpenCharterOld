import {
  equitySubmissionSha256,
  equityWireLimits,
  type EquityCommand,
} from "@opencharter/core";
import { EventEmitter, once } from "node:events";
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
import { createSupabaseEquityAuthorizer } from "./equity-auth.ts";
import type { EquityRouteOptions } from "./equity.ts";
import { createHealthServer } from "./health.ts";

const companyId = "aaaaaaaa-0000-4000-a000-000000000001";
const actorId = "aaaaaaaa-0000-4000-a000-000000000002";
const membershipId = "aaaaaaaa-0000-4000-a000-000000000003";
const requestId = "aaaaaaaa-0000-4000-a000-000000000004";
const decisionId = "aaaaaaaa-0000-4000-a000-000000000005";
const postingId = "aaaaaaaa-0000-4000-a000-000000000006";
const otherId = "aaaaaaaa-0000-4000-a000-000000000007";
function bearer(claims: Record<string, unknown> = {}) {
  const payload = Buffer.from(
    JSON.stringify({ role: "authenticated", exp: 4_102_444_800, ...claims }),
  ).toString("base64url");
  return `synthetic.${payload}.fixture`;
}
const accessToken = bearer();
const publicKey = "fictional-public-key";
const batchDigest = "b".repeat(64);
const reviewDigest = "c".repeat(64);
const timestamp = "2026-12-14T11:12:13.123456+00:00";
const expectedRevision = "9007199254740993";
const identity = {
  company_id: companyId,
  actor_id: actorId,
  membership_id: membershipId,
  membership_updated_at: timestamp,
  expected_revision: expectedRevision,
};
const membership = {
  company_id: companyId,
  user_id: actorId,
  id: membershipId,
  updated_at: timestamp,
  role: "admin",
  workspace_scopes: [],
};
const execution = {
  ...identity,
  command: "execute_approved",
  intent: "post_native",
  request_id: requestId,
  decision_id: decisionId,
  batch_sha256: batchDigest,
  review_sha256: reviewDigest,
} as const;
const submission = { ...identity, submission_id: otherId, evidence: [] };
const native = {
  ...submission,
  command: "propose_native",
  intent: "post_native",
  objects_base64url: "W10",
} as const;
const imported: Omit<
  Extract<EquityCommand, { command: "propose_import" }>,
  "submission_sha256"
> = {
  ...submission,
  command: "propose_import",
  intent: "import_ocf",
  files: [{ name: "manifest.json", bytes_base64url: "e30" }],
} as const;
const executionReceipt = {
  command: "execute_approved",
  receipt: {
    ...identity,
    intent: "post_native",
    request_id: requestId,
    decision_id: decisionId,
    batch_sha256: batchDigest,
    review_sha256: reviewDigest,
    posting_id: postingId,
    posted_at: timestamp,
    ledger_revision: "9007199254740994",
  },
};
const validBody = JSON.stringify(execution);
const headers = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${accessToken}`,
};

const encode = (value: unknown) => Buffer.from(JSON.stringify(value));

async function withSubmissionDigest(
  input:
    | Omit<
        Extract<EquityCommand, { command: "propose_native" }>,
        "submission_sha256"
      >
    | Omit<
        Extract<EquityCommand, { command: "propose_import" }>,
        "submission_sha256"
      >,
) {
  return { ...input, submission_sha256: await equitySubmissionSha256(input) };
}

function proposalReceipt(
  sent: Awaited<ReturnType<typeof withSubmissionDigest>>,
) {
  return {
    command: sent.command,
    submission_sha256: sent.submission_sha256,
    receipt: {
      ...identity,
      intent: sent.intent,
      request_id: requestId,
      submission_id: sent.submission_id,
      proposed_at: timestamp,
      batch_sha256: batchDigest,
      review_sha256: reviewDigest,
    },
  };
}

async function listen(server: Server, path = "") {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Expected loopback");
  return new URL(`http://127.0.0.1:${address.port}${path}`);
}

async function close(server: Server) {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}

function config(origin: URL | string) {
  return {
    NEXT_PUBLIC_SUPABASE_URL: origin.toString(),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
  };
}

function json(status: number, data: unknown) {
  return (response: ServerResponse) =>
    response
      .writeHead(status, { "Content-Type": "application/json" })
      .end(encode(data));
}

function post(
  endpoint: URL,
  body: BodyInit = validBody,
  init: RequestInit = {},
) {
  return fetch(endpoint, {
    method: "POST",
    headers,
    body,
    redirect: "error",
    ...init,
  });
}

async function denied(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Location")).toBeNull();
  await expect(response.text()).resolves.toBe("");
}

type Prepare = NonNullable<
  NonNullable<EquityRouteOptions["handlers"]>["execute_approved"]
>;

describe("private Equity worker receiver", () => {
  let authReply = json(200, { id: actorId, is_anonymous: false });
  let membershipReply = json(200, [membership]);
  const calls = vi.fn();
  const upstream = createServer((incoming, response) => {
    const url = new URL(incoming.url ?? "/", "http://127.0.0.1");
    calls(url.pathname, Object.fromEntries(url.searchParams), incoming.headers);
    if (url.pathname === "/auth/v1/user") authReply(response);
    else if (url.pathname === "/rest/v1/memberships") membershipReply(response);
    else response.writeHead(404).end();
  });
  const runExecution = vi.fn(
    async () =>
      ({
        status: 200,
        body: encode(executionReceipt),
      }) as const,
  );
  const prepareExecution = vi.fn<Prepare>(async () => ({
    status: 200,
    context: {
      company_id: companyId,
      command: "execute_approved",
      intent: "post_native",
      expected_revision: expectedRevision,
    },
    run: runExecution,
  }));
  const prepareNative = vi.fn<Prepare>();
  const prepareImport = vi.fn<Prepare>();
  let worker: Server;
  let endpoint: URL;
  let upstreamOrigin: URL;

  beforeAll(async () => {
    upstreamOrigin = await listen(upstream);
    worker = createHealthServer(
      {},
      {
        authorize: createSupabaseEquityAuthorizer(config(upstreamOrigin)),
        handlers: {
          execute_approved: prepareExecution,
          propose_native: prepareNative,
          propose_import: prepareImport,
        },
      },
    );
    endpoint = await listen(worker, "/equity");
  });

  beforeEach(() => {
    authReply = json(200, { id: actorId, is_anonymous: false });
    membershipReply = json(200, [membership]);
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await close(worker);
    await close(upstream);
  });

  it("uses the same bearer for Auth and a tenant- and user-scoped current grant read", async () => {
    const response = await post(endpoint);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/json");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual(executionReceipt);
    const authHeaders = {
      authorization: headers.Authorization,
      apikey: publicKey,
      "cache-control": "no-store",
      "accept-encoding": "identity",
    };
    expect(calls).toHaveBeenCalledTimes(2);
    expect(calls).toHaveBeenNthCalledWith(
      1,
      "/auth/v1/user",
      {},
      expect.objectContaining(authHeaders),
    );
    expect(calls).toHaveBeenNthCalledWith(
      2,
      "/rest/v1/memberships",
      {
        company_id: `eq.${companyId}`,
        user_id: `eq.${actorId}`,
        select: "company_id,user_id,id,updated_at,role,workspace_scopes",
        limit: "2",
      },
      expect.objectContaining(authHeaders),
    );
    expect(prepareExecution).toHaveBeenCalledExactlyOnceWith(
      execution,
      {
        company_id: companyId,
        actor_id: actorId,
        membership_id: membershipId,
        membership_updated_at: timestamp,
        accessToken,
        role: "admin",
        workspace_scopes: [],
      },
      expect.any(AbortSignal),
    );
    expect(runExecution).toHaveBeenCalledTimes(1);
  });

  it.each([native, imported])(
    "dispatches $command for an Equity member",
    async (input) => {
      membershipReply = json(200, [
        { ...membership, role: "member", workspace_scopes: ["equity"] },
      ]);
      const sent = await withSubmissionDigest(input);
      const receipt = proposalReceipt(sent);
      const prepare =
        input.command === "propose_native" ? prepareNative : prepareImport;
      const run = vi.fn(
        async () => ({ status: 200, body: encode(receipt) }) as const,
      );
      prepare.mockResolvedValueOnce({
        status: 200,
        context: {
          company_id: companyId,
          command: input.command,
          intent: input.intent,
          expected_revision: expectedRevision,
        },
        run,
      });
      const response = await post(endpoint, JSON.stringify(sent));
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual(receipt);
      expect(prepare).toHaveBeenCalledExactlyOnceWith(
        sent,
        expect.objectContaining({ role: "member" }),
        expect.any(AbortSignal),
      );
      expect(run).toHaveBeenCalledTimes(1);
    },
  );

  it("keeps every unregistered operation unavailable after authorization", async () => {
    const server = createHealthServer(
      {},
      {
        authorize: createSupabaseEquityAuthorizer(config(upstreamOrigin)),
      },
    );
    try {
      const url = await listen(server, "/equity");
      for (const body of [
        execution,
        await withSubmissionDigest(native),
        await withSubmissionDigest(imported),
      ])
        await denied(await post(url, JSON.stringify(body)), 503);
      expect(calls).toHaveBeenCalledTimes(6);
    } finally {
      await close(server);
    }
  });

  it("denies missing or expired credentials and an actor mismatch", async () => {
    await denied(
      await post(endpoint, validBody, {
        headers: { "Content-Type": "application/json" },
      }),
      401,
    );
    await denied(
      await post(endpoint, validBody, {
        headers: { ...headers, Authorization: "Bearer one, Bearer two" },
      }),
      401,
    );
    expect(calls).not.toHaveBeenCalled();
    authReply = json(401, { detail: "fictional private diagnostic" });
    await denied(await post(endpoint), 401);
    authReply = json(200, { id: otherId, is_anonymous: false });
    await denied(await post(endpoint), 403);
    expect(calls.mock.calls.map(([path]) => path)).toEqual([
      "/auth/v1/user",
      "/auth/v1/user",
    ]);
    expect(prepareExecution).not.toHaveBeenCalled();
  });

  it("dispatches when both Auth and the authenticated bearer indicate a non-anonymous user", async () => {
    const response = await post(endpoint, validBody, {
      headers: {
        ...headers,
        Authorization: `Bearer ${bearer({ is_anonymous: false })}`,
      },
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(executionReceipt);
    expect(runExecution).toHaveBeenCalledOnce();
  });

  it.each([
    { auth: true, claim: false, authCalls: 1 },
    { auth: "false", claim: false, authCalls: 1 },
    { auth: undefined, claim: false, authCalls: 1 },
    { auth: false, claim: true, authCalls: 0 },
    { auth: false, claim: "false", authCalls: 0 },
    { auth: false, claim: null, authCalls: 0 },
  ])(
    "denies an anonymous or unverified identity before any grant read or dispatch (%#)",
    async ({ auth, claim, authCalls }) => {
      authReply = json(200, {
        id: actorId,
        is_anonymous: auth,
        detail: "fictional private diagnostic",
      });
      const token = bearer({ is_anonymous: claim });
      await denied(
        await post(endpoint, validBody, {
          headers: { ...headers, Authorization: `Bearer ${token}` },
        }),
        401,
      );
      expect(calls.mock.calls.map(([path]) => path)).toEqual(
        Array.from({ length: authCalls }, () => "/auth/v1/user"),
      );
      expect(prepareExecution).not.toHaveBeenCalled();
      expect(runExecution).not.toHaveBeenCalled();
    },
  );

  it("denies dispatch when a verified bearer expires during the current grant lookup", async () => {
    const expires = Math.floor(Date.now() / 1_000) + 60;
    const now = vi.spyOn(Date, "now");
    membershipReply = (response) => {
      now.mockReturnValue(expires * 1_000);
      return json(200, [membership])(response);
    };
    try {
      await denied(
        await post(endpoint, validBody, {
          headers: {
            ...headers,
            Authorization: `Bearer ${bearer({ exp: expires })}`,
          },
        }),
        401,
      );
      expect(calls).toHaveBeenCalledTimes(2);
      expect(prepareExecution).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
    }
  });

  it.each([
    ["removed", []],
    ["wrong tenant", [{ ...membership, company_id: otherId }]],
    ["wrong user", [{ ...membership, user_id: otherId }]],
    ["replaced", [{ ...membership, id: otherId }]],
    [
      "edited within the same millisecond",
      [{ ...membership, updated_at: "2026-12-14T11:12:13.123457+00:00" }],
    ],
    [
      "no longer an admin",
      [{ ...membership, role: "member", workspace_scopes: ["equity"] }],
    ],
  ])(
    "rechecks and denies a %s grant on the next request",
    async (_case, rows) => {
      await (await post(endpoint)).arrayBuffer();
      membershipReply = json(200, rows);
      await denied(await post(endpoint), 403);
      expect(calls).toHaveBeenCalledTimes(4);
      expect(prepareExecution).toHaveBeenCalledTimes(1);
      expect(runExecution).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    { role: "member", workspace_scopes: [] },
    { role: "counsel", workspace_scopes: ["equity"] },
    { role: "finance", workspace_scopes: ["equity"] },
    { role: "advisor", workspace_scopes: ["fundraising"] },
  ])(
    "denies proposals for $role with $workspace_scopes",
    async (assignment) => {
      membershipReply = json(200, [{ ...membership, ...assignment }]);
      await denied(
        await post(
          endpoint,
          JSON.stringify(await withSubmissionDigest(native)),
        ),
        403,
      );
      expect(prepareNative).not.toHaveBeenCalled();
    },
  );

  it("rejects malformed or ambiguous upstream membership rows", async () => {
    for (const rows of [
      [membership, membership],
      [{ ...membership, updated_at: "2026-02-30T11:12:13+00:00" }],
    ]) {
      membershipReply = json(200, rows);
      await denied(await post(endpoint), 503);
    }
    expect(prepareExecution).not.toHaveBeenCalled();
  });

  it.each([
    [403, "wrong tenant", { company_id: otherId }],
    [403, "wrong command", { command: "propose_native" }],
    [403, "wrong intent", { intent: "import_ocf" }],
    [
      409,
      "wrong revision beyond JavaScript's exact number range",
      { expected_revision: "9007199254740992" },
    ],
  ] as const)(
    "rejects %s for %s from the authoritative context",
    async (status, _case, context) => {
      prepareExecution.mockResolvedValueOnce({
        status: 200,
        context: {
          company_id: companyId,
          command: "execute_approved",
          intent: "post_native",
          expected_revision: expectedRevision,
          ...context,
        },
        run: runExecution,
      });
      await denied(await post(endpoint), status);
      expect(runExecution).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      "duplicate field",
      validBody.replace('"command":', '"command":"propose_native","command":'),
    ],
    ["outer whitespace", validBody + " "],
    ["extra credential", JSON.stringify({ ...execution, token: accessToken })],
    [
      "wrong proposal intent",
      JSON.stringify({ ...native, intent: "import_ocf" }),
    ],
    ["invalid UTF-8", Buffer.from([0xff])],
    [
      "wrong proposal digest",
      JSON.stringify({ ...native, submission_sha256: "d".repeat(64) }),
    ],
  ])("rejects %s before Auth", async (_case, body) => {
    await denied(await post(endpoint, body), 400);
    expect(calls).not.toHaveBeenCalled();
  });

  it("rejects queries, cookies, compression, unsupported methods and Expect headers", async () => {
    const response = await fetch(endpoint);
    expect(response.headers.get("Allow")).toBe("POST");
    await denied(response, 405);
    await denied(await post(new URL("/equity?extra=1", endpoint)), 400);
    await denied(
      await post(endpoint, validBody, {
        headers: { ...headers, Cookie: "fictional=1" },
      }),
      400,
    );
    await denied(
      await post(endpoint, validBody, {
        headers: { ...headers, "Content-Encoding": "gzip" },
      }),
      415,
    );
    for (const expectHeader of ["100-continue", "fictional-expectation"]) {
      await new Promise<void>((resolve, reject) => {
        const client = request(
          endpoint,
          { method: "POST", headers: { ...headers, Expect: expectHeader } },
          (reply) => {
            reply.resume();
            expect(reply.statusCode).toBe(400);
            expect(reply.headers["cache-control"]).toBe("no-store");
            resolve();
          },
        );
        client.on("error", reject);
        client.on("continue", () =>
          reject(new Error("Unexpected provisional response")),
        );
        client.end();
      });
    }
    expect(calls).not.toHaveBeenCalled();
  });

  it("caps both declared and streamed request body sizes", async () => {
    const limit = equityWireLimits.commandBytes;
    const tooLarge = Buffer.alloc(limit + 1, 0x20);
    await denied(await post(endpoint, tooLarge), 413);
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(tooLarge.subarray(0, limit));
        controller.enqueue(tooLarge.subarray(limit));
        controller.close();
      },
    });
    const init = { duplex: "half", headers } as const;
    await denied(await post(endpoint, stream, init), 413);
    expect(calls).not.toHaveBeenCalled();
  });

  it.each(["Auth", "membership"])(
    "rejects %s redirects without following them",
    async (service) => {
      const redirect = (response: ServerResponse) =>
        response.writeHead(307, { Location: "/elsewhere" }).end();
      if (service === "Auth") authReply = redirect;
      else membershipReply = redirect;
      await denied(await post(endpoint), 503);
      expect(calls).toHaveBeenCalledTimes(service === "Auth" ? 1 : 2);
      expect(prepareExecution).not.toHaveBeenCalled();
    },
  );

  it("rejects a partial or substituted receipt and caps response size", async () => {
    for (const bytes of [
      encode({ ...executionReceipt, receipt: undefined }),
      encode({
        ...executionReceipt,
        receipt: { ...executionReceipt.receipt, decision_id: otherId },
      }),
      encode({
        ...executionReceipt,
        receipt: {
          ...executionReceipt.receipt,
          ledger_revision: expectedRevision,
        },
      }),
      Buffer.from(
        JSON.stringify(executionReceipt).replace(
          '"posted_at":',
          '"posted_at":null,"posted_at":',
        ),
      ),
    ]) {
      runExecution.mockResolvedValueOnce({ status: 200, body: bytes });
      await denied(await post(endpoint), 503);
    }
    runExecution.mockResolvedValueOnce({
      status: 200,
      body: Buffer.alloc(equityWireLimits.responseBytes + 1),
    });
    await denied(await post(endpoint), 413);
  });

  it("bounds streamed upstream replies", async () => {
    membershipReply = (response) => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.write(" ".repeat(64 * 1024));
      return response.end(" ");
    };
    await denied(await post(endpoint), 503);
    expect(prepareExecution).not.toHaveBeenCalled();
  });
});

describe("Equity setup and cancellation", () => {
  it.each([
    "http://localhost:54321",
    "http://127.1:54321",
    "http://127.0.0.01:54321",
    "http://supabase.example.test",
    "https://person@supabase.example.test",
    "https://supabase.example.test/path",
    "https://supabase.example.test/?",
    "https://supabase.example.test/#",
  ])("disables a bogus configured origin %s", (origin) => {
    expect(createSupabaseEquityAuthorizer(config(origin))).toBeNull();
  });

  it("preserves health and default-denies Equity without configuration", async () => {
    const worker = createHealthServer();
    try {
      const origin = await listen(worker);
      await denied(await post(new URL("/equity", origin)), 503);
      const health = await fetch(new URL("/health", origin));
      await expect(health.json()).resolves.toEqual({ status: "ok" });
    } finally {
      await close(worker);
    }
  });

  it("times out while receiving a partial request body", async () => {
    const authorize = vi.fn();
    const worker = createHealthServer({}, { authorize, deadlineMs: 100 });
    try {
      const endpoint = await listen(worker, "/equity");
      const status = await new Promise<number | undefined>(
        (resolve, reject) => {
          const client = request(
            endpoint,
            {
              method: "POST",
              headers: {
                ...headers,
                "Content-Length": Buffer.byteLength(validBody),
              },
            },
            (response) => {
              response.resume();
              resolve(response.statusCode);
            },
          );
          client.on("error", reject);
          client.write("{");
        },
      );
      expect(status).toBe(503);
      expect(authorize).not.toHaveBeenCalled();
    } finally {
      await close(worker);
    }
  });

  it("cancels the registered continuation on deadline and discards a late receipt", async () => {
    const aborted = vi.fn();
    const worker = createHealthServer(
      {},
      {
        deadlineMs: 100,
        authorize: async () => ({
          status: 200,
          grant: {
            company_id: companyId,
            actor_id: actorId,
            membership_id: membershipId,
            membership_updated_at: timestamp,
            role: "admin",
            workspace_scopes: [],
            accessToken,
          },
        }),
        handlers: {
          execute_approved: async (_command, _grant, signal) => ({
            status: 200,
            context: {
              company_id: companyId,
              command: "execute_approved",
              intent: "post_native",
              expected_revision: expectedRevision,
            },
            async run() {
              await once(signal, "abort");
              aborted();
              return { status: 200, body: encode(executionReceipt) };
            },
          }),
        },
      },
    );
    try {
      await denied(await post(await listen(worker, "/equity")), 503);
      expect(aborted).toHaveBeenCalledTimes(1);
    } finally {
      await close(worker);
    }
  });

  it.each([false, true])(
    "aborts an upstream request on deadline or disconnect (disconnect %s)",
    async (disconnect) => {
      const events = new EventEmitter();
      const received = once(events, "received");
      const upstreamClosed = once(events, "closed");
      const upstream = createServer((_request, response) => {
        response.once("close", () => events.emit("closed"));
        events.emit("received");
      });
      const prepare = vi.fn<Prepare>();
      const worker = createHealthServer(
        {},
        {
          authorize: createSupabaseEquityAuthorizer(
            config(await listen(upstream)),
          ),
          handlers: { execute_approved: prepare },
          deadlineMs: disconnect ? 2_000 : 200,
        },
      );
      const controller = new AbortController();
      try {
        const endpoint = await listen(worker, "/equity");
        const result = post(endpoint, validBody, { signal: controller.signal });
        if (disconnect) {
          const rejected = expect(result).rejects.toMatchObject({
            name: "AbortError",
          });
          await received;
          controller.abort();
          await rejected;
        } else {
          await denied(await result, 503);
          await received;
        }
        await upstreamClosed;
        expect(prepare).not.toHaveBeenCalled();
      } finally {
        await close(worker);
        await close(upstream);
      }
    },
  );
});
