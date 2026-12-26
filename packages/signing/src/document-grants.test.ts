// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import { checkDocumentGrants } from "./document-grants.ts";
import { envelopePlanLimits, type EnvelopePlan } from "./envelope-plan.ts";

function id(index: number): string {
  return `ab400000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;
}

const documentA = { id: id(1), pageCount: 1 };
const documentB = { id: id(2), pageCount: 1 };
const versionA = id(3);
const versionB = id(4);
const signerA = { id: id(5), role: "signer" } as const;
const signerB = { id: id(6), role: "signer" } as const;

const plan: EnvelopePlan = {
  purpose: "signing",
  documents: [documentA, documentB],
  recipients: [signerA, signerB],
  routing: { kind: "parallel" },
  fields: [
    {
      id: id(7),
      kind: "signature",
      recipientId: signerA.id,
      documentId: documentA.id,
      page: 1,
      rect: { x: 0, y: 0, width: 100, height: 100 },
    },
    {
      id: id(8),
      kind: "signature",
      recipientId: signerB.id,
      documentId: documentB.id,
      page: 1,
      rect: { x: 0, y: 0, width: 100, height: 100 },
    },
  ],
};

const reviewedDocuments = [
  { documentId: documentA.id, documentVersionId: versionA, privileged: false },
  { documentId: documentB.id, documentVersionId: versionB, privileged: false },
];

const grantA = {
  recipientId: signerA.id,
  documentId: documentA.id,
  documentVersionId: versionA,
  access: "preview-and-download",
};
const grantB = {
  recipientId: signerB.id,
  documentId: documentB.id,
  documentVersionId: versionB,
  access: "preview-only",
};
const fullGrants = [signerA, signerB].flatMap(({ id: recipientId }) =>
  reviewedDocuments.map(({ documentId, documentVersionId }) => ({
    recipientId,
    documentId,
    documentVersionId,
    access: "preview-and-download",
  })),
);
const standard = {
  plan,
  mode: "standard",
  reviewedDocuments,
  grants: [grantA, grantB],
};
const sealed = { ...standard, mode: "sealed", grants: fullGrants };
const secureSend: EnvelopePlan = {
  ...plan,
  purpose: "secure-send",
  recipients: plan.recipients.map(({ id }) => ({ id, role: "viewer" })),
  fields: [],
};

describe("checkDocumentGrants", () => {
  it.each([
    { kind: "parallel" },
    { kind: "serial", recipientIds: [signerB.id, signerA.id] },
  ] satisfies EnvelopePlan["routing"][])(
    "accepts narrow standard grants and full sealed grants in $kind routing",
    (routing) => {
      for (const review of [standard, sealed]) {
        const input = { ...review, plan: { ...plan, routing } };
        expect(checkDocumentGrants(input)).toEqual({
          success: true,
          review: input,
        });
      }
    },
  );

  it("checks each field against its own signer and document grant", () => {
    const extraField = {
      ...plan.fields[0],
      id: id(9),
      documentId: documentB.id,
      kind: "initials" as const,
      rect: { x: 100, y: 0, width: 100, height: 100 },
    };
    const input = {
      ...standard,
      plan: { ...plan, fields: [...plan.fields, extraField] },
    };
    expect(checkDocumentGrants(input)).toEqual({
      success: false,
      code: "missing_grant",
    });
    expect(checkDocumentGrants({ ...input, grants: fullGrants }).success).toBe(
      true,
    );
  });

  it("accepts standard secure send with previews and no fields", () => {
    const input = { ...standard, plan: secureSend };
    expect(checkDocumentGrants(input)).toEqual({
      success: true,
      review: input,
    });
  });

  it.each([
    ["a viewer without a grant", [grantA, fullGrants[1]]],
    ["a document without a recipient", [grantA, fullGrants[2]]],
  ])("rejects secure send with %s", (_, grants) => {
    expect(
      checkDocumentGrants({ ...standard, plan: secureSend, grants }),
    ).toEqual({ success: false, code: "missing_grant" });
  });

  it.each([
    {
      name: "disjoint access",
      input: {
        ...sealed,
        grants: [grantA, { ...grantB, access: grantA.access }],
      },
    },
    {
      name: "a preview-only grant",
      input: {
        ...sealed,
        grants: [
          { ...fullGrants[0], access: "preview-only" },
          ...fullGrants.slice(1),
        ],
      },
    },
    { name: "viewer-only delivery", input: { ...sealed, plan: secureSend } },
  ])("rejects sealed $name", ({ input }) => {
    expect(checkDocumentGrants(input)).toEqual({
      success: false,
      code: "incompatible_sealed_grants",
    });
  });

  it.each([standard, sealed, { ...standard, plan: secureSend }])(
    "rejects a privileged source in a $mode $plan.purpose review",
    (input) => {
      expect(
        checkDocumentGrants({
          ...input,
          reviewedDocuments: [
            reviewedDocuments[0],
            { ...reviewedDocuments[1], privileged: true },
          ],
        }),
      ).toEqual({ success: false, code: "privileged_source" });
    },
  );

  it.each([
    { recipientId: id(90) },
    { documentId: id(91) },
    { documentVersionId: id(92) },
    { documentVersionId: versionB },
  ])("rejects an unknown or stale grant reference", (override) => {
    expect(
      checkDocumentGrants({
        ...standard,
        grants: [...standard.grants, { ...grantA, ...override }],
      }),
    ).toEqual({ success: false, code: "invalid_grant_reference" });
  });

  it("requires exactly one reviewed version for each planned document", () => {
    const cases = [
      [reviewedDocuments[0]],
      [reviewedDocuments[0], reviewedDocuments[0]],
      [...reviewedDocuments, { ...reviewedDocuments[0], documentId: id(91) }],
      [{ ...reviewedDocuments[0], documentId: id(91) }, reviewedDocuments[1]],
    ];
    for (const documents of cases) {
      expect(
        checkDocumentGrants({ ...standard, reviewedDocuments: documents }),
      ).toEqual({ success: false, code: "invalid_document_reference" });
    }
  });

  it("rejects a duplicate grant with different casing or rights", () => {
    const duplicate = {
      ...grantA,
      recipientId: grantA.recipientId.toUpperCase(),
      documentId: grantA.documentId.toUpperCase(),
      documentVersionId: grantA.documentVersionId.toUpperCase(),
      access: "preview-only",
    };
    expect(
      checkDocumentGrants({
        ...standard,
        grants: [grantA, grantB, duplicate],
      }),
    ).toEqual({ success: false, code: "duplicate_grant" });
  });

  it("canonicalizes IDs and returns detached review data", () => {
    const input = structuredClone(sealed);
    input.plan.documents[0].id = documentA.id.toUpperCase();
    input.plan.recipients[0].id = signerA.id.toUpperCase();
    input.reviewedDocuments[0].documentVersionId = versionA.toUpperCase();
    input.grants[1].documentId = documentB.id.toUpperCase();
    input.grants[0].recipientId = signerA.id.toUpperCase();
    input.grants[2].documentVersionId = versionA.toUpperCase();

    const original = structuredClone(input);
    const result = checkDocumentGrants(input);
    expect(result).toEqual({ success: true, review: sealed });
    if (result.success) {
      result.review.plan.documents[0].pageCount = 2;
      result.review.reviewedDocuments[0].privileged = true;
      result.review.grants[0].access = "preview-only";
    }
    expect(input).toEqual(original);
    expect(checkDocumentGrants(input)).toEqual({
      success: true,
      review: sealed,
    });
  });

  it("checks overlapping placements before granting access to a review", () => {
    const overlapping = { ...plan.fields[1], documentId: documentA.id };
    const input = {
      ...sealed,
      plan: { ...plan, fields: [plan.fields[0], overlapping] },
    };
    expect(checkDocumentGrants(input)).toEqual({
      success: false,
      code: "overlapping_fields",
    });
  });

  it("returns fixed failures without submitted data", () => {
    const privateValue = "synthetic-private-value";
    const cases = [
      undefined,
      [],
      null,
      { ...standard, mode: privateValue },
      { ...standard, extra: privateValue },
      { ...standard, plan: { ...plan, extra: privateValue } },
      {
        ...standard,
        reviewedDocuments: [{ ...reviewedDocuments[0], extra: privateValue }],
      },
      { ...standard, grants: [{ ...grantA, extra: privateValue }] },
      { ...standard, grants: [{ ...grantA, access: "download-only" }] },
      { ...standard, grants: [{ ...grantA, access: privateValue }] },
      { ...standard, grants: [] },
      { ...standard, grants: new Array<unknown>(1) },
    ];
    for (const input of cases) {
      expect(checkDocumentGrants(input)).toEqual({
        success: false,
        code: "invalid_shape",
      });
    }
  });

  it("rejects accessor inputs without invoking them", () => {
    let reads = 0;
    const grant = {
      ...grantA,
      get recipientId() {
        reads++;
        return signerA.id;
      },
    };
    expect(checkDocumentGrants({ ...standard, grants: [grant] })).toEqual({
      success: false,
      code: "invalid_shape",
    });
    expect(reads).toBe(0);
  });

  it("accepts the maximum matrix and rejects larger arrays", () => {
    const documents = Array.from(
      { length: envelopePlanLimits.documents },
      (_, index) => ({ id: id(100 + index), pageCount: 1 }),
    );
    const recipients = Array.from(
      { length: envelopePlanLimits.recipients },
      (_, index) => ({ id: id(200 + index), role: "viewer" as const }),
    );
    const reviewedDocuments = documents.map(({ id: documentId }, index) => ({
      documentId,
      documentVersionId: id(300 + index),
      privileged: false,
    }));
    const grants = recipients.flatMap(({ id: recipientId }) =>
      reviewedDocuments.map(({ documentId, documentVersionId }) => ({
        recipientId,
        documentId,
        documentVersionId,
        access: "preview-only",
      })),
    );
    const review = {
      ...standard,
      plan: { ...secureSend, documents, recipients },
      reviewedDocuments,
      grants,
    };
    expect(checkDocumentGrants(review)).toEqual({ success: true, review });
    expect(
      checkDocumentGrants({ ...review, grants: [...grants, grantA] }),
    ).toEqual({ success: false, code: "invalid_shape" });
  });
});
