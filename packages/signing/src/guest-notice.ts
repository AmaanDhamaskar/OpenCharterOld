// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { readVerifiedRecipientProgress } from "./recipient-stage.ts";
import {
  reviewInstantSchema,
  snapshot,
  storedReviewSchema,
} from "./review-commitment-projections.ts";

const id = storedReviewSchema.shape.companyId;
const lockedAccessSchema = z.strictObject({
  scope: z.strictObject({
    companyId: id,
    envelopeId: id,
    reviewRevisionId: id,
    assignmentId: id,
    purpose: z.enum(["sign", "view"]),
    attemptId: z.null(),
  }),
  expiresAt: reviewInstantSchema,
  checkedAt: reviewInstantSchema,
});

const unavailable = Object.freeze({
  success: false,
  code: "notice_unavailable",
} as const);

const accessNotice = "Document access is logged.";
const evidenceDisclosure =
  "We record your verified signing identity, the time and the address observed by the service, when available, as private signing evidence.";
const evidenceAudience =
  "An authorized company administrator may receive private evidence through an audited export. Verified recipients may receive only the certificate evidence permitted for their assigned documents under the original share and current access.";
const retentionRule =
  "The period starts when the evidence is captured or the certificate projection is completed. Applicable holds extend retention.";
const sealedCustody =
  "Use a trusted browser and OpenCharter origin. The passphrase, decryption keys and decrypted documents stay in authorized browsers. Only you and the designated administrator's assembler browser can open your private field submissions. Signatures, initials and other completed fields intended to be visible appear on the completed documents and can be seen by authorized document recipients.";

/** Prepare the display and its exact private scope from the same checked review. */
export function readGuestNotice(
  reviewInput: unknown,
  storedReview: unknown,
  historyInput: unknown,
  lockedAccess: unknown,
) {
  let access: z.output<typeof lockedAccessSchema>;
  try {
    access = lockedAccessSchema.parse(snapshot(lockedAccess));
  } catch {
    return undefined;
  }
  const { scope, expiresAt, checkedAt } = access;
  // T77 instants are canonical UTC strings with six fractional digits.
  if (checkedAt >= expiresAt) {
    return undefined;
  }

  const { stage, review } = readVerifiedRecipientProgress(
    reviewInput,
    storedReview,
    historyInput,
  );
  if (!review || !stage.success || expiresAt !== review.expiresAt) {
    return undefined;
  }
  const { context, assignments, documents, grantReview } = review.assignment;
  if (
    scope.companyId !== context.companyId ||
    scope.envelopeId !== context.envelopeId ||
    scope.reviewRevisionId !== context.reviewRevisionId
  ) {
    return undefined;
  }
  const recipient = assignments.find(
    ({ assignmentId }) => assignmentId === scope.assignmentId,
  );
  if (!recipient) {
    return undefined;
  }
  const signing = context.purpose === "signing";
  if (
    signing
      ? scope.purpose !== "sign" ||
        recipient.role !== "signer" ||
        stage.stage !== "individual-signing" ||
        !stage.eligibleAssignmentIds.includes(scope.assignmentId)
      : scope.purpose !== "view" ||
        recipient.role !== "viewer" ||
        stage.stage !== "viewer-only"
  ) {
    return undefined;
  }

  const grants = new Map(
    grantReview.grants
      .filter(({ recipientId }) => recipientId === scope.assignmentId)
      .map(({ documentId, access }) => [documentId, access]),
  );
  const permissions = [];
  const assignedDocuments = [];
  // The verified assignment projection orders documents by reviewed slot.
  for (const { documentId, documentVersionId } of documents) {
    const access = grants.get(documentId);
    if (access) {
      assignedDocuments.push({ documentId, documentVersionId, access });
      permissions.push(
        Object.freeze({ label: `Document ${permissions.length + 1}`, access }),
      );
    }
  }
  const privateScope = {
    scope,
    checkedAt,
    commitment: review.commitment.toString("hex"),
    assignedDocuments,
  };
  const common = {
    expiresAt,
    accessNotice,
    documents: Object.freeze(permissions),
  };
  if (!signing) {
    return {
      ...privateScope,
      notice: Object.freeze({
        ...common,
        purpose: "secure-send",
        mode: "standard",
      } as const),
    };
  }
  const { consentVersion, retentionDays } = review;
  if (consentVersion === null || retentionDays === null) {
    return undefined;
  }
  const signingNotice = {
    ...common,
    purpose: "signing" as const,
    consent: Object.freeze({
      version: consentVersion,
      affirmation: "I agree to sign these documents electronically.",
      confirmationNotice: "You will confirm your signature separately.",
    }),
    privateEvidence: Object.freeze({
      disclosure: evidenceDisclosure,
      audience: evidenceAudience,
      retentionDays,
      retentionRule,
    }),
  };
  const notice =
    context.mode === "sealed"
      ? Object.freeze({
          ...signingNotice,
          mode: "sealed" as const,
          sealedCustody,
        })
      : Object.freeze({ ...signingNotice, mode: "standard" as const });
  return { ...privateScope, notice };
}

/** Project only the display for the initial notice. */
export function buildGuestNotice(
  reviewInput: unknown,
  storedReview: unknown,
  historyInput: unknown,
  lockedAccess: unknown,
) {
  const result = readGuestNotice(
    reviewInput,
    storedReview,
    historyInput,
    lockedAccess,
  );
  return result
    ? Object.freeze({ success: true, notice: result.notice } as const)
    : unavailable;
}
