import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEquityLedgerSession } from "../auth/session";
import {
  listPrivateScenarios,
  openPrivateScenario,
} from "./private-scenario-reader";

const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../auth/config", () => ({
  supabaseConfig: () => ({ url: "https://synthetic.example", key: "fake-key" }),
}));
vi.mock("../auth/session", () => ({ getEquityLedgerSession: vi.fn() }));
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

function object(revision: number, position: number) {
  const ocfId = "fictional-" + revision + "-" + position;
  return {
    company_id: companyId,
    id: id(1000 + revision * 100 + position),
    ledger_revision: String(revision),
    position,
    source: "native",
    object_type: "STOCK_ISSUANCE",
    ocf_id: ocfId,
    payload: {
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
