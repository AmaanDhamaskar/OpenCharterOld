// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from "vitest";
import {
  envelopePlanLimits,
  parseEnvelopePlan,
  type EnvelopePlan,
} from "./envelope-plan.ts";
import { checkFieldPlacements } from "./placement-checks.ts";

type Field = EnvelopePlan["fields"][number];

function fixtureId(index: number): string {
  return `a4000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;
}

const firstDocument = { id: fixtureId(1), pageCount: 2 };
const secondDocument = { id: fixtureId(2), pageCount: 1 };
const firstSigner = { id: fixtureId(3), role: "signer" } as const;
const secondSigner = { id: fixtureId(4), role: "signer" } as const;
const firstSignature: Field = {
  id: fixtureId(5),
  kind: "signature",
  recipientId: firstSigner.id,
  documentId: firstDocument.id,
  page: 1,
  rect: { x: 1_000, y: 2_000, width: 1_000, height: 1_000 },
};
const secondSignature: Field = {
  ...firstSignature,
  id: fixtureId(6),
  recipientId: secondSigner.id,
  rect: { ...firstSignature.rect, x: 3_000 },
};
const draft: EnvelopePlan = {
  purpose: "signing",
  documents: [firstDocument, secondDocument],
  recipients: [firstSigner, secondSigner],
  routing: { kind: "parallel" },
  fields: [firstSignature, secondSignature],
};
const overlap = { success: false, code: "overlapping_fields" };

function withSecondSignature(overrides: Partial<Field>): EnvelopePlan {
  return {
    ...draft,
    fields: [firstSignature, { ...secondSignature, ...overrides }],
  };
}

describe("checkFieldPlacements", () => {
  it.each(["parallel", "serial"] as const)(
    "rejects coincident signatures in %s routing",
    (kind) => {
      const recipientIds = [secondSigner.id, firstSigner.id];
      const plan: EnvelopePlan = {
        ...withSecondSignature({ rect: firstSignature.rect }),
        routing: kind === "parallel" ? { kind } : { kind, recipientIds },
      };
      expect(parseEnvelopePlan(plan).success).toBe(true);
      expect(checkFieldPlacements(plan)).toEqual(overlap);
    },
  );

  it.each(["initials", "date", "text", "checkbox"] as const)(
    "rejects a coincident %s field assigned to the same signer",
    (kind) => {
      const field = { ...firstSignature, id: fixtureId(7), kind };
      const plan = {
        ...draft,
        fields: [...draft.fields, field],
      };
      expect(parseEnvelopePlan(plan).success).toBe(true);
      expect(checkFieldPlacements(plan)).toEqual(overlap);
    },
  );

  it.each([
    {
      description: "containment",
      rect: { x: 1_200, y: 2_200, width: 200, height: 200 },
    },
    {
      description: "partial overlap",
      rect: { x: 1_999, y: 2_999, width: 2, height: 2 },
    },
  ])("rejects $description", ({ rect }) => {
    const plan = withSecondSignature({ rect });
    expect(checkFieldPlacements(plan)).toEqual(overlap);
  });

  it.each([
    { contact: "vertical edge", x: 2_000, y: 2_000 },
    { contact: "horizontal edge", x: 1_000, y: 3_000 },
    { contact: "corner", x: 2_000, y: 3_000 },
    { contact: "one-unit gap", x: 2_001, y: 2_000 },
    { contact: "separate vertical range", x: 1_000, y: 3_001 },
  ])("allows $contact", ({ x, y }) => {
    const rect = { ...secondSignature.rect, x, y };
    const plan = withSecondSignature({ rect });
    expect(checkFieldPlacements(plan)).toEqual({ success: true, plan });
  });

  it.each([
    { location: "another page", overrides: { page: 2 } },
    {
      location: "another document",
      overrides: { documentId: secondDocument.id },
    },
  ])("allows the same rectangle on $location", ({ overrides }) => {
    const plan = withSecondSignature({
      rect: firstSignature.rect,
      ...overrides,
    });
    expect(checkFieldPlacements(plan)).toEqual({ success: true, plan });
  });

  it("returns the same safe overlap failure after reordering arrays", () => {
    const plan = withSecondSignature({ rect: firstSignature.rect });
    const reordered = {
      ...plan,
      documents: [...plan.documents].reverse(),
      recipients: [...plan.recipients].reverse(),
      fields: [...plan.fields].reverse(),
    };
    expect(checkFieldPlacements(plan)).toEqual(overlap);
    expect(checkFieldPlacements(reordered)).toEqual(overlap);
  });

  it("accepts the draft after the sender moves an overlapping field", () => {
    const plan = withSecondSignature({
      documentId: firstDocument.id.toUpperCase(),
      rect: { ...firstSignature.rect },
    });
    const original = structuredClone(plan);
    expect(parseEnvelopePlan(plan).success).toBe(true);
    expect(checkFieldPlacements(plan)).toEqual(overlap);
    expect(plan).toEqual(original);

    const moved = {
      ...plan,
      fields: [
        plan.fields[0],
        { ...plan.fields[1], rect: { ...firstSignature.rect, x: 3_000 } },
      ],
    };
    const result = checkFieldPlacements(moved);
    expect(result).toEqual({ success: true, plan: draft });
    if (result.success) {
      result.plan.fields[1].rect.x = 0;
    }
    expect(moved.fields[1].rect.x).toBe(3_000);
    expect(moved.fields[1].documentId).toBe(firstDocument.id.toUpperCase());
  });

  it.each([
    { page: 3 },
    { documentId: fixtureId(90) },
    { recipientId: fixtureId(91) },
  ])("rejects invalid references before geometry", (overrides) => {
    const plan = withSecondSignature({
      rect: firstSignature.rect,
      ...overrides,
    });
    expect(checkFieldPlacements(plan)).toEqual({
      success: false,
      code: "invalid_assignment",
    });
  });

  it("keeps submitted field values out of shape failures", () => {
    const plan = {
      ...draft,
      fields: [
        firstSignature,
        { ...secondSignature, value: "private-fixture-value" },
      ],
    };
    expect(checkFieldPlacements(plan)).toEqual({
      success: false,
      code: "invalid_shape",
    });
  });

  it("accepts secure send with no fields", () => {
    const plan: EnvelopePlan = {
      ...draft,
      purpose: "secure-send",
      recipients: [{ id: firstSigner.id, role: "viewer" }],
      fields: [],
    };
    expect(checkFieldPlacements(plan)).toEqual({ success: true, plan });
  });

  it("checks the maximum-size draft with all fields on one page", () => {
    const max = envelopePlanLimits;
    const documents = Array.from({ length: max.documents }, (_, index) => ({
      id: fixtureId(100 + index),
      pageCount: max.pagesPerDocument,
    }));
    const recipients = Array.from({ length: max.recipients }, (_, index) => ({
      id: fixtureId(200 + index),
      role: "signer" as const,
    }));
    const fields = Array.from({ length: max.fields }, (_, index): Field => ({
      id: fixtureId(300 + index),
      kind: index < recipients.length ? "signature" : "checkbox",
      recipientId: recipients[index % recipients.length].id,
      documentId: documents[0].id,
      page: max.pagesPerDocument,
      rect: { x: index, y: 0, width: 1, height: 1 },
    }));
    const recipientIds = recipients.map(({ id }) => id);
    const plan: EnvelopePlan = {
      purpose: "signing",
      documents,
      recipients,
      routing: { kind: "serial", recipientIds },
      fields,
    };
    expect(checkFieldPlacements(plan)).toEqual({ success: true, plan });

    const colliding = {
      ...plan,
      fields: [
        ...fields.slice(0, -1),
        { ...fields[fields.length - 1], rect: fields[0].rect },
      ],
    };
    expect(parseEnvelopePlan(colliding).success).toBe(true);
    expect(checkFieldPlacements(colliding)).toEqual(overlap);
  });
});
