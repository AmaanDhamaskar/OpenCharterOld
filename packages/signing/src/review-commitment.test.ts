// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { computeConsentCommitment } from "./consent-commitment.ts";
import { frameOverhead, snapshot } from "./review-commitment-projections.ts";
import {
  computeReviewCommitment,
  verifyReviewCommitment,
} from "./review-commitment.ts";

const invalid = { success: false, code: "invalid_input" };
const mismatch = { success: false, code: "commitment_mismatch" };
const success = { success: true };
const mebibyte = 1024 * 1024;
const instant = "2027-01-01T01:02:03.123456Z";
const expiry = "2027-01-02T01:02:03.123456Z";

function id(value: number) {
  return "00000000-0000-4000-8000-" + String(value).padStart(12, "0");
}

function digest(value: Uint8Array) {
  return createHash("sha256").update(value).digest();
}

function authority(index: number) {
  return {
    userId: id(index),
    membershipId: id(index + 1),
    membershipUpdatedAt: instant,
  };
}

function fixture(
  mode: "standard" | "sealed" = "standard",
  purpose: "signing" | "secure-send" = "signing",
  documentCount = 2,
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
  const assignments = [0, 1].map((index) => ({
    ...context,
    assignmentId: id(10 + index),
    principalId: id(20 + index),
    contactVersionId: id(30 + index),
    role,
    routing: "parallel",
    serialSlot: null,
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
    ? documents.slice(0, assignments.length).map((document, index) => ({
        ...reviewIdentity,
        fieldId: id(60 + index),
        fieldSlot: index + 1,
        assignmentId: assignments[index].assignmentId,
        documentId: document.documentId,
        documentVersionId: document.documentVersionId,
        recipientRole: "signer",
        pageCount: document.pageCount,
        kind: "signature",
        pageNumber: 1,
        x: 0,
        y: 0,
        width: 70,
        height: 70,
      }))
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
          routing: { kind: "parallel" },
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

function linkedFixture(mode: "standard" | "sealed") {
  const input = fixture(mode);
  const { context, assignments } = input.assignment;
  const approvalIdentity = {
    companyId: context.companyId,
    approvalId: id(120),
    subjectId: id(121),
    approvalRevisionId: id(122),
    approvalRevisionNumber: 2,
  };
  const contacts = assignments.map((_, index) => ({
    companyId: context.companyId,
    personId: id(130 + index),
    contactRecordId: id(140 + index),
    contactRevisionId: id(150 + index),
    evidenceVersionId: id(160 + index),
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
      appointmentId: id(170 + index),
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

type Fixture = ReturnType<typeof fixture>;

function resizeFrame(row: Fixture["artifacts"][number], pdfBytes: number) {
  const frame = Buffer.alloc(pdfBytes + frameOverhead);
  row.frame.copy(frame, 0, 0, 5);
  row.frame = frame;
  row.frameSha256 = digest(frame);
}

function storedReview(input: Fixture) {
  const computed = computeReviewCommitment(input);
  expect(computed.success).toBe(true);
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

describe("complete signing review commitment", () => {
  it.each([
    fixture("standard", "secure-send"),
    fixture("standard"),
    fixture("sealed"),
    linkedFixture("standard"),
    linkedFixture("sealed"),
  ])("verifies a complete review profile %#", (input) => {
    expect(verifyReviewCommitment(input, storedReview(input))).toEqual(success);
  });

  it("matches an independently encoded secure-send vector", () => {
    const stored = storedReview(fixture("standard", "secure-send"));
    expect(Buffer.from(stored.reviewCommitment).toString("hex")).toBe(
      "70be3aa96af2e9568364e7ceb39734d29277bb5edc9eb5d5061dcc3ad7a1512d",
    );
  });

  it("canonicalizes row order and equivalent UTC instants", () => {
    const input = linkedFixture("sealed");
    const stored = storedReview(input);
    input.artifacts.reverse();
    input.assignment.documents.reverse();
    input.assignment.assignments.reverse();
    input.assignment.grants.reverse();
    input.link.sources.reverse();
    input.link.contacts.reverse();
    input.terms.expiresAt = expiry.replace("Z", "+00:00");
    expect(verifyReviewCommitment(input, stored)).toEqual(success);
  });

  it("binds a coherent change of document order", () => {
    const input = fixture();
    const stored = storedReview(input);
    input.assignment.review.plan.documents.reverse();
    for (const row of [...input.assignment.documents, ...input.artifacts]) {
      row.documentSlot = 3 - row.documentSlot;
    }
    expect(verifyReviewCommitment(input, stored)).toEqual(mismatch);
  });

  const incoherent: Record<string, (input: Fixture) => void> = {
    "envelope tenant"(input) {
      input.envelope.companyId = id(901);
    },
    "envelope purpose"(input) {
      input.envelope.purpose = "secure-send";
    },
    "review GUID"(input) {
      input.review.reviewRevisionId = id(901);
    },
    "review number"(input) {
      input.review.reviewRevisionNumber += 1;
    },
    "terms context"(input) {
      input.terms.envelopeId = id(901);
    },
    "policy context"(input) {
      input.retentionPolicy!.mode = "sealed";
    },
    "policy version"(input) {
      input.retentionPolicy!.version += 1;
    },
    "artifact tenant"(input) {
      input.artifacts[0].companyId = id(901);
    },
    "artifact review"(input) {
      input.artifacts[0].reviewRevisionNumber += 1;
    },
    "artifact document"(input) {
      input.artifacts[0].documentId = id(901);
    },
    "artifact version"(input) {
      input.artifacts[0].documentVersionId = id(901);
    },
    "artifact purpose"(input) {
      input.artifacts[0].artifactPurpose = "document";
    },
    "artifact key"(input) {
      input.artifacts[0].keyVersion = 10;
    },
    "duplicate artifact resource"(input) {
      input.artifacts[0].resourceId = input.artifacts[1].resourceId;
    },
    "artifact frame"(input) {
      input.artifacts[0].frame[33] ^= 1;
    },
    "artifact digest"(input) {
      input.artifacts[0].frameSha256[0] ^= 1;
    },
    "missing artifact"(input) {
      input.artifacts.pop();
    },
    "assignment context"(input) {
      input.assignment.context.companyId = id(901);
    },
    "assignment plan"(input) {
      input.assignment.review.plan.fields.pop();
    },
    "no-link disagreement"(input) {
      input.terms.consentApprovalRevisionId = id(901);
    },
    "unknown link kind"(input) {
      input.link.kind = "grant";
    },
  };

  it.each(Object.entries(incoherent))(
    "rejects inconsistent %s",
    (_, mutate) => {
      const input = fixture();
      const stored = storedReview(input);
      mutate(input);
      expect(computeReviewCommitment(input)).toEqual(invalid);
      expect(verifyReviewCommitment(input, stored)).toEqual(invalid);
    },
  );

  const coherent: Record<string, (input: Fixture) => void> = {
    "wrapped key"(input) {
      input.envelope.wrappedEnvelopeKey!.ciphertext = "B" + "A".repeat(42);
    },
    "key version"(input) {
      input.envelope.keyVersion = 10;
      input.artifacts.forEach((row) => {
        row.keyVersion = 10;
      });
    },
    "reviewer user"(input) {
      input.terms.reviewer.userId = id(901);
    },
    "reviewer membership"(input) {
      input.terms.reviewer.membershipId = id(901);
    },
    "reviewer version"(input) {
      input.terms.reviewer.membershipUpdatedAt = instant.replace("456", "457");
    },
    "expiry precision"(input) {
      input.terms.expiresAt = expiry.replace("456", "457");
    },
    "retention period"(input) {
      input.retentionPolicy!.retentionDays += 1;
    },
    "resource identity"(input) {
      input.artifacts[0].resourceId = id(901);
    },
    "ciphertext identity"(input) {
      input.artifacts[0].ciphertextVersionId = id(901);
    },
    "resealed bytes"(input) {
      const row = input.artifacts[0];
      row.frame[20] ^= 1;
      row.frameSha256 = digest(row.frame);
    },
    "measured frame length"(input) {
      const row = input.artifacts[0];
      row.frame = Buffer.concat([row.frame, Buffer.of(4)]);
      row.frameSha256 = digest(row.frame);
    },
    "assignment principal"(input) {
      input.assignment.assignments[0].principalId = id(901);
    },
    "delivery contact version"(input) {
      input.assignment.assignments[0].contactVersionId = id(901);
    },
    "delivery wrapper"(input) {
      input.assignment.assignments[0].wrappedDeliveryContact.ciphertext = "AQ";
    },
  };

  it.each(Object.entries(coherent))(
    "detects coherent changes to %s",
    (_, mutate) => {
      const input = fixture();
      const stored = storedReview(input);
      mutate(input);
      expect(verifyReviewCommitment(input, stored)).toEqual(mismatch);
    },
  );

  it("binds the sealed derivation parameters and assembler grant", () => {
    const input = fixture("sealed");
    const stored = storedReview(input);
    const parameters = input.review.sealedKeyParameters!;
    parameters.salt = "1".repeat(32);
    expect(verifyReviewCommitment(input, stored)).toEqual(mismatch);
    parameters.salt = "0".repeat(32);
    input.terms.assembler!.membershipUpdatedAt = instant.replace("456", "457");
    expect(verifyReviewCommitment(input, stored)).toEqual(mismatch);
    parameters.iterations -= 1;
    expect(verifyReviewCommitment(input, stored)).toEqual(invalid);
  });

  it("requires exact T56, T52, T55 and T65 correspondence", () => {
    type LinkedFixture = ReturnType<typeof linkedFixture>;
    const mutations: Array<(input: LinkedFixture) => unknown> = [
      (input) => (input.link.binding.subjectId = id(901)),
      (input) => (input.link.approval.approvalRevisionNumber += 1),
      (input) => (input.link.approval.contentCommitment = Buffer.alloc(32, 17)),
      (input) => (input.link.binding.directors[0].assignmentId = id(901)),
      (input) =>
        (input.link.binding.directors[0].deliveryContactVersionId = id(901)),
      (input) => (input.link.binding.directors[0].evidenceVersionId = id(901)),
      (input) => (input.link.contacts[0].contactRevisionId = id(901)),
      (input) =>
        (input.link.requirements.requiredDirectors[0].appointmentId = id(901)),
      (input) =>
        (input.link.requirements.requiredDirectors[0].appointmentUpdatedAt =
          instant.replace("456", "457")),
      (input) => (input.link.requirements.sourceCount -= 1),
      (input) => (input.link.sources[0].documentVersionId = id(901)),
      (input) => (input.link.sources[0].sealedUploadId = id(901)),
      (input) => (input.link.sources[0].sealedArtifactVersionId = id(901)),
      (input) =>
        (input.link.sources[0].sealedContentBinding = Buffer.alloc(32, 17)),
      (input) => (input.link.contacts[0].companyId = id(901)),
    ];
    for (const mutate of mutations) {
      const input = linkedFixture("sealed");
      const stored = storedReview(input);
      mutate(input);
      expect(verifyReviewCommitment(input, stored)).toEqual(invalid);
    }
  });

  it.each(["contactRecordId", "contactRevisionId"] as const)(
    "rejects a shared %s across both director projections",
    (key) => {
      const input = linkedFixture("sealed");
      const stored = storedReview(input);
      const [first, second] = input.link.binding.directors;
      second[key] = first[key];
      input.link.contacts[1][key] = first[key];

      expect(computeReviewCommitment(input)).toEqual(invalid);
      expect(verifyReviewCommitment(input, stored)).toEqual(invalid);
    },
  );

  it("binds the link kind, grants and coherent contact changes", () => {
    const input = linkedFixture("standard");
    const stored = storedReview(input);
    input.link.approval.author = authority(901);
    expect(verifyReviewCommitment(input, stored)).toEqual(mismatch);
    input.link.approval.author = authority(190);
    input.link.binding.reviewer = authority(903);
    expect(verifyReviewCommitment(input, stored)).toEqual(mismatch);
    input.link.binding.reviewer = authority(180);
    input.link.contacts[0].contactRecordId = id(905);
    input.link.binding.directors[0].contactRecordId = id(905);
    expect(verifyReviewCommitment(input, stored)).toEqual(mismatch);
    expect(verifyReviewCommitment(fixture(), stored)).toEqual(mismatch);
  });

  it("requires the exact independently stored row and digest", () => {
    const input = fixture();
    const stored = storedReview(input);
    expect(verifyReviewCommitment(input, undefined)).toEqual(invalid);
    expect(
      verifyReviewCommitment(input, { ...stored, companyId: id(901) }),
    ).toEqual(invalid);
    expect(
      verifyReviewCommitment(input, { ...stored, reviewRevisionNumber: 3 }),
    ).toEqual(invalid);
    expect(
      verifyReviewCommitment(input, {
        ...stored,
        reviewCommitment: Buffer.alloc(31),
      }),
    ).toEqual(invalid);
    expect(
      verifyReviewCommitment(input, {
        ...stored,
        reviewCommitment: Buffer.alloc(32),
      }),
    ).toEqual(mismatch);
  });

  it("rejects excess size and hostile shapes with fixed diagnostics", () => {
    const input = fixture();
    const stored = storedReview(input);
    const row = input.artifacts[0];
    let observed = false;
    Object.defineProperty(row, "frame", {
      enumerable: true,
      get() {
        observed = true;
        return new Uint8Array();
      },
    });
    expect(verifyReviewCommitment(input, stored)).toEqual(invalid);
    expect(observed).toBe(false);

    const proxy = new Proxy(input, {
      ownKeys() {
        observed = true;
        throw new Error("fixture");
      },
    });
    expect(verifyReviewCommitment(proxy, stored)).toEqual(invalid);
    expect(observed).toBe(false);
    const shared = new Uint8Array(new SharedArrayBuffer(32));
    const sharedCommitment = { ...stored, reviewCommitment: shared };
    expect(verifyReviewCommitment(fixture(), sharedCommitment)).toEqual(
      invalid,
    );
  });

  it("enforces frame and aggregate stage size limits", () => {
    const original = fixture();
    resizeFrame(original.artifacts[0], 8 * mebibyte + 1);
    expect(computeReviewCommitment(original)).toEqual(invalid);

    const rendition = fixture();
    for (const row of rendition.artifacts) {
      if (row.artifactPurpose === "normalized-pdf") {
        resizeFrame(row, 16 * mebibyte + 1);
      }
    }
    expect(computeReviewCommitment(rendition)).toEqual(invalid);
  });

  it("rejects a sealed rendition above its 16 MiB frame payload limit", () => {
    const input = fixture("sealed");
    const row = input.artifacts[1];
    resizeFrame(row, 16 * mebibyte);
    const stored = storedReview(input);

    resizeFrame(row, 16 * mebibyte + 1);
    expect(computeReviewCommitment(input)).toEqual(invalid);
    expect(verifyReviewCommitment(input, stored)).toEqual(invalid);
  });

  it("rejects originals above the 32 MiB stage limit", () => {
    const input = fixture("standard", "signing", 5);
    const originals = input.artifacts.filter(
      (row) => row.artifactPurpose === "input-pdf",
    );
    const sizesInMebibytes = [7, 7, 6, 6, 6];
    for (const [index, row] of originals.entries()) {
      resizeFrame(row, sizesInMebibytes[index] * mebibyte);
    }
    const stored = storedReview(input);
    expect(verifyReviewCommitment(input, stored)).toEqual(success);

    resizeFrame(originals[4], 6 * mebibyte + 1);
    expect(computeReviewCommitment(input)).toEqual(invalid);
    expect(verifyReviewCommitment(input, stored)).toEqual(invalid);
  });

  describe.each(["standard", "sealed"] as const)("%s frame header", (mode) => {
    it.each([
      ["marker byte 0", 0],
      ["marker byte 1", 1],
      ["marker byte 2", 2],
      ["marker byte 3", 3],
      ["format version", 4],
    ] as const)("rejects an invalid %s with a matching digest", (_, offset) => {
      const input = fixture(mode);
      const stored = storedReview(input);
      const row = input.artifacts[0];
      row.frame[offset] ^= 1;
      row.frameSha256 = digest(row.frame);

      expect(computeReviewCommitment(input)).toEqual(invalid);
      expect(verifyReviewCommitment(input, stored)).toEqual(invalid);
    });
  });

  it("bounds cumulative traversal of aliased projection records", () => {
    let nested: unknown = { evidence: "fixture" };
    for (let level = 0; level < 5; level += 1) {
      const child = nested;
      nested = Array.from({ length: 5 }, () => child);
    }
    expect(() => snapshot(nested)).toThrow("Invalid review projection.");
    expect(computeReviewCommitment({ ...fixture(), terms: nested })).toEqual(
      invalid,
    );
  });

  it("returns an owned digest and preserves frozen input", () => {
    const input = linkedFixture("sealed");
    input.artifacts.reverse();
    Object.freeze(input.artifacts);
    input.artifacts.forEach(Object.freeze);
    Object.freeze(input.assignment.documents);
    Object.freeze(input);
    const stored = storedReview(input);
    const another = storedReview(input);
    another.reviewCommitment.fill(0);
    expect(verifyReviewCommitment(input, stored)).toEqual(success);
    expect(verifyReviewCommitment(input, another)).toEqual(mismatch);
    expect(input.artifacts[0].documentSlot).toBe(2);
  });
});
