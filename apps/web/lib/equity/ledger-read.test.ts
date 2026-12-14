import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeProposalJsonBytes } from "../../../../packages/equity/src/ocf/json-bytes.ts";
import { getVaultSession } from "../auth/session";
import { readEquityLedger, readEquityLedgerWithEvidence } from "./ledger-read";

const { createSessionClient, getUser } = vi.hoisted(() => ({
  createSessionClient: vi.fn(),
  getUser: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../auth/config", () => ({
  supabaseConfig: () => ({
    url: "https://synthetic.example",
    key: "fake-public-key",
  }),
}));
vi.mock("../auth/session", () => ({ getVaultSession: vi.fn() }));
vi.mock("../auth/supabase", () => ({ createSessionClient }));

const companyId = "10000000-0000-4000-8000-000000000001";
const userId = "10000000-0000-4000-8000-000000000002";
const otherId = "10000000-0000-4000-8000-000000000003";
const selection = { companyId, userId };
const grant = {
  company_id: companyId,
  user_id: userId,
  id: "10000000-0000-4000-8000-000000000004",
  role: "member",
  workspace_scopes: ["equity"],
  updated_at: "2026-12-01T12:00:00.123456+00:00",
};
const session = {
  status: "authorized" as const,
  companyId,
  userId,
  bearer: "Bearer fake-caller-token",
  expiry: 0,
};
const fetchMock = vi.fn<typeof fetch>();
const verify = vi.mocked(getVaultSession);

function object(position: number, revision = 1) {
  const ocfId = `fictional-${revision}-${position}`;
  return {
    company_id: companyId,
    id: `a0000000-0000-4000-8000-${String(revision * 1_000 + position).padStart(12, "0")}`,
    ledger_revision: String(revision),
    position,
    source: revision === 1 ? "native" : "external",
    object_type: "STOCK_ISSUANCE",
    ocf_id: ocfId,
    payload: {
      id: ocfId,
      object_type: "STOCK_ISSUANCE",
      quantity: "9007199254740993.00000000001",
      date: "2026-12-01",
    },
  };
}

function headOf({
  company_id,
  id,
  ledger_revision,
  position,
}: ReturnType<typeof object>) {
  return { company_id, id, ledger_revision, position };
}

function reply(
  rows: unknown[],
  total = rows.length,
  offset = 0,
  headers?: HeadersInit,
) {
  return new Response(JSON.stringify(rows), {
    status: rows.length < total ? 206 : 200,
    headers: {
      "Content-Type": "application/json",
      "Preference-Applied": "handling=strict, count=exact, timezone=UTC",
      "Content-Range": rows.length
        ? `${offset}-${offset + rows.length - 1}/${total}`
        : `*/${total}`,
      ...headers,
    },
  });
}

function readThroughPreAuth(
  objects: ReturnType<typeof object>[] = [],
  membership = grant,
  evidence?: Response,
) {
  const heads = objects.length ? [headOf(objects.at(-1)!)] : [];
  fetchMock
    .mockResolvedValueOnce(reply([membership]))
    .mockResolvedValueOnce(reply(heads, objects.length));
  for (let offset = 0; offset < objects.length; offset += 250) {
    fetchMock.mockResolvedValueOnce(
      reply(objects.slice(offset, offset + 250), objects.length, offset),
    );
  }
  if (evidence) fetchMock.mockResolvedValueOnce(evidence);
  fetchMock
    .mockResolvedValueOnce(reply(heads, objects.length))
    .mockResolvedValueOnce(reply([membership]));
  return heads;
}

function successfulRead(
  objects: ReturnType<typeof object>[] = [],
  membership = grant,
) {
  const heads = readThroughPreAuth(objects, membership);
  fetchMock
    .mockResolvedValueOnce(reply(heads, objects.length))
    .mockResolvedValueOnce(reply([membership]));
}

beforeEach(() => {
  vi.resetAllMocks();
  session.expiry = Date.now() + 60_000;
  verify.mockResolvedValue(session);
  createSessionClient.mockResolvedValue({ auth: { getUser } });
  getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("readEquityLedger", () => {
  it("loads posted evidence through the same server-only workspace session", async () => {
    const base = object(1);
    const object_type = "TX_STOCK_ISSUANCE";
    const transaction = {
      ...base,
      object_type,
      payload: { ...base.payload, object_type },
    };
    const item = {
      transaction_row_id: transaction.id,
      instrument: { document_id: otherId, document_version_id: grant.id },
      consent: null,
    };
    const heads = readThroughPreAuth(
      [transaction],
      grant,
      Response.json({
        company_id: companyId,
        actor_id: userId,
        membership_id: grant.id,
        membership_updated_at: grant.updated_at,
        items: [item],
      }),
    );
    fetchMock
      .mockResolvedValueOnce(reply(heads))
      .mockResolvedValueOnce(reply([grant]));

    await expect(
      readEquityLedgerWithEvidence(selection, decodeProposalJsonBytes),
    ).resolves.toEqual({
      companyId,
      revision: "1",
      objects: [transaction],
      postedEvidence: [{ ...item, transaction_id: transaction.ocf_id }],
    });
    expect(verify).toHaveBeenCalledTimes(2);
    expect(getUser).toHaveBeenCalledExactlyOnceWith("fake-caller-token");
    expect(fetchMock.mock.calls[3][1]?.headers).toMatchObject({
      Authorization: session.bearer,
      apikey: "fake-public-key",
    });
  });

  it("reads across an exact page boundary in authoritative batch order with original payloads", async () => {
    const objects = [
      ...Array.from({ length: 251 }, (_, index) => object(index + 1)),
      object(1, 2),
    ];
    successfulRead(objects);
    await expect(readEquityLedger(selection)).resolves.toEqual({
      companyId,
      revision: "2",
      objects,
    });
    expect(verify).toHaveBeenCalledTimes(2);
    expect(createSessionClient).toHaveBeenCalledExactlyOnceWith(
      verify.mock.calls[0][0],
    );
    expect(getUser).toHaveBeenCalledExactlyOnceWith("fake-caller-token");
    expect(fetchMock.mock.invocationCallOrder.at(-3)).toBeLessThan(
      getUser.mock.invocationCallOrder[0],
    );
    expect(fetchMock.mock.invocationCallOrder.at(-2)).toBeGreaterThan(
      getUser.mock.invocationCallOrder[0],
    );
    const queries = fetchMock.mock.calls.map(([url, init]) => {
      expect(init).toMatchObject({
        cache: "no-store",
        redirect: "error",
        signal: verify.mock.calls[0][0],
        headers: {
          Authorization: session.bearer,
          apikey: "fake-public-key",
          "Cache-Control": "no-store",
          Prefer: "handling=strict, timezone=UTC, count=exact",
        },
      });
      const query = new URL(String(url));
      expect(query.origin).toBe("https://synthetic.example");
      expect(query.searchParams.get("company_id")).toBe(`eq.${companyId}`);
      return {
        path: query.pathname,
        ...Object.fromEntries(query.searchParams),
      };
    });
    const membershipQuery = {
      path: "/rest/v1/memberships",
      user_id: `eq.${userId}`,
      select: "company_id,user_id,id,updated_at,role,workspace_scopes",
    };
    expect(queries).toMatchObject([
      membershipQuery,
      {
        path: "/rest/v1/ocf_objects",
        select: "company_id,id,ledger_revision::text,position",
        order: "ledger_revision.desc,position.desc",
        limit: "1",
      },
      {
        path: "/rest/v1/ocf_objects",
        select:
          "company_id,id,ledger_revision::text,position,source,object_type,ocf_id,payload",
        order: "ledger_revision.asc,position.asc",
        offset: "0",
        limit: "250",
        ledger_revision: "lte.2",
      },
      {
        path: "/rest/v1/ocf_objects",
        offset: "250",
        limit: "250",
        ledger_revision: "lte.2",
      },
      {
        path: "/rest/v1/ocf_objects",
        select: "company_id,id,ledger_revision::text,position",
        order: "ledger_revision.desc,position.desc",
        limit: "1",
      },
      membershipQuery,
      {
        path: "/rest/v1/ocf_objects",
        select: "company_id,id,ledger_revision::text,position",
        order: "ledger_revision.desc,position.desc",
        limit: "1",
      },
      membershipQuery,
    ]);
  });

  it.each([
    ["admin", []],
    ["member", ["equity"]],
    ["counsel", ["equity", "legal"]],
    ["finance", ["compliance", "equity"]],
  ] as const)(
    "allows an empty ledger for current %s access",
    async (role, scopes) => {
      successfulRead([], { ...grant, role, workspace_scopes: [...scopes] });
      await expect(readEquityLedger(selection)).resolves.toEqual({
        companyId,
        revision: "0",
        objects: [],
      });
      expect(fetchMock).toHaveBeenCalledTimes(6);
      expect(verify).toHaveBeenCalledTimes(2);
      expect(getUser).toHaveBeenCalledExactlyOnceWith("fake-caller-token");
    },
  );

  it.each(["member", "counsel", "finance", "advisor"])(
    "denies %s without Equity",
    async (role) => {
      fetchMock.mockResolvedValueOnce(
        reply([{ ...grant, role, workspace_scopes: [] }]),
      );
      await expect(readEquityLedger(selection)).rejects.toMatchObject({
        code: "forbidden",
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    { status: "unauthenticated", code: "unauthenticated" },
    { status: "forbidden", code: "forbidden" },
    { ...session, userId: otherId, code: "forbidden" },
    { ...session, companyId: otherId, code: "forbidden" },
  ] as const)(
    "rejects wrong, anonymous or denied sessions before REST ($code)",
    async ({ code, ...state }) => {
      verify.mockResolvedValueOnce(
        state.status === "authorized"
          ? { ...state, expiry: session.expiry }
          : state,
      );
      await expect(readEquityLedger(selection)).rejects.toMatchObject({ code });
      expect(getUser).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("rejects input that attempts to control the fetch or bypass scoping", async () => {
    await expect(
      readEquityLedger({ companyId, userId, bearer: "fake" }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    expect(verify).not.toHaveBeenCalled();
  });

  it.each([
    { user_id: otherId },
    { company_id: otherId },
    { role: "guest" },
    { role: "advisor" },
  ])("rejects unexpected grant rows (%j)", async (change) => {
    fetchMock.mockResolvedValueOnce(reply([{ ...grant, ...change }]));
    await expect(readEquityLedger(selection)).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["2026-12-01T12:00:00+00:00", "2026-12-01T12:00:00.00001+00:00"])(
    "accepts PostgreSQL UTC versions with omitted trailing zeros (%s)",
    async (updated_at) => {
      successfulRead([object(1)], { ...grant, updated_at });
      await expect(readEquityLedger(selection)).resolves.toMatchObject({
        revision: "1",
      });
    },
  );

  it.each([
    "infinity",
    "2026-12-01T12:00+00:00",
    "2026-12-01T12:00:00.1234567+00:00",
    "2026-12-01T13:00:00.123456+01:00",
  ])("rejects malformed grant versions (%s)", async (updated_at) => {
    fetchMock.mockResolvedValueOnce(reply([{ ...grant, updated_at }]));
    await expect(readEquityLedger(selection)).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [[], "forbidden"],
    [[{ ...grant, workspace_scopes: [] }], "forbidden"],
    [[{ ...grant, id: otherId }], "changed"],
    [[{ ...grant, updated_at: "2026-12-01T12:00:00.123457+00:00" }], "changed"],
  ] as const)(
    "rejects removed, replaced or edited grants before final Auth",
    async (rows, code) => {
      const first = object(1);
      fetchMock
        .mockResolvedValueOnce(reply([grant]))
        .mockResolvedValueOnce(reply([headOf(first)]))
        .mockResolvedValueOnce(reply([first]))
        .mockResolvedValueOnce(reply([headOf(first)]))
        .mockResolvedValueOnce(reply([...rows]));
      await expect(readEquityLedger(selection)).rejects.toMatchObject({ code });
    },
  );

  it.each([
    { status: "unauthenticated" as const },
    { ...session, bearer: "Bearer rotated-caller" },
  ])("rejects a stale or rotated session at the recheck", async (current) => {
    successfulRead();
    verify.mockResolvedValueOnce(session).mockResolvedValueOnce(current);
    await expect(readEquityLedger(selection)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects post-read expiry while the pre-Auth grant response is in flight", async () => {
    const now = Date.now();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    fetchMock
      .mockResolvedValueOnce(reply([grant]))
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(reply([]))
      .mockImplementationOnce(async () => {
        vi.setSystemTime(session.expiry);
        return reply([grant]);
      });
    await expect(readEquityLedger(selection)).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });

  it("rejects a bearer Auth revokes during the pre-Auth grant request", async () => {
    const first = object(1);
    let revoked = false;
    getUser.mockImplementation(async () =>
      revoked
        ? { data: { user: null }, error: new Error("Session revoked") }
        : { data: { user: { id: userId } }, error: null },
    );
    fetchMock
      .mockResolvedValueOnce(reply([grant]))
      .mockResolvedValueOnce(reply([headOf(first)]))
      .mockResolvedValueOnce(reply([first]))
      .mockResolvedValueOnce(reply([headOf(first)]))
      .mockImplementationOnce(async () => {
        revoked = true;
        return reply([grant]);
      });
    await expect(readEquityLedger(selection)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    expect(getUser).toHaveBeenCalledExactlyOnceWith("fake-caller-token");
  });

  it.each([
    { change: "removal", rows: [], code: "forbidden" },
    {
      change: "scope revocation",
      rows: [{ ...grant, workspace_scopes: [] }],
      code: "forbidden",
    },
    {
      change: "removal and replacement",
      rows: [{ ...grant, id: otherId }],
      code: "changed",
    },
    {
      change: "a microsecond version change",
      rows: [{ ...grant, updated_at: "2026-12-01T12:00:00.123457+00:00" }],
      code: "changed",
    },
  ])("rejects $change during final Auth", async ({ rows, code }) => {
    const heads = readThroughPreAuth([object(1)]);
    let activeGrants = [grant];
    getUser.mockImplementationOnce(async () => {
      activeGrants = rows;
      return { data: { user: { id: userId } }, error: null };
    });
    fetchMock
      .mockImplementationOnce(async () =>
        reply(
          activeGrants[0]?.workspace_scopes.includes("equity") ? heads : [],
        ),
      )
      .mockImplementationOnce(async () => reply(activeGrants));

    await expect(readEquityLedger(selection)).rejects.toMatchObject({ code });
    expect(getUser).toHaveBeenCalledExactlyOnceWith("fake-caller-token");
  });

  it.each([
    {
      change: "scope removal and restoration with two microsecond advances",
      withdrawn: [
        {
          ...grant,
          workspace_scopes: [],
          updated_at: "2026-12-01T12:00:00.123457+00:00",
        },
      ],
      restored: { ...grant, updated_at: "2026-12-01T12:00:00.123458+00:00" },
    },
    {
      change: "grant deletion and re-invitation at the original timestamp",
      withdrawn: [],
      restored: { ...grant, id: otherId },
    },
  ])("rejects $change around final Auth", async ({ withdrawn, restored }) => {
    const heads = readThroughPreAuth([object(1)]);
    let activeGrants = [grant];
    getUser.mockImplementationOnce(async () => {
      activeGrants = withdrawn;
      return { data: { user: { id: userId } }, error: null };
    });
    fetchMock
      .mockImplementationOnce(async () => {
        expect(
          activeGrants.some(({ workspace_scopes }) =>
            workspace_scopes.includes("equity"),
          ),
        ).toBe(false);
        activeGrants = [restored];
        return reply(heads);
      })
      .mockImplementationOnce(async () => reply(activeGrants));

    await expect(readEquityLedger(selection)).rejects.toMatchObject({
      code: "changed",
    });
    expect(getUser).toHaveBeenCalledExactlyOnceWith("fake-caller-token");
  });

  it("rejects grant removal during the post-Auth head recheck", async () => {
    const heads = readThroughPreAuth([object(1)]);
    let activeGrants = [grant];
    fetchMock
      .mockImplementationOnce(async () => {
        const response = reply(heads);
        activeGrants = [];
        return response;
      })
      .mockImplementationOnce(async () => reply(activeGrants));

    await expect(readEquityLedger(selection)).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("rejects a different user returned by the final Auth check", async () => {
    successfulRead([object(1)]);
    getUser.mockResolvedValueOnce({
      data: { user: { id: otherId } },
      error: null,
    });
    await expect(readEquityLedger(selection)).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });

  it("rejects expiry while the final Auth response is in flight", async () => {
    vi.useFakeTimers();
    successfulRead([object(1)]);
    getUser.mockImplementationOnce(async () => {
      vi.setSystemTime(session.expiry);
      return { data: { user: { id: userId } }, error: null };
    });
    await expect(readEquityLedger(selection)).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });

  it.each(["pre-Auth grant read", "final Auth"] as const)(
    "rejects a posting committed during the %s",
    async (during) => {
      const first = object(1);
      const next = object(1, 2);
      let latest = first;
      let total = 1;
      function post() {
        latest = next;
        total += 1;
      }

      fetchMock
        .mockResolvedValueOnce(reply([grant]))
        .mockResolvedValueOnce(reply([headOf(first)]))
        .mockResolvedValueOnce(reply([first]))
        .mockResolvedValueOnce(reply([headOf(first)]))
        .mockImplementationOnce(async () => {
          if (during === "pre-Auth grant read") post();
          return reply([grant]);
        })
        .mockImplementationOnce(async () => reply([headOf(latest)], total))
        .mockResolvedValueOnce(reply([grant]));
      getUser.mockImplementationOnce(async () => {
        if (during === "final Auth") post();
        return { data: { user: { id: userId } }, error: null };
      });

      await expect(readEquityLedger(selection)).rejects.toMatchObject({
        code: "changed",
      });
    },
  );

  it.each([
    { change: "head identity", id: otherId, total: 1 },
    { change: "exact count", id: object(1).id, total: 2 },
  ])("rejects a changed $change after Auth", async ({ id, total }) => {
    const [head] = readThroughPreAuth([object(1)]);
    fetchMock
      .mockResolvedValueOnce(reply([{ ...head, id }], total))
      .mockResolvedValueOnce(reply([grant]));

    await expect(readEquityLedger(selection)).rejects.toMatchObject({
      code: "changed",
    });
  });

  it.each([false, true])(
    "rejects a new head appearing during the read (empty initially: %s)",
    async (empty) => {
      const first = object(1);
      const next = empty ? first : object(1, 2);
      fetchMock
        .mockResolvedValueOnce(reply([grant]))
        .mockResolvedValueOnce(reply(empty ? [] : [headOf(first)]));
      if (!empty) fetchMock.mockResolvedValueOnce(reply([first]));
      fetchMock
        .mockResolvedValueOnce(reply([headOf(next)], empty ? 1 : 2))
        .mockResolvedValueOnce(reply([grant]));
      await expect(readEquityLedger(selection)).rejects.toMatchObject({
        code: "changed",
      });
    },
  );

  it.each(
    (
      [
        [object(2, 2), "position gap"],
        [object(1, 3), "revision gap"],
        [{ ...object(2), id: object(1).id }, "duplicate row id"],
        [
          {
            ...object(2),
            ocf_id: object(1).ocf_id,
            payload: object(1).payload,
          },
          "duplicate OCF id",
        ],
        [{ ...object(2), source: "external" }, "inconsistent source"],
        [
          { ...object(2), payload: { ...object(2).payload, id: "mismatched" } },
          "inconsistent payload identity",
        ],
        [{ ...object(2), company_id: otherId }, "unexpected company"],
        [{ ...object(2), approval_id: otherId }, "private field"],
      ] as const
    ).map(([row, description]) => ({ row, description })),
  )(
    "rejects malformed order or rows ($description)",
    async ({ row: second }) => {
      const first = object(1);
      fetchMock
        .mockResolvedValueOnce(reply([grant]))
        .mockResolvedValueOnce(reply([headOf(object(2))], 2))
        .mockResolvedValueOnce(reply([first, second]));
      await expect(readEquityLedger(selection)).rejects.toMatchObject({
        code: "unavailable",
      });
    },
  );

  it.each([
    { revision: 1, total: 5_001 },
    { revision: 9_007_199_254_740_992, total: 1 },
    { revision: "9007199254740993", total: 1 },
    { revision: "9223372036854775808", total: 1 },
  ])(
    "rejects out-of-bound totals or bigint heads (%j)",
    async ({ revision, total }) => {
      fetchMock
        .mockResolvedValueOnce(reply([grant]))
        .mockResolvedValueOnce(
          reply([{ ...headOf(object(1)), ledger_revision: revision }], total),
        );
      await expect(readEquityLedger(selection)).rejects.toMatchObject({
        code: "unavailable",
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    () => reply([object(1)]),
    () => reply([object(1)], 2),
    () => reply([object(1)], 1, 0, { "Content-Range": "0-0/2" }),
    () => reply([object(1)], 1, 0, { "Content-Range": "0-0/*" }),
    () => reply([object(1)], 1, 0, { "Preference-Applied": "timezone=UTC" }),
    () => reply([object(1)], 1, 0, { "Content-Length": "99999" }),
    () => reply([object(1)], 1, 0, { "Content-Length": "16777217" }),
    () => reply([object(1)], 1, 0, { "Content-Range": "0-1/2" }),
    () =>
      new Response('{"truncated":', {
        headers: {
          "Content-Type": "application/json",
          "Content-Range": "0-0/1",
          "Preference-Applied": "count=exact, timezone=UTC",
        },
      }),
  ])("rejects capped, incomplete or malformed pages", async (page) => {
    fetchMock
      .mockResolvedValueOnce(reply([grant]))
      .mockResolvedValueOnce(reply([headOf(object(1))], 2))
      .mockResolvedValueOnce(page());
    await expect(readEquityLedger(selection)).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it.each([
    [401, "unauthenticated"],
    [403, "forbidden"],
    [500, "unavailable"],
  ] as const)("reports safe errors for HTTP %s", async (status, code) => {
    fetchMock.mockResolvedValueOnce(new Response("private detail", { status }));
    await expect(readEquityLedger(selection)).rejects.toMatchObject({ code });
  });

  it.each([
    ["9007199254740991", 9_007_199_254_740_991],
    ["1.0000", 1],
    ["1.0000000000000001", null],
    ["9007199254740991.1", null],
    ["9007199254740992", null],
  ] as const)(
    "requires an exactly represented integer for numeric token %s",
    async (token, expected) => {
      const first = object(1);
      const sample = {
        ...first,
        payload: { ...first.payload, seniority: "token" },
      };
      const page = new Response(
        JSON.stringify([sample]).replace('"token"', token),
        {
          headers: reply([sample]).headers,
        },
      );
      fetchMock
        .mockResolvedValueOnce(reply([grant]))
        .mockResolvedValueOnce(reply([headOf(first)]))
        .mockResolvedValueOnce(page)
        .mockResolvedValueOnce(reply([headOf(first)]))
        .mockResolvedValueOnce(reply([grant]))
        .mockResolvedValueOnce(reply([headOf(first)]))
        .mockResolvedValueOnce(reply([grant]));
      const result = readEquityLedger(selection);
      if (expected === null) {
        await expect(result).rejects.toMatchObject({ code: "unavailable" });
      } else {
        await expect(result).resolves.toMatchObject({
          objects: [{ payload: { seniority: expected } }],
        });
      }
    },
  );

  it("rejects an overdue read before the abort timer can fire", async () => {
    successfulRead([object(1)]);
    let elapsed = 0;
    vi.stubGlobal("performance", { now: () => elapsed });
    getUser.mockImplementationOnce(async () => {
      elapsed = 10_000;
      return { data: { user: { id: userId } }, error: null };
    });
    await expect(readEquityLedger(selection)).rejects.toMatchObject({
      code: "timeout",
    });
    expect(verify.mock.calls[0][0].aborted).toBe(true);
  });

  it("rejects expiry while the post-Auth grant response is in flight", async () => {
    vi.useFakeTimers();
    const heads = readThroughPreAuth([object(1)]);
    fetchMock
      .mockResolvedValueOnce(reply(heads))
      .mockImplementationOnce(async () => {
        vi.setSystemTime(session.expiry);
        return reply([grant]);
      });

    await expect(readEquityLedger(selection)).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });

  it("rejects a post-Auth recheck that runs beyond the monotonic deadline", async () => {
    const heads = readThroughPreAuth([object(1)]);
    let elapsed = 0;
    vi.stubGlobal("performance", { now: () => elapsed });
    fetchMock
      .mockResolvedValueOnce(reply(heads))
      .mockImplementationOnce(async () => {
        elapsed = 10_000;
        return reply([grant]);
      });

    await expect(readEquityLedger(selection)).rejects.toMatchObject({
      code: "timeout",
    });
    expect(verify.mock.calls[0][0].aborted).toBe(true);
  });

  it("enforces the deadline even when session verification is stalled", async () => {
    vi.useFakeTimers();
    verify.mockImplementationOnce(() => new Promise(() => {}));
    const expected = expect(readEquityLedger(selection)).rejects.toMatchObject({
      code: "timeout",
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await expected;
    expect(verify.mock.calls[0][0].aborted).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
