// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import { types } from "node:util";
import { z } from "zod";
import { certificateCheckpoint } from "./activation/certificate-change-evidence.ts";
import {
  readCompletionSigners,
  type CompletionSignerReaders,
} from "./completion-certificate-signers.ts";
import {
  openEnvelopePayload,
  readEnvelopePayloadFields,
  sealEnvelopePayload,
} from "./envelope-payloads.ts";
import { matchPdfIssuanceEvidence } from "./pdf/issuance-evidence.ts";
import { pdfProcessingLimits } from "./pdf/limits.ts";
import { PDF_SEAL_PROFILE_V1 } from "./pdf/seal-reservation.ts";
import { readRecipientJournalProgressSnapshot } from "./recipient-journal-progress.ts";
import {
  isRecord,
  readData,
  reviewScopeSchema,
  reviewUuidSchema,
  sameScope,
  snapshot,
} from "./review-commitment-projections.ts";

const maxEvents = 32_768;
const maxCertificateBytes = 256 * 1024;
const uuid = reviewUuidSchema;
const digest = z
  .string()
  .length(64)
  .regex(/^[0-9a-f]{64}$/);
const scopeSchema = reviewScopeSchema.extend({
  mode: z.literal("standard"),
  purpose: z.literal("signing"),
  reviewCommitment: digest,
});
const certificateIdentity = certificateCheckpoint
  .pick({ scope: true, recordSha256: true })
  .extend({
    version: certificateCheckpoint.shape.active.unwrap().shape.version,
    generation: certificateCheckpoint.shape.active.unwrap().shape.version,
    leafFingerprintSha256: digest,
    profile: z.literal(PDF_SEAL_PROFILE_V1),
  });
const completionSchema = z.strictObject({
  scope: scopeSchema,
  certificateResourceId: uuid,
  keyVersion: z.int().positive(),
  finalizationId: uuid,
  manifestSha256: digest,
  sealCertificate: certificateIdentity,
  completionEvidenceId: uuid,
  servicePrincipalId: uuid,
  sequence: z.int().min(1).max(maxEvents),
});
const artifact = z.strictObject({
  resourceId: uuid,
  ciphertextVersionId: uuid,
  frameSha256: digest,
});
const issuance = {
  mode: z.literal("standard"),
  companyId: uuid,
  envelopeId: uuid,
  reviewRevisionId: uuid,
  finalizationId: uuid,
  documentSlot: z.int().min(1).max(pdfProcessingLimits.documents),
  documentId: uuid,
  sourceVersionId: uuid,
  manifestSha256: digest,
  profile: z.literal(PDF_SEAL_PROFILE_V1),
  leafFingerprintSha256: digest,
};
const selectionSchema = z.strictObject({
  ...issuance,
  artifactVersionId: uuid,
});
const slotEvidence = z.strictObject({
  source: artifact,
  rendition: artifact,
  issuanceReceiptId: uuid,
  receipt: z.strictObject({
    ...issuance,
    receiptId: uuid,
    sealCertificate: certificateIdentity,
    coveredSha256: digest,
    tokenSha256: digest,
  }),
  completion: selectionSchema.extend({ fileSha256: digest }),
});

type Completion = z.output<typeof completionSchema>;
type VerifiedProgress = Extract<
  ReturnType<typeof readRecipientJournalProgressSnapshot>,
  { success: true }
>;
type CompletionReaders = CompletionSignerReaders &
  Readonly<{
    // Return measurements only after independently verifying this exact file.
    verifiedPdf(selection: Readonly<z.output<typeof selectionSchema>>): unknown;
  }>;
type CompletionRecords = Readonly<{
  review: unknown;
  storedReview: unknown;
  checkpoint: unknown;
  journal: unknown;
  history: unknown;
  completion: unknown;
  signerEvidence: unknown;
  slots: unknown;
}>;

const invalid = Object.freeze({
  success: false,
  code: "invalid_completion_certificate",
} as const);

function sameArtifact(
  left: z.output<typeof artifact>,
  right: z.output<typeof artifact>,
) {
  return (
    left.resourceId === right.resourceId &&
    left.ciphertextVersionId === right.ciphertextVersionId &&
    left.frameSha256 === right.frameSha256
  );
}

function sameCertificate(
  left: Completion["sealCertificate"],
  right: Completion["sealCertificate"],
) {
  return (
    left.scope.companyId === right.scope.companyId &&
    left.scope.deploymentId === right.scope.deploymentId &&
    left.generation === right.generation &&
    left.recordSha256 === right.recordSha256 &&
    left.version === right.version &&
    left.leafFingerprintSha256 === right.leafFingerprintSha256 &&
    left.profile === right.profile
  );
}

function checkCompletion(checked: VerifiedProgress, completion: Completion) {
  const { events, progress, review } = checked;
  const { scope, sealCertificate, sequence } = completion;
  const event = events[sequence - 1];
  if (
    progress.stage.stage !== "standard-signatures-committed" ||
    !sameScope(scope, review.assignment.context) ||
    scope.reviewCommitment !== progress.review.reviewCommitment ||
    scope.companyId !== sealCertificate.scope.companyId ||
    completion.keyVersion !== review.keyVersion ||
    completion.certificateResourceId === completion.finalizationId ||
    completion.certificateResourceId === completion.completionEvidenceId ||
    sequence !== progress.checkpoint.count ||
    event?.type !== "completed" ||
    event.reviewRevisionId !== scope.reviewRevisionId ||
    event.sourceCommitment !== scope.reviewCommitment ||
    event.principalKind !== "service" ||
    event.principalId !== completion.servicePrincipalId ||
    event.evidenceId !== completion.completionEvidenceId ||
    events.some(
      (row) =>
        row !== event &&
        row.reviewRevisionId === scope.reviewRevisionId &&
        row.type === "completed",
    )
  ) {
    return undefined;
  }
  return Object.freeze({
    sequence,
    evidenceId: event.evidenceId,
    servicePrincipalId: event.principalId,
    occurredAt: event.occurredAt,
  });
}

function readDocuments(
  checked: VerifiedProgress,
  completion: Completion,
  input: unknown,
  readers: CompletionReaders,
) {
  const { documents } = checked.review.assignment;
  const { originalIdentities, renditions } = checked.review;
  const { scope, sealCertificate, finalizationId, manifestSha256 } = completion;
  if (
    types.isProxy(input) ||
    !Array.isArray(input) ||
    Object.getPrototypeOf(input) !== Array.prototype ||
    input.length !== documents.length ||
    Reflect.ownKeys(input).length !== input.length + 1
  ) {
    return undefined;
  }
  const used = new Set([
    ...documents.flatMap(({ documentId, documentVersionId }) => [
      documentId,
      documentVersionId,
    ]),
    ...[...originalIdentities, ...renditions].flatMap(
      ({ resourceId, ciphertextVersionId }) => [
        resourceId,
        ciphertextVersionId,
      ],
    ),
  ]);
  if (used.has(completion.certificateResourceId)) return undefined;
  used.add(completion.certificateResourceId);
  used.add(completion.completionEvidenceId);
  used.add(finalizationId);
  const slots = [];
  for (const [index, doc] of documents.entries()) {
    const row = slotEvidence.parse(snapshot(readData(input, String(index))));
    const { artifactVersionId, fileSha256 } = row.completion;
    const { receiptId, sealCertificate: issued, ...receipt } = row.receipt;
    if (
      !sameArtifact(row.source, originalIdentities[index]) ||
      !sameArtifact(row.rendition, renditions[index]) ||
      !sameCertificate(sealCertificate, issued) ||
      receiptId !== row.issuanceReceiptId ||
      receiptId === artifactVersionId ||
      used.has(receiptId) ||
      used.has(artifactVersionId)
    ) {
      return undefined;
    }
    used.add(receiptId);
    used.add(artifactVersionId);
    const selection = Object.freeze({
      mode: scope.mode,
      companyId: scope.companyId,
      envelopeId: scope.envelopeId,
      reviewRevisionId: scope.reviewRevisionId,
      finalizationId,
      documentSlot: doc.documentSlot,
      documentId: doc.documentId,
      sourceVersionId: doc.documentVersionId,
      manifestSha256,
      profile: sealCertificate.profile,
      leafFingerprintSha256: sealCertificate.leafFingerprintSha256,
      artifactVersionId,
    });
    slots.push({ row, receipt, fileSha256, selection });
  }

  return Object.freeze(
    slots.map(({ row, receipt, selection, fileSha256 }) => {
      matchPdfIssuanceEvidence(
        selection,
        receipt,
        row.completion,
        snapshot(readers.verifiedPdf(selection)),
      );
      return Object.freeze({
        documentSlot: selection.documentSlot,
        documentId: selection.documentId,
        sourceVersionId: selection.sourceVersionId,
        source: Object.freeze(row.source),
        rendition: Object.freeze(row.rendition),
        artifactVersionId: selection.artifactVersionId,
        issuanceReceiptId: row.issuanceReceiptId,
        fileSha256,
        coveredSha256: receipt.coveredSha256,
        tokenSha256: receipt.tokenSha256,
      });
    }),
  );
}

function projectCertificate(
  input: CompletionRecords,
  readers: CompletionReaders,
) {
  if (!isRecord(input)) return undefined;
  const journal = readData(input, "journal");
  if (
    types.isProxy(journal) ||
    !Array.isArray(journal) ||
    journal.length === 0 ||
    journal.length > maxEvents
  ) {
    return undefined;
  }
  const completion = completionSchema.parse(
    snapshot(readData(input, "completion")),
  );
  const checked = readRecipientJournalProgressSnapshot(
    readData(input, "review"),
    readData(input, "storedReview"),
    readData(input, "checkpoint"),
    journal,
    readData(input, "history"),
  );
  if (!checked.success) return undefined;

  const completed = checkCompletion(checked, completion);
  const { consentVersion, retentionDays, retentionVersion, expiresAt, link } =
    checked.review;
  if (!completed || !consentVersion || !retentionDays || !retentionVersion) {
    return undefined;
  }
  const documents = readDocuments(
    checked,
    completion,
    readData(input, "slots"),
    readers,
  );
  if (!documents) return undefined;
  const signers = readCompletionSigners(
    checked,
    readData(input, "signerEvidence"),
    readers,
  );
  if (!signers) return undefined;

  const approval = link.kind === "governance-consent" ? link.binding : null;
  const { scope, sealCertificate } = completion;
  const certificate = Object.freeze({
    version: 1 as const,
    scope: Object.freeze(scope),
    certificateResourceId: completion.certificateResourceId,
    keyVersion: completion.keyVersion,
    finalizationId: completion.finalizationId,
    manifestSha256: completion.manifestSha256,
    sealCertificate: Object.freeze({
      ...sealCertificate,
      scope: Object.freeze(sealCertificate.scope),
    }),
    checkpoint: checked.progress.checkpoint,
    completed,
    terms: Object.freeze({
      expiresAt,
      consentVersion,
      retentionDays,
      retentionVersion,
    }),
    approval: approval
      ? Object.freeze({
          approvalId: approval.approvalId,
          subjectId: approval.subjectId,
          approvalRevisionId: approval.approvalRevisionId,
          approvalRevisionNumber: approval.approvalRevisionNumber,
        })
      : null,
    documents,
    signers,
  });
  const context = {
    mode: scope.mode,
    companyId: scope.companyId,
    envelopeId: scope.envelopeId,
    reviewRevisionId: scope.reviewRevisionId,
    resourceId: certificate.certificateResourceId,
    purpose: "certificate",
    keyVersion: certificate.keyVersion,
  } as const;
  return { certificate, context };
}

type CompletionCertificate = NonNullable<
  ReturnType<typeof projectCertificate>
>["certificate"];

function encode(certificate: CompletionCertificate) {
  const json = JSON.stringify(certificate);
  if (Buffer.byteLength(json, "utf8") > maxCertificateBytes) {
    throw new Error("Invalid completion certificate size.");
  }
  return Buffer.from(json, "utf8");
}

/** Use the private service's authenticated inputs and already authorized keys. */
export function sealStandardCompletionCertificate(
  envelopeKey: Uint8Array,
  records: CompletionRecords,
  readers: CompletionReaders,
) {
  let plaintext: Buffer | undefined;
  try {
    const projected = projectCertificate(records, readers);
    if (projected) {
      plaintext = encode(projected.certificate);
      return Object.freeze({
        success: true as const,
        payload: Object.freeze(
          sealEnvelopePayload(envelopeKey, projected.context, plaintext),
        ),
      });
    }
  } catch {
    // Input records, parser diagnostics and open failures stay private.
  } finally {
    plaintext?.fill(0);
  }
  return invalid;
}

/** Revalidate the exact protected bytes against independently loaded evidence. */
export function openStandardCompletionCertificate(
  envelopeKey: Uint8Array,
  records: CompletionRecords,
  readers: CompletionReaders,
  payload: unknown,
) {
  let plaintext: Buffer | undefined;
  let expected: Buffer | undefined;
  try {
    if (!isRecord(payload)) return invalid;
    const wrapper = readEnvelopePayloadFields(payload);
    const projected = projectCertificate(records, readers);
    if (projected) {
      plaintext = openEnvelopePayload(envelopeKey, projected.context, wrapper);
      expected = encode(projected.certificate);
      if (
        plaintext.length === expected.length &&
        timingSafeEqual(plaintext, expected)
      ) {
        return Object.freeze({
          success: true as const,
          certificate: projected.certificate,
        });
      }
    }
  } catch {
    // Preserve the fixed failure across schema, authentication and evidence errors.
  } finally {
    plaintext?.fill(0);
    expected?.fill(0);
  }
  return invalid;
}
