import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import classHistory from "../../../../packages/equity/test/golden/class-history.json";
import seriesA from "../../../../packages/equity/test/golden/safe-published-series-a.json";
import { getEquityLedgerSession } from "../auth/session";
import {
  listPrivateScenarios,
  openPrivateScenario,
  replayPrivateScenarios,
} from "./private-scenario-reader";
import { createSeriesAPreset } from "./simulator-preset";

const { getUser, verifyWorkspace } = vi.hoisted(() => ({
  getUser: vi.fn(),
  verifyWorkspace: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../auth/config", () => ({
  supabaseConfig: () => ({ url: "https://synthetic.example", key: "fake-key" }),
}));
vi.mock("../auth/session", () => ({
  getEquityLedgerSession: vi.fn(),
  getEquityWorkerSession: verifyWorkspace,
}));
vi.mock("../auth/supabase", () => ({
  createSessionClient: async () => ({ auth: { getUser } }),
}));

function id(value: number) {
  return "10000000-0000-4000-8000-" + String(value).padStart(12, "0");
}

const companyId = id(1);
const userId = id(2);
const scenarioId = id(3);
const selection = { companyId, userId };
const open = { ...selection, scenarioId };
const grant = {
  company_id: companyId,
  user_id: userId,
  id: id(4),
  updated_at: "2026-12-01T12:00:00.123456+00:00",
  role: "member",
  workspace_scopes: ["equity"],
};
const session = {
  status: "authorized" as const,
  companyId,
  userId,
  bearer: "Bearer fake-owner",
  expiry: 0,
};
const metadata = {
  id: scenarioId,
  name: "Fictional financing",
  ledger_revision: "1",
  created_at: "2026-12-01T12:31:25.654321+00:00",
};
const scenario = {
  ...metadata,
  envelope: {
    version: 1,
    engine_version: "fictional.v1",
    inputs: { amount: "9007199254740993.000000001" },
  },
};

function object(
  revision: number,
  position: number,
  payload?: { id: string; object_type: string },
) {
  const ocfId = "fictional-" + revision + "-" + position;
  return {
    company_id: companyId,
    id: id(1000 + revision * 100 + position),
    ledger_revision: String(revision),
    position,
    source: "native",
    object_type: payload?.object_type ?? "STOCK_ISSUANCE",
    ocf_id: payload?.id ?? ocfId,
    payload: payload ?? {
      id: ocfId,
      object_type: "STOCK_ISSUANCE",
      quantity: 9007199254740991,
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

function rows(values: unknown[], total = values.length) {
  return new Response(JSON.stringify(values), {
    status: values.length < total ? 206 : 200,
    headers: {
      "Content-Type": "application/json",
      "Preference-Applied": "count=exact, timezone=UTC",
      "Content-Range": values.length
        ? "0-" + (values.length - 1) + "/" + total
        : "*/0",
    },
  });
}

function receipt(payload: unknown, headers: HeadersInit = {}) {
  const body = JSON.stringify(payload);
  return new Response(body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": String(Buffer.byteLength(body)),
      "Content-Range": "0-0/*",
      ...headers,
    },
  });
}

const verify = vi.mocked(getEquityLedgerSession);
const fetchMock = vi.fn<typeof fetch>();
let ledger: ReturnType<typeof object>[];
let membership: typeof grant;
let fetchPage: () => Response;
const readWorkspaceGrant = vi.fn<() => Response>();
let rpc: (path: string, init?: RequestInit) => Response | Promise<Response>;

function rpcCalls() {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");
}

async function expectOpenFailure(code: string) {
  await expect(openPrivateScenario(open)).rejects.toMatchObject({ code });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  session.expiry = Date.now() + 60_000;
  verify.mockResolvedValue(session);
  verifyWorkspace.mockResolvedValue({
    ...session,
    verified: { user: { id: userId, is_anonymous: false } },
  });
  readWorkspaceGrant.mockImplementation(() => receipt(membership));
  getUser.mockResolvedValue({
    data: { user: { id: userId, is_anonymous: false } },
    error: null,
  });
  ledger = [object(1, 1), object(1, 2), object(2, 1)];
  membership = grant;
  fetchPage = () => rows(ledger);
  rpc = (path) =>
    receipt(path.endsWith("list_private_scenarios") ? [metadata] : scenario);
  fetchMock.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe("https://synthetic.example");
    expect(init).toMatchObject({
      cache: "no-store",
      redirect: "error",
      headers: { Authorization: session.bearer, apikey: "fake-key" },
    });
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      expect(init?.method).toBe("POST");
      if (url.pathname === "/rest/v1/rpc/read_equity_workspace_grant") {
        expect(JSON.parse(String(init?.body))).toEqual({
          p_company_id: companyId,
          p_actor_id: userId,
          p_membership_id: grant.id,
          p_membership_updated_at: grant.updated_at,
        });
        return readWorkspaceGrant();
      }
      return rpc(url.pathname, init);
    }

    expect(init?.method ?? "GET").toBe("GET");
    expect(url.searchParams.get("company_id")).toBe("eq." + companyId);
    if (url.pathname === "/rest/v1/memberships") {
      expect(url.searchParams.get("user_id")).toBe("eq." + userId);
      return rows([membership]);
    }

    expect(url.pathname).toBe("/rest/v1/ocf_objects");
    if (url.searchParams.get("limit") === "1") {
      const head = ledger.at(-1);
      return rows(head ? [headOf(head)] : [], ledger.length);
    }
    expect(url.searchParams.get("ledger_revision")).toBe(
      "lte." + ledger.at(-1)?.ledger_revision,
    );
    return fetchPage();
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("listPrivateScenarios", () => {
  it("audits one bounded metadata page with the live owner grant", async () => {
    const scenarios = Array.from({ length: 100 }, (_, index) => ({
      ...metadata,
      id: id(101 + index),
    }));
    rpc = (path, init) => {
      expect(path).toBe("/rest/v1/rpc/list_private_scenarios");
      expect(JSON.parse(String(init?.body))).toEqual({
        p_company_id: companyId,
        p_membership_id: grant.id,
        p_membership_updated_at: grant.updated_at,
        p_after_id: id(100),
      });
      return receipt(scenarios);
    };
    await expect(
      listPrivateScenarios({ ...selection, afterId: id(100) }),
    ).resolves.toEqual({ scenarios, nextAfterId: id(200) });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(getUser).toHaveBeenCalledWith("fake-owner");
  });

  it("audits an empty page", async () => {
    rpc = () => receipt([]);
    await expect(listPrivateScenarios(selection)).resolves.toEqual({
      scenarios: [],
      nextAfterId: null,
    });
  });

  it.each([
    [[metadata, metadata], undefined],
    [[metadata], scenarioId],
    [
      Array.from({ length: 101 }, (_, index) => ({
        ...metadata,
        id: id(index + 100),
      })),
      undefined,
    ],
    [[scenario], undefined],
  ])("rejects a malformed or misordered page %#", async (values, afterId) => {
    rpc = () => receipt(values);
    await expect(
      listPrivateScenarios({ ...selection, afterId }),
    ).rejects.toMatchObject({ code: "unavailable" });
  });

  it("rejects a rotated grant with the same role and scopes", async () => {
    rpc = () => {
      membership = { ...grant, updated_at: "2026-12-01T12:00:00.123457+00:00" };
      return receipt([metadata]);
    };
    await expect(listPrivateScenarios(selection)).rejects.toMatchObject({
      code: "changed",
    });
  });

  it("rejects a rotated bearer during the metadata RPC", async () => {
    rpc = () => {
      verify.mockResolvedValue({ ...session, bearer: "Bearer fake-rotated" });
      return receipt([metadata]);
    };
    await expect(listPrivateScenarios(selection)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    expect(rpcCalls()).toHaveLength(1);
  });

  it("rejects a workspace switch during the metadata RPC", async () => {
    rpc = () => {
      verify.mockResolvedValue({ ...session, companyId: id(51) });
      return receipt([metadata]);
    };
    await expect(listPrivateScenarios(selection)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(rpcCalls()).toHaveLength(1);
  });
});

describe("openPrivateScenario", () => {
  it("audits the copy and preserves its exact historical prefix", async () => {
    rpc = (path, init) => {
      expect(path).toBe("/rest/v1/rpc/open_private_scenario");
      expect(JSON.parse(String(init?.body))).toEqual({
        p_company_id: companyId,
        p_membership_id: grant.id,
        p_membership_updated_at: grant.updated_at,
        p_scenario_id: scenarioId,
      });
      return receipt(scenario);
    };
    await expect(openPrivateScenario(open)).resolves.toEqual({
      scenario,
      ledger: { companyId, revision: "1", objects: ledger.slice(0, 2) },
    });
    expect(getUser.mock.calls).toEqual([["fake-owner"], ["fake-owner"]]);
    expect(rpcCalls()).toHaveLength(1);
  });

  it.each([true, false])(
    "reopens revision zero with a populated ledger: %s",
    async (populated) => {
      if (!populated) ledger = [];
      const empty = { ...scenario, ledger_revision: "0" };
      rpc = () => receipt(empty);
      await expect(openPrivateScenario(open)).resolves.toEqual({
        scenario: empty,
        ledger: { companyId, revision: "0", objects: [] },
      });
    },
  );

  it("requires scenario management as well as Equity read access", async () => {
    membership = { ...grant, role: "counsel" };
    await expectOpenFailure("forbidden");
    expect(rpcCalls()).toHaveLength(0);
  });

  it("rejects another workspace or user before dispatch", async () => {
    await expect(
      openPrivateScenario({ ...open, userId: id(30) }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      openPrivateScenario({ ...open, companyId: id(31) }),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [403, "forbidden"],
    [500, "unavailable"],
  ] as const)("rejects RPC failures: %s", async (status, code) => {
    rpc = () => new Response(null, { status });
    await expectOpenFailure(code);
    expect(rpcCalls()).toHaveLength(1);
  });

  it.each([
    { ...scenario, id: id(99) },
    { ...scenario, ledger_revision: undefined },
    { ...scenario, ledger_revision: 1 },
    { ...scenario, ledger_revision: "01" },
    { ...scenario, ledger_revision: "9223372036854775808" },
    { ...scenario, name: " Fictional" },
    { ...scenario, envelope: { ...scenario.envelope, version: "1" } },
    { ...scenario, envelope: { ...scenario.envelope, engine_version: "" } },
    { ...scenario, envelope: { ...scenario.envelope, inputs: [] } },
    { ...scenario, envelope: { ...scenario.envelope, output: {} } },
    {
      ...scenario,
      envelope: {
        ...scenario.envelope,
        inputs: { value: "a".repeat(65_537) },
      },
    },
  ])("rejects malformed scenario receipt %#", async (value) => {
    rpc = () => receipt(value);
    await expectOpenFailure("unavailable");
  });

  it.each([
    ["Content-Length", "1"],
    ["Content-Range", "0-0/2"],
    ["Content-Encoding", "gzip"],
    ["Preference-Applied", "tx=rollback"],
    ["Preference-Applied", "tx=commit, tx=rollback"],
    ["Preference-Applied", "tx=commit, tx=commit"],
  ])("rejects invalid %s value %s", async (header, value) => {
    rpc = () => receipt(scenario, { [header]: value });
    await expectOpenFailure("unavailable");
  });

  it("rejects duplicate keys and incomplete JSON", async () => {
    const truncated = JSON.stringify(scenario).slice(0, -1);
    const bodies = ['{"id":"one","id":"two"}', truncated];
    for (const body of bodies) {
      rpc = () =>
        new Response(body, { headers: { "Content-Type": "application/json" } });
      await expectOpenFailure("unavailable");
    }
  });

  it("rejects a future exact revision", async () => {
    const future = { ...scenario, ledger_revision: "9223372036854775807" };
    rpc = () => receipt(future);
    await expectOpenFailure("changed");
  });

  it("rejects a truncated read or a break in the ledger sequence", async () => {
    fetchPage = () => rows(ledger.slice(0, 2), ledger.length);
    await expectOpenFailure("unavailable");
    fetchPage = () => rows([object(1, 1), object(1, 3), object(2, 1)]);
    await expectOpenFailure("unavailable");
    expect(rpcCalls()).toHaveLength(0);
  });

  it("rejects a posting that lands while opening the scenario", async () => {
    rpc = () => {
      ledger.push(object(3, 1));
      return receipt(scenario);
    };
    await expectOpenFailure("changed");
  });

  it("rejects grant, bearer and workspace changes during the RPC", async () => {
    const changes = [
      () => {
        membership = { ...grant, id: id(50) };
      },
      () =>
        verify.mockResolvedValue({ ...session, bearer: "Bearer fake-rotated" }),
      () => verify.mockResolvedValue({ ...session, companyId: id(51) }),
    ];
    for (const [index, change] of changes.entries()) {
      membership = grant;
      verify.mockResolvedValue(session);
      rpc = () => {
        change();
        return receipt(scenario);
      };
      await expect(openPrivateScenario(open)).rejects.toMatchObject({
        code: ["changed", "unauthenticated", "forbidden"][index],
      });
    }
  });

  it("rejects a revoked bearer before releasing the prefix", async () => {
    rpc = () => {
      getUser.mockResolvedValue({
        data: { user: null },
        error: new Error("synthetic"),
      });
      return receipt(scenario);
    };
    await expectOpenFailure("unauthenticated");
  });
});

describe.each([
  { name: "list", run: listPrivateScenarios, input: selection },
  { name: "open", run: openPrivateScenario, input: open },
])("$name read lifecycle", ({ run, input }) => {
  it("bounds a stalled RPC by the shared deadline", async () => {
    vi.useFakeTimers();
    let rpcSignal: AbortSignal | null | undefined;
    rpc = (_path, init) => {
      rpcSignal = init?.signal;
      return new Promise(() => {});
    };
    const check = expect(run(input)).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(10_001);
    await check;
    expect(rpcSignal?.aborted).toBe(true);
  });

  it("cancels a stalled RPC and releases no result", async () => {
    const cancellation = new AbortController();
    rpc = () => {
      cancellation.abort();
      return new Promise(() => {});
    };
    await expect(run(input, cancellation.signal)).rejects.toMatchObject({
      code: "unavailable",
    });
  });
});

describe("replayPrivateScenarios", () => {
  const copyId = id(5);
  const replay = { ...selection, scenarioIds: [scenarioId, copyId] };
  const preset = createSeriesAPreset();
  const original = { ...metadata, envelope: preset };
  const edited = structuredClone({
    ...original,
    id: copyId,
    ledger_revision: "2",
  });
  edited.envelope.inputs.financing.round.baseCash = "6000000";
  edited.envelope.inputs.financing.round.classId = "edited-round";
  edited.envelope.inputs.financing.round.checks[0].holderId = "edited-lead";

  function audited(
    read: (id: string) => Response | Promise<Response> = (id) =>
      receipt(id === copyId ? edited : original),
  ) {
    const requested: string[] = [];
    rpc = (path, init) => {
      expect(path).toBe("/rest/v1/rpc/open_private_scenario");
      const body = JSON.parse(String(init?.body));
      expect(body).toEqual({
        p_company_id: companyId,
        p_membership_id: grant.id,
        p_membership_updated_at: grant.updated_at,
        p_scenario_id: expect.any(String),
      });
      requested.push(body.p_scenario_id);
      return read(body.p_scenario_id);
    };
    return requested;
  }

  it("replays T03 under one grant and keeps the edited copy in requested order", async () => {
    const requested = audited();
    const beforeLedger = structuredClone(ledger);
    const beforeOriginal = structuredClone(original);
    const { scenarios, comparison } = await replayPrivateScenarios({
      ...replay,
      scenarioIds: [copyId, scenarioId],
    });
    expect(requested).toEqual([copyId, scenarioId]);
    expect(readWorkspaceGrant).toHaveBeenCalledTimes(3);
    expect(scenarios.map(({ metadata }) => metadata)).toEqual([
      { ...metadata, id: copyId, ledger_revision: "2" },
      metadata,
    ]);
    expect(scenarios.map(({ result }) => result.financing.round.price)).toEqual(
      ["3000000/2691941", seriesA.expected.financing.roundPriceUsd],
    );
    // Same conversion and pool, with 6M at the T03 cash price instead of 5M.
    expect(comparison).toMatchObject({
      before: { fullyDilutedShares: "18843587" },
      after: { fullyDilutedShares: "17946273" },
      holders: expect.arrayContaining([
        {
          id: "founders",
          before: expect.objectContaining({ shares: "9250000" }),
          after: expect.objectContaining({ shares: "9250000" }),
          shareChange: "0",
          percentagePointChange: "830015450000000/338172156601251",
          display: expect.any(Object),
        },
        expect.objectContaining({
          id: "edited-lead",
          before: expect.objectContaining({ present: true, shares: "3589254" }),
          after: expect.objectContaining({ present: false }),
          shareChange: "-3589254",
        }),
      ]),
      classes: expect.arrayContaining([
        expect.objectContaining({
          id: "round-preferred",
          before: expect.objectContaining({ present: false }),
          after: expect.objectContaining({
            present: true,
            shares: seriesA.expected.financing.wholeNewShares,
          }),
          shareChange: "4486568",
        }),
      ]),
    });
    expect(comparison?.holders.map(({ id }) => id)).toEqual(
      comparison?.holders.map(({ id }) => id).sort(),
    );
    expect(
      fetchMock.mock.calls.filter(([url]) =>
        new URL(String(url)).searchParams.has("offset"),
      ),
    ).toHaveLength(1);
    expect(ledger).toEqual(beforeLedger);
    expect(original).toEqual(beforeOriginal);
  });

  function ledgerCopy(id: string, revision: string) {
    return {
      ...metadata,
      id,
      ledger_revision: revision,
      envelope: {
        ...preset,
        inputs: {
          currency: "USD",
          baseline: {
            kind: "ledger",
            revision,
            asOf: "2024-03-01",
            pool: {
              kind: "existing-class",
              holderId: "pool",
              classId: "common",
            },
          },
          financing: {
            kind: "priced",
            pool: { kind: "fixed", timing: "pre-money", increaseShares: "0" },
            round: {
              valuation: { basis: "pre-money", amount: "1000" },
              baseCash: "500",
              checks: [{ holderId: "buyer", cash: "500" }],
              classId: "round",
            },
          },
        },
      },
    };
  }

  it("runs each ledger scenario against its own immutable posting prefix", async () => {
    function issuance(holderId: string) {
      return {
        id: "issue-" + holderId,
        object_type: "TX_STOCK_ISSUANCE",
        security_id: "security-" + holderId,
        custom_id: holderId,
        stakeholder_id: holderId,
        stock_class_id: "common",
        date: "2024-03-01",
        quantity: "100",
        share_price: { amount: "1", currency: "USD" },
        security_law_exemptions: [],
        stock_legend_ids: [],
      };
    }
    const [issuer, common] = classHistory.records;
    ledger = [object(1, 1, issuer), object(1, 2, common)];
    for (const [index, id] of ["first", "later", "latest"].entries()) {
      const holder = {
        id,
        object_type: "STAKEHOLDER",
        stakeholder_type: "INSTITUTION",
        name: { legal_name: "Fictional holder" },
      };
      ledger.push(
        object(index + 1, index === 0 ? 3 : 1, holder),
        object(index + 1, index === 0 ? 4 : 2, issuance(id)),
      );
    }
    const before = structuredClone(ledger);
    audited((id) => receipt(ledgerCopy(id, id === copyId ? "2" : "1")));
    const { scenarios, comparison } = await replayPrivateScenarios(replay);
    expect(scenarios.map(({ result }) => result.financing.round.price)).toEqual(
      ["10", "5"],
    );
    expect(comparison).toMatchObject({
      before: { fullyDilutedShares: "150" },
      after: { fullyDilutedShares: "300" },
      holders: expect.arrayContaining([
        expect.objectContaining({
          id: "later",
          before: expect.objectContaining({ present: false }),
          after: expect.objectContaining({ present: true, shares: "100" }),
          shareChange: "100",
          percentagePointChange: "100/3",
        }),
      ]),
    });
    expect(comparison?.holders.map(({ id }) => id)).not.toContain("latest");
    expect(ledger).toEqual(before);
  });

  it("replays one exact scenario with no comparison", async () => {
    const requested = audited();
    await expect(
      replayPrivateScenarios({ ...replay, scenarioIds: [scenarioId] }),
    ).resolves.toMatchObject({
      scenarios: [{ metadata, envelope: preset }],
      comparison: null,
    });
    expect(requested).toEqual([scenarioId]);
  });

  it.each([
    { scenarioIds: [] },
    { scenarioIds: [scenarioId, scenarioId] },
    { scenarioIds: [scenarioId, copyId, id(6)] },
    { scenarioIds: ["bad"] },
  ])(
    "rejects an invalid selection %# before Auth and I/O",
    async ({ scenarioIds }) => {
      await expect(
        replayPrivateScenarios({ ...replay, scenarioIds }),
      ).rejects.toMatchObject({ code: "invalid_request" });
      expect(verify).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      "wrong engine",
      { ...edited, envelope: { ...preset, engine_version: "old.v1" } },
      "unavailable",
    ],
    [
      "incomplete terms",
      { ...edited, envelope: { ...preset, inputs: {} } },
      "unavailable",
    ],
    [
      "unreconcilable terms",
      {
        ...edited,
        envelope: {
          ...preset,
          inputs: {
            ...preset.inputs,
            financing: {
              ...preset.inputs.financing,
              round: {
                ...preset.inputs.financing.round,
                valuation: { basis: "pre-money", amount: "0" },
              },
            },
          },
        },
      },
      "unavailable",
    ],
    ["substituted ID", original, "unavailable"],
    ["future revision", { ...edited, ledger_revision: "4" }, "changed"],
    [
      "revision mismatch",
      { ...ledgerCopy(copyId, "1"), ledger_revision: "2" },
      "changed",
    ],
  ])(
    "withholds the first result for a %s on the second",
    async (_label, copy, code) => {
      const requested = audited((id) =>
        receipt(id === copyId ? copy : original),
      );
      await expect(replayPrivateScenarios(replay)).rejects.toMatchObject({
        code,
      });
      expect(requested).toEqual([scenarioId, copyId]);
    },
  );

  it("denies ownership comparison on incompatible pool identities", async () => {
    const incompatible = structuredClone(edited);
    const { baseline } = incompatible.envelope.inputs;
    if (baseline.kind !== "hypothetical") throw new Error("Expected a preset");
    baseline.availablePool.holderId = "another-pool";
    audited((id) => receipt(id === copyId ? incompatible : original));
    await expect(replayPrivateScenarios(replay)).rejects.toMatchObject({
      code: "invalid_request",
    });
  });

  it("rejects another company and user before reading a copy", async () => {
    const requested = audited();
    await expect(
      replayPrivateScenarios({ ...replay, companyId: id(99) }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      replayPrivateScenarios({ ...replay, userId: id(99) }),
    ).rejects.toMatchObject({ code: "forbidden" });
    expect(requested).toEqual([]);
  });

  it.each([
    ["other owner's copy", new Response(null, { status: 404 }), "unavailable"],
    ["failed audit", new Response(null, { status: 500 }), "unavailable"],
    [
      "rollback",
      receipt(edited, { "Preference-Applied": "tx=rollback" }),
      "unavailable",
    ],
  ])(
    "withholds both results after a second receipt with %s",
    async (_label, denied, code) => {
      const requested = audited((id) =>
        id === copyId ? denied : receipt(original),
      );
      await expect(replayPrivateScenarios(replay)).rejects.toMatchObject({
        code,
      });
      expect(requested).toEqual([scenarioId, copyId]);
    },
  );

  it("does not dispatch the second read after a microsecond grant change", async () => {
    const requested = audited(() => {
      membership = { ...grant, updated_at: "2026-12-01T12:00:00.123457+00:00" };
      return receipt(original);
    });
    await expect(replayPrivateScenarios(replay)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(requested).toEqual([scenarioId]);
  });

  it("binds the second read to the original bearer", async () => {
    const requested = audited(() => {
      verifyWorkspace.mockResolvedValue({
        ...session,
        bearer: "Bearer fake-rotated",
        verified: { user: { id: userId, is_anonymous: false } },
      });
      return receipt(original);
    });
    await expect(replayPrivateScenarios(replay)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    expect(requested).toEqual([scenarioId]);
  });

  it("checks the live default workspace after T80 verifies the bearer", async () => {
    const requested = audited();
    getUser.mockImplementation(async () => {
      if (requested.length === 2) {
        // A lower company becomes the default while the old grant remains live.
        readWorkspaceGrant.mockReturnValue(new Response(null, { status: 403 }));
      }
      return {
        data: { user: { id: userId, is_anonymous: false } },
        error: null,
      };
    });
    await expect(replayPrivateScenarios(replay)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(requested).toEqual([scenarioId, copyId]);
  });

  it("denies a bearer revoked before disclosure", async () => {
    audited((id) => {
      if (id === copyId) {
        getUser.mockResolvedValue({
          data: { user: null },
          error: new Error("synthetic"),
        });
      }
      return receipt(id === copyId ? edited : original);
    });
    await expect(replayPrivateScenarios(replay)).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });

  it("cancels the pair while the second audit is pending", async () => {
    const cancellation = new AbortController();
    const requested = audited((id) => {
      if (id !== copyId) return receipt(original);
      cancellation.abort();
      return new Promise(() => {});
    });
    await expect(
      replayPrivateScenarios(replay, cancellation.signal),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(requested).toEqual([scenarioId, copyId]);
  });

  it("applies one deadline to the entire pair", async () => {
    vi.useFakeTimers();
    const requested = audited(async (id) => {
      await new Promise((resolve) => setTimeout(resolve, 6_000));
      return receipt(id === copyId ? edited : original);
    });
    const rejected = expect(
      replayPrivateScenarios(replay),
    ).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(10_001);
    await rejected;
    expect(requested).toEqual([scenarioId, copyId]);
  });
});
