// SPDX-License-Identifier: AGPL-3.0-or-later

import { isDeepStrictEqual as same } from "node:util";
import { readGuestNotice } from "../guest-notice.ts";
import { verifyRecipientJournalProgress } from "../recipient-journal-progress.ts";
import {
  isRecord,
  projectionSchema,
  readData,
  snapshot,
} from "../review-commitment-projections.ts";
import { noticeReviewInputs, type PreparedNotice } from "./notice-contracts.ts";

type Locked = Pick<PreparedNotice, "checkedAt" | "state" | "durable">;

/** Agree on the T222 display, T231 stage and exact T224 finish scope. */
export function readNoticeReview(
  input: unknown,
  locked: Locked,
  checkedAt: string,
  expected: PreparedNotice["noticeScope"],
) {
  const { review, storedReview, history, checkpoint, events } =
    noticeReviewInputs.parse(input);
  const { scope } = locked.state.slot.source.challenge;
  const access = { scope, expiresAt: expected.expiresAt, checkedAt };
  const checked = readGuestNotice(review, storedReview, history, access);
  const progress = verifyRecipientJournalProgress(
    review,
    storedReview,
    checkpoint,
    events,
    history,
  );
  if (!checked || !progress.success || !isRecord(review)) return undefined;

  const { stage } = progress;
  const expectedStage: "individual-signing" | "viewer-only" =
    scope.purpose === "sign" ? "individual-signing" : "viewer-only";
  if (
    stage.stage !== expectedStage ||
    (stage.stage === "individual-signing" &&
      !stage.eligibleAssignmentIds.includes(scope.assignmentId))
  ) {
    return undefined;
  }

  const terms = projectionSchema.shape.terms.parse(
    snapshot(readData(review, "terms")),
  );
  const {
    companyId,
    envelopeId,
    reviewRevisionId,
    reviewRevisionNumber,
    mode,
    purpose,
  } = terms;
  const { count, head } = progress.checkpoint;
  const journal = { count, head };
  const reviewed = {
    ...checked.scope,
    reviewRevisionNumber,
    commitment: checked.commitment,
    mode: checked.notice.mode,
    expiresAt: checked.notice.expiresAt,
    policies: {
      disclosure: terms.disclosureVersion,
      accessLogging: terms.accessLoggingVersion,
      consent: terms.electronicConsentVersion,
      retention: terms.privateEvidenceRetentionVersion,
      retentionDays:
        checked.notice.purpose === "signing"
          ? checked.notice.privateEvidence.retentionDays
          : null,
    },
    documents: checked.assignedDocuments,
  };
  if (
    !same(progress.checkpoint, { companyId, envelopeId, ...journal }) ||
    !same(progress.review, {
      reviewRevisionId,
      reviewRevisionNumber,
      reviewCommitment: checked.commitment,
      mode,
      purpose,
    }) ||
    !same(expected, { ...reviewed, journal })
  ) {
    return undefined;
  }

  return {
    reviewed,
    journal,
    stage: expectedStage,
    pendingConsents: progress.pendingConsents,
    current: { locked, review, storedReview, history, access },
  };
}
