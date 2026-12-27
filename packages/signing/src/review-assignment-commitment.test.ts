// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { computeReviewAssignmentCommitment } from "./review-assignment-commitment.ts";

const allAccess = "preview-and-download";
const invalid = { success: false, code: "invalid_input" };

function id(number: number): string {
  return "00000000-0000-4000-8000-" + String(number).padStart(12, "0");
}

function fixture(
  mode: "standard" | "sealed" = "standard",
  purpose: "signing" | "secure-send" = "signing",
  serial = false,
) {
  const context = {
    companyId: id(1),
    envelopeId: id(2),
    reviewRevisionId: id(3),
    reviewRevisionNumber: 4,
    mode,
    purpose,
  };
  const role = purpose === "signing" ? "signer" : "viewer";
  const routing = serial ? "serial" : "parallel";
  const scope = {
    companyId: context.companyId,
    envelopeId: context.envelopeId,
    reviewRevisionId: context.reviewRevisionId,
    reviewRevisionNumber: context.reviewRevisionNumber,
    mode,
  };
  const assignments = [0, 1].map((index) => ({
    ...context,
    assignmentId: id(10 + index),
    principalId: id(20 + index),
    contactVersionId: id(30 + index),
    role,
    routing,
    serialSlot: serial ? index + 1 : null,
    wrappedDeliveryContact: {
      formatVersion: 1,
      nonce: "AAAAAAAAAAAAAAAA",
      ciphertext: "AA",
      tag: "AAAAAAAAAAAAAAAAAAAAAA",
    },
  }));
  const documents = [0, 1].map((index) => ({
    ...context,
    documentId: id(40 + index),
    documentVersionId: id(50 + index),
    documentSlot: index + 1,
    pageCount: 2,
  }));
  const grants = assignments.flatMap(({ assignmentId }) =>
    documents.map(({ documentId, documentVersionId }) => ({
      ...scope,
      assignmentId,
      documentId,
      documentVersionId,
      access: allAccess as "preview-only" | "preview-and-download",
    })),
  );
  const kinds = [
    "signature",
    "signature",
    "initials",
    "date",
    "text",
    "checkbox",
  ] as const;
  const fields =
    purpose === "secure-send"
      ? []
      : kinds.map((kind, index) => {
          const doc = documents[index % 2];
          return {
            ...scope,
            fieldId: id(60 + index),
            fieldSlot: index + 1,
            assignmentId: assignments[index % 2].assignmentId,
            documentId: doc.documentId,
            documentVersionId: doc.documentVersionId,
            recipientRole: "signer",
            kind,
            pageCount: doc.pageCount,
            pageNumber: 1,
            x: index * 100,
            y: 0,
            width: 70,
            height: 70,
          };
        });
  return {
    context,
    assignments,
    documents,
    grants,
    fields,
    review: {
      mode,
      plan: {
        purpose,
        routing: serial
          ? {
              kind: "serial",
              recipientIds: assignments.map((row) => row.assignmentId),
            }
          : { kind: "parallel" },
        recipients: assignments.map((row) => ({ id: row.assignmentId, role })),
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
  };
}

function singleRecipientFixture(purpose: "signing" | "secure-send") {
  const input = fixture("standard", purpose, purpose === "signing");
  input.assignments.splice(1);
  input.documents.splice(1);
  input.grants.splice(1);
  input.fields.splice(1);
  input.review.plan.routing.recipientIds?.splice(1);
  input.review.plan.recipients.splice(1);
  input.review.plan.documents.splice(1);
  input.review.plan.fields.splice(1);
  input.review.reviewedDocuments.splice(1);
  input.review.grants.splice(1);
  return input;
}

function digest(input: unknown): string {
  const result = computeReviewAssignmentCommitment(input);
  expect(result.success).toBe(true);
  if (!result.success) {
    throw new Error("The fixture should produce a review commitment.");
  }
  return Buffer.from(result.commitment).toString("hex");
}

const rowGroups = ["assignments", "documents", "grants", "fields"] as const;

describe("review assignment commitment", () => {
  it("matches an independent secure-send compatibility example", () => {
    const input = singleRecipientFixture("secure-send");

    const preimage = [
      '["opencharter.signing.review-assignments",1,',
      '["00000000-0000-4000-8000-000000000001","00000000-0000-4000-8000-000000000002","00000000-0000-4000-8000-000000000003",4,"secure-send","standard"],',
      '"parallel",',
      '[[1,"00000000-0000-4000-8000-000000000040","00000000-0000-4000-8000-000000000050",2]],',
      '[[null,"00000000-0000-4000-8000-000000000010","viewer","00000000-0000-4000-8000-000000000020","00000000-0000-4000-8000-000000000030",[1,"AAAAAAAAAAAAAAAA","AA","AAAAAAAAAAAAAAAAAAAAAA"]]],',
      '[["00000000-0000-4000-8000-000000000010","00000000-0000-4000-8000-000000000040","00000000-0000-4000-8000-000000000050","preview-and-download"]],[]]',
    ].join("");
    const expected = createHash("sha256").update(preimage).digest("hex");
    expect(digest(input)).toBe(expected);
  });

  it("matches an independent serial signing compatibility example", () => {
    const input = singleRecipientFixture("signing");
    const rect = { x: 120, y: 230, width: 340, height: 450 };
    Object.assign(input.fields[0], { ...rect, pageNumber: 2, pageCount: 3 });
    Object.assign(input.review.plan.fields[0], { rect, page: 2 });
    input.documents[0].pageCount = 3;
    input.review.plan.documents[0].pageCount = 3;

    const preimage = [
      '["opencharter.signing.review-assignments",1,',
      '["00000000-0000-4000-8000-000000000001","00000000-0000-4000-8000-000000000002","00000000-0000-4000-8000-000000000003",4,"signing","standard"],',
      '"serial",',
      '[[1,"00000000-0000-4000-8000-000000000040","00000000-0000-4000-8000-000000000050",3]],',
      '[[1,"00000000-0000-4000-8000-000000000010","signer","00000000-0000-4000-8000-000000000020","00000000-0000-4000-8000-000000000030",[1,"AAAAAAAAAAAAAAAA","AA","AAAAAAAAAAAAAAAAAAAAAA"]]],',
      '[["00000000-0000-4000-8000-000000000010","00000000-0000-4000-8000-000000000040","00000000-0000-4000-8000-000000000050","preview-and-download"]],',
      '[[1,"00000000-0000-4000-8000-000000000060","00000000-0000-4000-8000-000000000010","00000000-0000-4000-8000-000000000040","00000000-0000-4000-8000-000000000050","signer","signature",3,2,120,230,340,450]]]',
    ].join("");
    const expected = createHash("sha256").update(preimage).digest("hex");
    expect(digest(input)).toBe(expected);
  });

  it("distinguishes all supported modes, purposes and routing profiles", () => {
    const profiles = [
      fixture(),
      fixture("standard", "signing", true),
      fixture("sealed"),
      fixture("sealed", "signing", true),
      fixture("standard", "secure-send"),
    ];
    expect(new Set(profiles.map(digest)).size).toBe(profiles.length);
    const sealedSend = fixture("sealed", "secure-send");
    expect(computeReviewAssignmentCommitment(sealedSend)).toEqual(invalid);
    const serialSend = fixture("standard", "secure-send", true);
    expect(computeReviewAssignmentCommitment(serialSend)).toEqual(invalid);
  });

  it.each([false, true])("canonicalizes row order, serial %s", (serial) => {
    const input = fixture("standard", "signing", serial);
    const expected = digest(input);
    for (const group of rowGroups) {
      input[group].reverse();
    }
    input.review.grants.reverse();
    input.review.reviewedDocuments.reverse();
    input.review.plan.recipients.reverse();
    expect(digest(input)).toBe(expected);
  });

  it("binds serial order and exact document and field slots", () => {
    const input = fixture("standard", "signing", true);
    const initial = digest(input);
    input.review.plan.routing.recipientIds?.reverse();
    expect(computeReviewAssignmentCommitment(input)).toEqual(invalid);
    input.assignments.forEach((row, index) => (row.serialSlot = 2 - index));
    const rerouted = digest(input);
    expect(rerouted).not.toBe(initial);

    input.review.plan.documents.reverse();
    expect(computeReviewAssignmentCommitment(input)).toEqual(invalid);
    input.documents.forEach((row, index) => (row.documentSlot = 2 - index));
    const documentsReordered = digest(input);
    expect(documentsReordered).not.toBe(rerouted);

    input.review.plan.fields.reverse();
    expect(computeReviewAssignmentCommitment(input)).toEqual(invalid);
    input.fields.forEach(
      (row, index) => (row.fieldSlot = input.fields.length - index),
    );
    expect(digest(input)).not.toBe(documentsReordered);
  });

  it("binds narrower standard grants and checks sealed grants", () => {
    for (const mode of ["standard", "sealed"] as const) {
      const input = fixture(mode);
      const initial = digest(input);
      input.grants[0].access = "preview-only";
      expect(computeReviewAssignmentCommitment(input)).toEqual(invalid);
      input.review.grants[0].access = "preview-only";
      if (mode === "standard") {
        expect(digest(input)).not.toBe(initial);
        const narrowed = digest(input);
        input.grants.splice(1, 1);
        input.review.grants.splice(1, 1);
        expect(digest(input)).not.toBe(narrowed);
      } else {
        expect(computeReviewAssignmentCommitment(input)).toEqual(invalid);
      }
    }
    const secureSend = fixture("standard", "secure-send");
    const initial = digest(secureSend);
    secureSend.grants[0].access = "preview-only";
    secureSend.review.grants[0].access = "preview-only";
    expect(digest(secureSend)).not.toBe(initial);
  });

  it.each(rowGroups)("rejects missing, duplicate and extra %s", (group) => {
    const input = fixture();
    const rows = input[group];
    const replacements = [
      rows.slice(1),
      [rows[1], ...rows.slice(1)],
      [rows[0], ...rows],
      [...rows, { ...rows[0], assignmentId: id(999) }],
    ];
    for (const replacement of replacements) {
      const changed = { ...input, [group]: replacement };
      expect(computeReviewAssignmentCommitment(changed)).toEqual(invalid);
    }
  });

  it("binds or rejects every projected scalar independently", () => {
    for (const group of rowGroups) {
      const input = fixture();
      const initial = digest(input);
      const [row, ...otherRows] = input[group];
      for (const [key, value] of Object.entries(row)) {
        if (typeof value === "object" && value !== null) {
          continue;
        }
        const replacement = typeof value === "number" ? value + 1 : id(999);
        const changed = {
          ...input,
          [group]: [{ ...row, [key]: replacement }, ...otherRows],
        };
        const result = computeReviewAssignmentCommitment(changed);
        if (result.success) {
          const hex = Buffer.from(result.commitment).toString("hex");
          expect(hex).not.toBe(initial);
        } else {
          expect(result).toEqual(invalid);
        }
      }
    }
  });

  it("binds review context and exact contact identity", () => {
    const input = fixture();
    const initial = digest(input);
    for (const key of ["principalId", "contactVersionId"] as const) {
      const changed = structuredClone(input);
      changed.assignments[0][key] = id(999);
      expect(digest(changed)).not.toBe(initial);
    }
    const wrapper = input.assignments[0].wrappedDeliveryContact;
    for (const change of [
      { nonce: "BAAAAAAAAAAAAAAA" },
      { ciphertext: "AQ" },
      { tag: "BAAAAAAAAAAAAAAAAAAAAA" },
    ]) {
      input.assignments[0].wrappedDeliveryContact = { ...wrapper, ...change };
      expect(digest(input)).not.toBe(initial);
    }
    input.assignments[0].wrappedDeliveryContact = wrapper;
    for (const key of [
      "companyId",
      "envelopeId",
      "reviewRevisionId",
      "reviewRevisionNumber",
    ] as const) {
      const value = key === "reviewRevisionNumber" ? 55 : id(999);
      const changed = {
        ...input,
        context: { ...input.context, [key]: value },
        assignments: input.assignments.map((row) => ({ ...row, [key]: value })),
        documents: input.documents.map((row) => ({ ...row, [key]: value })),
        grants: input.grants.map((row) => ({ ...row, [key]: value })),
        fields: input.fields.map((row) => ({ ...row, [key]: value })),
      };
      expect(digest(changed)).not.toBe(initial);
    }
  });

  it("rejects ambiguous recipients and source versions", () => {
    const input = fixture();
    for (const key of ["principalId", "contactVersionId"] as const) {
      const changed = structuredClone(input);
      changed.assignments[1][key] = changed.assignments[0][key];
      expect(computeReviewAssignmentCommitment(changed)).toEqual(invalid);
    }
    input.assignments[0].contactVersionId = input.assignments[0].assignmentId;
    expect(computeReviewAssignmentCommitment(input)).toEqual(invalid);

    const duplicates = fixture();
    const version = duplicates.documents[0].documentVersionId;
    duplicates.documents[1].documentVersionId = version;
    duplicates.review.reviewedDocuments[1].documentVersionId = version;
    for (const grant of [...duplicates.grants, ...duplicates.review.grants]) {
      if (grant.documentId === duplicates.documents[1].documentId) {
        grant.documentVersionId = version;
      }
    }
    for (const field of duplicates.fields) {
      if (field.documentId === duplicates.documents[1].documentId) {
        field.documentVersionId = version;
      }
    }
    expect(computeReviewAssignmentCommitment(duplicates)).toEqual(invalid);
  });

  it.each([
    ["ID", { fieldId: id(999) }, { id: id(999) }],
    ["kind", { kind: "checkbox" }, { kind: "checkbox" }],
    ["page", { pageNumber: 2 }, { page: 2 }],
    ["assignment", { assignmentId: id(11) }, { recipientId: id(11) }],
    [
      "document",
      { documentId: id(41), documentVersionId: id(51) },
      { documentId: id(41) },
    ],
  ] as const)("binds a coherent field %s change", (_name, row, plan) => {
    const input = fixture();
    const initial = digest(input);
    // The initials field can change while both signers keep their signatures.
    input.fields[2] = { ...input.fields[2], ...row };
    expect(computeReviewAssignmentCommitment(input)).toEqual(invalid);
    input.review.plan.fields[2] = { ...input.review.plan.fields[2], ...plan };
    expect(digest(input)).not.toBe(initial);
  });

  it.each(["x", "y", "width", "height"] as const)(
    "binds coherent field geometry changes to %s",
    (coordinate) => {
      const input = fixture();
      const initial = digest(input);
      input.fields[0][coordinate] += 1;
      expect(computeReviewAssignmentCommitment(input)).toEqual(invalid);
      input.review.plan.fields[0].rect[coordinate] += 1;
      expect(digest(input)).not.toBe(initial);
    },
  );

  it("binds coherent changes to source version and page count", () => {
    const input = fixture();
    const initial = digest(input);
    const document = input.documents[0];
    const documentVersionId = id(999);
    document.documentVersionId = documentVersionId;
    input.review.reviewedDocuments[0].documentVersionId = documentVersionId;
    for (const row of [
      ...input.grants,
      ...input.review.grants,
      ...input.fields,
    ]) {
      if (row.documentId === document.documentId) {
        row.documentVersionId = documentVersionId;
      }
    }
    const revised = digest(input);
    expect(revised).not.toBe(initial);

    document.pageCount += 1;
    input.review.plan.documents[0].pageCount = document.pageCount;
    for (const row of input.fields) {
      if (row.documentId === document.documentId) {
        row.pageCount = document.pageCount;
      }
    }
    expect(digest(input)).not.toBe(revised);
  });

  it("rejects overlapping placements and privileged sources", () => {
    const input = fixture();
    const other = input.fields[2];
    input.fields[0].x = other.x;
    input.review.plan.fields[0].rect.x = other.x;
    expect(computeReviewAssignmentCommitment(input)).toEqual(invalid);

    const privileged = fixture();
    privileged.review.reviewedDocuments[0].privileged = true;
    expect(computeReviewAssignmentCommitment(privileged)).toEqual(invalid);
  });

  it("owns snapshots and rejects executable or decorated data", async () => {
    const input = fixture();
    const original = structuredClone(input);
    const initial = digest(input);
    const pending = Promise.resolve(computeReviewAssignmentCommitment(input));
    expect(input).toEqual(original);
    input.fields[0].x = 999;
    const result = await pending;
    expect(result).toEqual({
      success: true,
      commitment: Buffer.from(initial, "hex"),
    });
    if (result.success) {
      result.commitment.fill(0);
    }
    expect(digest(original)).toBe(initial);

    let called = false;
    const callback = () => {
      called = true;
      throw new Error("Unexpected callback.");
    };
    const proxyReview = new Proxy(original.review, { ownKeys: callback });
    const decoratedFields = Object.assign(original.fields.slice(), {
      [Symbol()]: 1,
    });
    for (const data of [
      { ...original, review: proxyReview },
      {
        ...original,
        get assignments() {
          return callback();
        },
      },
      { ...original, grants: new Array(4) },
      { ...original, fields: decoratedFields },
      { ...original, context: { ...original.context, extra: 1 } },
    ]) {
      expect(computeReviewAssignmentCommitment(data)).toEqual(invalid);
    }
    expect(called).toBe(false);
  });

  it("checks wrapper encodings, collection bounds and numbers", () => {
    const input = fixture();
    const wrapper = input.assignments[0].wrappedDeliveryContact;
    for (const change of [
      { nonce: "AAAAAAAAAAAAAAA+" },
      { tag: "AAAAAAAAAAAAAAAAAAAAAB" },
      { ciphertext: "AB" },
      { ciphertext: "AA=" },
      { ciphertext: "" },
      { ciphertext: "A".repeat(513) },
      { formatVersion: 2 },
      { email: "fixture@example.invalid" },
    ]) {
      input.assignments[0].wrappedDeliveryContact = { ...wrapper, ...change };
      expect(computeReviewAssignmentCommitment(input)).toEqual(invalid);
    }
    input.assignments[0].wrappedDeliveryContact = {
      ...wrapper,
      ciphertext: "A".repeat(512),
    };
    expect(digest(input)).toHaveLength(64);
    for (const [group, size] of [
      ["documents", 9],
      ["assignments", 65],
      ["grants", 513],
      ["fields", 1025],
    ] as const) {
      const oversized = { ...input, [group]: new Array(size) };
      expect(computeReviewAssignmentCommitment(oversized)).toEqual(invalid);
    }
    for (const number of [-0, NaN, Infinity, 0.5, 10_001]) {
      input.fields[0].x = number;
      expect(computeReviewAssignmentCommitment(input)).toEqual(invalid);
    }
  });

  it("enforces the lower PDF page limits on coherent projections", () => {
    for (const counts of [
      [100, 100],
      [100, 101],
      [129, 2],
    ]) {
      const input = fixture();
      input.documents.forEach((row, index) => (row.pageCount = counts[index]));
      input.review.plan.documents.forEach(
        (row, index) => (row.pageCount = counts[index]),
      );
      input.fields.forEach((row, index) => (row.pageCount = counts[index % 2]));
      const result = computeReviewAssignmentCommitment(input);
      if (counts[1] === 100) {
        expect(result.success).toBe(true);
      } else {
        expect(result).toEqual(invalid);
      }
    }
  });
});
