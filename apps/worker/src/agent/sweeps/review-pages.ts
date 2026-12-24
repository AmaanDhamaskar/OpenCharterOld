import { reviewResponseSchema } from "@opencharter/core";
import {
  matchesReadyStatus,
  openReviewDecisions,
  openReviewEvidence,
  type ReviewCompanyKeys,
  type ReviewSource,
} from "../../documents/review-material.ts";
import type { OwnedSweepReader } from "../invocations/sweep-facts.ts";

export type SweepFacts = Awaited<ReturnType<OwnedSweepReader>>;

const maxReviewBytes = 16 * 1024 * 1024;
const maxReviewPages = 512;

export function createReviewLimits() {
  let ciphertextBytes = 0;
  let projectionBytes = 0;
  let pages = 0;
  return {
    addCiphertext(ciphertext: string) {
      ciphertextBytes += Math.floor((ciphertext.length * 3) / 4);
      if (ciphertextBytes > maxReviewBytes) throw new Error();
    },
    addPage(page: unknown) {
      pages++;
      projectionBytes += Buffer.byteLength(JSON.stringify(page));
      if (pages > maxReviewPages || projectionBytes > maxReviewBytes) {
        throw new Error();
      }
    },
  };
}

export async function readSweepReviewPages({
  current,
  offset,
  source,
  userId,
  companyKeys,
  reviewLimits,
  signal,
}: {
  current: SweepFacts;
  offset: number;
  source: ReviewSource;
  userId: string;
  companyKeys: ReviewCompanyKeys;
  reviewLimits: ReturnType<typeof createReviewLimits>;
  signal: AbortSignal;
}) {
  const { readReview } = current;
  const status = await readReview(offset, "status", signal);
  if (!("is_current" in status) || !status.is_current) throw new Error();
  const text = await readReview(offset, "text", signal);
  if (
    !("derivative" in text) ||
    text.derivative !== "text" ||
    !matchesReadyStatus(text, status)
  ) {
    throw new Error();
  }
  reviewLimits.addCiphertext(text.encrypted_payload.ciphertext);

  const suggestions = await readReview(offset, "suggestions", signal);
  if (
    !("derivative" in suggestions) ||
    suggestions.derivative !== "suggestions" ||
    !matchesReadyStatus(suggestions, status)
  ) {
    throw new Error();
  }
  reviewLimits.addCiphertext(suggestions.encrypted_payload.ciphertext);

  const records = await readReview(offset, "decisions", signal);
  if (!("decisions" in records)) throw new Error();
  for (const decision of records.decisions) {
    reviewLimits.addCiphertext(decision.decision_envelope.ciphertext);
  }

  // T112 matches every receipt to this row and reconfirms the pinned revision.
  signal.throwIfAborted();
  const { pages, proposals } = openReviewEvidence(
    companyKeys,
    source,
    text,
    suggestions,
  );
  const decisions = openReviewDecisions(
    companyKeys,
    source,
    records,
    proposals,
  );
  const reviewedPages = new Set(
    decisions
      .filter(({ action }) => action !== "dismiss")
      .map(({ proposalIndex }) => proposals[proposalIndex].source.page),
  );

  // Each supplied page carries the full manifest, including dismissals, for T95.
  return [...reviewedPages].map((page) => {
    const projection = {
      ...source,
      userId,
      page,
      isCurrent: true,
      hasPdf: status.has_pdf,
      status: "ready",
      pageCount: status.page_count,
      proposalCount: status.proposal_count,
      pageText: pages[page - 1].text,
      proposals,
      decisions,
    };
    reviewLimits.addPage(projection);
    return reviewResponseSchema.parse(projection);
  });
}
