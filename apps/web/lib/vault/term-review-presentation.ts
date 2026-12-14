import type { ReviewProposal, ReviewResponse } from "@opencharter/core";

export type TermSubmission = { proposalIndex: number } & (
  { action: "confirm" | "dismiss" } | { action: "correct"; correction: string }
);

export function verifiedProposalSource(
  review: ReviewResponse,
  index: number,
  expected?: ReviewProposal,
) {
  if (review.status !== "ready") return null;
  const proposal = review.proposals[index];
  if (!proposal) return null;
  const { field, value, source } = proposal;
  const { page, start, end, quote } = source;
  if (
    page !== review.page ||
    start < 0 ||
    end <= start ||
    end > review.pageText.length ||
    review.pageText.slice(start, end) !== quote ||
    (expected &&
      (field !== expected.field ||
        value !== expected.value ||
        page !== expected.source.page ||
        start !== expected.source.start ||
        end !== expected.source.end ||
        quote !== expected.source.quote))
  ) {
    return null;
  }
  return source;
}

export function verifiedDecisionSource(
  review: ReviewResponse,
  decisionId: string,
) {
  const decision = review.decisions.find(
    (entry) => entry.decisionId === decisionId,
  );
  return decision
    ? verifiedProposalSource(review, decision.proposalIndex)
    : null;
}

export function findSubmittedDecision(
  review: ReviewResponse,
  submission: TermSubmission,
  acknowledgedId?: string,
) {
  return review.decisions.find(
    (decision) =>
      decision.proposalIndex === submission.proposalIndex &&
      decision.actorId === review.userId &&
      decision.action === submission.action &&
      (acknowledgedId === undefined ||
        decision.decisionId === acknowledgedId) &&
      (submission.action !== "correct" ||
        decision.reviewedValue === submission.correction),
  );
}
