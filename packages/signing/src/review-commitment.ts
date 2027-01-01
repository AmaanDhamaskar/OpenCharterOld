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
  reviewProjectionSchema,
  sameReview,
  sameScope,
  snapshot,
  storedReviewSchema,
  type Artifact,
  type ReviewProjection,
} from "./review-commitment-projections.ts";
import { authorityTuple, reviewLinkTuple } from "./review-consent-link.ts";
import { projectGrantReviewLink } from "./review-grant-link.ts";

const projectionKeys = Object.keys(reviewProjectionSchema.shape);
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

function readRawProjection(input: unknown) {
  if (
    !isRecord(input) ||
    Reflect.ownKeys(input).length !== projectionKeys.length + 2
  ) {
    return undefined;
  }
  const projection = Object.fromEntries(
    projectionKeys.map((key) => [key, readData(input, key)]),
  );
  return {
    projection,
    linkInput: readData(input, "link"),
    assignmentInput: readData(input, "assignment"),
  };
}

function readLegacyProjection(input: unknown) {
  const raw = readRawProjection(input);
  if (raw) {
    return {
      ...projectionSchema.parse(
        snapshot({ ...raw.projection, link: raw.linkInput }),
      ),
      assignmentInput: raw.assignmentInput,
    };
  }
  return undefined;
}

function readGrantProjection(input: unknown) {
  const raw = readRawProjection(input);
  if (raw) {
    return {
      ...reviewProjectionSchema.parse(snapshot(raw.projection)),
      linkInput: raw.linkInput,
      assignmentInput: raw.assignmentInput,
    };
  }
  return undefined;
}

function keyTuple({ envelope, review }: ReviewProjection) {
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

function termsTuple({ terms, retentionPolicy }: ReviewProjection) {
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
  { artifacts, envelope, terms }: ReviewProjection,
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

function commitProjection<Link>(
  input: ReviewProjection & { assignmentInput: unknown },
  version: 1 | 2,
  linkTuple: (
    assignment: AssignmentProjection,
    originals: readonly Artifact[],
  ) => { tuple: readonly unknown[]; projection: Link } | undefined,
) {
  const { envelope, review, terms, assignmentInput, linkInventory } = input;
  if (
    envelope.companyId !== review.companyId ||
    envelope.envelopeId !== review.envelopeId ||
    envelope.mode !== review.mode ||
    !sameReview(terms, review) ||
    terms.purpose !== envelope.purpose ||
    !sameScope(linkInventory, terms)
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

  const { documents } = assignment;
  const artifacts = matchArtifacts(input, documents);
  if (!artifacts) {
    return undefined;
  }

  const originals = Array.from(artifacts.originalSlots.values());
  const link = linkTuple(assignment, originals);
  if (!link) {
    return undefined;
  }

  const orderedArtifacts = [];
  const originalIdentities = [];
  const renditions = [];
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
    originalIdentities.push({
      resourceId: original.resourceId,
      ciphertextVersionId: original.ciphertextVersionId,
      frameSha256: Buffer.from(original.frameSha256).toString("hex"),
    });
    renditions.push({
      resourceId: rendition.resourceId,
      ciphertextVersionId: rendition.ciphertextVersionId,
      frameSha256: Buffer.from(rendition.frameSha256).toString("hex"),
    });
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
    version,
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
    link.tuple,
  ]);
  return {
    commitment: createHash("sha256").update(canonical, "utf8").digest(),
    assignment,
    link: link.projection,
    consentVersion: terms.electronicConsentVersion,
    retentionVersion: terms.privateEvidenceRetentionVersion,
    keyVersion: envelope.keyVersion,
    expiresAt: terms.expiresAt,
    retentionDays: input.retentionPolicy?.retentionDays ?? null,
    reviewer: terms.reviewer,
    originalIdentities,
    renditions,
  };
}

function commitLegacyProjection(
  input: NonNullable<ReturnType<typeof readLegacyProjection>>,
) {
  const { link, linkInventory } = input;
  const [inventoryLink] = linkInventory.links;
  if (
    link.kind === "none"
      ? inventoryLink !== undefined
      : inventoryLink?.kind !== link.kind ||
        inventoryLink.originId !== link.binding.approvalRevisionId
  ) {
    return undefined;
  }
  return commitProjection(input, 1, ({ assignments }, originals) => {
    const tuple = reviewLinkTuple(input, assignments, originals);
    return tuple && { tuple, projection: link };
  });
}

function commitGrantProjection(
  input: NonNullable<ReturnType<typeof readGrantProjection>>,
  selectedOrigin: unknown,
) {
  return commitProjection(input, 2, (assignment) =>
    projectGrantReviewLink(input.linkInput, selectedOrigin, input, assignment),
  );
}

/** Compute the complete commitment for frozen review projections. */
export function computeReviewCommitment(
  input: unknown,
  selectedOrigin?: unknown,
): Computation {
  try {
    const legacy =
      selectedOrigin === undefined ? readLegacyProjection(input) : undefined;
    const grant =
      selectedOrigin === undefined ? undefined : readGrantProjection(input);
    const checked = legacy
      ? commitLegacyProjection(legacy)
      : grant && commitGrantProjection(grant, selectedOrigin);
    if (checked) {
      return { success: true, commitment: checked.commitment };
    }
  } catch {
    return { success: false, code: "invalid_input" };
  }
  return { success: false, code: "invalid_input" };
}

type VerifiedProjection<Checked> =
  | { success: true; projection: Checked }
  | Extract<Verification, { success: false }>;

function verifyProjection<
  Input extends ReviewProjection,
  Checked extends { commitment: Uint8Array },
>(
  input: unknown,
  storedReview: unknown,
  read: (input: unknown) => Input | undefined,
  commit: (input: Input) => Checked | undefined,
): VerifiedProjection<Checked> {
  try {
    const stored = storedReviewSchema.parse(snapshot(storedReview));
    const projection = read(input);
    if (projection && sameReview(stored, projection.review)) {
      const checked = commit(projection);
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

/** Existing operation consumers only support unlinked or Governance reviews. */
export function readVerifiedReviewProjection(
  input: unknown,
  storedReview: unknown,
) {
  return verifyProjection(
    input,
    storedReview,
    readLegacyProjection,
    commitLegacyProjection,
  );
}

/** Read the private v2 operation projection after commitment verification. */
export function readVerifiedGrantReviewProjection(
  input: unknown,
  storedReview: unknown,
  selectedOrigin: unknown,
) {
  return verifyProjection(
    input,
    storedReview,
    readGrantProjection,
    (projection) => commitGrantProjection(projection, selectedOrigin),
  );
}

/** Compare with the independently loaded T04 row for this exact review. */
export function verifyReviewCommitment(
  input: unknown,
  storedReview: unknown,
  selectedOrigin?: unknown,
): Verification {
  const result =
    selectedOrigin === undefined
      ? readVerifiedReviewProjection(input, storedReview)
      : readVerifiedGrantReviewProjection(input, storedReview, selectedOrigin);
  return result.success ? { success: true } : result;
}
