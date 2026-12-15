import {
  SCENARIO_ENGINE_VERSION,
  type SimulationEnvelope,
} from "@opencharter/equity/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openEquityLedgerSession } from "../../../../lib/equity/ledger-read";
import { readScenarioJson } from "../../../../lib/equity/private-scenario-transport";
import { openSharedScenario } from "../../../../lib/equity/shared-scenario-reader";
import {
  allowsSharedScenarioOpen,
  readSharedResult,
  sharedScenarioLink,
} from "./shared-scenario";

vi.mock("server-only", () => ({}));
vi.mock("../../../../lib/equity/ledger-read", async () => {
  const core = await import("@opencharter/core/server/equity-ledger");
  return {
    EquityLedgerReadError: core.EquityLedgerReadError,
    openEquityLedgerSession: vi.fn(),
  };
});
vi.mock(
  "../../../../lib/equity/private-scenario-transport",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../../../../lib/equity/private-scenario-transport")
    >()),
    readScenarioJson: vi.fn(),
  }),
);
vi.mock("../../../../lib/equity/shared-scenario-reader", () => ({
  openSharedScenario: vi.fn(),
}));

const companyId = "00000000-0000-4000-8000-000000000001";
const requestId = "00000000-0000-4000-8000-000000000002";
const userId = "00000000-0000-4000-8000-000000000003";
const grantId = "00000000-0000-4000-8000-000000000004";
const version = "2026-12-01T00:00:00.123456+00:00";
const link = { companyId, requestId };
const grant = {
  company_id: companyId,
  user_id: userId,
  id: grantId,
  updated_at: version,
  role: "finance",
  workspace_scopes: ["equity"],
};
const envelope: SimulationEnvelope = {
  version: 1,
  engine_version: SCENARIO_ENGINE_VERSION,
  inputs: {
    currency: "USD",
    baseline: {
      kind: "hypothetical",
      basisClassId: "common",
      fullyDilutedShares: "100",
      holders: [{ id: "founder", shares: "100" }],
      classes: [{ id: "common", shares: "100" }],
      availablePool: { holderId: "reserve", classId: "common", shares: "0" },
      grantedShares: "0",
      outstanding: [
        { classId: "common", shares: "100", reportingShares: "100" },
      ],
    },
    financing: {
      kind: "priced",
      pool: { kind: "fixed", timing: "pre-money", increaseShares: "0" },
      round: {
        classId: "preferred",
        baseCash: "60",
        valuation: { basis: "pre-money", amount: "300" },
        checks: [],
        remainderHolderId: "buyer",
      },
    },
  },
};
const share = {
  scenario: {
    id: requestId,
    name: "Fictional round",
    ledger_revision: "0",
    created_at: version,
    envelope,
  },
  ledger: { companyId, revision: "0", objects: [] },
};

const openShare = vi.mocked(openSharedScenario);
const readGrant = vi.mocked(readScenarioJson);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(openEquityLedgerSession).mockResolvedValue({
    url: "https://synthetic.example",
    key: "fictional",
    bearer: "Bearer fictional",
    expiry: Date.now() + 10_000,
    verifyBearer: async () => {},
  });
  readGrant.mockResolvedValue([grant]);
  openShare.mockResolvedValue(share);
});

describe("shared scenario links", () => {
  it("accepts only the two canonical UUIDs", () => {
    expect(sharedScenarioLink(link)).toEqual(link);
    for (const query of [
      { companyId },
      { ...link, requestId: "bad-id" },
      { ...link, requestId: [requestId, grantId] },
      { ...link, companyId: [companyId, companyId] },
      { ...link, scenarioId: grantId },
    ]) {
      expect(sharedScenarioLink(query)).toBeNull();
    }
  });

  it("requires a same-origin open without speculative headers", () => {
    const direct = new Headers({ "sec-fetch-site": "same-origin" });
    expect(allowsSharedScenarioOpen(direct)).toBe(true);
    expect(allowsSharedScenarioOpen(new Headers())).toBe(false);
    for (const [name, value] of [
      ["sec-fetch-site", "cross-site"],
      ["sec-fetch-site", "same-site"],
      ["next-router-prefetch", "1"],
      ["next-router-segment-prefetch", "/_tree"],
      ["purpose", "prefetch"],
      ["sec-purpose", "prefetch;prerender"],
    ]) {
      const headers = new Headers(direct);
      headers.set(name, value);
      expect(allowsSharedScenarioOpen(headers)).toBe(false);
    }
  });
});

describe("shared result", () => {
  it("recomputes a hypothetical envelope after the audited open", async () => {
    await expect(readSharedResult(link, userId)).resolves.toMatchObject({
      name: share.scenario.name,
      result: {
        baseline: { source: { kind: "hypothetical" } },
        ownership: { after: { fullyDilutedShares: "120" } },
      },
    });
    expect(openShare).toHaveBeenCalledWith(
      {
        actor: {
          companyId,
          userId,
          membershipId: grantId,
          membershipUpdatedAt: version,
        },
        requestId,
      },
      expect.any(AbortSignal),
    );
  });

  it("denies a conflicting membership before opening the share", async () => {
    readGrant.mockResolvedValueOnce([{ ...grant, user_id: companyId }]);
    await expect(readSharedResult(link, userId)).resolves.toBeNull();
    expect(openShare).not.toHaveBeenCalled();
  });

  it.each(["expired", "revoked", "changed", "unaudited"])(
    "withholds results from a denied read (%s)",
    async (reason) => {
      openShare.mockRejectedValueOnce(new Error(reason));
      await expect(readSharedResult(link, userId)).resolves.toBeNull();
    },
  );

  it("denies unsupported envelopes and mismatched revisions", async () => {
    for (const invalid of [
      { ...envelope, engine_version: "fictional-future" },
      { ...envelope, version: 2 },
      { ...envelope, inputs: { extra: "fictional private input" } },
    ]) {
      openShare.mockResolvedValueOnce({
        ...share,
        scenario: { ...share.scenario, envelope: invalid },
      } as Awaited<ReturnType<typeof openSharedScenario>>);
      await expect(readSharedResult(link, userId)).resolves.toBeNull();
    }
    openShare.mockResolvedValueOnce({
      ...share,
      ledger: { ...share.ledger, revision: "1" },
    });
    await expect(readSharedResult(link, userId)).resolves.toBeNull();
  });
});
