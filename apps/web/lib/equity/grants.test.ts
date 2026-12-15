import {
  buildOcfIndex,
  decodeProposalJsonBytes,
} from "@opencharter/equity/server";
import { validateOcfObject } from "@opencharter/equity/validation";
import { beforeEach, expect, it, vi } from "vitest";
import { grantsFixture } from "../../e2e/equity-grants-fixture";
import { readGrantReview } from "./grants";
import { EquityLedgerReadError } from "./ledger-read";

const { getSessionUser, readBoundEquityLedgerWithEvidence } = vi.hoisted(
  () => ({
    getSessionUser: vi.fn(),
    readBoundEquityLedgerWithEvidence: vi.fn(),
  }),
);

vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({ getSessionUser }));
vi.mock("./ledger-read", async () => {
  const { EquityLedgerReadError } =
    await import("@opencharter/core/server/equity-ledger");
  return { EquityLedgerReadError, readBoundEquityLedgerWithEvidence };
});

const companyId = "a0000000-0000-4000-8000-000000000001";
const userId = "a0000000-0000-4000-8000-000000000002";
const instrument = {
  document_id: "c0000000-0000-4000-8000-000000000001",
  document_version_id: "c0000000-0000-4000-8000-000000000002",
};
const { plan, grant, stock, adjustment, acceleration } = grantsFixture;
const objects = grantsFixture.objects.map((payload, position) => ({
  id: `b0000000-0000-4000-8000-${String(position).padStart(12, "0")}`,
  company_id: companyId,
  ocf_id: payload.id,
  object_type: payload.object_type,
  ledger_revision: "1",
  position: position + 1,
  source: "native",
  payload,
}));
const postedEvidence = objects
  .filter(({ object_type }) => object_type.startsWith("TX_"))
  .map(({ id, ocf_id }) => ({
    transaction_id: ocf_id,
    transaction_row_id: id,
    instrument:
      [
        grant.id,
        grantsFixture.awardTransfer.id,
        grantsFixture.stockTransfer.id,
      ].includes(ocf_id)
        ? instrument
        : null,
    consent: null,
  }));
const snapshot = { companyId, revision: "1", objects, postedEvidence };
const selection = {
  role: "finance",
  workspaceScopes: ["equity"],
  revision: "1",
};

beforeEach(() => {
  vi.resetAllMocks();
  getSessionUser.mockResolvedValue({ id: userId, is_anonymous: false });
  readBoundEquityLedgerWithEvidence.mockResolvedValue({ snapshot, selection });
});

it("has a valid fictional OCF fixture", () => {
  for (const record of grantsFixture.objects) {
    expect(validateOcfObject(record), record.id).toMatchObject({ ok: true });
  }
  expect(
    buildOcfIndex(grantsFixture.objects, grantsFixture.fixedDate),
  ).toMatchObject({ ok: true });
});

it.each([
  ["2024-09-30", "80", "0", "25", "0", "40", false],
  ["2024-10-01", "80", "0", "25", "0", "40", false],
  ["2024-10-02", "80", "10", "35", "0", "40", false],
  ["2024-11-30", "80", "10", "35", "0", "40", false],
  ["2024-12-01", "100", "10", "55", "10", "30", true],
  ["2025-05-31", "100", "10", "55", "10", "30", true],
  ["2025-06-01", "100", "10", "55", "40", "0", true],
] as const)(
  "replays the pool and original grant through %s",
  async (date, authorized, returned, available, vested, unvested, adjusted) => {
    const data = await readGrantReview(companyId, date);
    expect(readBoundEquityLedgerWithEvidence).toHaveBeenCalledExactlyOnceWith(
      { mode: "initial", companyId, userId },
      decodeProposalJsonBytes,
    );
    expect(data.status).toBe("ready");
    if (data.status !== "ready") return;
    expect(data.plans).toMatchObject({
      ok: true,
      value: [{ authorized, returned, available, charged: "55" }],
    });
    const grants = data.byPlan.get(plan.id);
    const option = grants?.find(({ issuance }) => issuance.id === grant.id);
    expect(option?.outstanding).toMatchObject([
      { vestedQuantity: vested, unvestedQuantity: unvested },
    ]);
    expect(option?.events.some(({ id }) => id === acceleration.id)).toBe(
      adjusted,
    );
    expect(option?.followUps.map(({ code }) => code)).toContain(
      "grant_409a_review",
    );
    const restricted = grants?.find(({ issuance }) => issuance.id === stock.id);
    expect(restricted?.followUps.map(({ code }) => code)).toContain(
      "restricted_stock_83b_review",
    );
    expect(data.evidence.get(grant.id)).toMatchObject({
      instrument,
      consent: null,
    });
    expect(data.evidence.has(adjustment.id)).toBe(adjusted);
  },
);

it("uses the fixed schedule and positions through the selected date", async () => {
  const {
    fixedGrant,
    fixedDate,
    transferDate,
    awardSuccessor,
    awardTransfer,
    holderA,
    holderB,
  } = grantsFixture;
  const expectedDates = [
    ["2025-06-14", fixedGrant, holderA, "0", undefined],
    [transferDate, awardSuccessor, holderB, "0", awardTransfer],
    [fixedDate, awardSuccessor, holderB, "3", awardTransfer],
  ] as const;

  for (const [date, issuance, holder, vested, parent] of expectedDates) {
    const data = await readGrantReview(companyId, date);
    expect(data).toMatchObject({ status: "ready", vestingAvailable: true });
    if (data.status !== "ready") continue;
    const grants = data.byPlan.get(plan.id);
    const option = grants?.find(
      ({ issuance }) => issuance.id === fixedGrant.id,
    );
    expect(option).toMatchObject({
      originalGranteeName: holderA.name.legal_name,
      awardInstallments: [
        { date: fixedDate, quantity: "3" },
        { date: "2025-08-01", quantity: "9" },
      ],
      outstanding: [
        {
          award: { issuance },
          holderName: holder.name.legal_name,
          vestedQuantity: vested,
        },
      ],
    });
    expect(option?.outstanding[0]?.parent).toEqual(parent);
    if (parent) {
      expect(data.evidence.get(parent.id)).toMatchObject({ instrument });
    } else {
      expect(data.evidence.has(awardTransfer.id)).toBe(false);
    }
    expect(grants?.filter(({ kind }) => kind === "stock")).toMatchObject([
      { issuance: stock },
    ]);
    expect(
      grants?.some(({ issuance }) => issuance.id === awardSuccessor.id),
    ).toBe(false);
  }
});

it("keeps a contingent v2 schedule pending", async () => {
  const { contingentGrant } = grantsFixture;
  const data = await readGrantReview(companyId, "2025-06-14");
  expect(data).toMatchObject({ status: "ready", vestingAvailable: true });
  if (data.status !== "ready") return;

  const grant = data.byPlan
    .get(plan.id)
    ?.find(({ issuance }) => issuance.id === contingentGrant.id);
  expect(grant).toMatchObject({
    commencementPending: true,
    awardInstallments: [],
    outstanding: [{ vestedQuantity: "0", unvestedQuantity: "8" }],
  });
});

it("shows the current stock holder and transfer evidence at the cutoff", async () => {
  const { holderA, holderB, stockSuccessor, stockTransfer } = grantsFixture;
  for (const [date, issuance, holder] of [
    ["2025-06-14", stock, holderA],
    [stockTransfer.date, stockSuccessor, holderB],
  ] as const) {
    const data = await readGrantReview(companyId, date);
    expect(data).toMatchObject({ status: "ready", vestingAvailable: true });
    if (data.status !== "ready") continue;

    expect(
      data.byPlan.get(plan.id)?.filter(({ kind }) => kind === "stock"),
    ).toMatchObject([{ issuance: stock }]);
    expect(data.currentStock).toMatchObject([
      {
        position: {
          issuance,
          quantity: "5",
          securityId: issuance.security_id,
          stakeholderId: holder.id,
        },
        holderName: holder.name.legal_name,
        originAllocation: {
          kind: "resolved",
          originSecurityIds: [stock.security_id],
          includesUntrackedStock: false,
        },
        vesting: {
          kind: "resolved",
          vestedQuantity: "2",
          unvestedQuantity: "3",
        },
      },
    ]);
    const transferred = date === stockTransfer.date;
    expect(data.currentStock[0]?.sources.map(({ id }) => id)).toEqual(
      transferred ? [issuance.id, stockTransfer.id] : [stock.id],
    );
    expect(data.evidence.get(stockTransfer.id)?.instrument).toEqual(
      transferred ? instrument : undefined,
    );
  }
});

it("preserves mixed and uncertain stock origins independently of vesting", async () => {
  const {
    combined,
    consolidation,
    partialTransfer,
    stockBalance,
    stockRecipient,
  } = grantsFixture;
  const mixed = await readGrantReview(companyId, consolidation.date);
  const uncertain = await readGrantReview(companyId, partialTransfer.date);
  const vested = await readGrantReview(companyId, "2025-08-01");
  expect(mixed.status).toBe("ready");
  expect(uncertain.status).toBe("ready");
  expect(vested.status).toBe("ready");
  if (
    mixed.status !== "ready" ||
    uncertain.status !== "ready" ||
    vested.status !== "ready"
  )
    return;

  expect(mixed.currentStock).toMatchObject([
    {
      position: { securityId: combined.security_id, quantity: "8" },
      originAllocation: {
        kind: "resolved",
        originSecurityIds: [stock.security_id],
        includesUntrackedStock: true,
      },
      vesting: { kind: "resolved", vestedQuantity: "5", unvestedQuantity: "3" },
    },
  ]);
  const originAllocation = {
    kind: "unresolved",
    possibleSecurityIds: [stock.security_id],
    mayIncludeUntrackedStock: true,
    unresolvedMovementIds: [partialTransfer.id],
  };
  const expectedPositions = [stockBalance, stockRecipient].map((issuance) => ({
    position: { securityId: issuance.security_id, quantity: issuance.quantity },
    originAllocation,
  }));
  expect(uncertain.currentStock).toMatchObject(
    expectedPositions.map((entry) => ({
      ...entry,
      vesting: {
        kind: "unresolved",
        reason: "unallocated_movement",
        sourceId: partialTransfer.id,
      },
    })),
  );
  expect(vested.currentStock).toMatchObject(
    expectedPositions.map((entry) => ({
      ...entry,
      vesting: {
        kind: "resolved",
        vestedQuantity: entry.position.quantity,
        unvestedQuantity: "0",
      },
    })),
  );
});

it("preserves the fixed schedule and caps the award balance at expiry", async () => {
  const { fixedGrant, fixedDate } = grantsFixture;
  const onExpiry = await readGrantReview(companyId, fixedGrant.expiration_date);
  const afterExpiry = await readGrantReview(companyId, "2025-08-01");
  expect(onExpiry).toMatchObject({ status: "ready", vestingAvailable: true });
  expect(afterExpiry).toMatchObject({
    status: "ready",
    vestingAvailable: true,
  });
  if (onExpiry.status !== "ready" || afterExpiry.status !== "ready") return;

  const active = onExpiry.byPlan
    .get(plan.id)
    ?.find(({ issuance }) => issuance.id === fixedGrant.id);
  expect(active).toMatchObject({
    expired: [],
    outstanding: [{ vestedQuantity: "3", exercisableQuantity: "3" }],
  });

  const expired = afterExpiry.byPlan
    .get(plan.id)
    ?.find(({ issuance }) => issuance.id === fixedGrant.id);
  expect(expired).toMatchObject({
    expiresOn: fixedGrant.expiration_date,
    outstanding: [],
    expired: [
      {
        vestedQuantity: "3",
        unvestedQuantity: "9",
        exercisableQuantity: "0",
      },
    ],
    awardInstallments: [
      { date: fixedDate, quantity: "3" },
      { date: "2025-08-01", quantity: "9" },
    ],
  });
});

it("attributes a delayed settlement to the transferee from release until settlement", async () => {
  const { rsu, rsuSuccessor, rsuRelease, holderB } = grantsFixture;
  for (const [date, outstanding, pending] of [
    [rsuSuccessor.date, 1, 0],
    [rsuRelease.date, 0, 1],
    ["2025-07-05", 0, 1],
    [rsuRelease.settlement_date, 0, 0],
  ] as const) {
    const data = await readGrantReview(companyId, date);
    expect(data).toMatchObject({ status: "ready", vestingAvailable: true });
    if (data.status !== "ready") continue;
    const grant = data.byPlan
      .get(plan.id)
      ?.find(({ issuance }) => issuance.id === rsu.id);
    expect(grant?.outstanding).toHaveLength(outstanding);
    expect(grant?.pending).toHaveLength(pending);
    if (pending) {
      expect(grant?.pending[0]).toMatchObject({
        holderId: holderB.id,
        holderName: holderB.name.legal_name,
        quantity: rsu.quantity,
        settlesOn: rsuRelease.settlement_date,
        transactionId: rsuRelease.id,
      });
    }
  }
});

it("keeps only original RSA issuances when vesting reconciliation fails", async () => {
  readBoundEquityLedgerWithEvidence.mockResolvedValueOnce({
    selection,
    snapshot: {
      ...snapshot,
      objects: objects.map((row) =>
        row.ocf_id === acceleration.id
          ? { ...row, payload: { ...acceleration, quantity: "41" } }
          : row,
      ),
    },
  });
  const data = await readGrantReview(companyId, grantsFixture.transferDate);
  expect(data).toMatchObject({ status: "ready", vestingAvailable: false });
  if (data.status !== "ready") return;
  const restricted = data.byPlan
    .get(plan.id)
    ?.filter(({ kind }) => kind === "stock");
  expect(restricted).toMatchObject([{ issuance: stock }]);
});

it("withholds data after denial or incomplete evidence", async () => {
  readBoundEquityLedgerWithEvidence
    .mockRejectedValueOnce(new EquityLedgerReadError("forbidden"))
    .mockResolvedValueOnce({
      selection: { ...selection, workspaceScopes: ["record"] },
      snapshot,
    })
    .mockResolvedValueOnce({
      selection,
      snapshot: { ...snapshot, postedEvidence: postedEvidence.slice(1) },
    });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await expect(readGrantReview(companyId, "2024-12-01")).resolves.toEqual({
      status: "unavailable",
    });
  }
});
