// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it, vi } from "vitest";
import { envelopePlanLimits, type EnvelopePlan } from "./envelope-plan.ts";
import { validateFieldSubmission } from "./field-submissions.ts";

type Field = EnvelopePlan["fields"][number];

function fixtureId(index: number): string {
  return "a4170000-0000-4000-8000-" + index.toString(16).padStart(12, "0");
}

const reviewIds = {
  companyId: fixtureId(1),
  envelopeId: fixtureId(2),
  reviewRevisionId: fixtureId(3),
};
const firstSigner = { id: fixtureId(4), role: "signer" } as const;
const secondSigner = { id: fixtureId(5), role: "signer" } as const;
const firstDocument = { id: fixtureId(6), pageCount: 2 };
const secondDocument = { id: fixtureId(7), pageCount: 1 };
const firstAssignment = { ...reviewIds, recipientId: firstSigner.id };
const secondAssignment = { ...reviewIds, recipientId: secondSigner.id };

const firstEntries = [
  { fieldId: fixtureId(10), kind: "signature", value: " Synthetic Name " },
  { fieldId: fixtureId(11), kind: "initials", value: "SN" },
  { fieldId: fixtureId(12), kind: "date", value: "2000-02-29" },
  { fieldId: fixtureId(13), kind: "text", value: " <mark>cafe\u0301</mark> " },
  { fieldId: fixtureId(14), kind: "checkbox", value: false },
];
const secondEntry = {
  fieldId: fixtureId(15),
  kind: "signature",
  value: "Another Fixture",
};
const plan: EnvelopePlan = {
  purpose: "signing",
  documents: [firstDocument, secondDocument],
  recipients: [firstSigner, secondSigner],
  routing: { kind: "parallel" },
  fields: (
    ["signature", "initials", "date", "text", "checkbox", "signature"] as const
  ).map((kind, index) => ({
    id: fixtureId(10 + index),
    kind,
    recipientId: index < 5 ? firstSigner.id : secondSigner.id,
    documentId: index < 3 ? firstDocument.id : secondDocument.id,
    page: index === 2 ? 2 : 1,
    rect: { x: index * 100, y: 100, width: 100, height: 100 },
  })),
};
const reviewed = { ...reviewIds, plan };

function submit(entries: unknown[] = firstEntries) {
  return { ...firstAssignment, entries };
}

function withValue(index: number, value: unknown) {
  return firstEntries.map((entry, position) =>
    position === index ? { ...entry, value } : entry,
  );
}

const invalidSubmission = { success: false, code: "invalid_submission" };

describe("validateFieldSubmission", () => {
  it.each(["parallel", "serial"] as const)(
    "binds all five kinds across documents in %s routing",
    (kind) => {
      const routing: EnvelopePlan["routing"] =
        kind === "parallel"
          ? { kind }
          : { kind, recipientIds: [secondSigner.id, firstSigner.id] };
      const review = { ...reviewed, plan: { ...plan, routing } };
      const input = submit(
        firstEntries
          .map((entry) => ({ ...entry, fieldId: entry.fieldId.toUpperCase() }))
          .reverse(),
      );
      const before = structuredClone({ review, input });
      expect(validateFieldSubmission(review, firstAssignment, input)).toEqual({
        success: true,
        draft: { ...firstAssignment, entries: firstEntries },
      });
      expect(
        validateFieldSubmission(review, secondAssignment, {
          ...secondAssignment,
          entries: [secondEntry],
        }),
      ).toEqual({
        success: true,
        draft: { ...secondAssignment, entries: [secondEntry] },
      });
      expect({ review, input }).toEqual(before);
    },
  );

  it("returns a detached and immutable snapshot", () => {
    const review = structuredClone(reviewed);
    const assignment = { ...firstAssignment };
    const entries = structuredClone(firstEntries);
    const input = submit(entries);
    const result = validateFieldSubmission(review, assignment, input);
    expect(result.success).toBe(true);
    if (result.success) {
      entries[0].value = "Edited fixture";
      assignment.recipientId = secondSigner.id;
      review.plan.fields.reverse();
      expect(result.draft).toEqual({
        ...firstAssignment,
        entries: firstEntries,
      });
      expect(Object.isFrozen(result.draft)).toBe(true);
      expect(Object.isFrozen(result.draft.entries)).toBe(true);
      expect(result.draft.entries.every(Object.isFrozen)).toBe(true);
    }
  });

  it.each(["companyId", "envelopeId", "reviewRevisionId"] as const)(
    "requires the reviewed and assigned %s to match independently",
    (key) => {
      const changedAssignment = { ...firstAssignment, [key]: fixtureId(90) };
      expect(
        validateFieldSubmission(reviewed, changedAssignment, {
          ...changedAssignment,
          entries: firstEntries,
        }),
      ).toEqual({ success: false, code: "invalid_assignment" });

      const currentReview = { ...reviewed, [key]: fixtureId(90) };
      expect(
        validateFieldSubmission(currentReview, changedAssignment, submit()),
      ).toEqual({ success: false, code: "scope_mismatch" });
    },
  );

  it("denies an unknown signer and another signer's claimed scope", () => {
    const unknown = { ...firstAssignment, recipientId: fixtureId(91) };
    expect(validateFieldSubmission(reviewed, unknown, submit())).toEqual({
      success: false,
      code: "invalid_assignment",
    });
    expect(
      validateFieldSubmission(reviewed, secondAssignment, submit()),
    ).toEqual({ success: false, code: "scope_mismatch" });
  });

  it("rejects stale entries against a newly reviewed assignment", () => {
    const nextIds = { ...reviewIds, reviewRevisionId: fixtureId(92) };
    const nextReview = {
      ...nextIds,
      plan: {
        ...plan,
        fields: plan.fields.map((field, index) =>
          index === 4 ? { ...field, recipientId: secondSigner.id } : field,
        ),
      },
    };
    const assignment = { ...firstAssignment, ...nextIds };
    expect(
      validateFieldSubmission(nextReview, assignment, {
        ...submit(),
        ...nextIds,
      }),
    ).toEqual({ success: false, code: "invalid_field" });
    expect(
      validateFieldSubmission(nextReview, assignment, {
        ...submit(firstEntries.slice(0, -1)),
        ...nextIds,
      }).success,
    ).toBe(true);
  });

  it.each([
    { entries: firstEntries.slice(1), code: "missing_field" },
    { entries: [...firstEntries, secondEntry], code: "invalid_field" },
    {
      entries: [...firstEntries, { ...secondEntry, fieldId: fixtureId(93) }],
      code: "invalid_field",
    },
    {
      entries: [
        ...firstEntries,
        { ...firstEntries[0], fieldId: firstEntries[0].fieldId.toUpperCase() },
      ],
      code: "duplicate_field",
    },
    {
      entries: [{ ...firstEntries[0], kind: "text" }, ...firstEntries.slice(1)],
      code: "invalid_field",
    },
  ])("rejects $code with a fixed failure", ({ entries, code }) => {
    expect(
      validateFieldSubmission(reviewed, firstAssignment, submit(entries)),
    ).toEqual({ success: false, code });
  });

  it("denies viewer-only secure send even with valid-looking entries", () => {
    const secureSend: EnvelopePlan = {
      ...plan,
      purpose: "secure-send",
      recipients: [{ id: firstSigner.id, role: "viewer" }],
      fields: [],
    };
    for (const entries of [[], firstEntries]) {
      expect(
        validateFieldSubmission(
          { ...reviewed, plan: secureSend },
          firstAssignment,
          submit(entries),
        ),
      ).toEqual({ success: false, code: "signing_required" });
    }
  });

  it("checks the full reviewed placement including other signers", () => {
    const overlapping = {
      ...plan,
      fields: [
        ...plan.fields,
        {
          ...plan.fields[4],
          id: fixtureId(94),
          rect: { ...plan.fields[5].rect },
        },
      ],
    };
    expect(
      validateFieldSubmission(
        { ...reviewed, plan: overlapping },
        firstAssignment,
        submit(),
      ),
    ).toEqual({ success: false, code: "invalid_review" });
  });

  it.each([
    { index: 0, value: { typed: "Synthetic Name" } },
    { index: 1, value: 7 },
    { index: 2, value: 20_000_229 },
    { index: 3, value: ["Synthetic text"] },
    { index: 4, value: "false" },
    { index: 4, value: 0 },
    { index: 4, value: null },
  ])("rejects a wrong value type at index $index", ({ index, value }) => {
    expect(
      validateFieldSubmission(
        reviewed,
        firstAssignment,
        submit(withValue(index, value)),
      ),
    ).toEqual(invalidSubmission);
  });

  it.each([
    "1900-02-29",
    "2026-02-29",
    "2026-04-31",
    "2026-00-01",
    "2026-12-00",
    "0000-01-01",
    "10000-01-01",
    "2026-2-03",
    "2026-02-03\n",
    "2026-02-03T00:00:00Z",
  ])("rejects invalid civil date %j", (value) => {
    expect(
      validateFieldSubmission(
        reviewed,
        firstAssignment,
        submit(withValue(2, value)),
      ),
    ).toEqual(invalidSubmission);
  });

  it.each(["0001-01-01", "9999-12-31", "2024-02-29"])(
    "preserves exact civil date %j and an explicit checked value",
    (value) => {
      const entries = withValue(2, value);
      entries[4] = { ...entries[4], value: true };
      expect(
        validateFieldSubmission(reviewed, firstAssignment, submit(entries)),
      ).toEqual({
        success: true,
        draft: { ...firstAssignment, entries },
      });
    },
  );

  it.each([
    "",
    "  \u00a0 ",
    "A\nB",
    "A\tB",
    "A\u0000B",
    "A\u0085B",
    "A\u2028B",
    "A\u2029B",
    "A\u202eB",
    "A\u200bB",
    "A\u034fB",
    "A\ud800B",
  ])("rejects blank, unsupported or malformed text %j", (value) => {
    for (const index of [0, 1, 3]) {
      expect(
        validateFieldSubmission(
          reviewed,
          firstAssignment,
          submit(withValue(index, value)),
        ),
      ).toEqual(invalidSubmission);
    }
  });

  it.each([
    { index: 0, cap: 128 },
    { index: 1, cap: 16 },
    { index: 3, cap: 1_024 },
  ])("enforces the $cap UTF-16 code-unit limit", ({ index, cap }) => {
    const value = "𐐀".repeat(cap / 2);
    const entries = withValue(index, value);
    expect(
      validateFieldSubmission(reviewed, firstAssignment, submit(entries)),
    ).toEqual({
      success: true,
      draft: { ...firstAssignment, entries },
    });
    expect(
      validateFieldSubmission(
        reviewed,
        firstAssignment,
        submit(withValue(index, value + "A")),
      ),
    ).toEqual(invalidSubmission);
  });

  it("rejects extra metadata, missing properties and ambiguous objects", () => {
    const { fieldId, kind } = firstEntries[0];
    const noValue = { fieldId, kind };
    const unknownEntry = { ...firstEntries[0], documentId: firstDocument.id };
    const prototypeKey = { ...firstEntries[0], ["__proto__"]: {} };
    const inheritedEntry: unknown = Object.create(firstEntries[0]);
    const getValue = vi.fn(() => firstEntries[0].value);
    const getterEntry = Object.defineProperty({ ...firstEntries[0] }, "value", {
      get: getValue,
    });
    const extraArrayKey = Object.assign([...firstEntries], { extra: true });
    const sparseEntries = [...firstEntries];
    Reflect.deleteProperty(sparseEntries, "0");

    for (const input of [
      { ...submit(), consent: true },
      { ...submit(), signingInstant: "2026-01-01T00:00:00.000Z" },
      { ...submit(), plan },
      { ...firstAssignment },
      submit([]),
      submit(extraArrayKey),
      submit(sparseEntries),
      ...[noValue, unknownEntry, prototypeKey, inheritedEntry, getterEntry].map(
        (entry) => submit([entry, ...firstEntries.slice(1)]),
      ),
    ]) {
      expect(validateFieldSubmission(reviewed, firstAssignment, input)).toEqual(
        invalidSubmission,
      );
    }
    expect(getValue).not.toHaveBeenCalled();
  });

  it("bounds the field array before reading entries", () => {
    const fields = Array.from(
      { length: envelopePlanLimits.fields },
      (_, index): Field => ({
        ...plan.fields[0],
        id: fixtureId(1_000 + index),
        kind: index === 0 ? "signature" : "checkbox",
        rect: { x: index, y: 0, width: 1, height: 1 },
      }),
    );
    const review = {
      ...reviewed,
      plan: { ...plan, recipients: [firstSigner], fields },
    };
    const entries = fields.map(({ id, kind }) => ({
      fieldId: id,
      kind,
      value: kind === "signature" ? "Synthetic Name" : false,
    }));
    expect(
      validateFieldSubmission(review, firstAssignment, submit(entries)),
    ).toEqual({ success: true, draft: { ...firstAssignment, entries } });

    const oversized = [...entries, entries[0]];
    const readFirst = vi.fn(() => entries[0]);
    Object.defineProperty(oversized, "0", { get: readFirst });
    expect(
      validateFieldSubmission(review, firstAssignment, submit(oversized)),
    ).toEqual(invalidSubmission);
    expect(readFirst).not.toHaveBeenCalled();
  });
});
