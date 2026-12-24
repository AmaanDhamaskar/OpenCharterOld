import { z } from "zod";
import { civilDateSchema, utcTimestampSchema } from "../company-record.ts";
import { reviewResponseSchema } from "../term-review.ts";
import {
  vaultSearchLimits,
  vaultSearchResponseSchema,
} from "../vault-search.ts";
import { validReviewedTerm } from "./reviewed-term.ts";

export const agentWireLimits = Object.freeze({
  requestBytes: 8 * 1024,
  frameBytes: 128 * 1024,
  streamBytes: 256 * 1024,
  frames: 4,
});

export const id = z.guid().refine((value) => value === value.toLowerCase());
const wellFormed = (value: string) => !/[\uD800-\uDFFF]/u.test(value);
const safeText = (value: string) => !value.includes("\0") && wellFormed(value);
const nonblank = (value: string) => value.trim().length > 0;
export const text = (limit: number) =>
  z
    .string()
    .max(limit, { abort: true })
    .refine((value) => nonblank(value) && safeText(value), { abort: true });

// Zod's string max counts code points. These fields use UTF-16 offsets or caps.
const utf16Text = (limit: number) =>
  z
    .string()
    .refine((value) => value.length <= limit, { abort: true })
    .refine(safeText, { abort: true });

// Equity compares OCF identifiers exactly. T23 limits them in UTF-16 units.
const ocfIdentifier = utf16Text(256).min(1);
const maxLedgerLabelUnits = 200;
const ledgerSubjectLabel = utf16Text(maxLedgerLabelUnits);

export const revision = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,18})$/u, { abort: true })
  .refine((value) => value.length < 19 || value <= "9223372036854775807");
const positiveInt = z.int().min(1).max(2_147_483_647);
export const ledgerQuestion = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("outstanding") }),
  z.strictObject({ kind: z.literal("fully_diluted") }),
  z.strictObject({ kind: z.literal("holder"), id: ocfIdentifier }),
  z.strictObject({ kind: z.literal("class"), id: ocfIdentifier }),
]);
export const closureSelection = {
  obligationId: id,
  obligationRevision: positiveInt,
  evidence: z.strictObject({ document_id: id, document_version_id: id }),
};

export const ledgerEvidenceShape = {
  revision,
  asOf: civilDateSchema,
  lines: z
    .array(
      z.strictObject({
        rowId: utf16Text(256).refine(nonblank, { abort: true }),
        ocfId: ocfIdentifier,
        objectType: z.string().regex(/^[A-Z_0-9]{1,100}$/u),
        postedRevision: revision.refine((value) => value !== "0"),
        position: positiveInt,
        kind: z.enum(["answer", "replay"]),
      }),
    )
    .min(1)
    .max(128, { abort: true }),
};

type LedgerEvidence = z.infer<typeof publicLedgerEvidence>;
const publicLedgerEvidence = z.strictObject(ledgerEvidenceShape);

export function validLedgerEvidence({ lines, revision }: LedgerEvidence) {
  const rowIds = new Set<string>();
  const ocfIds = new Set<string>();
  const snapshotRevision = BigInt(revision);
  let previousRevision = 0n;
  let previousPosition = 0;
  let hasAnswer = false;
  for (const { rowId, ocfId, postedRevision, position, kind } of lines) {
    const posted = BigInt(postedRevision);
    if (
      rowIds.has(rowId) ||
      ocfIds.has(ocfId) ||
      posted > snapshotRevision ||
      posted < previousRevision ||
      (posted === previousRevision && position <= previousPosition)
    ) {
      return false;
    }
    rowIds.add(rowId);
    ocfIds.add(ocfId);
    previousRevision = posted;
    previousPosition = position;
    hasAnswer ||= kind === "answer";
  }
  return hasAnswer;
}

const amount = z.string().regex(/^(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,12})?$/u);
// T23 cites at most 128 rows. Each position can grow to 512 digits through
// stock splits in Equity. Summing the positions can add up to three digits.
const shares = z.string().regex(/^(?:0|[1-9][0-9]{0,514})$/u);
// Equity serializes exact integers and ratios with up to 512 digits per component.
const equivalentShares = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,511}(?:\/(?:[2-9]|[1-9][0-9]{1,511}))?)$/u);
const browserLedger = z.strictObject({
  question: ledgerQuestion,
  value: z.discriminatedUnion("unit", [
    z.strictObject({ unit: z.literal("shares"), shares }),
    z.strictObject({
      unit: z.literal("common-equivalent shares"),
      shares: equivalentShares,
      basisClassId: ocfIdentifier.nullable(),
    }),
  ]),
  evidence: publicLedgerEvidence.refine(validLedgerEvidence),
  subjectLabel: ledgerSubjectLabel.optional(),
});

/** Project the optional display label from an authorized T23 answer. */
export function projectLedgerWireSubjectLabel(
  value: string,
): string | undefined {
  // T23 slices at 200 units, which can leave the first half of a surrogate pair.
  const label =
    value.length === maxLedgerLabelUnits
      ? value.replace(/[\uD800-\uDBFF]$/u, "")
      : value;
  const projected = ledgerSubjectLabel.safeParse(label);
  return projected.success ? projected.data : undefined;
}

const searchResult = vaultSearchResponseSchema.shape.results.element;
const reviewProposal = reviewResponseSchema.shape.proposals.out.element.shape;
const span = {
  documentId: id,
  versionId: id,
  title: searchResult.shape.title.refine((value) => !value.includes("\0"), {
    abort: true,
  }),
  page: z.int().min(1).max(256),
  quote: z
    .string()
    .refine(
      (value) => value.length <= 2_048 && wellFormed(value) && nonblank(value),
      { abort: true },
    ),
  start: z.int().min(0, { abort: true }).max(65535, { abort: true }),
  end: z.int().min(1, { abort: true }).max(65536, { abort: true }),
};
const citation = z.strictObject(span);

type Citation = z.infer<typeof citation>;

function exactSpan({ start, end, quote }: Citation) {
  return end - start === quote.length;
}

function agreesOnOverlap(left: Citation, right: Citation) {
  if (
    left.documentId !== right.documentId ||
    left.versionId !== right.versionId ||
    left.page !== right.page
  ) {
    return true;
  }
  const start = Math.max(left.start, right.start);
  const end = Math.min(left.end, right.end);
  return (
    start >= end ||
    left.quote.slice(start - left.start, end - left.start) ===
      right.quote.slice(start - right.start, end - right.start)
  );
}

function validOriginalCitations(original: readonly Citation[]) {
  const byDocument = new Map<string, Citation>();
  const documentsByVersion = new Map<string, string>();
  const spans = new Set<string>();
  for (const source of original) {
    const { documentId, versionId, title, page, start, end } = source;
    const previous = byDocument.get(documentId);
    const versionOwner = documentsByVersion.get(versionId);
    const span = `${documentId}:${page}:${start}:${end}`;
    if (
      (previous &&
        (previous.versionId !== versionId || previous.title !== title)) ||
      (versionOwner && versionOwner !== documentId) ||
      spans.has(span)
    ) {
      return false;
    }
    byDocument.set(documentId, source);
    documentsByVersion.set(versionId, documentId);
    spans.add(span);
  }
  return (
    byDocument.size <= vaultSearchLimits.documents &&
    original.every((source, index) =>
      original.slice(0, index).every((other) => agreesOnOverlap(source, other)),
    )
  );
}

const maxOriginalCitations = 8;
// Term review permits up to 128 decisions for an entire version.
const maxReviewedTermsPerDocument = 128;
const maxReviewedTerms =
  vaultSearchLimits.documents * maxReviewedTermsPerDocument;
const vault = z
  .strictObject({
    original: z
      .array(citation.refine(exactSpan, { abort: true }))
      .min(1)
      .max(maxOriginalCitations, { abort: true })
      .refine(validOriginalCitations, { abort: true }),
    reviewed: z
      .array(
        z
          .strictObject({
            ...span,
            quote: reviewProposal.source.shape.quote,
            field: reviewProposal.field,
            decisionId: id,
            action: z.enum(["confirm", "correct"]),
            reviewedValue: reviewProposal.value,
          })
          .refine(exactSpan, { abort: true })
          .refine(validReviewedTerm, { abort: true }),
      )
      .max(maxReviewedTerms, { abort: true }),
  })
  .refine(({ original, reviewed }) => {
    const ids = new Set<string>();
    const terms = new Set<string>();
    const counts = new Map<string, number>();
    return reviewed.every((review) => {
      const { documentId, versionId, page, start, end, field } = review;
      const term = [documentId, versionId, page, start, end, field].join(":");
      const count = (counts.get(documentId) ?? 0) + 1;
      if (
        count > maxReviewedTermsPerDocument ||
        ids.has(review.decisionId) ||
        terms.has(term)
      ) {
        return false;
      }
      counts.set(documentId, count);
      ids.add(review.decisionId);
      terms.add(term);
      return original.some(
        (source) =>
          source.documentId === review.documentId &&
          source.versionId === review.versionId &&
          source.title === review.title &&
          source.page === review.page &&
          source.start <= review.start &&
          source.end >= review.end &&
          source.quote.slice(
            review.start - source.start,
            review.end - source.start,
          ) === review.quote,
      );
    });
  });

type VaultEvidence = z.infer<typeof vault>;

function projectCitation({
  documentId,
  versionId,
  title,
  page,
  start,
  end,
  quote,
}: Citation): Citation {
  return { documentId, versionId, title, page, start, end, quote };
}

/** Project evidence from a trusted, authorized T24 read or T25 draft. */
export function projectVaultWireEvidence(evidence: {
  readonly original: readonly Readonly<Citation>[];
  readonly reviewed: readonly Readonly<VaultEvidence["reviewed"][number]>[];
}): VaultEvidence | undefined {
  if (
    evidence.original.length > maxOriginalCitations ||
    evidence.reviewed.length > maxReviewedTerms
  ) {
    return undefined;
  }

  const projected = vault.safeParse({
    original: evidence.original.map(projectCitation),
    reviewed: evidence.reviewed.map((review) => ({
      ...projectCitation(review),
      field: review.field,
      decisionId: review.decisionId,
      action: review.action,
      reviewedValue: review.reviewedValue,
    })),
  });
  return projected.success ? projected.data : undefined;
}

const timing = z.enum(["pre-money", "post-money"]);
const positive = amount.refine((value) => /[1-9]/u.test(value));
const units = /^\d+$/u;
const percent = /^\d{1,2}(?:\.\d+)?$/u;
const financing = z
  .strictObject({
    cash: positive.nullable(),
    valuation: positive.nullable(),
    valuationBasis: timing.nullable(),
    poolKind: z.enum(["fixed", "minimum"]).nullable(),
    poolValue: amount.nullable(),
    poolTiming: timing.nullable(),
    leadCash: amount.nullable(),
  })
  .refine(
    ({ poolKind, poolValue }) =>
      poolKind === null ||
      poolValue === null ||
      (poolKind === "fixed" ? units : percent).test(poolValue),
  );

export const assistantResultVariants = {
  ledgerAnswer: z.strictObject({
    kind: z.literal("ledger_answer"),
    ledger: browserLedger,
  }),
  vaultAnswer: z.strictObject({ kind: z.literal("vault_answer"), vault }),
  obligationsAnswer: z.strictObject({
    kind: z.literal("obligations_answer"),
    obligations: z
      .array(
        z.strictObject({
          obligationId: id,
          revision: positiveInt,
          title: text(400),
          dueOn: civilDateSchema,
          status: z.enum(["open", "completed"]),
        }),
      )
      .max(24),
  }),
  recordDraft: z.strictObject({
    kind: z.literal("record_draft"),
    ledger: browserLedger.nullable(),
    vault: vault.nullable(),
    partialSearch: z.boolean(),
  }),
  financingDraft: z.strictObject({
    kind: z.literal("financing_draft"),
    requiresConfirmation: z.literal(true),
    proposal: financing,
  }),
  pendingAction: z
    .strictObject({
      kind: z.literal("pending_action"),
      actionId: id,
      effect: z.literal("close_obligation"),
      proposedAt: utcTimestampSchema,
      expiresAt: utcTimestampSchema,
      ...closureSelection,
    })
    .refine(
      ({ proposedAt, expiresAt }) =>
        Date.parse(expiresAt) - Date.parse(proposedAt) === 86_400_000 &&
        proposedAt.match(/\.(\d{1,6})/u)?.[1].padEnd(6, "0") ===
          expiresAt.match(/\.(\d{1,6})/u)?.[1].padEnd(6, "0"),
    ),
  incomplete: z.strictObject({
    kind: z.literal("incomplete"),
    reason: z.enum(["missing_evidence", "partial_record", "unsupported"]),
    vault: vault.optional(),
  }),
  failure: z.strictObject({
    kind: z.literal("failure"),
    code: z.enum(["denied", "cancelled", "timeout", "budget", "unavailable"]),
  }),
};

export const progressSteps = ["accepted", "working", "verifying"] as const;
export const agentProgressEventSchema = z.strictObject({
  type: z.literal("progress"),
  step: z.enum(progressSteps),
});
