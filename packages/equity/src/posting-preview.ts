import { describeCompletedFinancings } from "./completed-financings.ts";
import {
  checkLedgerFromReplay,
  replayLedgerReview,
  type LedgerChecksSnapshot,
} from "./ledger-checks.ts";
import type { OcfJsonObject } from "./ocf/json-input.ts";
import { effectiveDate } from "./ocf/object-relationships.ts";
import { checkEquityPostingCapacity } from "./ocf/posting-capacity.ts";
import { serializeProposalContents } from "./ocf/proposal-identity.ts";
import { postingEffects } from "./posting-preview-effects.ts";
import {
  equityDecisionReceiptSchema,
  matchesProposalTarget,
} from "./review-metadata.ts";
import {
  evidenceLinkSchema,
  verifyReviewProposalIdentity,
  type ApprovedEquityProposal,
  type PendingEquityProposal,
} from "./review-proposal.ts";
import { replayStock } from "./stock-replay.ts";
import { reconcileTransactionEvidence } from "./transaction-evidence.ts";
import {
  replayWarrants,
  type UnresolvedWarrantSettlement,
} from "./warrant-replay.ts";

type Capacity = typeof checkEquityPostingCapacity;
export type PostingPreviewSnapshot = LedgerChecksSnapshot &
  Parameters<Capacity>[0];
export type PostingPreviewDates = Parameters<Capacity>[2];
export type PostingPreviewDraft = Readonly<
  Omit<Parameters<Capacity>[1], "objects" | "importContext"> & {
    objects: readonly OcfJsonObject[];
    evidence: readonly Readonly<PendingEquityProposal["evidence"][number]>[];
    importContext: OcfJsonObject | null;
  }
>;
export type PostingPreviewInput =
  | { readonly stage: "prepare"; readonly draft: PostingPreviewDraft }
  | { readonly stage: "review"; readonly proposal: PendingEquityProposal }
  | { readonly stage: "execute"; readonly proposal: ApprovedEquityProposal };

const invalidProposal = {
  ok: false,
  code: "invalid_proposal",
  message: "Equity proposal contents or stage did not match.",
} as const;

function latestLedgerDate(records: readonly OcfJsonObject[], minimum: string) {
  let asOf = minimum;
  for (const record of records) {
    for (const date of [effectiveDate(record), record.settlement_date]) {
      if (typeof date === "string" && date > asOf) asOf = date;
    }
  }
  return asOf;
}

function replayPosting(
  records: readonly OcfJsonObject[],
  asOf: string,
  priorUnresolved?: UnresolvedWarrantSettlement[],
) {
  const stock = replayStock(records, asOf);
  if (!stock.ok) return stock;

  const review = replayLedgerReview(stock.value);
  if (!review.ok) return review.instruments;
  if (!review.plans.ok) return review.plans;
  if (!review.vesting.ok) return review.vesting;

  const warrants = replayWarrants(stock.value, asOf, priorUnresolved);
  if (!warrants.ok) return warrants;

  const financings = describeCompletedFinancings(stock.value.history.snapshot);
  if (!financings.ok) return financings;
  return {
    ok: true,
    value: {
      stock: stock.value,
      review,
      positions: {
        instruments: review.instruments.value,
        plans: review.plans.value,
        vesting: review.vesting.value,
        warrants: warrants.value,
        unresolvedWarrants: Object.freeze(priorUnresolved ?? []),
      },
      financings: financings.value,
    },
  } as const;
}

export type PostingReplay = Extract<
  ReturnType<typeof replayPosting>,
  { ok: true }
>["value"]["positions"];

/** Validate and describe one complete proposed revision at a server boundary. */
export function previewEquityPosting(
  snapshot: PostingPreviewSnapshot,
  input: PostingPreviewInput,
  exportDates: PostingPreviewDates,
) {
  let draft: PostingPreviewDraft;
  let pending: { readonly requestId?: string } | undefined;
  if (input.stage === "prepare") {
    draft = input.draft;
    pending = {};
  } else {
    const { proposal } = input;
    if (
      proposal.batch_size !== proposal.objects.length ||
      proposal.evidence_count !== proposal.evidence.length
    ) {
      return invalidProposal;
    }
    if (input.stage === "execute") {
      const { proposal: approved } = input;
      const receipt = equityDecisionReceiptSchema.safeParse(approved.approval);
      if (
        !receipt.success ||
        receipt.data.decision !== "approve" ||
        !matchesProposalTarget(receipt.data, approved)
      ) {
        return invalidProposal;
      }
    } else {
      if ("approval" in proposal) return invalidProposal;
      pending = { requestId: proposal.request_id };
    }
    const bound = verifyReviewProposalIdentity(proposal, proposal);
    if (!bound.ok) return bound;
    draft = {
      companyId: proposal.company_id,
      expectedRevision: proposal.expected_revision,
      intent: proposal.intent,
      source: proposal.source,
      objects: proposal.objects,
      evidence: proposal.evidence,
      importContext: proposal.import_context,
    };
  }

  const capacity = checkEquityPostingCapacity(snapshot, draft, exportDates);
  if (!capacity.ok) return capacity;
  const { objects, revision, readerBytes } = capacity.value;
  if (input.stage === "prepare") {
    const storage = serializeProposalContents(
      draft.objects,
      draft.evidence,
      draft.importContext,
    );
    if (!storage.ok) return storage;
  }
  if (
    !draft.evidence.every((link) => evidenceLinkSchema.safeParse(link).success)
  ) {
    return invalidProposal;
  }

  const evidence = reconcileTransactionEvidence(snapshot, {
    company_id: draft.companyId,
    expected_revision: draft.expectedRevision,
    intent: draft.intent,
    objects: draft.objects,
    evidence: draft.evidence,
    batch_size: draft.objects.length,
    evidence_count: draft.evidence.length,
  });
  if (!evidence.ok) return evidence;

  // T82 has revalidated all payloads against the pinned OCF schemas.
  const manifestAsOf =
    draft.intent === "import_ocf"
      ? String(draft.importContext!.as_of)
      : "0001-01-01";
  const asOf = latestLedgerDate(objects, manifestAsOf);
  const after = replayPosting(objects, asOf);
  if (!after.ok) return after;

  // Compare both revisions at the same date. A proposal may settle a warrant
  // whose recorded history left its automatic settlement open.
  const priorObjects = objects.slice(0, snapshot.objects.length);
  const before = priorObjects.length
    ? replayPosting(priorObjects, asOf, [])
    : null;
  if (before && !before.ok) return before;

  const added = objects.slice(snapshot.objects.length);
  const addedIds = new Set(added.map(({ id }) => String(id)));
  const transactionIds = after.value.stock.history.snapshot.transactions
    .filter(({ id }) => addedIds.has(id))
    .map(({ id }) => id);
  return {
    ok: true,
    value: Object.freeze({
      revision,
      expectedRevision: snapshot.revision,
      source: draft.source,
      asOf,
      priorAsOf: before ? asOf : null,
      readerBytes,
      objects: objects as readonly Readonly<OcfJsonObject>[],
      importContext: draft.importContext as Readonly<OcfJsonObject> | null,
      addedObjectIds: Object.freeze([...addedIds]),
      transactionIds: Object.freeze(transactionIds),
      effects: postingEffects(before?.value.positions, after.value.positions),
      evidence: evidence.value,
      checks: checkLedgerFromReplay(
        after.value.stock,
        evidence.value,
        pending,
        after.value.review,
      ),
      financings: after.value.financings,
    }),
  } as const;
}

export type PostingPreviewResult = ReturnType<typeof previewEquityPosting>;
