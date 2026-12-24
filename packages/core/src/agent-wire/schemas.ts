import { z } from "zod";
import { agentRunRequestSchema } from "../agent-grants.ts";
import { civilDateSchema, utcTimestampSchema } from "../company-record.ts";
import { decideRequestSchema, reviewResponseSchema } from "../term-review.ts";
import {
  vaultSearchLimits,
  vaultSearchResponseSchema,
} from "../vault-search.ts";

export const agentWireLimits = Object.freeze({
  requestBytes: 8 * 1024,
  frameBytes: 128 * 1024,
  streamBytes: 256 * 1024,
  frames: 4,
});

const id = z.guid().refine((value) => value === value.toLowerCase());
const wellFormed = (value: string) => !/[\uD800-\uDFFF]/u.test(value);
const safeText = (value: string) => !value.includes("\0") && wellFormed(value);
const nonblank = (value: string) => value.trim().length > 0;
const text = (limit: number) =>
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

const revision = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,18})$/u, { abort: true })
  .refine((value) => value.length < 19 || value <= "9223372036854775807");
const positiveInt = z.int().min(1).max(2_147_483_647);
const binding = z.strictObject({
  runId: id,
  requestId: id,
  run: agentRunRequestSchema.refine(({ kind }) => kind === "interactive"),
});

const ledgerQuestion = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("outstanding") }),
  z.strictObject({ kind: z.literal("fully_diluted") }),
  z.strictObject({ kind: z.literal("holder"), id: ocfIdentifier }),
  z.strictObject({ kind: z.literal("class"), id: ocfIdentifier }),
]);
const ledgerSelection = {
  revision,
  asOf: civilDateSchema,
  question: ledgerQuestion,
};
const closureSelection = {
  obligationId: id,
  obligationRevision: positiveInt,
  evidence: z.strictObject({ document_id: id, document_version_id: id }),
};
const command = z.discriminatedUnion("task", [
  z.strictObject({
    task: z.literal("equity_cap_table"),
    ...ledgerSelection,
    output: z.enum(["answer", "record_summary"]),
  }),
  z.strictObject({ task: z.literal("equity_simulation"), question: text(600) }),
  z.strictObject({
    task: z.literal("vault_read"),
    question: text(vaultSearchLimits.queryUnits),
    output: z.enum(["answer", "record_summary"]),
  }),
  z.strictObject({
    task: z.literal("compliance_obligations"),
    question: text(512),
  }),
  z.strictObject({ task: z.literal("compliance_close"), ...closureSelection }),
]);

export const agentWireRequestSchema = z
  .strictObject({ version: z.literal(1), binding, command })
  .refine(({ binding, command }) => {
    if (binding.run.task !== command.task) return false;
    return (
      command.task !== "equity_cap_table" ||
      command.output === "answer" ||
      command.question.kind === "outstanding" ||
      command.question.kind === "fully_diluted"
    );
  });

const ledgerEvidence = z
  .strictObject({
    companyId: id,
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
  })
  .refine(({ lines, revision }) => {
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
  });

const amount = z.string().regex(/^(?:0|[1-9][0-9]{0,29})(?:\.[0-9]{1,12})?$/u);
// T23 cites at most 128 rows. Each position can grow to 512 digits through
// stock splits in Equity. Summing the positions can add up to three digits.
const shares = z.string().regex(/^(?:0|[1-9][0-9]{0,514})$/u);
// Equity serializes exact integers and ratios with up to 512 digits per component.
const equivalentShares = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,511}(?:\/(?:[2-9]|[1-9][0-9]{1,511}))?)$/u);
const ledger = z.strictObject({
  question: ledgerQuestion,
  value: z.discriminatedUnion("unit", [
    z.strictObject({ unit: z.literal("shares"), shares }),
    z.strictObject({
      unit: z.literal("common-equivalent shares"),
      shares: equivalentShares,
      basisClassId: ocfIdentifier.nullable(),
    }),
  ]),
  evidence: ledgerEvidence,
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
const reviewCorrection = decideRequestSchema.shape.correction;
// Match the canonical form accepted by T60. Quotes can retain source formatting.
const reviewedMoney = z
  .string()
  .regex(
    /^(?:USD|EUR|GBP|CAD|AUD|JPY) -?(?:0|[1-9][0-9]{0,23})(?:\.[0-9]{1,12})?$/u,
  );
const correctionScalars: Partial<
  Record<z.infer<typeof reviewProposal.field>, z.ZodType<string>>
> = {
  effectiveDate: civilDateSchema,
  executionDate: civilDateSchema,
  expirationDate: civilDateSchema,
  renewalDate: civilDateSchema,
  amount: reviewedMoney,
  liabilityCap: reviewedMoney,
  valuationCap: reviewedMoney,
};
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
          .refine(
            ({ action, field, reviewedValue }) =>
              action !== "correct" ||
              (reviewCorrection.safeParse(reviewedValue).success &&
                (correctionScalars[field]?.safeParse(reviewedValue).success ??
                  true)),
            { abort: true },
          ),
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

const result = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("ledger_answer"), ledger }),
  z.strictObject({ kind: z.literal("vault_answer"), vault }),
  z.strictObject({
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
  z.strictObject({
    kind: z.literal("record_draft"),
    ledger: ledger.nullable(),
    vault: vault.nullable(),
    partialSearch: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal("financing_draft"),
    requiresConfirmation: z.literal(true),
    proposal: financing,
  }),
  z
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
  z.strictObject({
    kind: z.literal("incomplete"),
    reason: z.enum(["missing_evidence", "partial_record", "unsupported"]),
    vault: vault.optional(),
  }),
  z.strictObject({
    kind: z.literal("failure"),
    code: z.enum(["denied", "cancelled", "timeout", "budget", "unavailable"]),
  }),
]);

export const progressSteps = ["accepted", "working", "verifying"] as const;
const lastSequence = agentWireLimits.frames - 1;
export const agentWireFrameSchema = z.strictObject({
  version: z.literal(1),
  binding,
  sequence: z.int().min(0).max(lastSequence),
  event: z.discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("progress"),
      step: z.enum(progressSteps),
    }),
    z.strictObject({ type: z.literal("final"), result }),
  ]),
});

export type AgentWireRequest = z.infer<typeof agentWireRequestSchema>;
export type AgentWireEvent = z.infer<typeof agentWireFrameSchema>["event"];

export function matchesAgentBinding(
  left: AgentWireRequest["binding"],
  right: AgentWireRequest["binding"],
): boolean {
  const a = left.run;
  const b = right.run;
  return (
    left.runId === right.runId &&
    left.requestId === right.requestId &&
    a.companyId === b.companyId &&
    a.userId === b.userId &&
    a.membershipId === b.membershipId &&
    a.membershipUpdatedAt === b.membershipUpdatedAt &&
    a.kind === b.kind &&
    a.workspace === b.workspace &&
    a.task === b.task
  );
}

export function matchesAgentEvent(
  request: AgentWireRequest,
  event: AgentWireEvent,
) {
  if (event.type === "progress") return true;
  const { result } = event;
  const { command, binding } = request;
  const matchesLedger = (read: z.infer<typeof ledger>) =>
    command.task === "equity_cap_table" &&
    read.evidence.companyId === binding.run.companyId &&
    read.evidence.revision === command.revision &&
    read.evidence.asOf === command.asOf &&
    read.question.kind === command.question.kind &&
    (!("id" in read.question) ||
      ("id" in command.question && read.question.id === command.question.id)) &&
    (read.value.unit === "common-equivalent shares") ===
      (command.question.kind === "fully_diluted");

  switch (result.kind) {
    case "failure":
      return true;
    case "incomplete":
      return (
        !result.vault ||
        (command.task === "vault_read" && result.reason === "partial_record")
      );
    case "ledger_answer":
      return (
        command.task === "equity_cap_table" &&
        command.output === "answer" &&
        matchesLedger(result.ledger)
      );
    case "vault_answer":
      return command.task === "vault_read" && command.output === "answer";
    case "obligations_answer":
      return command.task === "compliance_obligations";
    case "financing_draft":
      return command.task === "equity_simulation";
    case "record_draft":
      return (
        (command.task === "equity_cap_table" &&
          command.output === "record_summary" &&
          !result.vault &&
          !result.partialSearch &&
          (!result.ledger || matchesLedger(result.ledger))) ||
        (command.task === "vault_read" &&
          command.output === "record_summary" &&
          !result.ledger &&
          (!result.partialSearch || !!result.vault))
      );
    case "pending_action":
      return (
        command.task === "compliance_close" &&
        result.obligationId === command.obligationId &&
        result.obligationRevision === command.obligationRevision &&
        result.evidence.document_id === command.evidence.document_id &&
        result.evidence.document_version_id ===
          command.evidence.document_version_id
      );
  }
}
