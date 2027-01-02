import "server-only";

import { equityWireLimits } from "@opencharter/core";
import { OCF_VALIDATION_LIMITS } from "@opencharter/equity/validation";
import { types } from "node:util";
import { z } from "zod";
import { evidenceIdSchema as uuid } from "./evidence-picker-catalog";
import { id as nativeIssuanceId } from "./issuance-builders/terms";
import { comparableTimestamp } from "./scenario-share-input";

const retainedOcfId = z.string().min(1).max(OCF_VALIDATION_LIMITS.stringLength);
const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const sequence = z.int().min(1).max(2_147_483_647);
const instant = z
  .string()
  .max(32)
  .regex(/^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/u)
  .pipe(z.iso.datetime({ offset: true }))
  .transform((value) => comparableTimestamp(value) + "Z");
const bytes = z.custom<Uint8Array>(
  (value) =>
    types.isUint8Array(value) &&
    !types.isSharedArrayBuffer(value.buffer) &&
    value.byteLength > 0 &&
    value.byteLength <= equityWireLimits.sourceFrameBytes,
);
const authority = z.strictObject({
  userId: uuid,
  membershipId: uuid,
  membershipUpdatedAt: instant,
});
const review = z.strictObject({
  companyId: uuid,
  envelopeId: uuid,
  reviewRevisionId: uuid,
  reviewRevisionNumber: sequence,
  purpose: z.literal("signing"),
  mode: z.literal("standard"),
  reviewCommitment: digest,
});
const document = z.strictObject({ documentId: uuid, documentVersionId: uuid });
// Match pdfProcessingLimits.documents in the standard signing profile.
const instrument = document.extend({ documentSlot: z.int().min(1).max(8) });
const identity = z.strictObject({
  companyId: uuid,
  grantId: uuid,
  grantRevisionId: uuid,
  grantRevisionNumber: sequence,
  ledgerRevision: z.string().regex(/^[1-9]\d{0,18}$/u),
  transactionId: nativeIssuanceId,
  securityId: nativeIssuanceId,
});
const origin = z.strictObject({
  kind: z.literal("pending-equity-grant"),
  ...identity.shape,
  cutoff: instant,
  sourceReviewer: authority,
  issuerId: retainedOcfId,
  stakeholderId: retainedOcfId,
  stakeholderRowId: uuid,
  nativeSourceSha256: digest,
  sources: z.strictObject({
    instrument: document,
    corporateConsent: document,
  }),
});
const checkpoint = z.strictObject({ count: sequence, head: digest });
const party = z.strictObject({
  role: z.enum(["holder", "issuer", "other"]),
  partyId: retainedOcfId,
  assignmentId: uuid,
  personId: uuid,
  principalId: uuid,
  organizationId: uuid.nullable(),
  mailboxBindingId: uuid,
  contactRecordId: uuid,
  contactRevisionId: uuid,
  contactEvidenceVersionId: uuid,
  deliveryContactVersionId: uuid,
  authority: z
    .strictObject({
      kind: z.enum(["appointment", "delegation"]),
      recordId: uuid,
      version: instant,
      evidenceDocumentId: uuid,
      evidenceVersionId: uuid,
    })
    .nullable(),
  requiresInstrumentSignature: z.boolean(),
  expiresAt: instant.nullable(),
});
const roster = z.strictObject({
  review,
  // Match envelopePlanLimits.recipients.
  parties: z.array(party).min(1).max(64),
});
const signing = z.strictObject({
  review,
  origin,
  send: z.strictObject({
    action: z.literal("approve_send"),
    administrator: authority,
    operationId: uuid,
    evidenceId: uuid,
    decidedAt: instant,
    eventSequence: sequence,
    eventDigest: digest,
  }),
  instrument,
  instrumentBinding: digest,
  signingCheckpoint: checkpoint,
  attemptId: uuid,
  manifestSha256: digest,
});
const publication = z.strictObject({
  review,
  state: z.literal("published"),
  completionId: uuid,
  checkpoint,
  certificate: z.strictObject({
    resourceId: uuid,
    ciphertextVersionId: uuid,
    frameSha256: digest,
  }),
  finalInstrument: z.strictObject({
    documentSlot: instrument.shape.documentSlot,
    issuanceReceiptId: uuid,
    resourceId: uuid,
    ciphertextVersionId: uuid,
    frameSha256: digest,
    coveredSha256: digest,
    fileSha256: digest,
    envelopeKeyVersion: sequence,
  }),
});

export const pendingGrantCandidateRecords = z.strictObject({
  frozen: z.strictObject({ review, origin, nativeSourceBytes: bytes }),
  signing,
  reviewedRoster: roster,
  currentRoster: roster.extend({ asOf: instant }),
  completion: z.strictObject({
    signing,
    nativeSourceBytes: bytes,
    publication,
  }),
  publication,
  reservations: z.tuple([identity.extend({ state: z.literal("active") })]),
  candidateSubmissionId: uuid,
  submissions: z.tuple([
    identity.extend({
      state: z.literal("reserved"),
      completionId: uuid,
      submissionId: uuid,
      proposer: authority,
    }),
  ]),
  deposit: z.strictObject({
    ...document.shape,
    documentSlot: instrument.shape.documentSlot,
    companyId: uuid,
    review,
    proposer: authority,
    completionId: uuid,
    issuanceReceiptId: uuid,
    resourceId: uuid,
    ciphertextVersionId: uuid,
    fileSha256: digest,
    workspaceScope: z.literal("equity"),
    privileged: z.literal(false),
    mediaType: z.literal("application/pdf"),
    provenance: z.literal("standard-signing-publication"),
  }),
});

export const pendingGrantCandidateOrigin = origin;
