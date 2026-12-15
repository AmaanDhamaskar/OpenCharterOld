import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import terms from "../test/golden/class-history.json";
import type { OcfJsonObject } from "./ocf/json-input.ts";
import { computeProposalIdentity } from "./ocf/proposal-identity.ts";
import {
  checkLedger,
  parseApprovedEquityProposal,
  parsePendingEquityProposal,
} from "./server.ts";

const uuid = (value: number) =>
  "00000000-0000-4000-8000-" + value.toString(16).padStart(12, "0");
const companyId = uuid(1);
const [issuer, common, preferred] = terms.records;
const formation = "2020-01-01";
const date = "2024-06-15";
const later = "2024-06-16";
const asOf = "2025-12-31";
const price = { amount: "0.125", currency: "USD" };

const plan = {
  id: "plan",
  object_type: "STOCK_PLAN",
  plan_name: "Fictional plan",
  stock_class_ids: ["common"],
  initial_shares_reserved: "5",
};
const base = [
  {
    ...issuer,
    formation_date: formation,
    initial_shares_authorized: "UNLIMITED",
  },
  { ...common, board_approval_date: formation },
  preferred,
  {
    id: "holder",
    object_type: "STAKEHOLDER",
    stakeholder_type: "INDIVIDUAL",
    name: { legal_name: "Fictional holder" },
  },
  plan,
];

type LedgerRecord = { id: string; object_type: string };
const instrument = { document_id: uuid(20), document_version_id: uuid(21) };
const consent = { document_id: uuid(22), document_version_id: uuid(23) };

function ledger<T extends LedgerRecord>(
  records: readonly T[],
  unlinked: readonly string[] = [],
) {
  const objects = records.map((payload, index) => ({
    company_id: companyId,
    id: uuid(index + 100),
    ledger_revision: "1",
    position: index + 1,
    object_type: payload.object_type,
    ocf_id: payload.id,
    payload,
  }));
  const postedEvidence = objects.flatMap((row) =>
    row.object_type.startsWith("TX_") || row.object_type.startsWith("CE_")
      ? [
          {
            transaction_id: row.ocf_id,
            transaction_row_id: row.id,
            instrument: unlinked.includes(row.ocf_id) ? null : instrument,
            consent,
          },
        ]
      : [],
  );
  return {
    companyId,
    revision: records.length ? "1" : "0",
    objects,
    postedEvidence,
  };
}

function original(id: string, quantity: string, issuedOn = date) {
  return {
    id,
    date: issuedOn,
    security_id: `security-${id}`,
    custom_id: id,
    stakeholder_id: "holder",
    quantity,
    security_law_exemptions: [],
  };
}

function stock(id: string, quantity: string, issuedOn = date) {
  return {
    ...original(id, quantity, issuedOn),
    object_type: "TX_STOCK_ISSUANCE",
    stock_class_id: "common",
    stock_legend_ids: [],
    share_price: price,
  };
}

function option(
  id: string,
  target: { stock_class_id?: string; stock_plan_id?: string } = {
    stock_class_id: "common",
  },
) {
  return {
    ...original(id, "10"),
    object_type: "TX_PLAN_SECURITY_ISSUANCE",
    compensation_type: "OPTION_ISO",
    exercise_price: price,
    expiration_date: "2024-12-31",
    termination_exercise_windows: [],
    ...target,
  };
}

function valuation(
  id: string,
  effective_date: string,
  stock_class_id = "common",
) {
  return {
    id,
    object_type: "VALUATION",
    valuation_type: "409A",
    stock_class_id,
    effective_date,
    board_approval_date: effective_date,
    price_per_share: price,
  };
}

function checked(result: ReturnType<typeof checkLedger>) {
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

it("retains exact class and issuer excesses and the resolved class interval", () => {
  const originalLimit = "9007199254740992.5";
  const revision = ledger([
    { ...base[0], initial_shares_authorized: "9007199254740992" },
    { ...base[1], initial_shares_authorized: originalLimit },
    ...base.slice(2),
    stock("large-issue", "9007199254740993"),
    {
      id: "class-cap-raised",
      object_type: "TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT",
      stock_class_id: "common",
      new_shares_authorized: "9007199254740993",
      date: later,
    },
  ]);
  const initial = checked(checkLedger(revision, date));
  expect(initial.findings).toMatchObject([
    {
      code: "authorized_share_limit_exceeded",
      subjectId: "common",
      sourceIds: ["common", "large-issue"],
      calculation: {
        authorizedShares: "18014398509481985/2",
        outstandingShares: "9007199254740993",
        excessShares: "1/2",
      },
    },
    {
      code: "authorized_share_limit_exceeded",
      subjectId: "issuer",
      calculation: { excessShares: "1" },
    },
  ]);
  expect(initial.historicalFindings).toEqual([]);

  const subsequent = checked(checkLedger(revision, asOf));
  expect(subsequent.findings).toMatchObject([
    { subjectId: "issuer", date: asOf },
  ]);
  expect(subsequent.historicalFindings).toMatchObject([
    {
      status: "resolved",
      finding: {
        date,
        subjectId: "common",
        calculation: { excessShares: "1/2" },
      },
      closing: {
        date: later,
        excessShares: "0",
        sourceIds: ["class-cap-raised", "common", "large-issue"],
      },
    },
  ]);
});

it("reports a missing authorization independently of the outstanding balance", () => {
  const revision = ledger([{ ...issuer, formation_date: formation }]);
  const result = checked(checkLedger(revision, date));
  expect(result.findings).toMatchObject([
    {
      code: "authorization_unknown",
      severity: "review",
      calculation: {
        authorizationKind: "unknown",
        authorizedShares: null,
        excessShares: null,
        outstandingShares: "0",
      },
    },
  ]);
});

it("reports a historical pool overdraw and its recovery before a second overdraw", () => {
  const revision = ledger([
    ...base,
    { ...stock("first-stock", "6"), stock_plan_id: plan.id },
    {
      id: "pool-resize",
      date: later,
      object_type: "TX_STOCK_PLAN_POOL_ADJUSTMENT",
      shares_reserved: "7",
      stock_plan_id: plan.id,
    },
    { ...stock("second-stock", "2", "2024-06-17"), stock_plan_id: plan.id },
  ]);
  const result = checked(checkLedger(revision, asOf));
  expect(result.diagnostics).toEqual([]);
  expect(result.findings).toMatchObject([
    {
      code: "plan_pool_overdrawn",
      date: asOf,
      sourceIds: ["plan", "pool-resize", "second-stock"],
      calculation: { authorizedShares: "7", availableShares: "-1" },
      start: { date: "2024-06-17" },
    },
  ]);
  expect(result.historicalFindings).toMatchObject([
    {
      status: "resolved",
      finding: {
        date,
        calculation: { committedShares: "6", overdrawnShares: "1" },
      },
      closing: { date: later, availableShares: "1" },
    },
  ]);
});

it("uses the inclusive grant anniversary and preserves historical valuation uncertainty", () => {
  const withGrant = [
    ...base,
    option("grant"),
    valuation("future", later),
    valuation("other-class", date, "preferred"),
  ];
  const boundary = ledger([...withGrant, valuation("boundary", "2023-06-15")]);
  expect(checked(checkLedger(boundary, asOf)).findings).toEqual([]);

  const stale = ledger([...withGrant, valuation("stale", "2023-06-14")]);
  expect(checked(checkLedger(stale, asOf)).findings).toMatchObject([
    {
      code: "grant_409a_review",
      date,
      sourceIds: ["common", "grant", "stale"],
      calculation: { status: "stale", lookbackStart: "2023-06-15" },
    },
  ]);
  expect(checked(checkLedger(ledger(withGrant), asOf)).findings).toMatchObject([
    { calculation: { status: "missing", reason: "no-effective-class-409a" } },
  ]);
  const classId = "future-class";
  const unresolved = ledger([
    ...base,
    { ...common, id: classId, board_approval_date: later },
    { ...plan, id: classId + "-plan", stock_class_ids: [classId] },
    option("unresolved", { stock_plan_id: classId + "-plan" }),
  ]);
  const result = checked(checkLedger(unresolved, asOf));
  expect(result.findings).toMatchObject([
    {
      code: "grant_409a_review",
      severity: "review",
      calculation: { status: "unconfirmed", reason: "class-not-visible" },
    },
  ]);
  expect(result.diagnostics).toMatchObject([
    {
      check: "instruments",
      code: "invalid_date_order",
      sourceId: "unresolved",
    },
  ]);
});

it("retains a restricted issuance trigger after cancellation and preserves input and order", () => {
  const records = [
    ...base,
    { ...stock("rsa", "3"), issuance_type: "RSA" },
    {
      id: "cancel-rsa",
      date: later,
      object_type: "TX_STOCK_CANCELLATION",
      security_id: "security-rsa",
      quantity: "3",
      reason_text: "Fictional cancellation.",
    },
    stock("ordinary", "2"),
  ];
  const snapshot = ledger(records, ["rsa"]);
  const before = structuredClone(snapshot);
  const result = checked(checkLedger(snapshot, asOf));
  expect(result.findings).toMatchObject([
    { code: "instrument_evidence_missing", date, subjectId: "rsa" },
    {
      code: "restricted_stock_83b_review",
      date,
      subjectId: "rsa",
      calculation: {
        triggerId: "rsa",
        issuedShares: "3",
        origin: "direct_stock",
      },
    },
  ]);
  expect(result.diagnostics).toEqual([]);
  expect(snapshot).toEqual(before);
  expect(Object.isFrozen(snapshot.objects[0].payload)).toBe(false);
  expect(JSON.parse(JSON.stringify(result)).findings).toEqual(result.findings);
  const reordered = ledger([...records].reverse(), ["rsa"]);
  const reorderedFindings = checked(checkLedger(reordered, asOf)).findings;
  expect(reorderedFindings.map(({ code }) => code)).toEqual(
    result.findings.map(({ code }) => code),
  );
});

it("uses the exercise as the review trigger for stock issued on early exercise", () => {
  const revision = ledger([
    ...base,
    valuation("grant-409a", date),
    {
      ...option("early-grant"),
      early_exercisable: true,
      expiration_date: null,
      vestings: [
        { date, amount: "4" },
        { date: asOf, amount: "6" },
      ],
    },
    {
      id: "early-exercise",
      date: later,
      object_type: "TX_EQUITY_COMPENSATION_EXERCISE",
      security_id: "security-early-grant",
      quantity: "7",
      resulting_security_ids: ["security-exercise-stock"],
    },
    stock("exercise-stock", "7", later),
  ]);
  const result = checked(checkLedger(revision, later));
  expect(result.findings).toMatchObject([
    {
      code: "restricted_stock_83b_review",
      date: later,
      subjectId: "exercise-stock",
      sourceIds: ["early-exercise", "early-grant", "exercise-stock"],
      calculation: {
        issuedShares: "7",
        origin: "early_exercise",
        triggerId: "early-exercise",
        atTrigger: { kind: "resolved", vestedShares: "4", unvestedShares: "3" },
      },
    },
  ]);
  expect(result.diagnostics).toEqual([]);
});

function proposals(
  objects: readonly OcfJsonObject[],
  evidence: readonly OcfJsonObject[],
) {
  const timestamp = "2026-01-02T04:05:06.123456+00:00";
  const requestId = uuid(2);
  const submissionId = uuid(3);
  const actorId = uuid(4);
  const membershipId = uuid(5);
  const digests = computeProposalIdentity({
    companyId,
    requestId,
    submissionId,
    actorId,
    membershipId,
    membershipUpdatedAt: timestamp,
    proposedAt: timestamp,
    intent: "post_native",
    expectedRevision: "1",
    objects,
    evidence,
    importContext: null,
  });
  if (!digests.ok) throw new Error(digests.code);
  const identity = {
    company_id: companyId,
    actor_id: uuid(6),
    membership_id: uuid(7),
    membership_updated_at: timestamp,
    expected_revision: "1",
  };
  const summary = {
    company_id: companyId,
    request_id: requestId,
    submission_id: submissionId,
    proposed_by: actorId,
    proposer_membership_id: membershipId,
    proposer_membership_updated_at: timestamp,
    proposed_at: timestamp,
    source: "native",
    intent: "post_native",
    expected_revision: "1",
    batch_size: objects.length,
    batch_sha256: digests.value.batchSha256,
    review_sha256: digests.value.reviewSha256,
  } as const;
  const detail = {
    ...summary,
    objects,
    evidence,
    evidence_count: evidence.length,
    import_context: null,
  };
  const approvalTarget = {
    ...identity,
    request_id: requestId,
    decision_id: uuid(8),
    intent: summary.intent,
    review_sha256: summary.review_sha256,
  };
  const pending = parsePendingEquityProposal(
    Buffer.from(JSON.stringify({ ...identity, ...detail })),
    { identity, summary },
  );
  const approved = parseApprovedEquityProposal(
    Buffer.from(
      JSON.stringify({
        ...detail,
        approval: {
          ...approvalTarget,
          decision: "approve",
          decided_at: timestamp,
        },
      }),
    ),
    { ...approvalTarget, batch_sha256: summary.batch_sha256 },
  );
  if (!pending || !approved)
    throw new Error("Expected verified fictional proposals");
  return { pending, approved };
}

it("reports instrument, consent and posting approval gaps independently", () => {
  const revision = ledger(base);
  const first = stock("with-consent", "1");
  const second = stock("without-links", "1");
  const { pending, approved } = proposals(
    [first, second, stock("future-stock", "1", "2026-01-01")],
    [{ transaction_id: first.id, kind: "consent", ...consent }],
  );
  const before = structuredClone(pending);
  const pendingResult = checked(checkLedger(revision, asOf, pending));
  const pendingCodes = pendingResult.findings.map(({ subjectId, code }) => [
    subjectId,
    code,
  ]);
  expect(pendingCodes).toEqual([
    [first.id, "instrument_evidence_missing"],
    [first.id, "posting_approval_missing"],
    [second.id, "corporate_consent_missing"],
    [second.id, "instrument_evidence_missing"],
    [second.id, "posting_approval_missing"],
  ]);
  expect(pending).toEqual(before);

  const approvedResult = checked(checkLedger(revision, asOf, approved));
  expect(approvedResult.findings.map(({ code }) => code)).toEqual([
    "instrument_evidence_missing",
    "corporate_consent_missing",
    "instrument_evidence_missing",
  ]);
});

it("rejects mismatched evidence and invalid cutoffs", () => {
  const revision = ledger([...base, stock("issue", "1")]);
  expect(checkLedger({ ...revision, postedEvidence: [] }, date)).toMatchObject({
    ok: false,
    code: "snapshot_mismatch",
  });
  expect(checkLedger(revision, "2024-06-31")).toMatchObject({
    ok: false,
    code: "invalid_cutoff",
  });
});

it("loads the checks from the worker entry under native Node TypeScript", () => {
  const probe = spawnSync(process.execPath, [
    "--input-type=module",
    "--eval",
    `import { checkLedger } from ${JSON.stringify(new URL("./server.ts", import.meta.url).href)};
      if (typeof checkLedger !== "function") process.exit(1);`,
  ]);
  expect(probe.status, probe.stderr.toString()).toBe(0);
});
