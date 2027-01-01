// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  readRecipientProgressSnapshot,
  type deriveStageFromVerifiedHistory,
  type RecipientHistory,
  type RecipientProgressReview,
} from "./recipient-stage.ts";
import type { SigningEvent } from "./signing-events.ts";
import { readVerifiedSigningJournal } from "./signing-journal-snapshot.ts";

const invalidProgress = Object.freeze({
  success: false,
  code: "invalid_journal_progress",
} as const);

function eventReference(event: SigningEvent) {
  return {
    sequence: event.sequence,
    evidenceId: event.evidenceId,
    occurredAt: event.occurredAt,
  };
}

function receiptReference(event: SigningEvent, receiptId: string) {
  return Object.freeze({ ...eventReference(event), receiptId });
}

/** Share verified snapshots with the private standard manifest consumer. */
export function readRecipientJournalProgressSnapshot(
  reviewInput: unknown,
  storedReview: unknown,
  checkpointInput: unknown,
  rowsInput: unknown,
  historyInput: unknown,
) {
  const checked = readRecipientProgressSnapshot(
    reviewInput,
    storedReview,
    historyInput,
  );
  return checked.success
    ? reconcileRecipientJournalProgress(checked, checkpointInput, rowsInput)
    : invalidProgress;
}

/** Apply T231 to the exact verified review and T116 history. */
export function reconcileRecipientJournalProgress<
  Review extends RecipientProgressReview,
>(
  checked: {
    stage: Extract<
      ReturnType<typeof deriveStageFromVerifiedHistory>,
      { success: true }
    >;
    review: Review;
    history: RecipientHistory;
  },
  checkpointInput: unknown,
  rowsInput: unknown,
) {
  const journal = readVerifiedSigningJournal(checkpointInput, rowsInput);
  const { stage, review, history } = checked;
  const { companyId, envelopeId, ...reviewScope } = review.assignment.context;
  if (
    !journal ||
    journal.checkpoint.companyId !== companyId ||
    journal.checkpoint.envelopeId !== envelopeId ||
    journal.checkpoint.count !== history.journalCount
  ) {
    return invalidProgress;
  }

  const reviewCommitment = review.commitment.toString("hex");
  const signerIds = new Set(
    review.assignment.assignments
      .filter(({ role }) => role === "signer")
      .map(({ assignmentId }) => assignmentId),
  );
  const signedIds = new Set(
    history.signatures.map(({ signature }) => signature.assignmentId),
  );
  const pairsBySequence = new Map(
    history.signatures.map((pair) => [pair.signature.sequence, pair]),
  );
  const seenEvidence = new Set<string>();
  const pending = new Map<
    string,
    Readonly<ReturnType<typeof eventReference> & { assignmentId: string }>
  >();
  const signatures = [];

  for (const event of journal.events) {
    if (
      event.reviewRevisionId !== reviewScope.reviewRevisionId ||
      (event.type !== "consented" && event.type !== "signed")
    ) {
      continue;
    }
    const assignmentId = event.principalId;
    if (
      event.principalKind !== "recipient" ||
      event.sourceCommitment !== reviewCommitment ||
      !signerIds.has(assignmentId) ||
      seenEvidence.has(event.evidenceId)
    ) {
      return invalidProgress;
    }
    seenEvidence.add(event.evidenceId);

    if (event.type === "consented") {
      if (!signedIds.has(assignmentId)) {
        pending.set(
          assignmentId,
          Object.freeze({ assignmentId, ...eventReference(event) }),
        );
      }
      continue;
    }

    const pair = pairsBySequence.get(event.sequence);
    if (
      !pair ||
      pair.signature.assignmentId !== assignmentId ||
      pair.signature.evidenceId !== event.evidenceId
    ) {
      return invalidProgress;
    }
    const consentEvent = journal.events[pair.consent.sequence - 1];
    // T116 requires an earlier consent with the same assignment and review.
    // The loop has already checked the principal and commitment of that event.
    if (
      consentEvent?.type !== "consented" ||
      consentEvent.reviewRevisionId !== event.reviewRevisionId ||
      consentEvent.principalId !== assignmentId ||
      consentEvent.evidenceId !== pair.consent.evidenceId
    ) {
      return invalidProgress;
    }

    signatures.push(
      Object.freeze({
        assignmentId,
        consent: receiptReference(consentEvent, pair.consent.receiptId),
        signature: receiptReference(event, pair.signature.receiptId),
      }),
    );
  }

  if (signatures.length !== history.signatures.length) {
    return invalidProgress;
  }

  const pendingConsents = [...pending.values()].sort(
    (left, right) => left.sequence - right.sequence,
  );
  return Object.freeze({
    success: true as const,
    progress: Object.freeze({
      success: true as const,
      checkpoint: Object.freeze(journal.checkpoint),
      review: Object.freeze({ ...reviewScope, reviewCommitment }),
      stage,
      signatures: Object.freeze(signatures),
      pendingConsents: Object.freeze(pendingConsents),
    }),
    events: journal.events,
    history,
    review,
  });
}

/** The caller authenticates these inputs and checks live authority. */
export function verifyRecipientJournalProgress(
  reviewInput: unknown,
  storedReview: unknown,
  checkpointInput: unknown,
  rowsInput: unknown,
  historyInput: unknown,
) {
  const result = readRecipientJournalProgressSnapshot(
    reviewInput,
    storedReview,
    checkpointInput,
    rowsInput,
    historyInput,
  );
  return result.success ? result.progress : result;
}
