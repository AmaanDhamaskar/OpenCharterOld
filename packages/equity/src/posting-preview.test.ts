import { readdirSync, readFileSync } from "node:fs";
import {
  computeProposalIdentity,
  decodeOcfPackage,
  parseApprovedEquityProposal,
  parsePendingEquityProposal,
  previewEquityPosting,
  type PostingPreviewDraft,
  type PostingPreviewSnapshot,
} from "@opencharter/equity/server";
import { expect, it } from "vitest";
import classHistory from "../test/golden/class-history.json";
import lumenTotals from "../test/golden/lumen-labs-cap-totals.json";
import type { OcfJsonObject } from "./ocf/json-input.ts";

const uuid = (value: number) =>
  "00000000-0000-4000-8000-" + value.toString(16).padStart(12, "0");
const companyId = uuid(1);
const dates = { as_of: "2024-03-01", generated_at: "2024-03-01T10:10:11Z" };
const later = "2024-03-02";
const issuer = {
  object_type: "ISSUER",
  id: "issuer",
  legal_name: "Fictional Issuer",
  formation_date: "2024-02-29",
  country_of_formation: "US",
};
const common = {
  object_type: "STOCK_CLASS",
  id: "common",
  name: "Fictional Common",
  class_type: "COMMON",
  default_id_prefix: "C-",
  initial_shares_authorized: "9007199254740993",
  board_approval_date: "2024-02-29",
  votes_per_share: "1",
  seniority: "1",
};
const instrument = { document_id: uuid(20), document_version_id: uuid(21) };
const consent = { document_id: uuid(22), document_version_id: uuid(23) };

function holder(id: string) {
  return {
    id,
    object_type: "STAKEHOLDER",
    name: { legal_name: "Fictional holder" },
    stakeholder_type: "INSTITUTION",
  };
}

function stock(id: string, quantity: string, date = dates.as_of) {
  return {
    id: `issue-${id}`,
    object_type: "TX_STOCK_ISSUANCE",
    security_id: id,
    custom_id: id,
    date,
    stakeholder_id: "founder",
    stock_class_id: "common",
    quantity,
    share_price: { amount: "1.00", currency: "USD" },
    security_law_exemptions: [],
    stock_legend_ids: [],
  };
}

function snapshot(
  records: readonly OcfJsonObject[] = [],
  source: "native" | "external" = "native",
): PostingPreviewSnapshot {
  const objects = records.map((payload, index) => ({
    company_id: companyId,
    id: uuid(index + 100),
    ledger_revision: "1",
    position: index + 1,
    source,
    ocf_id: String(payload.id),
    object_type: String(payload.object_type),
    payload: payload as OcfJsonObject & { id: string; object_type: string },
  }));
  return {
    companyId,
    revision: records.length ? "1" : "0",
    objects,
    postedEvidence: objects.flatMap((row) =>
      /^(?:TX_|CE_)/u.test(row.object_type)
        ? [
            {
              transaction_id: row.ocf_id,
              transaction_row_id: row.id,
              instrument,
              consent: null,
            },
          ]
        : [],
    ),
  };
}

function native(
  objects: readonly OcfJsonObject[],
  expectedRevision = "0",
): PostingPreviewDraft {
  return {
    companyId,
    expectedRevision,
    intent: "post_native",
    source: "native",
    objects,
    evidence: [],
    importContext: null,
  };
}

function preview(draft: PostingPreviewDraft, head = snapshot()) {
  return previewEquityPosting(head, { stage: "prepare", draft }, dates);
}

function accepted<T>(
  result: { ok: true; value: T } | { ok: false; code: string },
) {
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

it("validates an original import and a later native append with the same engine", () => {
  const directory = new URL(
    "../test/fixtures/lumen-labs-ocf/",
    import.meta.url,
  );
  const opened = accepted(
    decodeOcfPackage(
      readdirSync(directory).map((name) => ({
        name,
        bytes: readFileSync(new URL(name, directory)),
      })),
    ),
  );
  const original = accepted(
    preview({
      ...native(opened.objects),
      intent: "import_ocf",
      source: "external",
      importContext: opened.importContext,
    }),
  );
  expect(original.importContext).toBe(opened.importContext);
  expect(original.objects).toEqual(opened.objects);
  expect(original.objects[0]).toBe(opened.objects[0]);
  expect(original.effects.plans).toMatchObject([
    { after: { availableShares: lumenTotals.plan.available } },
  ]);
  expect(original.financings.financings.length).toBeGreaterThan(0);

  const appended = accepted(
    preview(
      native([holder("new-holder")], "1"),
      snapshot(opened.objects, "external"),
    ),
  );
  expect(appended.revision).toBe("2");
  expect(appended.objects[0]).toBe(opened.objects[0]);
  expect(appended.addedObjectIds).toEqual(["new-holder"]);
});

it("retains input order and reports the exact effect on old and new positions", () => {
  const prior = Object.freeze(stock("source", "9007199254740993"));
  const head = snapshot([issuer, common, holder("founder"), prior]);
  const recipient = Object.freeze({
    ...stock("recipient", "9007199254740993.00", later),
    stakeholder_id: "recipient-holder",
  });
  const transfer = Object.freeze({
    id: "transfer",
    object_type: "TX_STOCK_TRANSFER",
    date: later,
    security_id: "source",
    quantity: "9007199254740993",
    resulting_security_ids: ["recipient"],
  });
  const records = Object.freeze([
    recipient,
    transfer,
    holder("recipient-holder"),
  ]);
  const result = accepted(preview(native(records, "1"), head));
  const reordered = accepted(
    preview(native([...records].reverse(), "1"), head),
  );
  expect(result.objects.at(-3)).toBe(recipient);
  expect(result.objects[3]).toBe(prior);
  expect(result.addedObjectIds).toEqual([
    "issue-recipient",
    "transfer",
    "recipient-holder",
  ]);
  expect(result.transactionIds).toEqual(["transfer", "issue-recipient"]);
  expect(reordered.transactionIds).toEqual(result.transactionIds);
  expect(reordered.effects).toEqual(result.effects);
  expect(result.effects.securities).toMatchObject([
    {
      id: "recipient",
      before: null,
      after: { issuanceId: "issue-recipient", shares: "9007199254740993" },
    },
    {
      id: "source",
      before: { issuanceId: "issue-source", shares: "9007199254740993" },
      after: null,
    },
  ]);
  expect(result.checks.asOf).toBe(later);
  expect(result.checks.findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code: "corporate_consent_missing",
        subjectId: "issue-source",
        calculation: { status: "posted", transactionRowId: uuid(103) },
      }),
      expect.objectContaining({
        code: "instrument_evidence_missing",
        subjectId: "issue-recipient",
      }),
      expect.objectContaining({
        code: "posting_approval_missing",
        subjectId: "issue-recipient",
        calculation: { status: "proposed", transactionRowId: null },
      }),
    ]),
  );
  expect(Object.isFrozen(transfer.resulting_security_ids)).toBe(false);
  expect(transfer.resulting_security_ids).toEqual(["recipient"]);
  expect(head.objects).toHaveLength(4);
});

it("fails stale, duplicate, unsupported, unresolved and overspent histories", () => {
  const issue = stock("source", "5");
  const head = snapshot([issuer, common, holder("founder"), issue]);
  expect(preview(native([holder("founder")], "1"), head)).toMatchObject({
    ok: false,
  });
  expect(preview(native([holder("another")]), head)).toMatchObject({
    code: "snapshot_mismatch",
  });
  expect(preview(native([stock("source", "1")]))).toMatchObject({
    code: "issuer_count",
  });
  const retraction = {
    object_type: "TX_STOCK_RETRACTION",
    id: "retract",
    date: later,
    security_id: "source",
    reason_text: "Fictional retraction",
  };
  expect(preview(native([retraction], "1"), head)).toMatchObject({
    code: "unsupported_transaction",
  });
  expect(
    preview(
      native([{ ...stock("new", "1"), stakeholder_id: "absent" }], "1"),
      head,
    ),
  ).toMatchObject({ code: "missing_reference" });
  const cancellation = {
    id: "cancel",
    object_type: "TX_STOCK_CANCELLATION",
    date: later,
    security_id: "source",
    quantity: "6",
    reason_text: "Fictional cancellation",
  };
  expect(preview(native([cancellation], "1"), head)).toMatchObject({
    code: "stock_overspend",
    sourceId: "cancel",
  });
  const malformed = { ...issue, quantity: 3 };
  expect(
    preview(native([issuer, common, holder("founder"), malformed])),
  ).toMatchObject({ code: "invalid_export" });
  expect(
    preview(
      native([holder("new")], "1"),
      snapshot([issuer, common, holder("founder"), issue, cancellation]),
    ),
  ).toMatchObject({ code: "stock_overspend" });
});

function warrant(automatic: boolean, stockClassId = "common") {
  const price = { currency: "USD", amount: "1.25" };
  const trigger: OcfJsonObject = automatic
    ? {
        type: "AUTOMATIC_ON_DATE",
        trigger_id: "automatic",
        trigger_date: later,
      }
    : { type: "ELECTIVE_AT_WILL", trigger_id: "elective" };
  return {
    id: "issue-warrant",
    object_type: "TX_WARRANT_ISSUANCE",
    security_id: "warrant",
    stakeholder_id: "founder",
    custom_id: "warrant",
    date: dates.as_of,
    quantity: "5",
    quantity_source: "INSTRUMENT_FIXED",
    exercise_price: price,
    purchase_price: price,
    security_law_exemptions: [],
    warrant_expiration_date: later,
    exercise_triggers: [
      {
        ...trigger,
        conversion_right: {
          type: "WARRANT_CONVERSION_RIGHT",
          converts_to_stock_class_id: stockClassId,
          conversion_mechanism: {
            type: "FIXED_AMOUNT_CONVERSION",
            converts_to_quantity: "5",
          },
        },
      },
    ],
  };
}

it("does not attribute the passage of time to an unrelated proposal", () => {
  const head = snapshot([issuer, common, holder("founder"), warrant(false)]);
  const exportDates = {
    as_of: "2024-03-03",
    generated_at: "2024-03-03T10:10:11Z",
  };
  const draft = native([holder("later-holder")], "1");
  const result = accepted(
    previewEquityPosting(head, { stage: "prepare", draft }, exportDates),
  );
  expect(result.asOf).toBe(dates.as_of);
  expect(result.priorAsOf).toBe(result.asOf);
  expect(result.effects.securities).toEqual([]);
  expect(result.effects).toEqual(accepted(preview(draft, head)).effects);

  const dated = accepted(
    preview(native([stock("new", "1", exportDates.as_of)], "1"), head),
  );
  expect(dated.asOf).toBe(exportDates.as_of);
  expect(dated.priorAsOf).toBe(dated.asOf);
  expect(dated.effects.securities).toMatchObject([{ id: "new" }]);
});

it("reports and resolves the previously open automatic warrant settlement", () => {
  const head = snapshot([issuer, common, holder("founder"), warrant(true)]);
  const exercise = {
    id: "exercise",
    object_type: "TX_WARRANT_EXERCISE",
    security_id: "warrant",
    date: later,
    resulting_security_ids: ["settled"],
    trigger_id: "automatic",
  };
  const result = accepted(
    preview(native([stock("settled", "5", later), exercise], "1"), head),
  );
  expect(result.priorAsOf).toBe(later);
  expect(result.checks.asOf).toBe(later);
  expect(result.effects.securities).toMatchObject([
    { id: "settled", before: null, after: { kind: "stock", shares: "5" } },
    {
      id: "warrant",
      before: {
        kind: "warrant",
        quantity: { kind: "exact", shares: "5" },
        status: "settlement-unresolved",
        settlementDate: later,
      },
      after: null,
    },
  ]);
  expect(
    preview(native([stock("unrelated", "1", later)], "1"), head),
  ).toMatchObject({
    code: "unresolved_automatic_warrant_settlement",
    sourceId: "issue-warrant",
  });
});

it("reports a ratio-only proposal across all affected diluted positions", () => {
  const records = classHistory.records as unknown as readonly OcfJsonObject[];
  const preferred = records.find(({ id }) => id === "preferred")!;
  const adjustment = records.find(({ id }) => id === "adjust-ratio")!;
  const settlementDate = "2024-03-03";
  const plan = {
    id: "preferred-plan",
    object_type: "STOCK_PLAN",
    plan_name: "Fictional preferred plan",
    initial_shares_reserved: "12",
    stock_class_ids: ["preferred"],
  };
  const price = { amount: "1.00", currency: "USD" };
  const head = snapshot([
    issuer,
    common,
    preferred,
    holder("founder"),
    stock("common-lot", "3"),
    { ...stock("preferred-lot", "3"), stock_class_id: "preferred" },
    {
      ...warrant(false, "preferred"),
      warrant_expiration_date: "2024-03-04",
    },
    plan,
    {
      ...plan,
      id: "mixed-plan",
      stock_class_ids: ["common", "preferred"],
    },
    {
      id: "issue-rsu",
      object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
      security_id: "rsu",
      stakeholder_id: "founder",
      custom_id: "rsu",
      date: dates.as_of,
      stock_plan_id: plan.id,
      compensation_type: "RSU",
      early_exercisable: false,
      expiration_date: null,
      security_law_exemptions: [],
      termination_exercise_windows: [],
      quantity: "5",
      vestings: [
        { date: dates.as_of, amount: "3" },
        { date: "2024-05-01", amount: "2" },
      ],
    },
    {
      id: "release",
      object_type: "TX_EQUITY_COMPENSATION_RELEASE",
      date: later,
      security_id: "rsu",
      quantity: "3",
      release_price: price,
      settlement_date: settlementDate,
      resulting_security_ids: ["delivery"],
    },
    { ...stock("delivery", "3", settlementDate), stock_class_id: "preferred" },
  ]);
  const result = accepted(preview(native([adjustment], "1"), head));
  expect(result.addedObjectIds).toEqual(["adjust-ratio"]);
  expect(result.asOf).toBe(settlementDate);
  const before = {
    sourceId: "preferred",
    ratio: classHistory.expected.conversionBefore.ratio,
    rounding: "floor",
    price: { amount: "2.00", currency: "USD" },
  };
  const after = {
    sourceId: "adjust-ratio",
    ratio: classHistory.expected.conversionAfter.ratio,
    rounding: "half-away-from-zero",
    price: { amount: "1.50", currency: "USD" },
  };
  expect(result.effects.stockClassConversions).toMatchObject([
    {
      id: "preferred",
      before: {
        rights: [{ targetClassId: "common", current: { mechanism: before } }],
        ratioAdjustment: null,
      },
      after: {
        rights: [{ targetClassId: "common", current: { mechanism: after } }],
        ratioAdjustment: after,
      },
    },
  ]);
  const conversion = (
    mechanism: typeof before,
    equivalent: string,
    roundedShares: string,
  ) => ({
    kind: "known",
    basisClassId: "common",
    equivalent,
    roundedShares,
    mechanism,
  });
  const stockEffect = {
    before: {
      shares: "3",
      conversion: conversion(
        before,
        "9/2",
        classHistory.expected.conversionBefore.shares,
      ),
    },
    after: {
      shares: "3",
      conversion: conversion(
        after,
        "3/2",
        classHistory.expected.conversionAfter.shares,
      ),
    },
  };
  expect(result.effects.securities).toMatchObject([
    { id: "delivery", ...stockEffect },
    { id: "preferred-lot", ...stockEffect },
    {
      id: "rsu",
      before: { shares: "2", conversion: conversion(before, "3", "3") },
      after: { shares: "2", conversion: conversion(after, "1", "1") },
    },
    {
      id: "warrant",
      before: {
        quantity: { kind: "exact", shares: "5" },
        conversion: conversion(before, "15/2", "7"),
      },
      after: {
        quantity: { kind: "exact", shares: "5" },
        conversion: conversion(after, "5/2", "3"),
      },
    },
  ]);
  expect(result.effects.plans).toMatchObject([
    {
      id: "preferred-plan",
      before: {
        availableShares: "7",
        availableStockClassId: "preferred",
        availableConversion: conversion(before, "21/2", "10"),
      },
      after: {
        availableShares: "7",
        availableStockClassId: "preferred",
        availableConversion: conversion(after, "7/2", "4"),
      },
    },
  ]);
  expect(result.effects.authorizations).toEqual([]);
});

it("reports exact authorization and plan exceptions as review findings", () => {
  const plan = {
    id: "plan",
    object_type: "STOCK_PLAN",
    plan_name: "Fictional plan",
    stock_class_ids: ["common"],
    initial_shares_reserved: "5",
  };
  const head = snapshot([
    { ...issuer, initial_shares_authorized: "9" },
    { ...common, initial_shares_authorized: "10" },
    holder("founder"),
    plan,
    { ...stock("prior", "5"), stock_plan_id: "plan" },
  ]);
  const result = accepted(
    preview(
      native(
        [{ ...stock("additional", "6", later), stock_plan_id: "plan" }],
        "1",
      ),
      head,
    ),
  );
  expect(result.effects.plans).toMatchObject([
    {
      id: "plan",
      before: { availableShares: "0", committedShares: "5" },
      after: { availableShares: "-6", committedShares: "11" },
    },
  ]);
  expect(result.checks.findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code: "authorized_share_limit_exceeded",
        subjectId: "common",
        calculation: expect.objectContaining({ excessShares: "1" }),
      }),
      expect.objectContaining({
        code: "authorized_share_limit_exceeded",
        subjectId: "issuer",
        calculation: expect.objectContaining({ excessShares: "2" }),
      }),
      expect.objectContaining({
        code: "plan_pool_overdrawn",
        subjectId: "plan",
        calculation: expect.objectContaining({ overdrawnShares: "6" }),
      }),
    ]),
  );
});

it("rejects a substituted stored row or cross-document version in a draft", () => {
  const head = snapshot([issuer, common, holder("founder"), stock("old", "5")]);
  const draft = {
    ...native([stock("new", "5")], "1"),
    evidence: [
      { ...instrument, transaction_id: "issue-new", kind: "instrument" },
    ] as const,
  };
  expect(preview(draft, head).ok).toBe(true);
  expect(
    preview(draft, {
      ...head,
      postedEvidence: [
        { ...head.postedEvidence[0], transaction_row_id: uuid(999) },
      ],
    }),
  ).toMatchObject({ code: "snapshot_mismatch" });
  expect(
    preview(
      { ...draft, evidence: [{ ...draft.evidence[0], document_id: uuid(29) }] },
      head,
    ),
  ).toMatchObject({ code: "invalid_proposal" });
  expect(
    preview(
      {
        ...draft,
        evidence: [{ ...draft.evidence[0], transaction_id: "issue-old" }],
      },
      head,
    ),
  ).toMatchObject({ code: "invalid_proposal" });
});

it("uses verified review and execution payloads and rejects digest substitutions", () => {
  const head = snapshot([issuer, common, holder("founder"), warrant(false)]);
  const objects = [stock("new", "5")];
  const evidence = [
    { ...consent, transaction_id: "issue-new", kind: "consent" },
  ] as const;
  const timestamp = "2024-03-01T10:10:11+00:00";
  const identity = {
    company_id: companyId,
    actor_id: uuid(2),
    membership_id: uuid(3),
    membership_updated_at: timestamp,
    expected_revision: "1",
  };
  const identityInput = {
    companyId,
    requestId: uuid(4),
    submissionId: uuid(5),
    actorId: uuid(6),
    membershipId: uuid(7),
    membershipUpdatedAt: timestamp,
    proposedAt: timestamp,
    intent: "post_native",
    expectedRevision: head.revision,
    objects,
    evidence,
    importContext: null,
  } as const;
  const digest = accepted(computeProposalIdentity(identityInput));
  const target = {
    company_id: companyId,
    expected_revision: "1",
    intent: identityInput.intent,
    request_id: identityInput.requestId,
    review_sha256: digest.reviewSha256,
  };
  const summary = {
    ...target,
    source: "native",
    submission_id: identityInput.submissionId,
    proposed_by: identityInput.actorId,
    proposer_membership_id: identityInput.membershipId,
    proposer_membership_updated_at: timestamp,
    proposed_at: timestamp,
    batch_size: objects.length,
    batch_sha256: digest.batchSha256,
  } as const;
  const contents = {
    ...summary,
    objects,
    evidence,
    evidence_count: evidence.length,
    import_context: null,
  };
  const decision = { ...identity, ...target, decision_id: uuid(8) };
  const approval = { ...decision, decision: "approve", decided_at: timestamp };
  const pending = parsePendingEquityProposal(
    Buffer.from(JSON.stringify({ ...identity, ...contents })),
    { identity, summary },
  )!;
  const approved = parseApprovedEquityProposal(
    Buffer.from(JSON.stringify({ ...contents, approval })),
    { ...decision, batch_sha256: digest.batchSha256 },
  )!;
  const review = accepted(
    previewEquityPosting(head, { stage: "review", proposal: pending }, dates),
  );
  const execute = accepted(
    previewEquityPosting(
      head,
      { stage: "execute", proposal: approved },
      { as_of: "2024-03-03", generated_at: "2024-03-03T10:10:11Z" },
    ),
  );
  expect(review.asOf).toBe(execute.asOf);
  expect(review.effects).toEqual(execute.effects);
  expect(review.evidence).toEqual(execute.evidence);
  expect(review.checks.findings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code: "posting_approval_missing",
        sourceIds: [target.request_id, "issue-new"],
      }),
    ]),
  );
  expect(execute.checks.findings.map(({ code }) => code)).toContain(
    "instrument_evidence_missing",
  );
  expect(execute.checks.findings.map(({ code }) => code)).not.toContain(
    "posting_approval_missing",
  );
  expect(
    previewEquityPosting(
      head,
      {
        stage: "execute",
        proposal: {
          ...approved,
          evidence: [{ ...evidence[0], document_version_id: uuid(99) }],
        },
      },
      dates,
    ),
  ).toMatchObject({ code: "identity_mismatch" });
});

it("checks cumulative export counts and reader byte limits before review", () => {
  const holders = Array.from({ length: 4096 }, (_, i) => holder(`holder-${i}`));
  const head = snapshot([issuer, ...holders.slice(0, 4094)]);
  expect(preview(native([holders[4094]], "1"), head).ok).toBe(true);
  expect(preview(native(holders.slice(4094), "1"), head)).toMatchObject({
    code: "export_limit",
  });

  const heavy = Array.from({ length: 3 }, (_, i) => ({
    ...holder(`heavy-${i}`),
    comments: Array<string>(60).fill("\u0001".repeat(16384)),
  }));
  expect(
    preview(native([heavy[2]], "1"), snapshot([issuer, ...heavy.slice(0, 2)])),
  ).toMatchObject({ code: "reader_limit" });
});

it("refuses a fixed conversion after a posted split transfer", () => {
  const source = {
    object_type: "TX_CONVERTIBLE_ISSUANCE",
    id: "issue-convertible",
    security_id: "convertible",
    custom_id: "convertible",
    date: dates.as_of,
    stakeholder_id: "founder",
    convertible_type: "SAFE",
    security_law_exemptions: [],
    seniority: 1,
    investment_amount: { amount: "10.0000000001", currency: "USD" },
    conversion_triggers: [
      {
        type: "ELECTIVE_AT_WILL",
        trigger_id: "fixed",
        conversion_right: {
          type: "CONVERTIBLE_CONVERSION_RIGHT",
          converts_to_stock_class_id: common.id,
          conversion_mechanism: {
            type: "FIXED_AMOUNT_CONVERSION",
            converts_to_quantity: "5",
          },
        },
      },
    ],
  };
  const recipient = {
    ...source,
    id: "issue-recipient-convertible",
    security_id: "recipient-convertible",
    custom_id: "recipient-convertible",
    date: later,
    stakeholder_id: "recipient",
    investment_amount: { amount: "6", currency: "USD" },
  };
  const balance = {
    ...source,
    id: "issue-balance",
    security_id: "balance",
    custom_id: "balance",
    date: later,
    investment_amount: { amount: "4.0000000001", currency: "USD" },
  };
  const transfer = {
    object_type: "TX_CONVERTIBLE_TRANSFER",
    id: "transfer",
    date: later,
    security_id: source.security_id,
    amount: recipient.investment_amount,
    resulting_security_ids: [recipient.security_id],
    balance_security_id: balance.security_id,
  };
  const conversion = {
    object_type: "TX_CONVERTIBLE_CONVERSION",
    id: "conversion",
    date: "2024-03-03",
    security_id: balance.security_id,
    reason_text: "Recorded fictional conversion.",
    trigger_id: "fixed",
    resulting_security_ids: ["conversion-stock"],
  };
  const head = snapshot([
    issuer,
    common,
    holder("founder"),
    holder("recipient"),
    source,
    transfer,
    recipient,
    balance,
  ]);
  const stockResult = stock("conversion-stock", "5", conversion.date);

  expect(preview(native([conversion, stockResult], "1"), head)).toMatchObject({
    ok: false,
    code: "ambiguous_conversion",
    message:
      "A fixed convertible amount cannot be allocated after a split transfer.",
    sourceId: conversion.id,
  });
});
