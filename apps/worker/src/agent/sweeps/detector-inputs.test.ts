import { afterEach, expect, it, vi } from "vitest";
import { detectManualDeadlines } from "../../../../../packages/agent/src/sweeps/compliance/manual-deadlines.ts";
import { recheckFindingCoordinates } from "../../../../../packages/agent/src/sweeps/filing/finding-coordinates.ts";
import { detectIntegrity } from "../../../../../packages/agent/src/sweeps/integrity/detect-integrity.ts";
import {
  instrument,
  offTargetRowId,
  protectedRowId,
  rowId,
  scan,
  scope,
  secondRowId,
  targetBatch,
} from "../../../../../packages/agent/src/sweeps/integrity/integrity.fixture.ts";
import type { TermProposalPage } from "../../documents/proposals.ts";
import type {
  EquitySweepItem,
  SweepPage,
} from "../invocations/sweep-facts-schema.ts";
import {
  complianceFacts,
  decisionIds,
  encryptedReview,
  encryptedReviewPages,
  id,
  ownedFacts,
  reviewCompanyKeys,
} from "./detector-inputs.fixture.ts";
import { createSweepDetectorInputReader } from "./detector-inputs.ts";
import { createReviewLimits } from "./review-pages.ts";

const unavailable = "AGENT_INVOCATION_UNAVAILABLE";
const reviewSource = { scope, instrument };

function equityFacts(multiple = false) {
  const { snapshot } = (multiple ? targetBatch() : scan()).ledger;
  const items: EquitySweepItem[] = snapshot.objects.map((row, index) => {
    const evidence = snapshot.postedEvidence[index - 2];
    return {
      row: { ...row, source: "native" },
      transaction: evidence
        ? {
            selected: true,
            consent_linked: false,
            instrument_status: "current",
            suppress_instrument_finding: false,
            instrument: evidence.instrument,
            review_available: row.id === rowId,
          }
        : null,
    };
  });
  return {
    scope,
    items,
    ledgerRevision: snapshot.revision,
    targets: null as SweepPage["targets"],
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

it("authenticates a mismatch and preserves every decision for T95", async () => {
  const f = ownedFacts(equityFacts(), encryptedReview(reviewSource));
  const input = await f.readCurrent(f.controller.signal);
  expect(input).toMatchObject({
    scope,
    ledger: {
      selection: { ...scope, role: "admin", workspaceScopes: ["equity"] },
    },
  });
  expect(input).not.toHaveProperty("targetTransactionRowIds");
  const { findings } = detectIntegrity(input);
  const mismatch = findings.find(
    ({ kind }) => kind === "instrument_term_mismatch",
  );
  expect(mismatch?.source.term).toMatchObject({
    field: "amount",
    ledgerValue: { amount: "9007199254740993.05" },
    reviewedValue: { amount: "9007199254740993.0600" },
    citations: [{ decisionId: decisionIds[0] }],
  });
  expect(
    recheckFindingCoordinates(mismatch, { workspace: "equity", input }),
  ).toMatchObject({
    review_decision_ids: decisionIds,
    fact_version: [
      "1",
      3,
      instrument.document_id,
      instrument.document_version_id,
      null,
      [decisionIds[0]],
    ],
  });
  expect(f.companyBuffers).toHaveLength(3);
  for (const key of f.companyBuffers) {
    expect(key.equals(Buffer.alloc(32))).toBe(true);
  }
  expect(
    f.calls.flatMap((call) =>
      call.operation === "readSweepReview" ? [call.args] : [],
    ),
  ).toEqual(
    ["status", "text", "suggestions", "decisions"].map((p_material) => ({
      p_offset: 2,
      p_expected_revision: f.state.revision,
      p_material,
    })),
  );
  expect(JSON.stringify(input)).not.toContain("wrapped_key");
});

it.each([
  [
    "conflicting purchase amounts",
    "Purchase Amount",
    "confirm",
    "Purchase Amount",
  ],
  ["a generic amount label", "Amount", "dismiss", "Amount"],
] as const)(
  "keeps %s from becoming a mismatch",
  async (_label, secondLabel, action, firstLabel) => {
    const review = encryptedReview(
      reviewSource,
      `${secondLabel}: USD 9,007,199,254,740,993.0700`,
      action,
      `${firstLabel}: USD 9,007,199,254,740,993.0600`,
    );
    const f = ownedFacts(equityFacts(), review);
    const input = await f.readCurrent(f.controller.signal);
    const { findings } = detectIntegrity(input);
    expect(findings.map(({ kind }) => kind)).toEqual([
      "corporate_consent_missing",
      "signature_evidence_missing",
    ]);
  },
);

it("keeps the full ledger and shared-instrument check within multiple targets", async () => {
  const facts = equityFacts(true);
  const first = facts.items[2].transaction!;
  const shared = facts.items[3].transaction!;
  const protectedLink = facts.items[4].transaction!;
  const missing = facts.items[5].transaction!;
  Object.assign(first, { review_available: false, consent_linked: true });
  Object.assign(shared, { instrument, selected: false });
  Object.assign(protectedLink, {
    instrument: null,
    instrument_status: "unavailable",
    suppress_instrument_finding: true,
  });
  Object.assign(missing, { instrument: null, instrument_status: "missing" });
  facts.targets = [
    { kind: "equity_posting", id: id(50) },
    { kind: "equity_posting", id: id(51) },
  ];
  const f = ownedFacts(facts);
  const input = await f.readCurrent(f.controller.signal);
  expect(input).toMatchObject({
    targetTransactionRowIds: [rowId, protectedRowId, offTargetRowId],
    suppressInstrumentFindingRowIds: [protectedRowId],
    ledger: {
      snapshot: { revision: "3", objects: facts.items.map(({ row }) => row) },
    },
  });
  expect(input).toHaveProperty("vaultSources", [
    {
      ...scope,
      revision: "3",
      documentId: instrument.document_id,
      versionId: instrument.document_version_id,
      workspace: "equity",
      privileged: false,
      sealed: false,
      current: true,
      signature: null,
      reviewPages: [],
    },
  ]);
  expect(
    detectIntegrity(input).findings.map(({ kind, source }) => [
      kind,
      source.ledger.rowId,
    ]),
  ).toEqual([
    ["signature_evidence_missing", rowId],
    ["corporate_consent_missing", protectedRowId],
    ["corporate_consent_missing", offTargetRowId],
    ["instrument_evidence_missing", offTargetRowId],
  ]);
  expect(
    detectIntegrity(input).findings.some(
      ({ source }) => source.ledger.rowId === secondRowId,
    ),
  ).toBe(false);
  const operations = f.calls.map(({ operation }) => operation);
  expect(operations).not.toContain("readSweepReview");
});

it("refuses a review flag for an instrument shared with an unselected row", async () => {
  const facts = equityFacts(true);
  const shared = facts.items[3].transaction!;
  Object.assign(shared, { instrument, selected: false });
  facts.targets = [{ kind: "equity_posting", id: id(50) }];
  const f = ownedFacts(facts, encryptedReview(reviewSource));
  await expect(f.readCurrent(f.controller.signal)).rejects.toThrow(unavailable);
  expect(f.companyKeys.unwrapCompanyKey).not.toHaveBeenCalled();
});

it("distinguishes unavailable current evidence from a missing link across fresh scans", async () => {
  const facts = equityFacts();
  const transaction = facts.items[2].transaction!;
  const f = ownedFacts(facts, encryptedReview(reviewSource));
  expect(
    detectIntegrity(await f.readCurrent(f.controller.signal)).findings.some(
      ({ kind }) => kind === "instrument_term_mismatch",
    ),
  ).toBe(true);

  Object.assign(transaction, {
    instrument: null,
    instrument_status: "unavailable",
    review_available: false,
  });
  f.state.revision = "c".repeat(64);
  const input = await f.readCurrent(f.controller.signal);
  expect(detectIntegrity(input).findings).toMatchObject([
    { kind: "corporate_consent_missing", source: { ledger: { rowId } } },
    { kind: "instrument_evidence_unavailable", source: { ledger: { rowId } } },
  ]);
  expect(detectIntegrity(input).findings[1].source).not.toHaveProperty(
    "instrument",
  );
  expect(JSON.stringify(input)).not.toContain(instrument.document_version_id);
});

it("retains an explicit empty target set and opens no reviews", async () => {
  const facts = equityFacts();
  facts.targets = [];
  Object.assign(facts.items[2].transaction!, {
    selected: false,
    review_available: false,
  });
  const f = ownedFacts(facts);
  const input = await f.readCurrent(f.controller.signal);
  expect(input).toMatchObject({ targetTransactionRowIds: [] });
  expect(detectIntegrity(input)).toEqual({ findings: [], truncated: false });
  expect(f.companyKeys.unwrapCompanyKey).not.toHaveBeenCalled();
});

it.each([
  "missing decisions",
  "substituted version",
  "stale status",
  "inconsistent metadata",
  "tampered value",
  "substituted decision actor",
] as const)("withholds input for %s", async (failure) => {
  const review = encryptedReview(reviewSource);
  const f = ownedFacts(equityFacts(), review);
  const { status, text, decisions } = review.receipts;
  const [first, second] = decisions.decisions;
  switch (failure) {
    case "missing decisions":
      delete f.receipts.decisions;
      break;
    case "substituted version":
      f.receipts.decisions = { ...decisions, document_version_id: id(62) };
      break;
    case "stale status":
      f.receipts.status = { ...status, is_current: false };
      break;
    case "inconsistent metadata":
      f.receipts.text = { ...text, page_count: 3 };
      break;
    case "tampered value": {
      const envelope = { ...first.decision_envelope };
      const bytes = Buffer.from(envelope.ciphertext, "base64url");
      bytes[0] ^= 1;
      envelope.ciphertext = bytes.toString("base64url");
      f.receipts.decisions = {
        ...decisions,
        decisions: [{ ...first, decision_envelope: envelope }, second],
      };
      break;
    }
    case "substituted decision actor":
      f.receipts.decisions = {
        ...decisions,
        decisions: [{ ...first, actor_id: id(63) }, second],
      };
      break;
  }
  await expect(f.readCurrent(f.controller.signal)).rejects.toThrow(unavailable);
  for (const key of f.companyBuffers) {
    expect(key.equals(Buffer.alloc(32))).toBe(true);
  }
});

it.each(["changed revision", "expired authority", "cancellation"] as const)(
  "withholds reviews after %s",
  async (mode) => {
    const f = ownedFacts(equityFacts(), encryptedReview(reviewSource));
    if (mode === "cancellation") {
      f.state.afterReview = (material) => {
        if (material === "decisions") f.controller.abort("synthetic abort");
      };
    } else {
      f.state.afterUnwrap = () => {
        if (mode === "changed revision") f.state.revision = "a".repeat(64);
        else f.state.now = f.state.expires;
      };
    }

    const input = f.readCurrent(f.controller.signal);
    await expect(input).rejects.toThrow(unavailable);
    if (mode === "cancellation") {
      expect(f.companyKeys.unwrapCompanyKey).not.toHaveBeenCalled();
    }
    for (const key of f.companyBuffers) {
      expect(key.equals(Buffer.alloc(32))).toBe(true);
    }
  },
);

it("rejects another job or a mismatched microsecond enrollment before review", async () => {
  const f = ownedFacts(equityFacts(), encryptedReview(reviewSource));
  for (const override of [
    { jobId: id(60) },
    { membershipUpdatedAt: "2026-01-02T01:02:03.123457Z" },
  ]) {
    const readCurrent = createSweepDetectorInputReader({
      binding: { ...f.binding, ...override },
      readSweepFacts: f.readSweepFacts,
      companyKeys: f.companyKeys,
    });
    await expect(readCurrent(f.controller.signal)).rejects.toThrow(unavailable);
  }
  const operations = f.calls.map(({ operation }) => operation);
  expect(operations).not.toContain("readSweepReview");
});

it("uses the exact Compliance targets and explicit civil time settings", async () => {
  const facts = complianceFacts(scope);
  const f = ownedFacts(facts);
  const input = await f.readCurrent(f.controller.signal);
  expect(input).toEqual({
    companyId: scope.companyId,
    now: "2027-01-02T03:30:00.000Z",
    timeZone: "America/New_York",
    leadDays: 1,
    occurrences: facts.items,
  });
  expect(detectManualDeadlines(input)).toMatchObject([
    { state: "approaching", dueOn: "2027-01-02", reviewerRole: "finance" },
  ]);
  facts.targets = [{ kind: "evidence_document", id: id(52) }];
  facts.items = [];
  f.state.revision = "b".repeat(64);
  const empty = await f.readCurrent(f.controller.signal);
  expect(detectManualDeadlines(empty)).toEqual([]);
  expect(f.companyKeys.unwrapCompanyKey).not.toHaveBeenCalled();
});

const halfReviewByteLimit = 8 * 1024 * 1024;

it("accepts 16 MiB of cumulative ciphertext and rejects one extra byte", () => {
  const limits = createReviewLimits();
  const ciphertext = Buffer.alloc(halfReviewByteLimit).toString("base64url");

  limits.addCiphertext(ciphertext);
  expect(() => limits.addCiphertext(ciphertext)).not.toThrow();
  expect(() => limits.addCiphertext("AA")).toThrow();
});

it.each([0, 1])(
  "checks the cumulative projection limit at 16 MiB plus %i bytes",
  (extraBytes) => {
    const limits = createReviewLimits();
    // The JSON string adds two bytes for its quotes.
    const page = "é".repeat((halfReviewByteLimit - 2) / 2);
    limits.addPage(page);

    const addFinalPage = () => limits.addPage(page + "x".repeat(extraBytes));
    if (extraBytes === 0) expect(addFinalPage).not.toThrow();
    else expect(addFinalPage).toThrow();
  },
);

function instrumentReviews(pageSets: TermProposalPage[][]) {
  const companyKeys = reviewCompanyKeys();
  return pageSets.map((pages, index) => {
    const instrument = {
      document_id: id(100 + index * 2),
      document_version_id: id(101 + index * 2),
    };
    const review = encryptedReviewPages({ scope, instrument }, pages, {
      companyKeys,
      decisionIdStart: 1_000 + index * 128,
    });
    return { instrument, ...review };
  });
}

function batchReader(reviews: ReturnType<typeof instrumentReviews>) {
  const facts = equityFacts();
  const sample = facts.items[2];
  facts.items = facts.items.slice(0, 2);
  for (const [index, { instrument }] of reviews.entries()) {
    const ocfId = `fictional-issuance-${instrument.document_id}`;
    facts.items.push({
      row: {
        ...sample.row,
        id: id(200 + index),
        position: index + 3,
        ocf_id: ocfId,
        payload: {
          ...sample.row.payload,
          id: ocfId,
          security_id: `${ocfId}-security`,
        },
      },
      transaction: { ...sample.transaction!, instrument },
    });
  }

  const f = ownedFacts(facts, reviews[0]);
  for (const [index, { receipts }] of reviews.entries()) {
    f.receiptsByOffset.set(index + 2, receipts);
  }
  return f;
}

function pagesWithReview(count: number, value = "Fictional Holder") {
  return Array.from({ length: count }, (_, index) => ({
    page: index + 1,
    text: `Party: ${value}`,
  }));
}

it(
  "returns all 512 reviewed pages and rejects the full input at 513",
  async () => {
    const pages = pagesWithReview(64);
    const reviews = instrumentReviews([
      ...Array.from({ length: 8 }, () => pages),
      pagesWithReview(1),
    ]);
    const atLimit = batchReader(reviews.slice(0, -1));
    const input = await atLimit.readCurrent(atLimit.controller.signal);
    expect(input).toMatchObject({
      vaultSources: reviews.slice(0, -1).map(({ instrument }) => ({
        versionId: instrument.document_version_id,
        reviewPages: pages.map(({ page }) => ({ page })),
      })),
    });
    const finalReview = batchReader(reviews.slice(-1));
    await expect(
      finalReview.readCurrent(finalReview.controller.signal),
    ).resolves.toHaveProperty("vaultSources.0.reviewPages.0.page", 1);
    const overLimit = batchReader(reviews);
    await expect(
      overLimit.readCurrent(overLimit.controller.signal),
    ).rejects.toThrow(unavailable);
  },
  30_000,
);

it.each(["ciphertext bytes", "projection bytes"] as const)(
  "rejects cumulative %s across individually readable reviews",
  async (limit) => {
    // Unreviewed text exercises ciphertext without inflating projections.
    // Long confirmed values inflate every page's full decision manifest.
    const pages =
      limit === "ciphertext bytes"
        ? [
            ...pagesWithReview(1),
            ...Array.from({ length: 16 }, (_, index) => ({
              page: index + 2,
              text: "界".repeat(60 * 1024),
            })),
          ]
        : pagesWithReview(96, "F".repeat(256));
    const count = limit === "ciphertext bytes" ? 6 : 2;
    const reviews = instrumentReviews(
      Array.from({ length: count }, () => pages),
    );
    const belowLimit = batchReader(reviews.slice(0, -1));
    await expect(
      belowLimit.readCurrent(belowLimit.controller.signal),
    ).resolves.toHaveProperty(
      `vaultSources.${count - 2}.reviewPages.0.page`,
      1,
    );
    const finalReview = batchReader(reviews.slice(-1));
    await expect(
      finalReview.readCurrent(finalReview.controller.signal),
    ).resolves.toHaveProperty("vaultSources.0.reviewPages.0.page", 1);
    const overLimit = batchReader(reviews);
    await expect(
      overLimit.readCurrent(overLimit.controller.signal),
    ).rejects.toThrow(unavailable);
  },
  30_000,
);
