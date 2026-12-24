import { expect, it } from "vitest";
import { detectManualDeadlines } from "../compliance/manual-deadlines.ts";
import { detectIntegrity } from "../integrity/detect-integrity.ts";
import {
  consent,
  instrument,
  offTargetRowId,
  protectedRowId,
  reviewPage,
  rowId,
  scan,
  scope,
  secondRowId,
  signatureEvidenceId,
  source,
  targetBatch,
} from "../integrity/integrity.fixture.ts";
import { recheckFindingCoordinates } from "./finding-coordinates.ts";

const purchase = {
  field: "amount",
  label: "Purchase Amount",
  value: "USD 9007199254740993.06",
} as const;
const cap = {
  field: "valuationCap",
  label: "Valuation Cap",
  value: "USD 5000000",
} as const;
const genericAmount = { ...purchase, label: "Amount", value: "USD 1" };

function equity(proposed: unknown, input: unknown) {
  return recheckFindingCoordinates(proposed, { workspace: "equity", input });
}

function termFindings(input: unknown) {
  return detectIntegrity(input).findings.filter(
    ({ kind }) => kind === "instrument_term_mismatch",
  );
}

function reviewedEquity() {
  const input = scan();
  const review = reviewPage([
    genericAmount,
    cap,
    purchase,
    { ...purchase, value: "USD 2", action: "dismiss" },
    purchase,
  ]);
  const ids = review.decisions.map(({ decisionId }) => decisionId).reverse();
  review.decisions.forEach((decision, index) => {
    decision.decisionId = ids[index];
  });
  input.vaultSources = [source([review])];
  return { input, review, ids };
}

it("emits exact T32 coordinates and preserves both review orders", () => {
  const { input, ids } = reviewedEquity();
  const [amount, valuationCap] = termFindings(input);
  for (const [candidate, field, citationIds] of [
    [amount, "amount", [ids[2], ids[4]]],
    [valuationCap, "valuationCap", [ids[1]]],
  ] as const) {
    expect(equity(JSON.parse(JSON.stringify(candidate)), input)).toEqual({
      workspace: "equity",
      kind: "instrument_term_mismatch",
      source_id: rowId,
      ledger_revision: "1",
      fact_key: `equity:${scope.companyId}:${rowId}:instrument_term_mismatch:${field}`,
      fact_version: [
        "1",
        3,
        instrument.document_id,
        instrument.document_version_id,
        null,
        citationIds,
      ],
      term_field: field,
      review_decision_ids: ids,
    });
  }
});

it("withholds a cap mismatch for a convertible with no recorded cap", () => {
  const { input } = reviewedEquity();
  const [amount, capFinding] = termFindings(input);
  const withoutCap = structuredClone(input);
  const { payload } = withoutCap.ledger.snapshot.objects[2];
  if (!("conversion_triggers" in payload)) throw new Error("Missing fixture");
  const [trigger] = payload.conversion_triggers;
  const original = trigger.conversion_right.conversion_mechanism;
  const mechanism: Partial<typeof original> = original;
  delete mechanism.conversion_valuation_cap;

  expect(termFindings(withoutCap)).toEqual([amount]);
  expect(equity(amount, withoutCap)).toEqual(equity(amount, input));
  expect(equity(capFinding, withoutCap)).toBeNull();
});

it("rejects substituted, reordered or incomplete citations", () => {
  const { input, review, ids } = reviewedEquity();
  const [amount] = termFindings(input);
  const term = amount.source.term;
  if (!term) throw new Error("Missing fixture");
  for (const indices of [[0], [1], [4, 2], [2], [2, 3, 4]]) {
    const citations = indices.map((index) => {
      const { page, start, end } = review.proposals[index].source;
      return { decisionId: ids[index], page, start, end };
    });
    const factVersion = JSON.stringify([
      "1",
      3,
      instrument.document_id,
      instrument.document_version_id,
      null,
      citations.map(({ decisionId }) => decisionId),
    ]);
    const proposed = {
      ...amount,
      source: { ...amount.source, term: { ...term, citations } },
      factVersion,
    };
    expect(equity(proposed, input)).toBeNull();
  }
});

it("requires current scoped sources and freshly read review pages", () => {
  const { input, review } = reviewedEquity();
  const [amount] = termFindings(input);
  const otherVersionReview = {
    ...review,
    versionId: consent.document_version_id,
  };
  const partialPage = { ...review, page: 2, pageCount: 2, pageText: "" };
  for (const vaultSources of [
    [],
    [source()],
    [source([partialPage])],
    [source([otherVersionReview])],
    [source([{ ...review, isCurrent: false }])],
    [{ ...source([review]), versionId: consent.document_version_id }],
    [{ ...source([review]), current: false }],
    [{ ...source([review]), privileged: true }],
    [{ ...source([review]), workspace: "legal" }],
    [{ ...source([review]), membershipId: consent.document_id }],
  ]) {
    expect(equity(amount, { ...input, vaultSources })).toBeNull();
  }
  expect(equity(amount, undefined)).toBeNull();

  input.ledger.snapshot.postedEvidence.pop();
  expect(equity(amount, input)).toBeNull();
});

it("rejects stale or conflicting reviews and generic labels", () => {
  const input = scan();
  const review = reviewPage([purchase]);
  input.vaultSources = [source([review])];
  const [amount] = termFindings(input);
  const changed = reviewPage([
    { ...purchase, action: "correct", correction: "USD 9007199254740993.07" },
  ]);
  input.vaultSources = [source([changed])];
  const [updated] = termFindings(input);
  expect(updated.factVersion).toBe(amount.factVersion);
  expect(equity(amount, input)).toBeNull();
  expect(equity(updated, input)).not.toBeNull();

  for (const pages of [
    [review, changed],
    [reviewPage([purchase, { ...purchase, value: "EUR 1" }])],
    [reviewPage([genericAmount])],
  ]) {
    input.vaultSources = [source(pages)];
    expect(equity(amount, input)).toBeNull();
  }
});

it("uses the full current manifest for an otherwise identical replay", () => {
  const input = scan();
  input.vaultSources = [source([reviewPage([purchase])])];
  const [amount] = termFindings(input);
  const review = reviewPage([purchase, { ...cap, action: "dismiss" }]);
  const ignored = {
    ...source([reviewPage([genericAmount])]),
    membershipId: consent.document_id,
  };
  input.vaultSources = [ignored, source(), source([review])];
  const ids = review.decisions.map(({ decisionId }) => decisionId);
  expect(equity(amount, input)).toMatchObject({
    fact_version: [
      "1",
      3,
      instrument.document_id,
      instrument.document_version_id,
      null,
      [ids[0]],
    ],
    review_decision_ids: ids,
  });
});

it("separates the posted row revision from the snapshot revision", () => {
  const input = scan();
  const [missingConsent, unavailable] = detectIntegrity(input).findings;
  input.vaultSources = [source()];
  const signatureMissing = detectIntegrity(input).findings[1];
  expect(equity(signatureMissing, input)).toEqual({
    workspace: "equity",
    kind: "signature_evidence_missing",
    source_id: rowId,
    fact_key: signatureMissing.factKey,
    fact_version: [
      "1",
      3,
      instrument.document_id,
      instrument.document_version_id,
      null,
      null,
    ],
    ledger_revision: "1",
  });
  expect(equity(unavailable, input)).toBeNull();
  const { ledger } = input;
  const { snapshot } = ledger;
  const second = scan(true).ledger.snapshot;
  const appended = {
    ...input,
    scope: { ...input.scope, revision: "2" },
    ledger: {
      selection: { ...ledger.selection, revision: "2" },
      snapshot: {
        ...snapshot,
        revision: "2",
        objects: [
          ...snapshot.objects,
          { ...second.objects[3], ledger_revision: "2", position: 1 },
        ],
        postedEvidence: [
          ...snapshot.postedEvidence,
          { ...second.postedEvidence[1], instrument: null },
        ],
      },
    },
    vaultSources: [{ ...source(), revision: "2" }],
  };
  const current = detectIntegrity(appended).findings[0];
  expect(equity(missingConsent, appended)).toBeNull();
  expect(equity(current, appended)).toEqual({
    workspace: "equity",
    kind: "corporate_consent_missing",
    source_id: rowId,
    fact_key: missingConsent.factKey,
    fact_version: ["1", 3, null, null, null, null],
    ledger_revision: "2",
  });

  for (const edited of [
    { severity: "high" },
    { companyId: consent.document_id },
    { workspace: "compliance" },
    { factVersion: "forged" },
    {
      source: {
        ...current.source,
        ledger: { ...current.source.ledger, position: 4 },
      },
    },
  ]) {
    expect(equity({ ...current, ...edited }, appended)).toBeNull();
  }

  input.vaultSources = [
    {
      ...source(),
      signature: { status: "unsigned", evidenceId: signatureEvidenceId },
    },
  ];
  const unsigned = detectIntegrity(input).findings[1];
  expect(unsigned.kind).toBe("instrument_unsigned");
  expect(equity(unsigned, input)).toBeNull();
});

it("rechecks exact target and instrument eligibility before emitting coordinates", () => {
  const input = targetBatch();
  const { findings } = detectIntegrity(input);
  const current = {
    ...input,
    targetTransactionRowIds: [secondRowId, protectedRowId],
    suppressInstrumentFindingRowIds: [protectedRowId],
  };
  const verified = findings
    .map((finding) => equity(finding, current))
    .filter((fact) => fact !== null);
  expect(verified.map(({ source_id, kind }) => [source_id, kind])).toEqual([
    [secondRowId, "corporate_consent_missing"],
    [secondRowId, "signature_evidence_missing"],
    [protectedRowId, "corporate_consent_missing"],
  ]);
  expect(verified[2]).toMatchObject({
    ledger_revision: "3",
    fact_version: ["2", 2, null, null, null, null],
  });

  for (const targetTransactionRowIds of [[], [rowId, rowId]]) {
    expect(
      findings.map((finding) =>
        equity(finding, { ...current, targetTransactionRowIds }),
      ),
    ).toEqual(findings.map(() => null));
  }
});

it("verifies a selected document's term without opening off-target review pages", () => {
  const input = targetBatch();
  const [proposed] = termFindings(input);
  const inaccessibleReview = {
    ...reviewPage([purchase]),
    get pageText(): never {
      throw new Error("Unexpected review access");
    },
  };
  input.vaultSources.unshift({
    ...source([inaccessibleReview]),
    revision: input.scope.revision,
  });
  const current = { ...input, targetTransactionRowIds: [offTargetRowId] };
  expect(equity(proposed, current)).toMatchObject({
    kind: "instrument_term_mismatch",
    source_id: offTargetRowId,
    term_field: "amount",
    review_decision_ids: [reviewPage([purchase]).decisions[0].decisionId],
  });
  expect(
    equity(proposed, { ...current, targetTransactionRowIds: [rowId] }),
  ).toBeNull();
});

const occurrence = {
  companyId: scope.companyId,
  obligationId: rowId,
  workspace: "compliance",
  privileged: false,
  sourceType: "manual",
  status: "open",
  revision: 4,
  dueOn: "2028-02-29",
  reviewerRole: "finance",
  ruleReference: "Synthetic handbook",
  sourceCitation: "Synthetic section 1",
  lastReviewedOn: "2028-01-01",
};

function compliance(proposed: unknown, input: unknown) {
  return recheckFindingCoordinates(proposed, {
    workspace: "compliance",
    input,
  });
}

it("rechecks the exact manual occurrence revision and deadline phase", () => {
  const earlier = {
    companyId: scope.companyId,
    now: "2028-02-29T07:59:59Z",
    timeZone: "America/Los_Angeles",
    leadDays: 1,
    occurrences: [occurrence],
  };
  const today = { ...earlier, now: "2028-02-29T08:00:00Z" };
  const overdue = { ...earlier, now: "2028-03-01T08:00:00Z" };
  const [approachingFinding] = detectManualDeadlines(earlier);
  const [dueFinding] = detectManualDeadlines(today);
  const [overdueFinding] = detectManualDeadlines(overdue);
  const coordinates = {
    workspace: "compliance",
    kind: "manual_deadline",
    source_id: rowId,
    fact_key: `compliance:manual_deadline:${scope.companyId}:${rowId}`,
    fact_version: "4:2028-02-29",
  };
  expect(compliance(approachingFinding, earlier)).toEqual({
    ...coordinates,
    deadline_state: "approaching",
  });
  expect(compliance(dueFinding, today)).toEqual({
    ...coordinates,
    deadline_state: "due_today",
  });
  expect(compliance(overdueFinding, overdue)).toEqual({
    ...coordinates,
    deadline_state: "overdue",
  });
  expect(compliance(approachingFinding, today)).toBeNull();
  expect(compliance(dueFinding, overdue)).toBeNull();
  expect(compliance({ ...dueFinding, severity: "high" }, today)).toBeNull();
  for (const change of [
    { revision: 5 },
    { dueOn: "2028-03-01" },
    { status: "completed" },
    { companyId: consent.document_id },
    { privileged: true },
    { workspace: "legal" },
    { sourceCitation: undefined },
  ]) {
    expect(
      compliance(dueFinding, {
        ...today,
        occurrences: [{ ...occurrence, ...change }],
      }),
    ).toBeNull();
  }
});
