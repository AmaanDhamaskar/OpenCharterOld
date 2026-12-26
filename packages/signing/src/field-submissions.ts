// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { envelopePlanLimits } from "./envelope-plan.ts";
import { checkFieldPlacements } from "./placement-checks.ts";

const id = z.string().length(36).pipe(z.guid().toLowerCase());
const reviewIds = { companyId: id, envelopeId: id, reviewRevisionId: id };
const reviewSchema = z.strictObject({ ...reviewIds, plan: z.unknown() });
const assignmentSchema = z.strictObject({ ...reviewIds, recipientId: id });

const unsupportedText =
  /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;

function markText(maxLength: number) {
  return z.string().refine((value) => {
    return (
      value.length <= maxLength &&
      !unsupportedText.test(value) &&
      value.trim().length > 0
    );
  });
}

const civilDate = z
  .string()
  .length(10)
  .pipe(z.iso.date())
  .refine((value) => !value.startsWith("0000"));

const entrySchema = z.discriminatedUnion("kind", [
  z.strictObject({
    fieldId: id,
    kind: z.literal("signature"),
    value: markText(128),
  }),
  z.strictObject({
    fieldId: id,
    kind: z.literal("initials"),
    value: markText(16),
  }),
  z.strictObject({ fieldId: id, kind: z.literal("date"), value: civilDate }),
  z.strictObject({
    fieldId: id,
    kind: z.literal("text"),
    value: markText(1_024),
  }),
  z.strictObject({
    fieldId: id,
    kind: z.literal("checkbox"),
    value: z.boolean(),
  }),
]);
const submissionSchema = assignmentSchema.extend({
  entries: z.array(entrySchema).min(1).max(envelopePlanLimits.fields),
});
const submissionKeys = submissionSchema.keyof().options;

type ReviewedPlan = z.input<typeof reviewSchema>;
type SignerAssignment = z.input<typeof assignmentSchema>;
type FieldEntry = Readonly<z.output<typeof entrySchema>>;
type SubmissionDraft = Readonly<
  SignerAssignment & { entries: readonly FieldEntry[] }
>;
type SubmissionResult =
  | { success: true; draft: SubmissionDraft }
  | {
      success: false;
      code:
        | "invalid_review"
        | "invalid_assignment"
        | "signing_required"
        | "invalid_submission"
        | "scope_mismatch"
        | "invalid_field"
        | "duplicate_field"
        | "missing_field";
    };

function readOwnData(input: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(input, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
    throw new Error("Invalid field submission data.");
  }
  return descriptor.value;
}

function snapshotRecord(input: unknown, keys: readonly string[]) {
  if (input === null || typeof input !== "object") {
    throw new Error("Invalid field submission record.");
  }
  const prototype: unknown = Object.getPrototypeOf(input);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    Reflect.ownKeys(input).length !== keys.length
  ) {
    throw new Error("Invalid field submission record.");
  }
  return Object.fromEntries(keys.map((key) => [key, readOwnData(input, key)]));
}

function readSubmission(input: unknown) {
  try {
    const { entries, ...scope } = snapshotRecord(input, submissionKeys);
    if (
      !Array.isArray(entries) ||
      Object.getPrototypeOf(entries) !== Array.prototype
    ) {
      return undefined;
    }

    // Bound the array before walking it. Copy only own data properties.
    const lengthDescriptor = Object.getOwnPropertyDescriptor(entries, "length");
    const length: unknown = lengthDescriptor?.value;
    if (
      typeof length !== "number" ||
      !Number.isInteger(length) ||
      length < 1 ||
      length > envelopePlanLimits.fields ||
      Reflect.ownKeys(entries).length !== length + 1
    ) {
      return undefined;
    }
    const rows = Array.from({ length }, (_, index) =>
      snapshotRecord(readOwnData(entries, String(index)), [
        "fieldId",
        "kind",
        "value",
      ]),
    );
    const result = submissionSchema.safeParse({ ...scope, entries: rows });
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}

function sameReview(
  first: Pick<SignerAssignment, keyof typeof reviewIds>,
  second: Pick<SignerAssignment, keyof typeof reviewIds>,
): boolean {
  return (
    first.companyId === second.companyId &&
    first.envelopeId === second.envelopeId &&
    first.reviewRevisionId === second.reviewRevisionId
  );
}

/** Validate one draft against a trusted immutable review and signer assignment. */
export function validateFieldSubmission(
  reviewed: ReviewedPlan,
  assigned: SignerAssignment,
  input: unknown,
): SubmissionResult {
  const review = reviewSchema.safeParse(reviewed);
  if (!review.success) {
    return { success: false, code: "invalid_review" };
  }
  const checked = checkFieldPlacements(review.data.plan);
  if (!checked.success) {
    return { success: false, code: "invalid_review" };
  }
  const { plan } = checked;
  if (plan.purpose !== "signing") {
    return { success: false, code: "signing_required" };
  }

  const assignment = assignmentSchema.safeParse(assigned);
  if (
    !assignment.success ||
    !sameReview(review.data, assignment.data) ||
    !plan.recipients.some(
      ({ id, role }) => id === assignment.data.recipientId && role === "signer",
    )
  ) {
    return { success: false, code: "invalid_assignment" };
  }

  const submission = readSubmission(input);
  if (!submission) {
    return { success: false, code: "invalid_submission" };
  }
  if (
    !sameReview(assignment.data, submission) ||
    assignment.data.recipientId !== submission.recipientId
  ) {
    return { success: false, code: "scope_mismatch" };
  }

  const assignedKinds = new Map(
    plan.fields
      .filter(({ recipientId }) => recipientId === assignment.data.recipientId)
      .map(({ id, kind }) => [id, kind]),
  );
  const byField = new Map<string, FieldEntry>();
  for (const entry of submission.entries) {
    if (assignedKinds.get(entry.fieldId) !== entry.kind) {
      return { success: false, code: "invalid_field" };
    }
    if (byField.has(entry.fieldId)) {
      return { success: false, code: "duplicate_field" };
    }
    byField.set(entry.fieldId, Object.freeze(entry));
  }

  const entries: FieldEntry[] = [];
  for (const fieldId of assignedKinds.keys()) {
    const entry = byField.get(fieldId);
    if (!entry) {
      return { success: false, code: "missing_field" };
    }
    entries.push(entry);
  }

  return {
    success: true,
    draft: Object.freeze({
      ...assignment.data,
      entries: Object.freeze(entries),
    }),
  };
}
