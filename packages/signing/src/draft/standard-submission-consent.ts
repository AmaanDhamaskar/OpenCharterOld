// SPDX-License-Identifier: AGPL-3.0-or-later

import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import type { readStandardSigningPreviewAuthority } from "../pdf/standard-signing-preview-authority.ts";
import {
  isRecord,
  readData,
  reviewSequenceSchema,
  reviewUuidSchema,
  snapshot,
} from "../review-commitment-projections.ts";
import { recordData } from "../sealed/browser-data.ts";
import { digestSigningEvent } from "../signing-events.ts";

const digest = z
  .string()
  .length(64)
  .regex(/^[0-9a-f]{64}$/);
const document = z.strictObject({
  documentId: reviewUuidSchema,
  documentVersionId: reviewUuidSchema,
  access: z.enum(["preview-only", "preview-and-download"]),
});
const receipt = z.strictObject({
  companyId: reviewUuidSchema,
  envelopeId: reviewUuidSchema,
  reviewRevisionId: reviewUuidSchema,
  reviewRevisionNumber: reviewSequenceSchema,
  reviewCommitment: digest,
  mode: z.literal("standard"),
  purpose: z.literal("signing"),
  assignmentId: reviewUuidSchema,
  signerPrincipalId: reviewUuidSchema,
  contactVersionId: reviewUuidSchema,
  flowId: reviewUuidSchema,
  sessionId: reviewUuidSchema,
  verificationOperationId: reviewUuidSchema,
  disclosureOperationId: reviewUuidSchema,
  operationId: reviewUuidSchema,
  receiptId: reviewUuidSchema,
  evidenceId: reviewUuidSchema,
  accepted: z.literal(true),
  consentVersion: z.literal(1),
  documents: z.array(document).min(1).max(pdfProcessingLimits.documents),
  sequence: reviewSequenceSchema,
  previousDigest: digest,
  eventDigest: digest,
  occurredAt: z.string().length(24),
});
const fieldCount = Object.keys(receipt.shape).length;

type DraftAuthority = NonNullable<
  ReturnType<typeof readStandardSigningPreviewAuthority>
>;
type Receipt = z.output<typeof receipt>;
export type StandardConsentBinding = Readonly<
  Pick<Receipt, "flowId" | "verificationOperationId" | "disclosureOperationId">
>;

function orderedGrants(checked: DraftAuthority) {
  const byDocument = new Map(
    checked.review.grants
      .filter(({ recipientId }) => recipientId === checked.session.assignmentId)
      .map(({ documentId, access }) => [documentId, access]),
  );
  return checked.selected.map(({ documentId, documentVersionId }) => ({
    documentId,
    documentVersionId,
    access: byDocument.get(documentId),
  }));
}

/** Match the independently read committed T234 projection to T231 and T79. */
export function readStandardSubmissionConsent(
  input: unknown,
  live: StandardConsentBinding,
  checked: DraftAuthority,
  rows: unknown,
) {
  if (!isRecord(input)) return undefined;
  const data = recordData(input, fieldCount);
  const parsed = receipt.safeParse({
    ...data,
    documents: snapshot(data.documents, 0, {
      remainingVisits: 1 + 4 * pdfProcessingLimits.documents,
      maxStringLength: 64,
    }),
  });
  if (!parsed.success || !Array.isArray(rows)) return undefined;
  const consent = parsed.data;
  const session = checked.session;
  const match = checked.progress.pendingConsents.find(
    ({ assignmentId }) => assignmentId === session.assignmentId,
  );
  if (
    consent.companyId !== session.companyId ||
    consent.envelopeId !== session.envelopeId ||
    consent.reviewRevisionId !== session.reviewRevisionId ||
    consent.reviewRevisionNumber !==
      checked.progress.review.reviewRevisionNumber ||
    consent.reviewCommitment !== session.reviewCommitment ||
    consent.assignmentId !== session.assignmentId ||
    consent.signerPrincipalId !== session.principalId ||
    consent.contactVersionId !== session.contactVersionId ||
    consent.sessionId !== session.sessionId ||
    consent.flowId !== live.flowId ||
    consent.verificationOperationId !== live.verificationOperationId ||
    consent.disclosureOperationId !== live.disclosureOperationId ||
    consent.operationId === live.verificationOperationId ||
    consent.operationId === live.disclosureOperationId ||
    consent.consentVersion !== checked.consentVersion ||
    consent.sequence < 2 ||
    !match ||
    consent.sequence !== match.sequence ||
    consent.evidenceId !== match.evidenceId ||
    consent.occurredAt !== match.occurredAt ||
    Date.parse(consent.occurredAt) > Date.now() ||
    Date.parse(consent.occurredAt) >= checked.expiresAt ||
    !isDeepStrictEqual(consent.documents, orderedGrants(checked))
  ) {
    return undefined;
  }

  const row = readData(rows, String(consent.sequence - 1));
  if (!isRecord(row) || readData(row, "digest") !== consent.eventDigest) {
    return undefined;
  }
  const expectedDigest = digestSigningEvent({
    version: 1,
    companyId: consent.companyId,
    envelopeId: consent.envelopeId,
    reviewRevisionId: consent.reviewRevisionId,
    sequence: consent.sequence,
    occurredAt: consent.occurredAt,
    type: "consented",
    principalKind: "recipient",
    principalId: consent.assignmentId,
    sourceCommitment: consent.reviewCommitment,
    evidenceId: consent.evidenceId,
    previousDigest: consent.previousDigest,
  });
  return expectedDigest === consent.eventDigest ? consent : undefined;
}
