// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { envelopePlanLimits } from "./envelope-plan.ts";
import { reconcileRecipientJournalProgress } from "./recipient-journal-progress.ts";
import {
  consentSchema,
  deriveStageFromVerifiedHistory,
  recipientEvidenceScope,
  signatureSchema,
} from "./recipient-stage.ts";
import {
  reviewUuidSchema as id,
  sameScope,
  snapshot,
} from "./review-commitment-projections.ts";
import { readVerifiedGrantReviewProjection } from "./review-commitment.ts";

const invalidProgress = Object.freeze({
  success: false,
  code: "invalid_journal_progress",
} as const);

const session = {
  flowId: id,
  sessionId: id,
};
const verificationSchema = z.strictObject({
  ...recipientEvidenceScope,
  ...session,
  operationId: id,
  outcome: z.literal("session_created"),
});
const receiptBinding = z.strictObject({
  ...session,
  operationId: id,
  verificationOperationId: id,
  disclosureOperationId: id,
  eventDigest: recipientEvidenceScope.reviewCommitment,
});
const grantHistorySchema = z.strictObject({
  journalCount: z.int().min(0).max(2_147_483_647),
  signatures: z
    .array(
      z.strictObject({
        verification: verificationSchema,
        consent: consentSchema,
        consentBinding: receiptBinding.extend({ accepted: z.literal(true) }),
        signature: signatureSchema,
        signatureBinding: receiptBinding,
      }),
    )
    .max(envelopePlanLimits.recipients),
});

type Verification = z.output<typeof verificationSchema>;
type ReceiptBinding = z.output<typeof receiptBinding>;
type GrantHistory = z.output<typeof grantHistorySchema>;

function matchesSession(verification: Verification, binding: ReceiptBinding) {
  return (
    binding.verificationOperationId === verification.operationId &&
    binding.flowId === verification.flowId &&
    binding.sessionId === verification.sessionId
  );
}

/** Reconcile the exact private snapshots for later grant checks. */
export function readGrantRecipientJournalProgressSnapshot(
  reviewInput: unknown,
  storedReview: unknown,
  selectedOrigin: unknown,
  checkpointInput: unknown,
  rowsInput: unknown,
  historyInput: unknown,
) {
  const verified = readVerifiedGrantReviewProjection(
    reviewInput,
    storedReview,
    selectedOrigin,
  );
  if (!verified.success) return invalidProgress;

  let history: GrantHistory;
  try {
    history = grantHistorySchema.parse(
      snapshot(historyInput, 0, {
        remainingVisits: 8_192,
        allowBooleans: true,
        maxArrayLength: envelopePlanLimits.recipients,
        maxStringLength: 64,
      }),
    );
  } catch {
    return invalidProgress;
  }

  const review = verified.projection;
  const stage = deriveStageFromVerifiedHistory(review, history);
  if (!stage.success) return invalidProgress;

  const checked = reconcileRecipientJournalProgress(
    { stage, review, history },
    checkpointInput,
    rowsInput,
  );
  if (!checked.success) return invalidProgress;

  const { events, progress } = checked;
  const { checkpoint } = progress;
  const { reviewRevisionId, reviewCommitment } = progress.review;
  const roster = new Map(
    review.link.coverage.roster.map((party) => [party.assignmentId, party]),
  );
  const { routing } = review.assignment;
  const evidenceIds = new Set<string>();
  let serialPosition = 0;
  for (const event of events) {
    if (
      event.reviewRevisionId !== reviewRevisionId ||
      (event.type !== "verified" &&
        event.type !== "consented" &&
        event.type !== "signed")
    ) {
      continue;
    }
    if (
      event.principalKind !== "recipient" ||
      event.sourceCommitment !== reviewCommitment ||
      !roster.has(event.principalId) ||
      evidenceIds.has(event.evidenceId) ||
      (routing.kind === "serial" &&
        event.principalId !== routing.recipientIds[serialPosition])
    ) {
      return invalidProgress;
    }
    evidenceIds.add(event.evidenceId);
    if (routing.kind === "serial" && event.type === "signed") {
      serialPosition += 1;
    }
  }

  const operations = new Set<string>();
  const sessions = new Set<string>();
  const flows = new Set<string>();
  const signatures = [];
  for (const [index, pair] of history.signatures.entries()) {
    const {
      verification,
      consent,
      consentBinding,
      signature,
      signatureBinding,
    } = pair;
    const party = roster.get(signature.assignmentId);
    const event = events[verification.sequence - 1];
    if (
      !party ||
      !sameScope(verification, signature) ||
      verification.reviewCommitment !== reviewCommitment ||
      verification.assignmentId !== signature.assignmentId ||
      verification.signerPrincipalId !== signature.signerPrincipalId ||
      verification.contactVersionId !== party.deliveryContactVersionId ||
      verification.sequence >= consent.sequence ||
      !event ||
      event.type !== "verified" ||
      event.reviewRevisionId !== reviewRevisionId ||
      event.principalId !== verification.assignmentId ||
      event.evidenceId !== verification.evidenceId ||
      !matchesSession(verification, consentBinding) ||
      !matchesSession(verification, signatureBinding) ||
      consentBinding.disclosureOperationId !==
        signatureBinding.disclosureOperationId ||
      consentBinding.eventDigest !==
        (events[consent.sequence]?.previousDigest ?? checkpoint.head) ||
      signatureBinding.eventDigest !==
        (events[signature.sequence]?.previousDigest ?? checkpoint.head) ||
      sessions.has(verification.sessionId) ||
      flows.has(verification.flowId)
    ) {
      return invalidProgress;
    }

    for (const operationId of [
      verification.operationId,
      consentBinding.disclosureOperationId,
      consentBinding.operationId,
      signatureBinding.operationId,
    ]) {
      if (operations.has(operationId)) return invalidProgress;
      operations.add(operationId);
    }
    sessions.add(verification.sessionId);
    flows.add(verification.flowId);
    signatures.push(
      Object.freeze({
        ...progress.signatures[index],
        signerPrincipalId: verification.signerPrincipalId,
        contactVersionId: verification.contactVersionId,
        verification: Object.freeze({
          operationId: verification.operationId,
          evidenceId: event.evidenceId,
          sequence: event.sequence,
          occurredAt: event.occurredAt,
        }),
      }),
    );
  }

  const { origin } = review.link;
  return Object.freeze({
    success: true as const,
    events,
    review,
    history,
    progress: Object.freeze({
      ...progress,
      origin: Object.freeze({
        kind: origin.kind,
        originId:
          origin.kind === "posted-equity-grant"
            ? origin.binding.issuanceRowId
            : origin.binding.grantRevisionId,
      }),
      signatures: Object.freeze(signatures),
    }),
  });
}

/** Reconcile a grant review and independently loaded committed evidence. */
export function verifyGrantRecipientJournalProgress(
  ...inputs: Parameters<typeof readGrantRecipientJournalProgressSnapshot>
) {
  const checked = readGrantRecipientJournalProgressSnapshot(...inputs);
  return checked.success ? checked.progress : checked;
}
