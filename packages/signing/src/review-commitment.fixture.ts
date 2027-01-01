// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { computeConsentCommitment } from "./consent-commitment.ts";
import type { EnvelopePlan } from "./envelope-plan.ts";
import type { ReviewProjection } from "./review-commitment-projections.ts";
import { computeReviewCommitment } from "./review-commitment.ts";

export const instant = "2027-01-01T01:02:03.123456Z";
export const expiry = "2027-01-02T01:02:03.123456Z";

export function id(value: number) {
  return "00000000-0000-4000-8000-" + String(value).padStart(12, "0");
}

export function digest(value: Uint8Array) {
  return createHash("sha256").update(value).digest();
}

export function authority(index: number) {
  return {
    userId: id(index),
    membershipId: id(index + 1),
    membershipUpdatedAt: instant,
  };
}

export function fixture(
  mode: "standard" | "sealed" = "standard",
  purpose: "signing" | "secure-send" = "signing",
  documentCount = 2,
  recipientCount = 2,
) {
  const sealed = mode === "sealed";
  const signing = purpose === "signing";
  const role = signing ? "signer" : "viewer";
  const keyVersion = sealed ? null : 9;
  const reviewIdentity = {
    companyId: id(1),
    envelopeId: id(2),
    mode,
    reviewRevisionId: id(3),
    reviewRevisionNumber: 4,
  };
  const context = { ...reviewIdentity, purpose };
  const { companyId, envelopeId } = context;
  const wrappedDeliveryContact = {
    formatVersion: 1,
    nonce: "AAAAAAAAAAAAAAAA",
    ciphertext: "AA",
    tag: "AAAAAAAAAAAAAAAAAAAAAA",
  };
  const assignments = Array.from({ length: recipientCount }, (_, index) => ({
    ...context,
    assignmentId: id(10 + (index < 2 ? index : 1_000 * index)),
    principalId: id(20 + (index < 2 ? index : 1_000 * index)),
    contactVersionId: id(30 + (index < 2 ? index : 1_000 * index)),
    role,
    routing: "parallel" as "parallel" | "serial",
    serialSlot: null as number | null,
    wrappedDeliveryContact: { ...wrappedDeliveryContact },
  }));
  const documents = Array.from({ length: documentCount }, (_, index) => ({
    ...context,
    documentId: id(40 + index),
    documentVersionId: id(50 + index),
    documentSlot: index + 1,
    pageCount: index + 1,
  }));
  const grants = assignments.flatMap(({ assignmentId }) =>
    documents.map(({ documentId, documentVersionId }) => ({
      ...reviewIdentity,
      assignmentId,
      documentId,
      documentVersionId,
      access: "preview-and-download",
    })),
  );
  const fields = signing
    ? assignments.map(({ assignmentId }, index) => {
        const document = documents[index % documents.length];
        return {
          ...reviewIdentity,
          fieldId: id(60 + index),
          fieldSlot: index + 1,
          assignmentId,
          documentId: document.documentId,
          documentVersionId: document.documentVersionId,
          recipientRole: "signer",
          pageCount: document.pageCount,
          kind: "signature",
          pageNumber: 1,
          x: Math.floor(index / documents.length) * 100,
          y: 0,
          width: 70,
          height: 70,
        };
      })
    : [];
  const artifacts = documents.flatMap((document, index) =>
    [false, true].map((rendition) => {
      const position = 2 * index + Number(rendition);
      const frame = Buffer.alloc(34, position);
      frame.write(sealed ? "4f43534c02" : "4f43535001", "hex");
      return {
        ...context,
        documentId: document.documentId,
        documentVersionId: document.documentVersionId,
        documentSlot: document.documentSlot,
        artifactPurpose: rendition
          ? "normalized-pdf"
          : sealed
            ? "document"
            : "input-pdf",
        resourceId: id(70 + position),
        ciphertextVersionId: id(80 + position),
        keyVersion,
        sealedUploadId: sealed && !rendition ? id(90 + index) : null,
        frame,
        frameSha256: digest(frame),
      };
    }),
  );
  return {
    envelope: {
      companyId,
      envelopeId,
      purpose,
      mode,
      keyVersion,
      wrappedEnvelopeKey: sealed
        ? null
        : { ...wrappedDeliveryContact, ciphertext: "A".repeat(43) },
    },
    review: {
      ...reviewIdentity,
      sealedKeyParameters: sealed
        ? { version: 1, iterations: 600_000, salt: "0".repeat(32) }
        : null,
    },
    terms: {
      ...context,
      reviewer: authority(100),
      expiresAt: expiry,
      disclosureVersion: 1,
      accessLoggingVersion: 1,
      electronicConsentVersion: signing ? 1 : null,
      privateEvidenceRetentionVersion: signing ? 3 : null,
      assembler: sealed ? authority(110) : null,
      consentApprovalRevisionId: null as string | null,
    },
    retentionPolicy: signing
      ? { companyId, purpose, mode, version: 3, retentionDays: 30 }
      : null,
    artifacts,
    linkInventory: {
      ...context,
      links: [] as ReviewProjection["linkInventory"]["links"],
    },
    link: { kind: "none" },
    assignment: {
      context,
      assignments,
      documents,
      grants,
      fields,
      review: {
        mode,
        plan: {
          purpose,
          routing: { kind: "parallel" } as EnvelopePlan["routing"],
          recipients: assignments.map((row) => ({
            id: row.assignmentId,
            role,
          })),
          documents: documents.map((row) => ({
            id: row.documentId,
            pageCount: row.pageCount,
          })),
          fields: fields.map((row) => ({
            id: row.fieldId,
            kind: row.kind,
            recipientId: row.assignmentId,
            documentId: row.documentId,
            page: row.pageNumber,
            rect: { x: row.x, y: row.y, width: row.width, height: row.height },
          })),
        },
        reviewedDocuments: documents.map((row) => ({
          documentId: row.documentId,
          documentVersionId: row.documentVersionId,
          privileged: false,
        })),
        grants: grants.map((row) => ({
          recipientId: row.assignmentId,
          documentId: row.documentId,
          documentVersionId: row.documentVersionId,
          access: row.access,
        })),
      },
    },
  };
}

export function linkedFixture(
  mode: "standard" | "sealed",
  recordIdentity = id,
) {
  const input = fixture(mode);
  const { context, assignments } = input.assignment;
  const approvalIdentity = {
    companyId: context.companyId,
    approvalId: recordIdentity(120),
    subjectId: recordIdentity(121),
    approvalRevisionId: recordIdentity(122),
    approvalRevisionNumber: 2,
  };
  const contacts = assignments.map((_, index) => ({
    companyId: context.companyId,
    personId: recordIdentity(130 + index),
    contactRecordId: recordIdentity(140 + index),
    contactRevisionId: recordIdentity(150 + index),
    evidenceVersionId: recordIdentity(160 + index),
    state: "active",
  }));
  const directors = contacts.map(
    (
      { personId, contactRecordId, contactRevisionId, evidenceVersionId },
      index,
    ) => ({
      personId,
      contactRecordId,
      contactRevisionId,
      evidenceVersionId,
      assignmentId: assignments[index].assignmentId,
      deliveryContactVersionId: assignments[index].contactVersionId,
    }),
  );
  const requirements = {
    ...approvalIdentity,
    sourceMode: mode,
    sourceCount: 2,
    requiredDirectors: directors.map(({ personId }, index) => ({
      personId,
      appointmentId: recordIdentity(170 + index),
      appointmentUpdatedAt: instant,
    })),
  };
  const sourceBindings = input.artifacts
    .filter((row) => row.artifactPurpose !== "normalized-pdf")
    .map((row) => ({
      documentId: row.documentId,
      documentVersionId: row.documentVersionId,
      sourceMode: mode,
      ...(mode === "sealed"
        ? {
            sealedUploadId: row.sealedUploadId,
            sealedArtifactVersionId: row.ciphertextVersionId,
            sealedContentBinding: row.frameSha256,
          }
        : {}),
    }));
  const computed = computeConsentCommitment({
    ...requirements,
    sources: sourceBindings,
  });
  if (!computed.success) {
    throw new Error("Expected a valid synthetic consent fixture.");
  }
  input.terms.consentApprovalRevisionId = approvalIdentity.approvalRevisionId;
  return {
    ...input,
    linkInventory: {
      ...context,
      links: [
        {
          kind: "governance-consent" as const,
          originId: approvalIdentity.approvalRevisionId,
        },
      ],
    },
    link: {
      kind: "governance-consent",
      binding: {
        ...context,
        ...approvalIdentity,
        reviewer: authority(180),
        directors,
      },
      approval: {
        ...approvalIdentity,
        state: "pending",
        author: authority(190),
        contentCommitment: computed.commitment,
      },
      requirements,
      sources: sourceBindings.map((source) => ({
        ...source,
        companyId: context.companyId,
        approvalRevisionId: approvalIdentity.approvalRevisionId,
      })),
      contacts,
    },
  };
}

export type Fixture = ReturnType<typeof fixture>;

export function storedReview(input: Fixture) {
  const computed = computeReviewCommitment(input);
  if (!computed.success) {
    throw new Error("Expected a valid synthetic review fixture.");
  }
  const {
    companyId,
    envelopeId,
    mode,
    reviewRevisionId,
    reviewRevisionNumber,
  } = input.review;
  return {
    companyId,
    envelopeId,
    mode,
    reviewRevisionId,
    reviewRevisionNumber,
    reviewCommitment: computed.commitment,
  };
}
