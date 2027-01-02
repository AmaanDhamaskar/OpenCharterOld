// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import {
  sealDigest,
  sealTimeMs,
} from "../activation/standard-seal-manifest.ts";
import {
  reviewUuidSchema,
  snapshot,
} from "../review-commitment-projections.ts";
import { pdfProcessingLimits } from "./limits.ts";
import {
  PDF_SEAL_DER_CAPACITY,
  PDF_SEAL_PROFILE_V1,
} from "./seal-reservation.ts";

export const assemblyId = reviewUuidSchema.refine(
  (value) => value !== "00000000-0000-0000-0000-000000000000",
);
const slot = z.int().min(1).max(pdfProcessingLimits.documents);
const version = z.string().regex(/^[1-9][0-9]{0,18}$/u);
const profile = z.literal(PDF_SEAL_PROFILE_V1);

export const assemblyCandidate = z.strictObject({
  companyId: assemblyId,
  envelopeId: assemblyId,
  reviewRevisionId: assemblyId,
  attemptId: assemblyId,
  documentSlot: slot,
  documentId: assemblyId,
  sourceVersionId: assemblyId,
  resourceId: assemblyId,
  ciphertextVersionId: assemblyId,
  frameSha256: sealDigest,
  fileSha256: sealDigest,
  byteLength: z.int().min(1).max(pdfProcessingLimits.standardBytesPerArtifact),
});
export const assemblyCandidates = z
  .array(assemblyCandidate)
  .min(1)
  .max(pdfProcessingLimits.documents);

const exchange = {
  operationId: assemblyId,
  attemptId: assemblyId,
  decisionId: assemblyId,
};
const audit = { assemblyAuditId: assemblyId };
export const authorizeAssemblyReply = z.strictObject({
  ...exchange,
  ...audit,
  phase: z.literal("authorize-assembly"),
  slot: z.null(),
  slots: z
    .array(
      z.tuple([
        slot,
        assemblyId, // Reviewed document
        assemblyId, // Source version
        assemblyId, // Candidate resource
        assemblyId, // Candidate ciphertext version
        assemblyId, // Issuance receipt
        assemblyId, // Issuer operation
        sealDigest, // Covered bytes
        sealDigest, // Canonical PDF token
        sealDigest, // Detached CMS
      ]),
    )
    .min(1)
    .max(pdfProcessingLimits.documents),
});

export const assemblyOperation = z.strictObject({
  ...exchange,
  companyId: assemblyId,
  envelopeId: assemblyId,
  reviewRevisionId: assemblyId,
  manifestSha256: sealDigest,
  certificateGeneration: version,
  certificateVersion: version,
  leafFingerprintSha256: sealDigest,
  serviceId: assemblyId,
  serviceVersionId: assemblyId,
  supervisorEpoch: assemblyId,
  ownerId: assemblyId,
  operationAdmissionId: assemblyId,
  issuedAtMs: sealTimeMs,
  expiresAtMs: sealTimeMs,
});

export const committedAssembly = z.strictObject({
  operation: assemblyOperation,
  reply: authorizeAssemblyReply,
});

export const openAssemblyReply = z.strictObject({
  ...exchange,
  ...audit,
  phase: z.literal("open-assembly"),
  slot,
  manifestSha256: sealDigest,
  profile,
  leafFingerprintSha256: sealDigest,
  // The private transport normalizes the SQL bigint losslessly.
  certificateVersion: version,
  documentId: assemblyId,
  sourceVersionId: assemblyId,
  candidateResourceId: assemblyId,
  candidateVersionId: assemblyId,
  coveredSha256: sealDigest,
  receiptId: assemblyId,
  tokenSha256: sealDigest,
  cmsSha256: sealDigest,
  cmsHex: z
    .string()
    .min(2)
    .max(2 * PDF_SEAL_DER_CAPACITY)
    .regex(/^(?:[0-9a-f]{2})+$/u),
});

export const observedPdfLayout = z.strictObject({
  byteRange: z.tuple([
    z.literal(0),
    z.int().positive(),
    z.int().positive(),
    z.int().positive(),
  ]),
  coveredSha256: sealDigest,
  tokenSha256: sealDigest,
  fileSha256: sealDigest,
});

export const observedPdfCms = z.strictObject({
  coveredSha256: sealDigest,
  fileSha256: sealDigest,
  cmsSha256: sealDigest,
  leafFingerprintSha256: sealDigest,
});

export function assemblySnapshot(value: unknown) {
  return snapshot(value, 0, {
    remainingVisits: 256,
    maxRecordLength: Object.keys(openAssemblyReply.shape).length,
    stringLimits: new Map([["cmsHex", 2 * PDF_SEAL_DER_CAPACITY]]),
  });
}
