// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import {
  envelopePlanLimits,
  parseEnvelopePlan,
  type EnvelopePlan,
} from "./envelope-plan.ts";

function fixtureId(index: number): string {
  return `8a000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;
}

const firstDocument = { id: fixtureId(1), pageCount: 1 };
const secondDocument = { id: fixtureId(2), pageCount: 3 };
const firstSigner = { id: fixtureId(3), role: "signer" } as const;
const secondSigner = { id: fixtureId(4), role: "signer" } as const;
const rect = { x: 1_000, y: 2_000, width: 1_500, height: 500 };
const firstSignature = {
  id: fixtureId(5),
  kind: "signature",
  recipientId: firstSigner.id,
  documentId: firstDocument.id,
  page: 1,
  rect,
} as const;
const orderedPlan: EnvelopePlan = {
  purpose: "signing",
  documents: [firstDocument, secondDocument],
  recipients: [firstSigner, secondSigner],
  routing: { kind: "serial", recipientIds: [secondSigner.id, firstSigner.id] },
  fields: [
    firstSignature,
    {
      ...firstSignature,
      id: fixtureId(6),
      recipientId: secondSigner.id,
      documentId: secondDocument.id,
      page: 3,
    },
    { ...firstSignature, id: fixtureId(7), kind: "initials" },
    { ...firstSignature, id: fixtureId(8), kind: "date" },
    { ...firstSignature, id: fixtureId(9), kind: "text" },
    { ...firstSignature, id: fixtureId(10), kind: "checkbox" },
  ],
};
const secureSend: EnvelopePlan = {
  purpose: "secure-send",
  documents: [firstDocument, secondDocument],
  recipients: [
    { id: firstSigner.id, role: "viewer" },
    { id: secondSigner.id, role: "viewer" },
  ],
  routing: { kind: "parallel" },
  fields: [],
};

function withFirstField(field: unknown): unknown {
  return { ...orderedPlan, fields: [field, ...orderedPlan.fields.slice(1)] };
}

describe("parseEnvelopePlan", () => {
  it("accepts both routes across PDFs and all five field kinds", () => {
    expect(parseEnvelopePlan(orderedPlan)).toEqual({
      success: true,
      plan: orderedPlan,
    });
    const parallelPlan = { ...orderedPlan, routing: { kind: "parallel" } };
    expect(parseEnvelopePlan(parallelPlan)).toEqual({
      success: true,
      plan: parallelPlan,
    });
  });

  it("accepts a secure send with viewer-only recipients and no fields", () => {
    expect(parseEnvelopePlan(secureSend)).toEqual({
      success: true,
      plan: secureSend,
    });
  });

  it("canonicalizes ID casing and returns detached draft data", () => {
    const input = {
      ...orderedPlan,
      recipients: [
        { ...firstSigner, id: firstSigner.id.toUpperCase() },
        secondSigner,
      ],
    };
    const original = structuredClone(input);
    const result = parseEnvelopePlan(input);
    expect(result).toEqual({ success: true, plan: orderedPlan });
    if (result.success) {
      result.plan.fields[0].rect.x = 0;
      result.plan.documents[0].pageCount = 2;
    }
    expect(input).toEqual(original);
  });

  it("accepts a full-page rectangle and a field touching the far edges", () => {
    for (const rect of [
      { x: 0, y: 0, width: 10_000, height: 10_000 },
      { x: 9_999, y: 9_999, width: 1, height: 1 },
    ]) {
      expect(
        parseEnvelopePlan(withFirstField({ ...firstSignature, rect })).success,
      ).toBe(true);
    }
  });

  it.each([
    ["x", -1],
    ["y", 0.5],
    ["width", 0],
    ["height", -1],
    ["height", 10_001],
    ["x", Number.MAX_SAFE_INTEGER + 1],
    ["y", Infinity],
    ["width", NaN],
    ["width", "1"],
  ])("rejects malformed rectangle member %s with value %s", (key, value) => {
    expect(
      parseEnvelopePlan(
        withFirstField({ ...firstSignature, rect: { ...rect, [key]: value } }),
      ),
    ).toEqual({ success: false, code: "invalid_shape" });
  });

  it.each([
    { x: 9_999, y: 0, width: 2, height: 1 },
    { x: 0, y: 10_000, width: 1, height: 1 },
  ])("rejects rectangles extending past a page edge", (rect) => {
    expect(
      parseEnvelopePlan(withFirstField({ ...firstSignature, rect })),
    ).toEqual({ success: false, code: "invalid_rectangle" });
  });

  it.each([
    { ...firstSignature, page: 2 },
    { ...firstSignature, documentId: fixtureId(80) },
    { ...firstSignature, recipientId: fixtureId(81) },
  ])("rejects invalid field references", (field) => {
    expect(parseEnvelopePlan(withFirstField(field))).toEqual({
      success: false,
      code: "invalid_assignment",
    });
  });

  it.each([0, 1.5, -1, 10_001, "1"])(
    "rejects malformed page counts and field page numbers (%s)",
    (page) => {
      expect(
        parseEnvelopePlan({
          ...orderedPlan,
          documents: [{ ...firstDocument, pageCount: page }, secondDocument],
        }),
      ).toEqual({ success: false, code: "invalid_shape" });
      expect(
        parseEnvelopePlan(withFirstField({ ...firstSignature, page })),
      ).toEqual({ success: false, code: "invalid_shape" });
    },
  );

  it.each([
    { documents: [firstDocument, firstDocument] },
    {
      recipients: [
        firstSigner,
        { ...firstSigner, id: firstSigner.id.toUpperCase() },
      ],
    },
    {
      fields: [firstSignature, { ...firstSignature, rect: { ...rect, x: 5 } }],
    },
    { fields: [firstSignature, { ...firstSignature, id: fixtureId(30) }] },
  ])("rejects duplicate IDs and duplicate placements", (overrides) => {
    expect(parseEnvelopePlan({ ...orderedPlan, ...overrides })).toEqual({
      success: false,
      code: "duplicate",
    });
  });

  it.each([
    { order: [firstSigner.id] },
    { order: [firstSigner.id, firstSigner.id.toUpperCase()] },
    { order: [firstSigner.id, fixtureId(22)] },
    { order: [firstSigner.id, secondSigner.id, fixtureId(22)] },
  ])("rejects an incomplete or ambiguous serial order", ({ order }) => {
    expect(
      parseEnvelopePlan({
        ...orderedPlan,
        routing: { kind: "serial", recipientIds: order },
      }),
    ).toEqual({ success: false, code: "invalid_routing" });
  });

  it("requires an actual signature field for every signer", () => {
    const fields = orderedPlan.fields.map((field) =>
      field.recipientId === secondSigner.id
        ? { ...field, kind: "initials" }
        : field,
    );
    expect(parseEnvelopePlan({ ...orderedPlan, fields })).toEqual({
      success: false,
      code: "missing_signature",
    });
  });

  it.each([
    { ...orderedPlan, recipients: secureSend.recipients },
    { ...secureSend, recipients: [firstSigner] },
    { ...secureSend, fields: [firstSignature] },
    { ...secureSend, fields: [{ ...firstSignature, kind: "text" }] },
    { ...secureSend, routing: orderedPlan.routing },
  ])("rejects inconsistent purpose, recipient roles or routing", (plan) => {
    expect(parseEnvelopePlan(plan)).toEqual({
      success: false,
      code: "invalid_routing",
    });
  });

  it("rejects malformed shapes and reports only a fixed failure code", () => {
    for (const input of [
      null,
      [],
      {},
      { ...orderedPlan, documents: [] },
      { ...orderedPlan, recipients: [] },
      { ...orderedPlan, approved: true },
      {
        ...orderedPlan,
        routing: { kind: "parallel", recipientIds: [firstSigner.id] },
      },
      {
        ...orderedPlan,
        recipients: [
          { ...firstSigner, "private-fixture-key": "private-fixture-value" },
        ],
      },
      withFirstField({ ...firstSignature, value: "private-fixture-value" }),
      withFirstField({ ...firstSignature, kind: "image" }),
      withFirstField({ ...firstSignature, rect: null }),
      withFirstField({ ...firstSignature, rect: { ...rect, rotation: 90 } }),
      withFirstField({ ...firstSignature, id: `${firstSignature.id}\n` }),
    ]) {
      expect(parseEnvelopePlan(input)).toEqual({
        success: false,
        code: "invalid_shape",
      });
    }
  });

  it("rejects accessors, sparse arrays and keys outside the JSON shape", () => {
    let getterCalls = 0;
    const withGetter = {
      ...orderedPlan,
      get purpose() {
        getterCalls += 1;
        throw new Error("Private fixture");
      },
    };
    const sparseFields = new Array(1);
    const protoField = { ...firstSignature, ["__proto__"]: {} };
    for (const input of [
      withGetter,
      { ...orderedPlan, fields: sparseFields },
      withFirstField(protoField),
      withFirstField({
        ...firstSignature,
        [Symbol("private-fixture-key")]: true,
      }),
      withFirstField(
        Object.defineProperty({ ...firstSignature }, "hidden", { value: true }),
      ),
    ]) {
      expect(parseEnvelopePlan(input)).toEqual({
        success: false,
        code: "invalid_shape",
      });
    }
    expect(getterCalls).toBe(0);
  });

  it("enforces collection limits while accepting their exact maxima", () => {
    const documents = Array.from(
      { length: envelopePlanLimits.documents },
      (_, index) => ({
        id: fixtureId(index + 100),
        pageCount: envelopePlanLimits.pagesPerDocument,
      }),
    );
    const recipients = Array.from(
      { length: envelopePlanLimits.recipients },
      (_, index) => ({
        id: fixtureId(index + 200),
        role: "signer",
      }),
    );
    const recipientIds = recipients.map(({ id }) => id);
    const fields = Array.from(
      { length: envelopePlanLimits.fields },
      (_, index) => ({
        id: fixtureId(index + 300),
        kind: index < recipients.length ? "signature" : "checkbox",
        recipientId: recipientIds[index % recipients.length],
        documentId: documents[0].id,
        page: envelopePlanLimits.pagesPerDocument,
        rect: { x: index, y: 0, width: 1, height: 1 },
      }),
    );
    const plan = {
      ...orderedPlan,
      documents,
      recipients,
      routing: { kind: "serial", recipientIds },
      fields,
    };
    expect(parseEnvelopePlan(plan).success).toBe(true);
    for (const overrides of [
      { documents: [...documents, firstDocument] },
      { recipients: [...recipients, firstSigner] },
      {
        routing: {
          kind: "serial",
          recipientIds: [...recipientIds, firstSigner.id],
        },
      },
      { fields: [...fields, firstSignature] },
    ]) {
      expect(parseEnvelopePlan({ ...plan, ...overrides })).toEqual({
        success: false,
        code: "invalid_shape",
      });
    }
  });
});
