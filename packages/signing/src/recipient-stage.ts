// SPDX-License-Identifier: AGPL-3.0-or-later

import { types } from "node:util";
import { z } from "zod";
import { envelopePlanLimits } from "./envelope-plan.ts";
import {
  isRecord,
  readData,
  sameScope,
  snapshot,
  storedReviewSchema,
  type ReviewScope,
} from "./review-commitment-projections.ts";
import { readVerifiedReviewProjection } from "./review-commitment.ts";

const maxJournalSequence = 2_147_483_647;
const id = storedReviewSchema.shape.companyId;
export const recipientEvidenceScope = {
  ...storedReviewSchema.shape,
  purpose: z.literal("signing"),
  reviewCommitment: z
    .string()
    .length(64)
    .regex(/^[0-9a-f]{64}$/),
  assignmentId: id,
  signerPrincipalId: id,
  contactVersionId: id,
  evidenceId: id,
  sequence: z.int().min(1).max(maxJournalSequence),
};
export const signatureSchema = z.strictObject({
  ...recipientEvidenceScope,
  receiptId: id,
  type: z.literal("signed"),
  consentReceiptId: id,
  consentEvidenceId: id,
});
export const consentSchema = z.strictObject({
  ...recipientEvidenceScope,
  receiptId: id,
  type: z.literal("consented"),
  consentVersion: z.literal(1),
});
const factSchema = z.strictObject({
  signature: signatureSchema,
  consent: consentSchema,
});
const historySchema = z.strictObject({
  journalCount: z.int().min(0).max(maxJournalSequence),
  signatures: z.array(factSchema).max(envelopePlanLimits.recipients),
});
const factVisits =
  3 +
  Object.keys(signatureSchema.shape).length +
  Object.keys(consentSchema.shape).length;

export type RecipientHistory = z.output<typeof historySchema>;
type Receipt = RecipientHistory["signatures"][number]["signature" | "consent"];
type VerifiedReview = Extract<
  ReturnType<typeof readVerifiedReviewProjection>,
  { success: true }
>["projection"];
export type RecipientProgressReview = Pick<
  VerifiedReview,
  "assignment" | "commitment" | "consentVersion"
>;

type StageResult = Readonly<
  | {
      success: true;
      stage: "individual-signing";
      eligibleAssignmentIds: readonly string[];
    }
  | {
      success: true;
      stage:
        | "viewer-only"
        | "standard-signatures-committed"
        | "sealed-signatures-committed";
    }
  | { success: false; code: "invalid_review" | "invalid_history" }
>;

const invalidReview = Object.freeze({
  success: false,
  code: "invalid_review",
} as const);
const invalidHistory = Object.freeze({
  success: false,
  code: "invalid_history",
} as const);

function readHistory(input: unknown): RecipientHistory | undefined {
  try {
    if (!isRecord(input) || Reflect.ownKeys(input).length !== 2) {
      return undefined;
    }
    const signatures = readData(input, "signatures");
    if (
      types.isProxy(signatures) ||
      !Array.isArray(signatures) ||
      Object.getPrototypeOf(signatures) !== Array.prototype ||
      signatures.length > envelopePlanLimits.recipients ||
      Reflect.ownKeys(signatures).length !== signatures.length + 1
    ) {
      return undefined;
    }
    // The shared review snapshotter bounds arrays by the PDF limit.
    return historySchema.parse({
      journalCount: snapshot(readData(input, "journalCount")),
      signatures: Array.from({ length: signatures.length }, (_, index) =>
        snapshot(readData(signatures, String(index)), 0, {
          remainingVisits: factVisits,
        }),
      ),
    });
  } catch {
    return undefined;
  }
}

function matchesReceipt(
  receipt: Receipt,
  scope: ReviewScope,
  commitment: string,
  signer: RecipientProgressReview["assignment"]["assignments"][number],
) {
  return (
    sameScope(receipt, scope) &&
    receipt.reviewCommitment === commitment &&
    receipt.assignmentId === signer.assignmentId &&
    receipt.signerPrincipalId === signer.principalId &&
    receipt.contactVersionId === signer.contactVersionId
  );
}

function readSignedAssignments(
  review: RecipientProgressReview,
  history: RecipientHistory,
): Set<string> | undefined {
  const { assignments, context, routing } = review.assignment;
  const signers = new Map(assignments.map((row) => [row.assignmentId, row]));
  const commitment = review.commitment.toString("hex");
  const signed = new Set<string>();
  const receipts = new Set<string>();
  const evidence = new Set<string>();
  const sequences = new Set<number>();
  let previousSignature = 0;

  for (const { signature, consent } of history.signatures) {
    const signer = signers.get(signature.assignmentId);
    if (
      signer?.role !== "signer" ||
      signed.has(signature.assignmentId) ||
      !matchesReceipt(signature, context, commitment, signer) ||
      !matchesReceipt(consent, context, commitment, signer) ||
      consent.consentVersion !== review.consentVersion ||
      signature.consentReceiptId !== consent.receiptId ||
      signature.consentEvidenceId !== consent.evidenceId ||
      consent.receiptId === signature.receiptId ||
      consent.evidenceId === signature.evidenceId ||
      consent.sequence >= signature.sequence ||
      signature.sequence <= previousSignature ||
      signature.sequence > history.journalCount ||
      (routing.kind === "serial" &&
        (signer.assignmentId !== routing.recipientIds[signed.size] ||
          consent.sequence <= previousSignature)) ||
      receipts.has(signature.receiptId) ||
      receipts.has(consent.receiptId) ||
      evidence.has(signature.evidenceId) ||
      evidence.has(consent.evidenceId) ||
      sequences.has(signature.sequence) ||
      sequences.has(consent.sequence)
    ) {
      return undefined;
    }
    signed.add(signature.assignmentId);
    receipts.add(signature.receiptId);
    receipts.add(consent.receiptId);
    evidence.add(signature.evidenceId);
    evidence.add(consent.evidenceId);
    sequences.add(signature.sequence);
    sequences.add(consent.sequence);
    previousSignature = signature.sequence;
  }
  return signed;
}

/** Apply T116 to an already verified review and a checked history projection. */
export function deriveStageFromVerifiedHistory(
  review: RecipientProgressReview,
  history: RecipientHistory,
): StageResult {
  const { context, assignments, routing } = review.assignment;
  if (context.purpose === "secure-send") {
    return history.signatures.length === 0
      ? Object.freeze({ success: true, stage: "viewer-only" })
      : invalidHistory;
  }

  const signed = readSignedAssignments(review, history);
  if (!signed) {
    return invalidHistory;
  }
  if (signed.size === assignments.length) {
    return Object.freeze({
      success: true,
      stage:
        context.mode === "sealed"
          ? "sealed-signatures-committed"
          : "standard-signatures-committed",
    });
  }
  const eligibleAssignmentIds =
    routing.kind === "serial"
      ? [routing.recipientIds[signed.size]]
      : assignments
          .map(({ assignmentId }) => assignmentId)
          .filter((assignmentId) => !signed.has(assignmentId))
          .sort();
  return Object.freeze({
    success: true,
    stage: "individual-signing",
    eligibleAssignmentIds: Object.freeze(eligibleAssignmentIds),
  });
}

/** Keep journal reconciliation and stage derivation on the same snapshots. */
export function readRecipientProgressSnapshot(
  reviewInput: unknown,
  storedReview: unknown,
  historyInput: unknown,
) {
  const verified = readVerifiedReviewProjection(reviewInput, storedReview);
  if (!verified.success) {
    return { success: false as const, stage: invalidReview };
  }
  const history = readHistory(historyInput);
  if (!history) {
    return { success: false as const, stage: invalidHistory };
  }
  const review = verified.projection;
  const stage = deriveStageFromVerifiedHistory(review, history);
  return stage.success
    ? { success: true as const, stage, review, history }
    : { success: false as const, stage };
}

/** Keep private progress consumers on the same snapshot used by T79. */
export function readVerifiedRecipientProgress(
  reviewInput: unknown,
  storedReview: unknown,
  historyInput: unknown,
) {
  const result = readRecipientProgressSnapshot(
    reviewInput,
    storedReview,
    historyInput,
  );
  return result.success
    ? { stage: result.stage, review: result.review }
    : { stage: result.stage };
}

/** Derive progress from the immutable review and one verified journal snapshot. */
export function deriveRecipientStage(
  reviewInput: unknown,
  storedReview: unknown,
  historyInput: unknown,
): StageResult {
  const { stage } = readVerifiedRecipientProgress(
    reviewInput,
    storedReview,
    historyInput,
  );
  return stage;
}
