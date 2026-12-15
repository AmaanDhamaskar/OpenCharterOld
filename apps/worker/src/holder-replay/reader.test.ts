import { once } from "node:events";
import { readFileSync } from "node:fs";
import http, {
  createServer,
  get,
  request,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHealthServer } from "../health.ts";
import { createSupabaseHolderInstruments } from "./instruments.ts";
import { createSupabaseHolderProjection } from "./projection.ts";
import { createSupabaseHolderReplayReader } from "./reader.ts";

const id = (value: number) =>
  "10000000-0000-4000-8000-" + String(value).padStart(12, "0");
const selection = {
  company_id: id(1),
  actor_id: id(2),
  membership_id: id(3),
  membership_updated_at: "2026-12-01T12:30:00.123456+00:00",
};
const binding = {
  company_id: selection.company_id,
  mapping_id: id(4),
  recipient_id: selection.actor_id,
  recipient_membership_id: selection.membership_id,
  recipient_membership_updated_at: selection.membership_updated_at,
  stakeholder_id: id(5),
  recipient_verified: true,
};
const holder = {
  object_type: "STAKEHOLDER",
  id: "fictional-holder",
  name: { legal_name: "Paper Lantern Cooperative" },
  stakeholder_type: "INSTITUTION",
  current_relationships: ["INVESTOR"],
};
const authUser = {
  id: selection.actor_id,
  is_anonymous: false,
  email_confirmed_at: "2026-12-01T10:00:00Z",
};
const auth = "/auth/v1/user";
const mapping = "/rest/v1/rpc/read_holder_mapping";
const page = "/rest/v1/rpc/read_holder_replay_page";
const confirm = "/rest/v1/rpc/confirm_holder_replay";

function jwt(claims: object) {
  const header = Buffer.from('{"alg":"HS256"}').toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signature = Buffer.alloc(32, 23).toString("base64url");
  return [header, payload, signature].join(".");
}

function bearer(extra: object = {}) {
  return jwt({
    exp: 4_102_444_800,
    role: "authenticated",
    sub: selection.actor_id,
    ...extra,
  });
}

const publicKey = jwt({ role: "anon" });
const service = jwt({ role: "service_role" });
const config = {
  NEXT_PUBLIC_SUPABASE_URL: "https://synthetic.example",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
  SUPABASE_SERVICE_ROLE_KEY: service,
};

const lastRow = { ledger_revision: "2", position: 1, payload: holder };
const firstRows = Array.from({ length: 250 }, (_, index) => ({
  ledger_revision: "1",
  position: index + 1,
  payload: { ...holder, id: "fictional-stakeholder-" + index },
}));
const pageData = {
  company_id: selection.company_id,
  recipient_id: selection.actor_id,
  membership_id: selection.membership_id,
  membership_updated_at: selection.membership_updated_at,
  mapping_id: binding.mapping_id,
  stakeholder_id: binding.stakeholder_id,
  stakeholder_ocf_id: holder.id,
  ledger_revision: "2",
  row_count: 251,
  offset: 0,
  objects: firstRows,
};
const finalPage = { ...pageData, offset: 250, objects: [lastRow] };
const singlePage = {
  ...pageData,
  ledger_revision: "1",
  row_count: 1,
  objects: [{ ...lastRow, ledger_revision: "1" }],
};

const requests: {
  path: string | undefined;
  method: string | undefined;
  headers: IncomingHttpHeaders;
  body: string;
}[] = [];
const replies: ((outgoing: ServerResponse) => Response | null)[] = [];
let server: Server;
let origin: string;

async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Invalid fixture server address");
  }
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
}

function scalar(value: unknown, headers: HeadersInit = {}) {
  const result = new Headers(headers);
  if (!result.has("Content-Range")) result.set("Content-Range", "0-0/*");
  return Response.json(value, { headers: result });
}

function reply(...responses: Response[]) {
  responses.forEach((response) => replies.push(() => response));
}

function start() {
  reply(Response.json(authUser), scalar(binding), scalar(singlePage));
}

function requestPaths() {
  return requests.map(({ path }) => path);
}

function requestBody(index: number): unknown {
  return JSON.parse(requests[index].body);
}

type Projection = { positions: number };

function run(
  token = bearer(),
  project: () => Projection | Promise<Projection> = vi.fn(() => ({
    positions: 1,
  })),
  signal?: AbortSignal,
) {
  const read = createSupabaseHolderReplayReader({
    ...config,
    NEXT_PUBLIC_SUPABASE_URL: origin,
  });
  if (!read) throw new Error("Invalid fixture configuration");
  return read(selection, token, project, signal);
}

beforeEach(async () => {
  requests.length = 0;
  replies.length = 0;
  server = createServer(async (incoming, outgoing) => {
    let body = "";
    for await (const chunk of incoming.setEncoding("utf8")) body += chunk;
    requests.push({
      path: incoming.url,
      method: incoming.method,
      headers: incoming.headers,
      body,
    });
    const response = replies.shift()?.(outgoing);
    if (response === null) return;
    if (!response) {
      outgoing.writeHead(500).end();
      return;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(bytes);
  });
  origin = await listen(server);
});

afterEach(async () => {
  vi.useRealTimers();
  await close(server);
});

describe("trusted holder replay", () => {
  const { setGlobalProxyFromEnv } = http;
  const proxyTest = it.skipIf(typeof setGlobalProxyFromEnv !== "function");

  proxyTest("keeps holder replay off the process-wide proxy", async () => {
    let proxyRequests = 0;
    const proxy = createServer((_incoming, outgoing) => {
      proxyRequests++;
      outgoing.writeHead(502).end();
    });
    const proxyOrigin = await listen(proxy);
    const restore = setGlobalProxyFromEnv({
      HTTP_PROXY: proxyOrigin,
      HTTPS_PROXY: proxyOrigin,
      NO_PROXY: "",
    });
    try {
      const probe = await new Promise<number | undefined>((resolve, reject) => {
        const outgoing = get(
          new URL("/probe", origin),
          { signal: AbortSignal.timeout(2000) },
          (response) => {
            response.resume();
            resolve(response.statusCode);
          },
        );
        outgoing.once("error", reject);
      });
      expect(probe).toBe(502);
      expect(proxyRequests).toBe(1);
      start();
      reply(Response.json(authUser), scalar(true));
      await expect(run()).resolves.toEqual({ positions: 1 });
      expect(requestPaths()).toEqual([auth, mapping, page, auth, confirm]);
      expect(proxyRequests).toBe(1);
    } finally {
      restore();
      await close(proxy);
    }
  });

  it.each(["holder", "admin"])(
    "binds the complete ledger and rechecks a %s using the original bearer",
    async (role) => {
      const claims = role === "holder" ? {} : { is_anonymous: false };
      const token = bearer(claims);
      const lookup =
        role === "holder" ? binding : { mapping: binding, revision: "3" };
      reply(
        Response.json(authUser),
        scalar(lookup),
        scalar(pageData),
        scalar(finalPage),
        Response.json(authUser),
        scalar(true, {
          "Content-Range": "0-0/1",
          "Preference-Applied": "tx=commit",
        }),
      );
      const read = createSupabaseHolderReplayReader({
        ...config,
        NEXT_PUBLIC_SUPABASE_URL: origin,
      });
      if (!read) throw new Error("Invalid fixture configuration");
      type Input = Parameters<Parameters<typeof read>[2]>[0];
      const project = vi.fn(
        ({ mappingId, stakeholderId, objects, stakeholderOcfId }: Input) => {
          expect(requestPaths()).toEqual([auth, mapping, page, page]);
          expect(mappingId).toBe(binding.mapping_id);
          expect(stakeholderId).toBe(binding.stakeholder_id);
          expect(objects).toEqual([
            ...firstRows.map(({ payload }) => payload),
            holder,
          ]);
          expect(stakeholderOcfId).toBe(holder.id);
          return { positions: 1 };
        },
      );
      await expect(read(selection, token, project)).resolves.toEqual({
        positions: 1,
      });
      expect(project).toHaveBeenCalledOnce();
      const expectedPaths = [auth, mapping, page, page, auth, confirm];
      expect(requestPaths()).toEqual(expectedPaths);
      expect(requestBody(1)).toEqual({
        p_company_id: selection.company_id,
        p_actor_id: selection.actor_id,
        p_actor_membership_id: selection.membership_id,
        p_actor_membership_updated_at: selection.membership_updated_at,
        p_recipient_id: selection.actor_id,
      });
      const bound = {
        p_company_id: selection.company_id,
        p_recipient_id: selection.actor_id,
        p_membership_id: selection.membership_id,
        p_membership_updated_at: selection.membership_updated_at,
        p_mapping_id: binding.mapping_id,
        p_stakeholder_id: binding.stakeholder_id,
        p_verified_claims: { sub: selection.actor_id, ...claims },
      };
      expect(requestBody(2)).toEqual({
        ...bound,
        p_offset: 0,
        p_ledger_revision: null,
        p_row_count: null,
      });
      expect(requestBody(3)).toEqual({
        ...bound,
        p_offset: 250,
        p_ledger_revision: "2",
        p_row_count: 251,
      });
      expect(requestBody(5)).toEqual({
        ...bound,
        p_ledger_revision: "2",
        p_row_count: 251,
      });
      requests.forEach(({ path, method, headers }, index) => {
        const privileged = index === 2 || index === 3 || index === 5;
        expect(headers.host).toBe(new URL(origin).host);
        expect(
          headers.authorization === "Bearer " + (privileged ? service : token),
        ).toBe(true);
        const expectedKey = privileged ? service : publicKey;
        expect(headers.apikey === expectedKey).toBe(true);
        expect(headers["cache-control"]).toBe("no-store, no-cache");
        expect(method).toBe(path === auth ? "GET" : "POST");
      });
      expect(requests[5].headers.prefer).toBe("tx=commit");
    },
  );

  it.each([
    bearer({ role: "anon" }),
    bearer({ is_anonymous: true }),
    bearer({ is_anonymous: "false" }),
    bearer({ is_anonymous: null }),
    bearer({ exp: 1 }),
    bearer({ sub: undefined }),
    publicKey,
    service,
  ])("rejects an ineligible bearer before Auth", async (token) => {
    const result = run(token);
    await expect(result).rejects.toMatchObject({ code: "unauthenticated" });
    expect(requests).toHaveLength(0);
  });

  it("requires seconds in the exact grant version", async () => {
    const read = createSupabaseHolderReplayReader(config);
    if (!read) throw new Error("Invalid fixture configuration");
    const input = {
      ...selection,
      membership_updated_at: "2026-12-01T12:30+00:00",
    };
    const project = vi.fn();
    await expect(read(input, bearer(), project)).rejects.toMatchObject({
      code: "invalid_request",
    });
    expect(requests).toHaveLength(0);
  });

  it("rejects a bearer claiming a different subject", async () => {
    await expect(run(bearer({ sub: id(10) }))).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(requests).toHaveLength(0);
  });

  it.each([
    { ...authUser, id: id(11) },
    { ...authUser, is_anonymous: true },
    { ...authUser, is_anonymous: undefined },
    { ...authUser, email_confirmed_at: null },
  ])("stops at Auth for a mismatched or unverified user", async (user) => {
    reply(Response.json(user));
    await expect(run()).rejects.toBeInstanceOf(Error);
    expect(requestPaths()).toEqual([auth]);
  });

  it.each([
    null,
    { mapping: null, revision: "1" },
    { ...binding, recipient_verified: false },
    { ...binding, company_id: id(12) },
    { ...binding, recipient_id: id(12) },
    { ...binding, recipient_membership_id: id(12) },
    {
      ...binding,
      recipient_membership_updated_at: "2026-12-01T12:30:00.123457+00:00",
    },
    { mapping: { ...binding, recipient_id: id(12) }, revision: "3" },
  ])("rejects absent, foreign or stale mappings", async (data) => {
    reply(Response.json(authUser), scalar(data));
    await expect(run()).rejects.toMatchObject({ code: "forbidden" });
    expect(requestPaths()).toEqual([auth, mapping]);
  });

  it("stops when T81 denies the exact live grant", async () => {
    reply(
      Response.json(authUser),
      Response.json(
        { message: "fictional private diagnostics" },
        { status: 403 },
      ),
    );
    await expect(run()).rejects.toMatchObject({
      code: "forbidden",
      message: "Holder replay access was denied.",
    });
    expect(requestPaths()).toEqual([auth, mapping]);
  });
});

describe("holder ledger integrity", () => {
  it.each([
    { company_id: id(13) },
    { recipient_id: id(13) },
    { membership_id: id(13) },
    { membership_updated_at: "2026-12-01T12:30:00.123457+00:00" },
    { mapping_id: id(13) },
    { stakeholder_id: id(13) },
    { stakeholder_ocf_id: "fictional-stakeholder-0" },
    { offset: 249 },
    { ledger_revision: "3" },
    { row_count: 252 },
    { objects: [] },
    { objects: [{ ...lastRow, position: 2 }] },
    { objects: [{ ...lastRow, ledger_revision: "1", position: 251 }] },
    { objects: [{ ...lastRow, payload: { ...holder, name: {} } }] },
    { objects: [{ ...lastRow, payload: firstRows[0].payload }] },
  ])("rejects invalid pages before projection", async (change) => {
    reply(
      Response.json(authUser),
      scalar(binding),
      scalar(pageData),
      scalar({ ...finalPage, ...change }),
    );
    const project = vi.fn(() => ({ positions: 1 }));
    const result = run(bearer(), project);
    await expect(result).rejects.toMatchObject({ code: "unavailable" });
    expect(requestPaths()).toEqual([auth, mapping, page, page]);
    expect(project).not.toHaveBeenCalled();
  });

  it("rejects a complete ledger missing the bound stakeholder", async () => {
    reply(
      Response.json(authUser),
      scalar(binding),
      scalar({ ...singlePage, stakeholder_ocf_id: "fictional-missing" }),
    );
    const project = vi.fn(() => ({ positions: 1 }));
    const result = run(bearer(), project);
    await expect(result).rejects.toMatchObject({ code: "unavailable" });
    expect(project).not.toHaveBeenCalled();
  });

  it.each([
    ["Content-Range", "0-0/2"],
    ["Content-Length", "999"],
    ["Content-Length", "17000000"],
    ["Content-Encoding", "gzip"],
    ["Content-Type", "application/octet-stream"],
  ])("rejects invalid RPC framing from %s", async (header, value) => {
    const response = scalar(singlePage, { [header]: value });
    reply(Response.json(authUser), scalar(binding), response);
    await expect(run()).rejects.toMatchObject({ code: "unavailable" });
    expect(requestPaths()).toEqual([auth, mapping, page]);
  });

  it("rejects array-wrapped mappings and redirects", async () => {
    reply(
      Response.json(authUser),
      scalar([binding]),
      Response.redirect(new URL("/unexpected", origin)),
    );
    await expect(run()).rejects.toMatchObject({ code: "unavailable" });
    await expect(run()).rejects.toMatchObject({ code: "unavailable" });
    expect(requestPaths()).toEqual([auth, mapping, auth]);
  });
});

describe("holder replay delivery", () => {
  it("stops after projection when the bearer is revoked", async () => {
    start();
    reply(new Response(null, { status: 401 }));
    const project = vi.fn(() => ({ positions: 1 }));
    const result = run(bearer(), project);
    await expect(result).rejects.toMatchObject({ code: "unauthenticated" });
    expect(project).toHaveBeenCalledOnce();
    expect(requestPaths()).toEqual([auth, mapping, page, auth]);
  });

  it.each([
    () => scalar(false),
    () => scalar([true]),
    () => scalar(true, { "Preference-Applied": "tx=rollback" }),
    () => Response.json({ code: "P0002" }, { status: 404 }),
    () => Response.json({ code: "42501" }, { status: 403 }),
  ])("requires committed confirmation", async (response) => {
    start();
    reply(Response.json(authUser), response());
    await expect(run()).rejects.toBeInstanceOf(Error);
    expect(requestPaths()).toEqual([auth, mapping, page, auth, confirm]);
  });

  it("discards valid confirmation after cancellation", async () => {
    start();
    reply(Response.json(authUser));
    const cancellation = new AbortController();
    replies.push(() => {
      cancellation.abort(new Error("fictional sensitive reason"));
      return scalar(true);
    });
    const result = run(bearer(), undefined, cancellation.signal);
    await expect(result).rejects.toMatchObject({
      code: "cancelled",
      message: "The holder replay request was cancelled.",
    });
    expect(requestPaths()).toEqual([auth, mapping, page, auth, confirm]);
  });

  it("times out a stalled projection and skips confirmation", async () => {
    vi.useFakeTimers();
    start();
    let finish: (() => void) | undefined;
    let enter: (() => void) | undefined;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const project = vi.fn(
      () =>
        new Promise<Projection>((resolve) => {
          finish = () => resolve({ positions: 1 });
          enter?.();
        }),
    );
    const result = run(bearer(), project);
    const rejected = expect(result).rejects.toMatchObject({ code: "timeout" });
    await entered;
    await vi.advanceTimersByTimeAsync(10_000);
    await rejected;
    expect(project).toHaveBeenCalledOnce();
    finish?.();
    await Promise.resolve();
    expect(requestPaths()).toEqual([auth, mapping, page]);
  });

  it.each([
    { NEXT_PUBLIC_SUPABASE_URL: "http://synthetic.example" },
    { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:0" },
    { NEXT_PUBLIC_SUPABASE_URL: "https://synthetic.example/private" },
    { NEXT_PUBLIC_SUPABASE_URL: "https://key@synthetic.example" },
    { NEXT_PUBLIC_SUPABASE_ANON_KEY: service },
    { SUPABASE_SERVICE_ROLE_KEY: publicKey },
    { SUPABASE_SERVICE_ROLE_KEY: bearer() },
  ])("rejects unsafe origins and confused credentials", (change) => {
    const reader = createSupabaseHolderReplayReader({ ...config, ...change });
    expect(reader).toBeNull();
    expect(requests).toHaveLength(0);
  });
});

describe("holder-only projection", () => {
  const fixtureDirectory = new URL(
    "../../../../packages/equity/test/fixtures/lumen-labs-ocf/",
    import.meta.url,
  );
  function fixtureFile<T>(name: string): T {
    return JSON.parse(
      readFileSync(new URL(name + ".json", fixtureDirectory), "utf8"),
    ) as T;
  }
  const records = [
    fixtureFile<{ issuer: unknown }>("manifest").issuer,
    ...[
      "financings",
      "stakeholders",
      "stock-classes",
      "stock-legend-templates",
      "stock-plans",
      "transactions",
      "valuations",
      "vesting-terms",
    ].flatMap((name) => fixtureFile<{ items: unknown[] }>(name).items),
  ];

  const asOf = "2025-12-31";
  const founder = "lumen-holder-founder-b";
  const founderA = "lumen-holder-founder-a";
  const otherSelection = {
    ...selection,
    actor_id: id(201),
    membership_id: id(202),
  };
  const otherBinding = {
    ...binding,
    mapping_id: id(203),
    recipient_id: otherSelection.actor_id,
    recipient_membership_id: otherSelection.membership_id,
    stakeholder_id: id(204),
  };

  function projectionPage(
    stakeholderOcfId = founder,
    payloads: readonly unknown[] = records,
    holderBinding = binding,
  ) {
    return scalar({
      ...singlePage,
      recipient_id: holderBinding.recipient_id,
      membership_id: holderBinding.recipient_membership_id,
      membership_updated_at: holderBinding.recipient_membership_updated_at,
      mapping_id: holderBinding.mapping_id,
      stakeholder_id: holderBinding.stakeholder_id,
      stakeholder_ocf_id: stakeholderOcfId,
      row_count: payloads.length,
      objects: payloads.map((payload, index) => ({
        ledger_revision: "1",
        position: index + 1,
        payload,
      })),
    });
  }

  function project(
    input: unknown = selection,
    date: unknown = asOf,
    token = bearer(),
  ) {
    const read = createSupabaseHolderProjection({
      ...config,
      NEXT_PUBLIC_SUPABASE_URL: origin,
    });
    if (!read) throw new Error("Invalid fixture configuration");
    return read(input, token, date);
  }

  function projectAsOtherHolder(
    stakeholderOcfId: string,
    date: string,
    payloads: readonly unknown[] = records,
  ) {
    const user = { ...authUser, id: otherSelection.actor_id };
    reply(
      Response.json(user),
      scalar(otherBinding),
      projectionPage(stakeholderOcfId, payloads, otherBinding),
      Response.json(user),
      scalar(true),
    );
    return project(otherSelection, date, bearer({ sub: user.id }));
  }

  it.each(["admin", "member", "counsel", "finance", "advisor"])(
    "returns only the exact holder's positions for a verified %s",
    async (role) => {
      // T81 wraps the binding only for admins. Other roles get the same
      // self-binding envelope, including a member without Equity scope.
      const lookup =
        role === "admin" ? { mapping: binding, revision: "3" } : binding;
      reply(
        Response.json(authUser),
        scalar(lookup),
        projectionPage(),
        Response.json(authUser),
        scalar(true),
      );
      await expect(project()).resolves.toEqual({
        mappingId: binding.mapping_id,
        stakeholderId: binding.stakeholder_id,
        asOf,
        stakeholderOcfId: founder,
        stock: [
          ["founder-b", "3675000"],
          ["founder-b-transfer", "200000"],
          ["from-option", "25000"],
          ["restricted-award", "25000"],
        ].map(([id, shares]) => ({
          securityId: "lumen-security-" + id,
          stockClassId: "lumen-common",
          shares,
          vesting:
            id === "restricted-award"
              ? {
                  kind: "resolved",
                  vestedQuantity: "25000",
                  unvestedQuantity: "0",
                }
              : null,
        })),
        awards: [
          {
            securityId: "lumen-security-active-option",
            stockClassId: "lumen-common",
            kind: "option",
            shares: "300000",
            vestedQuantity: "50000",
            unvestedQuantity: "250000",
            stoppedQuantity: "0",
            exercisableQuantity: "50000",
            releasableQuantity: "0",
            expiresOn: "2035-06-01",
          },
        ],
        pendingDeliveries: [],
        warrants: [],
        convertibles: [],
      });
      expect(requestPaths()).toEqual([auth, mapping, page, auth, confirm]);
    },
  );

  it("returns an active warrant only to its verified holder", async () => {
    const cutoff = "2025-06-11";
    reply(
      Response.json(authUser),
      scalar(binding),
      projectionPage(founderA),
      Response.json(authUser),
      scalar(true),
    );
    await expect(project(selection, cutoff)).resolves.toEqual({
      mappingId: binding.mapping_id,
      stakeholderId: binding.stakeholder_id,
      asOf: cutoff,
      stakeholderOcfId: founderA,
      stock: [
        {
          securityId: "lumen-security-founder-a-balance",
          stockClassId: "lumen-common",
          shares: "5300000",
          vesting: null,
        },
      ],
      awards: [],
      pendingDeliveries: [],
      warrants: [
        {
          securityId: "lumen-security-warrant",
          stockClassId: "lumen-common",
          shares: "25000",
        },
      ],
      convertibles: [],
    });

    const otherResult = await projectAsOtherHolder(founder, cutoff);
    expect(otherResult).toMatchObject({
      mappingId: otherBinding.mapping_id,
      stakeholderId: otherBinding.stakeholder_id,
      stakeholderOcfId: founder,
      warrants: [],
    });
  });

  it("returns only the holder's own convertible principal", async () => {
    reply(
      Response.json(authUser),
      scalar(binding),
      projectionPage("lumen-holder-safe-a"),
      Response.json(authUser),
      scalar(true),
    );
    await expect(project()).resolves.toEqual({
      mappingId: binding.mapping_id,
      stakeholderId: binding.stakeholder_id,
      asOf,
      stakeholderOcfId: "lumen-holder-safe-a",
      stock: [],
      awards: [],
      pendingDeliveries: [],
      warrants: [],
      convertibles: [
        {
          securityId: "lumen-security-safe-a",
          principal: { amount: "200000", currency: "USD" },
        },
      ],
    });
  });

  it("limits a pending delivery to its holder and redacts source IDs", async () => {
    const cutoff = "2026-01-03";
    const recordsWithRelease = [
      ...records,
      {
        object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
        id: "synthetic-rsu-issuance",
        security_id: "synthetic-rsu",
        custom_id: "synthetic-rsu",
        stakeholder_id: founder,
        date: "2026-01-02",
        stock_plan_id: "lumen-plan",
        compensation_type: "RSU",
        early_exercisable: false,
        expiration_date: null,
        security_law_exemptions: [],
        termination_exercise_windows: [],
        quantity: "5",
        vestings: [{ date: "2026-01-02", amount: "5" }],
      },
      {
        object_type: "TX_EQUITY_COMPENSATION_RELEASE",
        id: "synthetic-rsu-release",
        date: "2026-01-03",
        security_id: "synthetic-rsu",
        quantity: "5",
        release_price: { amount: "1", currency: "USD" },
        settlement_date: "2026-01-04",
        resulting_security_ids: ["synthetic-future-stock"],
      },
      {
        object_type: "TX_STOCK_ISSUANCE",
        id: "synthetic-future-issuance",
        security_id: "synthetic-future-stock",
        custom_id: "synthetic-stock",
        stakeholder_id: founder,
        stock_class_id: "lumen-common",
        date: "2026-01-04",
        quantity: "5",
        share_price: { amount: "1", currency: "USD" },
        security_law_exemptions: [],
        stock_legend_ids: [],
      },
    ];
    reply(
      Response.json(authUser),
      scalar(binding),
      projectionPage(founder, recordsWithRelease),
      Response.json(authUser),
      scalar(true),
    );
    const result = await project(selection, cutoff);
    expect(result.pendingDeliveries).toEqual([
      {
        securityId: "synthetic-rsu",
        stockClassId: "lumen-common",
        shares: "5",
        settlesOn: "2026-01-04",
      },
    ]);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("synthetic-future-stock");
    expect(serialized).not.toContain("synthetic-rsu-release");

    const otherResult = await projectAsOtherHolder(
      founderA,
      cutoff,
      recordsWithRelease,
    );
    expect(otherResult.stakeholderOcfId).toBe(founderA);
    expect(otherResult.pendingDeliveries).toEqual([]);
  });

  it.each([
    { stakeholder_ocf_id: "lumen-holder-founder-a" },
    { stakeholder_id: id(16) },
    { recipient_id: id(16) },
    { mapping_id: id(16) },
  ])("rejects caller-selected holder and mapping IDs", async (extra) => {
    await expect(project({ ...selection, ...extra })).rejects.toMatchObject({
      code: "invalid_request",
    });
    expect(requests).toHaveLength(0);
  });

  it.each(["2025-02-29", "2025-12-31T00:00:00Z", { id: founder }])(
    "rejects an invalid cutoff before a replay read",
    async (date) => {
      await expect(project(selection, date)).rejects.toMatchObject({
        code: "invalid_request",
      });
      expect(requests).toHaveLength(0);
    },
  );

  it("rejects an actor ID that differs from the bearer", async () => {
    await expect(
      project({ ...selection, actor_id: id(16) }),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(requests).toHaveLength(0);
  });

  it("rejects a foreign company and an unverified binding", async () => {
    reply(
      Response.json(authUser),
      scalar({ ...binding, company_id: id(16) }),
      Response.json(authUser),
      scalar({ ...binding, recipient_verified: false }),
    );
    await expect(project()).rejects.toMatchObject({ code: "forbidden" });
    await expect(project()).rejects.toMatchObject({ code: "forbidden" });
    expect(requestPaths()).toEqual([auth, mapping, auth, mapping]);
  });

  it("rejects an unverified Auth user and a guest", async () => {
    reply(Response.json({ ...authUser, email_confirmed_at: null }));
    await expect(project()).rejects.toMatchObject({ code: "unauthenticated" });
    const read = createSupabaseHolderProjection({
      ...config,
      NEXT_PUBLIC_SUPABASE_URL: origin,
    });
    if (!read) throw new Error("Invalid fixture configuration");
    await expect(
      read(selection, bearer({ role: "anon" }), asOf),
    ).rejects.toMatchObject({ code: "unauthenticated" });
    expect(requestPaths()).toEqual([auth]);
  });

  it("withholds data after revocation or reassignment", async () => {
    for (const authorityChange of ["revoked", "reassigned"]) {
      reply(
        Response.json(authUser),
        scalar(binding),
        projectionPage(),
        Response.json(authUser),
        Response.json(
          { code: "42501", message: authorityChange },
          { status: 403 },
        ),
      );
      await expect(project()).rejects.toMatchObject({
        code: "forbidden",
        message: "Holder replay access was denied.",
      });
    }
    expect(requestPaths()).toEqual([
      auth,
      mapping,
      page,
      auth,
      confirm,
      auth,
      mapping,
      page,
      auth,
      confirm,
    ]);
    for (const index of [4, 9]) {
      expect(requestBody(index)).toMatchObject({
        p_mapping_id: binding.mapping_id,
        p_stakeholder_id: binding.stakeholder_id,
      });
    }
  });

  it("withholds results when the authorized ledger is invalid", async () => {
    reply(
      Response.json(authUser),
      scalar(binding),
      projectionPage(holder.id, [holder]),
    );
    await expect(project()).rejects.toMatchObject({
      code: "unavailable",
      message: "Holder replay is unavailable.",
    });
    expect(requestPaths()).toEqual([auth, mapping, page]);
  });

  describe("private holder listener", () => {
    const input = { ...selection, as_of: asOf };
    let listener: Server;
    let url: string;
    const headers = {
      Authorization: "Bearer " + bearer(),
      "Content-Type": "application/json",
    };

    async function startListener(configured = true, deadlineMs?: number) {
      listener = createHealthServer(
        {},
        {},
        {
          project: createSupabaseHolderProjection(
            configured ? { ...config, NEXT_PUBLIC_SUPABASE_URL: origin } : {},
          ),
          deadlineMs,
        },
      );
      url = (await listen(listener)) + "/holder";
    }

    function post(body = JSON.stringify(input), init: RequestInit = {}) {
      return fetch(url, { method: "POST", headers, body, ...init });
    }

    async function expectDenied(response: Response, status: number) {
      expect(response.status).toBe(status);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.has("location")).toBe(false);
      await expect(response.text()).resolves.toBe("");
    }

    function replyWithLedger(payloads = records) {
      // T81 returns the self-binding with no broad Equity scope.
      reply(
        Response.json(authUser),
        scalar(binding),
        projectionPage(founder, payloads),
        Response.json(authUser),
      );
    }

    afterEach(async () => {
      if (listener) await close(listener);
    });

    it("returns only the confirmed holder projection", async () => {
      await startListener();
      replyWithLedger();
      reply(scalar(true));
      const response = await post();
      const body = await response.text();
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(response.headers.get("cache-control")).toBe("no-store");
      const length = Buffer.byteLength(body);
      expect(response.headers.get("content-length")).toBe(String(length));
      expect(length).toBeLessThanOrEqual(1024 * 1024);
      const result = JSON.parse(body);
      expect(Object.keys(result)).toEqual([
        "mappingId",
        "stakeholderId",
        "asOf",
        "stakeholderOcfId",
        "stock",
        "awards",
        "pendingDeliveries",
        "warrants",
        "convertibles",
      ]);
      expect(result).toMatchObject({
        mappingId: binding.mapping_id,
        stakeholderId: binding.stakeholder_id,
        asOf,
        stakeholderOcfId: founder,
        stock: [
          { securityId: "lumen-security-founder-b", shares: "3675000" },
          { securityId: "lumen-security-founder-b-transfer", shares: "200000" },
          { securityId: "lumen-security-from-option", shares: "25000" },
          { securityId: "lumen-security-restricted-award", shares: "25000" },
        ],
        awards: [{ vestedQuantity: "50000", unvestedQuantity: "250000" }],
        pendingDeliveries: [],
        warrants: [],
        convertibles: [],
      });
      for (const excluded of [
        founderA,
        "lumen-security-founder-a",
        "object_type",
        "ledger_revision",
        "stakeholder_id",
        "legal_name",
        "document",
        "membership",
      ]) {
        expect(body.includes(excluded)).toBe(false);
      }
      expect(requestPaths()).toEqual([auth, mapping, page, auth, confirm]);
      expect(
        requests[0].headers.authorization === headers.Authorization &&
          requests[1].headers.authorization === headers.Authorization &&
          requests[3].headers.authorization === headers.Authorization,
        "The same bearer must verify, look up the mapping and verify again.",
      ).toBe(true);
    });

    it("denies tampered actor, company and current grant", async () => {
      await startListener();
      await expectDenied(
        await post(JSON.stringify({ ...input, actor_id: id(16) })),
        403,
      );
      expect(requests).toHaveLength(0);
      const cases = [
        { change: { company_id: id(16) }, mapped: binding },
        { change: { membership_id: id(16) }, mapped: binding },
        {
          change: { membership_updated_at: "2026-12-01T12:30:00.123457+00:00" },
          mapped: binding,
        },
        { change: {}, mapped: null },
      ];
      for (const { change, mapped } of cases) {
        reply(Response.json(authUser), scalar(mapped));
        await expectDenied(
          await post(JSON.stringify({ ...input, ...change })),
          403,
        );
      }
      expect(requestPaths()).toEqual(cases.flatMap(() => [auth, mapping]));
    });

    it.each([403, 503])(
      "withholds the result when confirmation fails with %i",
      async (status) => {
        await startListener();
        replyWithLedger();
        reply(status === 403 ? Response.json({}, { status }) : scalar(false));
        await expectDenied(await post(), status);
        expect(requestPaths()).toEqual([auth, mapping, page, auth, confirm]);
      },
    );

    it("withholds an oversized confirmed projection", async () => {
      await startListener();
      const extra = Array.from({ length: 70 }, (_, index) => ({
        object_type: "TX_STOCK_ISSUANCE",
        id: "synthetic-transport-issuance-" + index,
        custom_id: "synthetic-transport-certificate-" + index,
        security_id:
          "synthetic-transport-security-" + index + "x".repeat(16_000),
        stakeholder_id: founder,
        stock_class_id: "lumen-common",
        date: "2025-12-01",
        quantity: "1",
        share_price: { amount: "1", currency: "USD" },
        security_law_exemptions: [],
        stock_legend_ids: [],
      }));
      replyWithLedger([...records, ...extra]);
      reply(scalar(true));
      await expectDenied(await post(), 413);
      expect(requestPaths()).toEqual([auth, mapping, page, auth, confirm]);
    });

    it("rejects invalid inputs without reaching Supabase", async () => {
      await startListener();
      const invalid = [
        "{",
        "null",
        JSON.stringify({ ...input, as_of: "2025-02-29" }),
        JSON.stringify({ ...input, stakeholder_id: id(16) }),
        JSON.stringify({ ...input, projection: {} }),
        JSON.stringify(input).replace("{", '{"as_of":"2025-01-01",'),
      ];
      for (const body of invalid) await expectDenied(await post(body), 400);
      await expectDenied(await post(" ".repeat(1025)), 413);
      await expectDenied(await post("{}", { headers: {} }), 401);
      await expectDenied(
        await post("{}", {
          headers: { ...headers, "Content-Type": "text/plain" },
        }),
        415,
      );
      await expectDenied(
        await post("{}", { headers: { ...headers, Cookie: "x=y" } }),
        400,
      );
      await expectDenied(
        await fetch(url + "?holder=other", { method: "POST", headers }),
        400,
      );
      const wrongMethod = await fetch(url);
      expect(wrongMethod.headers.get("allow")).toBe("POST");
      await expectDenied(wrongMethod, 405);
      expect(requests).toHaveLength(0);
    });

    it.each([undefined, "100-continue", "synthetic-expectation"])(
      "rejects oversized chunked bodies or an Expect header (%j)",
      async (expectation) => {
        await startListener();
        const status = await new Promise<number | undefined>(
          (resolve, reject) => {
            const outgoing = request(
              url,
              {
                method: "POST",
                headers: {
                  ...headers,
                  ...(expectation ? { Expect: expectation } : {}),
                },
                signal: AbortSignal.timeout(2000),
              },
              (response) => {
                response.resume();
                resolve(response.statusCode);
              },
            );
            outgoing.once("error", reject);
            outgoing.once("continue", () =>
              reject(new Error("Unexpected Continue.")),
            );
            outgoing.write(" ".repeat(512));
            outgoing.end(" ".repeat(513));
          },
        );
        expect(status).toBe(expectation ? 400 : 413);
        expect(requests).toHaveLength(0);
      },
    );

    it("disables holder reads with missing settings", async () => {
      await startListener(false);
      await expectDenied(await post(), 503);
      const health = await fetch(new URL("/health", url));
      expect(health.status).toBe(200);
      await expect(health.json()).resolves.toEqual({ status: "ok" });
      expect(requests).toHaveLength(0);
    });

    it("applies the deadline while awaiting upstream", async () => {
      await startListener(true, 250);
      replies.push(() => null);
      await expectDenied(await post(), 503);
      expect(requestPaths()).toEqual([auth]);
    });

    it("cancels confirmation on disconnect", async () => {
      await startListener();
      replyWithLedger();
      const pending = new Promise<{ closed: Promise<unknown> }>((resolve) => {
        replies.push((outgoing) => {
          resolve({ closed: once(outgoing, "close") });
          return null;
        });
      });
      const controller = new AbortController();
      const disconnected = expect(
        post(undefined, { signal: controller.signal }),
      ).rejects.toMatchObject({ name: "AbortError" });
      const { closed } = await pending;
      controller.abort();
      await Promise.all([disconnected, closed]);
      expect(requestPaths()).toEqual([auth, mapping, page, auth, confirm]);
    });
  });
});

describe("private holder instrument listener", () => {
  const listPath = "/holder/instruments";
  const confirmPath = listPath + "/confirm";
  const listRpc = "/rest/v1/rpc/list_holder_instruments";
  const confirmRpc = "/rest/v1/rpc/confirm_holder_instrument";
  const reference = {
    issuance_row_id: id(20),
    security_id: "fictional-instrument-security",
    document_id: id(21),
    document_version_id: id(22),
  };
  const receipt = {
    company_id: selection.company_id,
    recipient_id: selection.actor_id,
    membership_id: selection.membership_id,
    membership_updated_at: selection.membership_updated_at,
    mapping_id: binding.mapping_id,
    stakeholder_id: binding.stakeholder_id,
    references: [reference],
  };
  const token = bearer({ is_anonymous: false });
  const headers = {
    Authorization: "Bearer " + token,
    "Content-Type": "application/json",
  };
  let listener: Server;
  let listenerOrigin: string;

  beforeEach(async () => {
    listener = createHealthServer(
      {},
      {},
      {
        instruments: createSupabaseHolderInstruments({
          ...config,
          NEXT_PUBLIC_SUPABASE_URL: origin,
        }),
      },
    );
    listenerOrigin = await listen(listener);
  });

  afterEach(async () => close(listener));

  function post(path: string, body: object = selection, signal?: AbortSignal) {
    return fetch(listenerOrigin + path, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
    });
  }

  async function denied(response: Response, status: number) {
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.text()).resolves.toBe("");
  }

  function begin() {
    reply(Response.json(authUser), scalar(binding));
  }

  it.each([false, true])(
    "returns only committed references with the exact binding (confirm: %s)",
    async (confirming) => {
      const data = confirming
        ? receipt
        : {
            ...receipt,
            references: [
              reference,
              {
                ...reference,
                issuance_row_id: id(24),
                security_id: "second-security-for-the-same-document",
              },
            ],
          };
      begin();
      reply(scalar(data), Response.json(authUser), scalar(binding));
      const response = confirming
        ? await post(confirmPath, { ...selection, reference })
        : await post(listPath);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("content-type")).toBe("application/json");
      await expect(response.json()).resolves.toEqual(data);
      expect(requestPaths()).toEqual([
        auth,
        mapping,
        confirming ? confirmRpc : listRpc,
        auth,
        mapping,
      ]);
      for (const index of [0, 1, 3, 4]) {
        expect(
          requests[index].headers.authorization === headers.Authorization &&
            requests[index].headers.apikey === publicKey,
          "Auth and self-mapping must use the original bearer and public key.",
        ).toBe(true);
      }
      expect(
        requests[2].headers.authorization === "Bearer " + service &&
          requests[2].headers.apikey === service,
        "Only the instrument RPC receives the service credential.",
      ).toBe(true);
      expect(requests[2].headers.prefer).toBe("tx=commit");
      expect(requestBody(2)).toEqual({
        p_company_id: selection.company_id,
        p_recipient_id: selection.actor_id,
        p_membership_id: selection.membership_id,
        p_membership_updated_at: selection.membership_updated_at,
        p_mapping_id: binding.mapping_id,
        p_stakeholder_id: binding.stakeholder_id,
        p_verified_claims: { sub: selection.actor_id, is_anonymous: false },
        ...(confirming
          ? {
              p_issuance_row_id: reference.issuance_row_id,
              p_security_id: reference.security_id,
              p_document_id: reference.document_id,
              p_document_version_id: reference.document_version_id,
            }
          : {}),
      });
    },
  );

  it("returns an empty list when the holder lacks independent vault scope", async () => {
    const empty = { ...receipt, references: [] };
    begin();
    reply(scalar(empty), Response.json(authUser), scalar(binding));
    const response = await post(listPath);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(empty);

    begin();
    reply(Response.json({ code: "P0002" }, { status: 404 }));
    await denied(await post(confirmPath, { ...selection, reference }), 503);
  });

  it.each([
    null,
    { ...binding, mapping_id: id(30) },
    { ...binding, stakeholder_id: id(31) },
    { ...binding, recipient_membership_id: id(32) },
    {
      ...binding,
      recipient_membership_updated_at: "2026-12-01T12:30:00.123457+00:00",
    },
  ])("withholds references after an authority change", async (next) => {
    begin();
    reply(scalar(receipt), Response.json(authUser), scalar(next));
    await denied(await post(listPath), 403);
    expect(requestPaths()).toEqual([auth, mapping, listRpc, auth, mapping]);
  });

  it("stops before the service RPC when the exact grant cannot be proved", async () => {
    reply(
      Response.json(authUser),
      scalar({ ...binding, recipient_membership_id: id(16) }),
    );
    await denied(await post(listPath), 403);
    expect(requestPaths()).toEqual([auth, mapping]);
  });

  it("rejects foreign or ambiguous receipts and uncommitted audits", async () => {
    const rejected = [
      scalar({ ...receipt, company_id: id(16) }),
      scalar({ ...receipt, mapping_id: id(16) }),
      scalar({ ...receipt, membership_updated_at: undefined }),
      scalar({ ...receipt, membership_updated_at: "2026-12-01T12:30:00Z" }),
      scalar({ ...receipt, references: [reference, reference] }),
      scalar({ ...receipt, references: Array(5001).fill(reference) }),
      scalar({ ...receipt, ledger: [holder] }),
      scalar(receipt, { "Preference-Applied": "tx=commit, tx=rollback" }),
      Response.json({ code: "P0001" }, { status: 500 }),
    ];
    for (const result of rejected) {
      begin();
      reply(result);
      await denied(await post(listPath), 503);
    }
    expect(requestPaths()).toEqual(
      rejected.flatMap(() => [auth, mapping, listRpc]),
    );
  });

  const inexactReferences = [
    [],
    [{ ...reference, issuance_row_id: id(16) }],
    [{ ...reference, security_id: "foreign-security" }],
    [{ ...reference, document_id: id(16) }],
    [{ ...reference, document_version_id: id(16) }],
    [{ ...reference, document_version_id: undefined }],
    [reference, { ...reference, issuance_row_id: id(16) }],
  ].map((references) => ({ references }));

  it.each(inexactReferences)(
    "withholds any confirmation without one exact tuple",
    async ({ references }) => {
      begin();
      reply(scalar({ ...receipt, references }));
      await denied(await post(confirmPath, { ...selection, reference }), 503);
      expect(requestPaths()).toEqual([auth, mapping, confirmRpc]);
    },
  );

  it("rejects caller-selected authority and bounded input failures", async () => {
    await denied(
      await post(listPath, { ...selection, mapping_id: id(16) }),
      400,
    );
    await denied(
      await post(confirmPath, {
        ...selection,
        stakeholder_id: id(16),
        reference,
      }),
      400,
    );
    await denied(await post(confirmPath, selection), 400);
    await denied(
      await post(listPath, { ...selection, extra: "x".repeat(1024) }),
      413,
    );
    await denied(await post(listPath + "?holder=other"), 400);
    await denied(await fetch(listenerOrigin + confirmPath), 405);
    expect(requests).toHaveLength(0);
  });

  it("cancels an in-flight audited confirmation on disconnect", async () => {
    begin();
    const pending = new Promise<{ closed: Promise<unknown> }>((resolve) => {
      replies.push((outgoing) => {
        resolve({ closed: once(outgoing, "close") });
        return null;
      });
    });
    const controller = new AbortController();
    const disconnected = expect(
      post(confirmPath, { ...selection, reference }, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    const { closed } = await pending;
    controller.abort();
    await Promise.all([disconnected, closed]);
    expect(requestPaths()).toEqual([auth, mapping, confirmRpc]);
  });
});
