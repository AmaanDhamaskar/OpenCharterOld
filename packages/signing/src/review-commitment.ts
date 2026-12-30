// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash, timingSafeEqual } from "node:crypto";
import { pdfProcessingLimits } from "./pdf/limits.ts";
import { readReviewAssignmentProjection } from "./review-assignment-commitment.ts";
import {
  frameOverhead,
  isRecord,
  projectionSchema,
  readData,
  sameReview,
  sameScope,
  snapshot,
  storedReviewSchema,
  type Artifact,
  type Projection,
} from "./review-commitment-projections.ts";
import { authorityTuple, reviewLinkTuple } from "./review-consent-link.ts";

const projectionKeys = Object.keys(projectionSchema.shape);
const standardHeader = Buffer.from("4f43535001", "hex");
const sealedHeader = Buffer.from("4f43534c02", "hex");

type AssignmentProjection = NonNullable<
  ReturnType<typeof readReviewAssignmentProjection>
>;
type InvalidInput = { success: false; code: "invalid_input" };
type Computation = { success: true; commitment: Uint8Array } | InvalidInput;
type Verification =
  | { success: true }
  | InvalidInput
  | { success: false; code: "commitment_mismatch" };

function readProjection(input: unknown) {
  if (
    !isRecord(input) ||
    Reflect.ownKeys(input).length !== projectionKeys.length + 1
  ) {
    return undefined;
  }
  const projection = Object.fromEntries(
    projectionKeys.map((key) => [key, readData(input, key)]),
  );
  return {
    ...projectionSchema.parse(snapshot(projection)),
    assignmentInput: readData(input, "assignment"),
  };
}

function keyTuple({ envelope, review }: Projection) {
  const { mode, keyVersion, wrappedEnvelopeKey } = envelope;
  const { sealedKeyParameters } = review;
  if (mode === "sealed") {
    if (
      envelope.purpose === "signing" &&
      keyVersion === null &&
      wrappedEnvelopeKey === null &&
      sealedKeyParameters !== null
    ) {
      return [
        mode,
        sealedKeyParameters.version,
        sealedKeyParameters.iterations,
        sealedKeyParameters.salt,
      ];
    }
  } else if (
    keyVersion !== null &&
    wrappedEnvelopeKey !== null &&
    sealedKeyParameters === null
  ) {
    return [
      mode,
      keyVersion,
      wrappedEnvelopeKey.formatVersion,
      wrappedEnvelopeKey.nonce.toString("base64url"),
      wrappedEnvelopeKey.ciphertext.toString("base64url"),
      wrappedEnvelopeKey.tag.toString("base64url"),
    ];
  }
  return undefined;
}

function termsTuple({ terms, retentionPolicy }: Projection) {
  const signing = terms.purpose === "signing";
  if (
    (terms.mode === "sealed") !== (terms.assembler !== null) ||
    signing !== (terms.electronicConsentVersion !== null) ||
    signing !== (terms.privateEvidenceRetentionVersion !== null) ||
    signing !== (retentionPolicy !== null)
  ) {
    return undefined;
  }
  if (
    retentionPolicy &&
    (retentionPolicy.companyId !== terms.companyId ||
      retentionPolicy.mode !== terms.mode ||
      retentionPolicy.purpose !== terms.purpose ||
      retentionPolicy.version !== terms.privateEvidenceRetentionVersion)
  ) {
    return undefined;
  }
  return [
    authorityTuple(terms.reviewer),
    terms.expiresAt,
    terms.disclosureVersion,
    terms.accessLoggingVersion,
    terms.electronicConsentVersion,
    terms.privateEvidenceRetentionVersion,
    retentionPolicy?.retentionDays ?? null,
    terms.assembler === null ? null : authorityTuple(terms.assembler),
  ];
}

function matchArtifacts(
  { artifacts, envelope, terms }: Projection,
  documents: AssignmentProjection["documents"],
) {
  if (artifacts.length !== 2 * documents.length) {
    return undefined;
  }

  const sealed = envelope.mode === "sealed";
  const header = sealed ? sealedHeader : standardHeader;
  const originalPurpose = sealed ? "document" : "input-pdf";
  const originalSlots = new Map<number, Artifact>();
  const renditionSlots = new Map<number, Artifact>();
  const resourceIds = new Set<string>();
  const ciphertextVersionIds = new Set<string>();
  const uploads = new Set<string>();
  let originalBytes = 0;
  let renditionBytes = 0;

  for (const artifact of artifacts) {
    const rendition = artifact.artifactPurpose === "normalized-pdf";
    const slots = rendition ? renditionSlots : originalSlots;
    const document = documents[artifact.documentSlot - 1];
    const pdfBytes = artifact.frame.byteLength - frameOverhead;
    const byteLimit = rendition
      ? sealed
        ? pdfProcessingLimits.sealedBytesPerArtifact
        : pdfProcessingLimits.standardBytesPerArtifact
      : pdfProcessingLimits.sourceBytesPerDocument;

    if (
      !sameScope(artifact, terms) ||
      artifact.documentId !== document?.documentId ||
      artifact.documentVersionId !== document.documentVersionId ||
      (!rendition && artifact.artifactPurpose !== originalPurpose) ||
      artifact.keyVersion !== envelope.keyVersion ||
      (artifact.sealedUploadId !== null) !== (sealed && !rendition) ||
      slots.has(artifact.documentSlot) ||
      resourceIds.has(artifact.resourceId) ||
      ciphertextVersionIds.has(artifact.ciphertextVersionId) ||
      pdfBytes > byteLimit ||
      !header.every((byte, index) => byte === artifact.frame[index])
    ) {
      return undefined;
    }
    const documentIds = new Set([
      artifact.documentId,
      artifact.documentVersionId,
    ]);
    if (
      documentIds.has(artifact.resourceId) ||
      documentIds.has(artifact.ciphertextVersionId) ||
      artifact.resourceId === artifact.ciphertextVersionId
    ) {
      return undefined;
    }
    if (artifact.sealedUploadId !== null) {
      if (
        documentIds.has(artifact.sealedUploadId) ||
        artifact.sealedUploadId === artifact.ciphertextVersionId ||
        artifact.sealedUploadId === artifact.resourceId ||
        uploads.has(artifact.sealedUploadId)
      ) {
        return undefined;
      }
      uploads.add(artifact.sealedUploadId);
    }
    slots.set(artifact.documentSlot, artifact);
    resourceIds.add(artifact.resourceId);
    ciphertextVersionIds.add(artifact.ciphertextVersionId);
    if (rendition) {
      renditionBytes += pdfBytes;
    } else {
      originalBytes += pdfBytes;
    }
  }

  if (
    originalBytes > pdfProcessingLimits.bytesPerSet ||
    renditionBytes > pdfProcessingLimits.bytesPerSet
  ) {
    return undefined;
  }
  return { originalSlots, renditionSlots };
}

function artifactTuple(artifact: Artifact) {
  return [
    artifact.artifactPurpose,
    artifact.resourceId,
    artifact.ciphertextVersionId,
    artifact.keyVersion,
    artifact.sealedUploadId,
    artifact.frame.byteLength,
    Buffer.from(artifact.frameSha256).toString("hex"),
  ];
}

function commitProjection(
  input: NonNullable<ReturnType<typeof readProjection>>,
) {
  const { envelope, review, terms, assignmentInput } = input;
  if (
    envelope.companyId !== review.companyId ||
    envelope.envelopeId !== review.envelopeId ||
    envelope.mode !== review.mode ||
    !sameReview(terms, review) ||
    terms.purpose !== envelope.purpose
  ) {
    return undefined;
  }

  const key = keyTuple(input);
  const delivery = termsTuple(input);
  const assignment = readReviewAssignmentProjection(assignmentInput);
  if (
    !key ||
    !delivery ||
    !assignment ||
    !sameScope(assignment.context, terms)
  ) {
    return undefined;
  }

  const { documents, assignments } = assignment;
  const artifacts = matchArtifacts(input, documents);
  if (!artifacts) {
    return undefined;
  }

  const originals = Array.from(artifacts.originalSlots.values());
  const link = reviewLinkTuple(input, assignments, originals);
  if (!link) {
    return undefined;
  }

  const orderedArtifacts = [];
  for (const doc of documents) {
    const original = artifacts.originalSlots.get(doc.documentSlot);
    const rendition = artifacts.renditionSlots.get(doc.documentSlot);
    if (!original || !rendition) {
      return undefined;
    }
    for (const artifact of [original, rendition]) {
      const digest = createHash("sha256").update(artifact.frame).digest();
      if (!timingSafeEqual(digest, artifact.frameSha256)) {
        return undefined;
      }
    }
    orderedArtifacts.push([
      doc.documentSlot,
      doc.documentId,
      doc.documentVersionId,
      doc.pageCount,
      artifactTuple(original),
      artifactTuple(rendition),
    ]);
  }

  const canonical = JSON.stringify([
    "opencharter.signing.review",
    1,
    [
      terms.companyId,
      terms.envelopeId,
      terms.reviewRevisionId,
      terms.reviewRevisionNumber,
      terms.purpose,
      terms.mode,
    ],
    key,
    delivery,
    Buffer.from(assignment.commitment).toString("hex"),
    orderedArtifacts,
    link,
  ]);
  return {
    commitment: createHash("sha256").update(canonical, "utf8").digest(),
    assignment,
    consentVersion: terms.electronicConsentVersion,
    expiresAt: terms.expiresAt,
    retentionDays: input.retentionPolicy?.retentionDays ?? null,
    link: input.link,
  };
}

/** Compute the complete commitment for frozen review projections. */
export function computeReviewCommitment(input: unknown): Computation {
  try {
    const projection = readProjection(input);
    const checked = projection && commitProjection(projection);
    if (checked) {
      return { success: true, commitment: checked.commitment };
    }
  } catch {
    return { success: false, code: "invalid_input" };
  }
  return { success: false, code: "invalid_input" };
}

type CheckedProjection = NonNullable<ReturnType<typeof commitProjection>>;

type VerifiedProjection =
  | { success: true; projection: CheckedProjection }
  | Extract<Verification, { success: false }>;

/** Keep private consumers on the same checked snapshot used by the digest. */
export function readVerifiedReviewProjection(
  input: unknown,
  storedReview: unknown,
): VerifiedProjection {
  try {
    const stored = storedReviewSchema.parse(snapshot(storedReview));
    const projection = readProjection(input);
    if (projection && sameReview(stored, projection.review)) {
      const checked = commitProjection(projection);
      if (checked) {
        return timingSafeEqual(checked.commitment, stored.reviewCommitment)
          ? { success: true, projection: checked }
          : { success: false, code: "commitment_mismatch" };
      }
    }
  } catch {
    return { success: false, code: "invalid_input" };
  }
  return { success: false, code: "invalid_input" };
}

/** Compare with the independently loaded T04 row for this exact review. */
export function verifyReviewCommitment(
  input: unknown,
  storedReview: unknown,
): Verification {
  const result = readVerifiedReviewProjection(input, storedReview);
  return result.success ? { success: true } : result;
}
