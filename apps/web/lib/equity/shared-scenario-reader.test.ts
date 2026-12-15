import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getEquityLedgerSession,
  getEquityWorkerSession,
} from "../auth/session";
import { openSharedScenario } from "./shared-scenario-reader";

const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../auth/config", () => ({
  supabaseConfig: () => ({ url: "https://synthetic.example", key: "fake-key" }),
}));
vi.mock("../auth/session", () => ({
  getEquityLedgerSession: vi.fn(),
  getEquityWorkerSession: vi.fn(),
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
const requestId = id(5);
const grant = {
  company_id: companyId,
  user_id: userId,
  id: id(4),
  updated_at: "2026-12-01T12:00:00.123456+00:00",
  role: "finance",
  workspace_scopes: ["equity"],
};
const session = {
  status: "authorized" as const,
  companyId,
  userId,
  bearer: "Bearer fictional-recipient",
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

const input = {
  actor: {
    companyId,
    userId,
    membershipId: grant.id,
    membershipUpdatedAt: grant.updated_at,
  },
  requestId,
};
const fetchMock = vi.fn<typeof fetch>();
const verifySession = vi.mocked(getEquityLedgerSession);
const verifyWorkspace = vi.mocked(getEquityWorkerSession);
const readWorkspace = vi.fn<() => Response>();
const readPage = vi.fn<() => Response>();
const readShare = vi.fn<() => Response | Promise<Response>>();
let ledger: ReturnType<typeof object>[];
let membership: typeof grant;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  session.expiry = Date.now() + 60_000;
  verifySession.mockResolvedValue(session);
  verifyWorkspace.mockResolvedValue({
    ...session,
    verified: { user: { id: userId, is_anonymous: false } },
  } as Awaited<ReturnType<typeof getEquityWorkerSession>>);
  getUser.mockResolvedValue({
    data: { user: { id: userId, is_anonymous: false } },
    error: null,
  });
  ledger = [object(1, 1), object(1, 2), object(2, 1)];
  membership = grant;
  readPage.mockImplementation(() => rows(ledger));
  readWorkspace.mockImplementation(() => receipt(membership));
  readShare.mockImplementation(() => receipt(scenario));
  fetchMock.mockImplementation(async (request, init) => {
    const url = new URL(String(request));
    expect(url.origin).toBe("https://synthetic.example");
    expect(init).toMatchObject({
      cache: "no-store",
      redirect: "error",
      headers: { Authorization: session.bearer, apikey: "fake-key" },
    });
    const grantArgs = {
      p_company_id: companyId,
      p_membership_id: grant.id,
      p_membership_updated_at: grant.updated_at,
    };
    switch (url.pathname) {
      case "/rest/v1/rpc/read_equity_workspace_grant":
        expect(url.search).toBe("");
        expect(init?.method).toBe("POST");
        expect(JSON.parse(String(init?.body))).toEqual({
          ...grantArgs,
          p_actor_id: userId,
        });
        return readWorkspace();
      case "/rest/v1/rpc/open_shared_scenario":
        expect(url.search).toBe("");
        expect(init?.method).toBe("POST");
        expect(JSON.parse(String(init?.body))).toEqual({
          ...grantArgs,
          p_request_id: requestId,
        });
        return readShare();
      case "/rest/v1/memberships":
        expect(url.searchParams.get("user_id")).toBe("eq." + userId);
        expect(url.searchParams.get("company_id")).toBe("eq." + companyId);
        return rows([membership]);
      case "/rest/v1/ocf_objects": {
        expect(url.searchParams.get("company_id")).toBe("eq." + companyId);
        if (url.searchParams.get("limit") === "1") {
          const head = ledger.at(-1);
          return rows(head ? [headOf(head)] : [], ledger.length);
        }
        expect(url.searchParams.get("ledger_revision")).toBe(
          "lte." + ledger.at(-1)?.ledger_revision,
        );
        return readPage();
      }
      default:
        throw new Error("Unexpected synthetic operation");
    }
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function expectDenied(code: string) {
  await expect(openSharedScenario(input)).rejects.toMatchObject({ code });
}

describe("openSharedScenario", () => {
  it("audits both opens for a read-only recipient", async () => {
    const result = await openSharedScenario(input);
    expect(result).toEqual({
      scenario,
      ledger: { companyId, revision: "1", objects: ledger.slice(0, 2) },
    });
    expect(readShare).toHaveBeenCalledTimes(2);
    expect(readWorkspace).toHaveBeenCalledTimes(3);
    const [firstOpen, finalOpen] = readShare.mock.invocationCallOrder;
    const page = readPage.mock.invocationCallOrder[0] ?? 0;
    expect(firstOpen).toBeLessThan(page);
    expect(finalOpen).toBeGreaterThan(page);
  });

  it("keeps revision zero empty even after postings", async () => {
    readShare.mockImplementation(() =>
      receipt({ ...scenario, ledger_revision: "0" }),
    );
    const { ledger: result } = await openSharedScenario(input);
    expect(result).toEqual({ companyId, revision: "0", objects: [] });
  });

  it("rejects a malformed request or a foreign session", async () => {
    await expect(
      openSharedScenario({ ...input, requestId: "malformed" }),
    ).rejects.toMatchObject({ code: "invalid_request" });
    verifySession.mockResolvedValue({ ...session, userId: id(99) });
    await expectDenied("forbidden");
    expect(readShare).not.toHaveBeenCalled();
  });

  it("requires the exact current Equity read grant", async () => {
    membership = { ...grant, workspace_scopes: ["record"] };
    await expectDenied("forbidden");
    membership = { ...grant, updated_at: "2026-12-01T12:00:00.123457+00:00" };
    await expectDenied("forbidden");
    expect(readShare).not.toHaveBeenCalled();
  });

  it("denies a forwarded link despite Equity read permission", async () => {
    readShare.mockImplementationOnce(() => new Response(null, { status: 404 }));
    await expectDenied("unavailable");
    expect(readPage).not.toHaveBeenCalled();
  });

  it("rechecks T43 after revocation during ledger preparation", async () => {
    let revoked = false;
    readShare.mockImplementation(() =>
      revoked ? new Response(null, { status: 404 }) : receipt(scenario),
    );
    readPage.mockImplementationOnce(() => {
      revoked = true;
      return rows(ledger);
    });
    await expectDenied("unavailable");
    expect(readShare).toHaveBeenCalledTimes(2);
  });

  it("rechecks T43 after expiry during ledger preparation", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const expiresAt = Date.now() + 1_000;
    readShare.mockImplementation(() =>
      Date.now() >= expiresAt
        ? new Response(null, { status: 404 })
        : receipt(scenario),
    );
    readPage.mockImplementationOnce(() => {
      vi.setSystemTime(expiresAt);
      return rows(ledger);
    });
    await expectDenied("unavailable");
    expect(readShare).toHaveBeenCalledTimes(2);
  });

  it("rejects a grant changed during ledger preparation", async () => {
    readPage.mockImplementationOnce(() => {
      membership = { ...grant, id: id(99) };
      return rows(ledger);
    });
    await expectDenied("changed");
    expect(readShare).toHaveBeenCalledTimes(1);
  });

  it("rechecks the original session after the last open", async () => {
    readShare.mockImplementationOnce(() => receipt(scenario));
    readShare.mockImplementationOnce(() => {
      verifyWorkspace.mockResolvedValue({
        ...session,
        bearer: "Bearer rotated",
        verified: { user: { id: userId, is_anonymous: false } },
      } as Awaited<ReturnType<typeof getEquityWorkerSession>>);
      return receipt(scenario);
    });
    await expectDenied("unauthenticated");
  });

  it("denies a workspace switch with the old grant intact", async () => {
    readWorkspace
      .mockImplementationOnce(() => receipt(grant))
      .mockImplementationOnce(() => receipt(grant))
      .mockImplementationOnce(() => new Response(null, { status: 403 }));
    await expectDenied("forbidden");
    expect(readShare).toHaveBeenCalledTimes(2);
  });

  it("rejects substituted IDs or inputs in the final receipt", async () => {
    readShare.mockImplementationOnce(() => receipt(scenario));
    readShare.mockImplementationOnce(() =>
      receipt({ ...scenario, id: id(99) }),
    );
    await expectDenied("changed");
    readShare.mockImplementationOnce(() => receipt(scenario));
    readShare.mockImplementationOnce(() =>
      receipt({ ...scenario, envelope: { ...scenario.envelope, inputs: {} } }),
    );
    await expectDenied("changed");
  });

  it.each([
    { ...scenario, ledger_revision: 1 },
    { ...scenario, envelope: { ...scenario.envelope, inputs: [] } },
    { ...scenario, request_id: requestId },
  ])("rejects a malformed audited receipt", async (badReceipt) => {
    readShare.mockImplementationOnce(() => receipt(badReceipt));
    await expectDenied("unavailable");
    expect(readPage).not.toHaveBeenCalled();
  });

  it.each(["tx=rollback", "tx=commit, tx=rollback"])(
    "rejects a %s response before ledger access",
    async (preference) => {
      readShare.mockImplementationOnce(() =>
        receipt(scenario, { "Preference-Applied": preference }),
      );
      await expectDenied("unavailable");
      expect(readPage).not.toHaveBeenCalled();
    },
  );

  it("rejects a future saved revision and an incomplete snapshot", async () => {
    readShare.mockImplementationOnce(() =>
      receipt({ ...scenario, ledger_revision: "3" }),
    );
    await expectDenied("changed");
    readPage.mockImplementationOnce(() => rows(ledger.slice(1), ledger.length));
    await expectDenied("unavailable");
  });

  it("rejects a new ledger head during preparation", async () => {
    readPage.mockImplementationOnce(() => {
      const response = rows(ledger);
      ledger.push(object(3, 1));
      return response;
    });
    await expectDenied("changed");
    expect(readShare).toHaveBeenCalledTimes(1);
  });

  it("fails closed if the final audited open fails", async () => {
    readShare.mockImplementationOnce(() => receipt(scenario));
    readShare.mockImplementationOnce(() => new Response(null, { status: 500 }));
    await expectDenied("unavailable");
    expect(readShare).toHaveBeenCalledTimes(2);
  });

  it("bounds a stalled final open by the T80 deadline", async () => {
    vi.useFakeTimers();
    readShare.mockImplementationOnce(() => receipt(scenario));
    readShare.mockImplementationOnce(() => new Promise(() => {}));
    const check = expectDenied("timeout");
    await vi.advanceTimersByTimeAsync(10_001);
    await check;
    expect(readShare).toHaveBeenCalledTimes(2);
  });

  it("cancels the open during preparation", async () => {
    const controller = new AbortController();
    readPage.mockImplementationOnce(() => {
      controller.abort();
      return rows(ledger);
    });
    await expect(
      openSharedScenario(input, controller.signal),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(readShare).toHaveBeenCalledTimes(1);
  });
});
