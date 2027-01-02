// SPDX-License-Identifier: AGPL-3.0-or-later

import { types } from "node:util";
import { z } from "zod";
import { fixedByteViewSchema } from "./byte-views.ts";
import { wrappedEnvelopeKeySchema } from "./envelope-keys.ts";
import { pdfProcessingLimits } from "./pdf/limits.ts";
import { sealedKeyParametersSchema } from "./sealed/payloads.ts";

export const reviewUuidSchema = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
export const reviewSequenceSchema = z.int().min(1).max(2_147_483_647);
const id = reviewUuidSchema;
const positiveInt = reviewSequenceSchema;
const mode = z.enum(["standard", "sealed"]);
const purpose = z.enum(["signing", "secure-send"]);
const keyVersion = z.int().positive();
const utc =
  /^(?!0000)(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(?:Z|\+00:00)$/u;
export const reviewInstantSchema = z
  .string()
  .max(32)
  .regex(utc)
  .pipe(z.iso.datetime({ offset: true }))
  .transform((value) =>
    value.replace(
      utc,
      (_, seconds: string, fraction: string | undefined) =>
        seconds + "." + (fraction ?? "").padEnd(6, "0") + "Z",
    ),
  );

const reviewIdentity = {
  companyId: id,
  envelopeId: id,
  reviewRevisionId: id,
  reviewRevisionNumber: positiveInt,
  mode,
};
const reviewScope = { ...reviewIdentity, purpose };
const approvalIdentity = {
  companyId: id,
  approvalId: id,
  subjectId: id,
  approvalRevisionId: id,
  approvalRevisionNumber: positiveInt,
};
export const reviewScopeSchema = z.strictObject(reviewScope);
export const reviewAuthoritySchema = z.strictObject({
  userId: id,
  membershipId: id,
  membershipUpdatedAt: reviewInstantSchema,
});
const authority = reviewAuthoritySchema;
const digest = fixedByteViewSchema.refine((view) => view.byteLength === 32);
const directors = {
  personId: id,
  appointmentId: id,
  appointmentUpdatedAt: reviewInstantSchema,
};
const contact = {
  personId: id,
  contactRecordId: id,
  contactRevisionId: id,
  evidenceVersionId: id,
};
const sourceIdentity = {
  companyId: id,
  approvalRevisionId: id,
  documentId: id,
  documentVersionId: id,
};

const maxProjectionVisits = 768;
export const frameOverhead = 33;
const frame = fixedByteViewSchema.refine(
  (view) =>
    view.byteLength > frameOverhead &&
    view.byteLength <=
      pdfProcessingLimits.standardBytesPerArtifact + frameOverhead,
);

const artifactSchema = z.strictObject({
  ...reviewScope,
  documentId: id,
  documentVersionId: id,
  documentSlot: z.int().min(1).max(pdfProcessingLimits.documents),
  artifactPurpose: z.enum(["input-pdf", "document", "normalized-pdf"]),
  resourceId: id,
  ciphertextVersionId: id,
  keyVersion: keyVersion.nullable(),
  sealedUploadId: id.nullable(),
  frame,
  frameSha256: digest,
});
const retentionPolicy = z.strictObject({
  companyId: id,
  purpose: z.literal("signing"),
  mode,
  version: positiveInt,
  retentionDays: positiveInt,
});
const termsSchema = z.strictObject({
  ...reviewScope,
  reviewer: authority,
  expiresAt: reviewInstantSchema,
  disclosureVersion: z.literal(1),
  accessLoggingVersion: z.literal(1),
  electronicConsentVersion: z.literal(1).nullable(),
  privateEvidenceRetentionVersion: positiveInt.nullable(),
  assembler: authority.nullable(),
  consentApprovalRevisionId: id.nullable(),
});

const linkedDirector = z.strictObject({
  ...contact,
  assignmentId: id,
  deliveryContactVersionId: id,
});
const requiredDirector = z.strictObject(directors);
export const historicalContactSchema = z.strictObject({
  companyId: id,
  ...contact,
  state: z.literal("active"),
});

export const governanceConsentLinkSchema = z.strictObject({
  kind: z.literal("governance-consent"),
  binding: z.strictObject({
    ...reviewScope,
    ...approvalIdentity,
    purpose: z.literal("signing"),
    reviewer: authority,
    directors: z.tuple([linkedDirector, linkedDirector]),
  }),
  approval: z.strictObject({
    ...approvalIdentity,
    state: z.literal("pending"),
    author: authority,
    contentCommitment: digest,
  }),
  requirements: z.strictObject({
    ...approvalIdentity,
    sourceMode: mode,
    sourceCount: z.int().min(1).max(pdfProcessingLimits.documents),
    requiredDirectors: z.tuple([requiredDirector, requiredDirector]),
  }),
  sources: z
    .array(
      z.discriminatedUnion("sourceMode", [
        z.strictObject({
          ...sourceIdentity,
          sourceMode: z.literal("standard"),
        }),
        z.strictObject({
          ...sourceIdentity,
          sourceMode: z.literal("sealed"),
          sealedUploadId: id,
          sealedArtifactVersionId: id,
          sealedContentBinding: digest,
        }),
      ]),
    )
    .min(1)
    .max(pdfProcessingLimits.documents),
  contacts: z.tuple([historicalContactSchema, historicalContactSchema]),
});

const inventoryEntry = z.strictObject({
  kind: z.enum([
    "governance-consent",
    "posted-equity-grant",
    "pending-equity-grant",
  ]),
  originId: id,
});
export const reviewProjectionSchema = z.strictObject({
  envelope: z.strictObject({
    companyId: id,
    envelopeId: id,
    purpose,
    mode,
    keyVersion: keyVersion.nullable(),
    wrappedEnvelopeKey: wrappedEnvelopeKeySchema
      .refine((value) => value.ciphertext.length === 32)
      .nullable(),
  }),
  review: z.strictObject({
    ...reviewIdentity,
    sealedKeyParameters: sealedKeyParametersSchema.nullable(),
  }),
  terms: termsSchema,
  retentionPolicy: retentionPolicy.nullable(),
  artifacts: z
    .array(artifactSchema)
    .min(2)
    .max(2 * pdfProcessingLimits.documents),
  linkInventory: reviewScopeSchema.extend({
    links: z.array(inventoryEntry).max(1),
  }),
});

export const projectionSchema = reviewProjectionSchema.extend({
  link: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("none") }),
    governanceConsentLinkSchema,
  ]),
});

export const storedReviewSchema = z.strictObject({
  ...reviewIdentity,
  reviewCommitment: digest,
});

export type ReviewProjection = z.output<typeof reviewProjectionSchema>;
export type Projection = z.output<typeof projectionSchema>;
export type Artifact = z.output<typeof artifactSchema>;
export type ReviewIdentity = Pick<
  Projection["review"],
  keyof typeof reviewIdentity
>;
export type ReviewScope = ReviewIdentity & {
  purpose: "signing" | "secure-send";
};
export type ApprovalIdentity = Pick<
  z.output<typeof governanceConsentLinkSchema>["approval"],
  keyof typeof approvalIdentity
>;

export function readData(value: object, key: string): unknown {
  const property = Object.getOwnPropertyDescriptor(value, key);
  if (!property?.enumerable || !Object.hasOwn(property, "value")) {
    throw new Error("Invalid review projection.");
  }
  return property.value;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || types.isProxy(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

// Capture own data before schema parsing. Native, non-shared frame spans
// stay private to this synchronous call and can be hashed without copying.
export function snapshot(
  value: unknown,
  depth = 0,
  budget: {
    remainingVisits: number;
    allowBooleans?: boolean;
    maxArrayLength?: number;
    maxRecordLength?: number;
    maxStringLength?: number;
    stringLimits?: ReadonlyMap<string, number>;
  } = { remainingVisits: maxProjectionVisits },
  propertyKey = "",
): unknown {
  // Charge repeated visits as well as distinct values to bound aliased trees.
  budget.remainingVisits -= 1;
  if (depth > 8 || budget.remainingVisits < 0) {
    throw new Error("Invalid review projection.");
  }
  if (
    typeof value === "string" &&
    value.length <=
      (budget.stringLimits?.get(propertyKey) ?? budget.maxStringLength ?? 128)
  ) {
    return value;
  }
  if (
    value === null ||
    (budget.allowBooleans && typeof value === "boolean") ||
    (typeof value === "number" &&
      Number.isSafeInteger(value) &&
      !Object.is(value, -0))
  ) {
    return value;
  }
  if (types.isUint8Array(value)) {
    const view = fixedByteViewSchema.parse(value);
    if (!types.isSharedArrayBuffer(view.buffer)) {
      return view;
    }
  }
  if (
    !types.isProxy(value) &&
    Array.isArray(value) &&
    Object.getPrototypeOf(value) === Array.prototype &&
    value.length <=
      (budget.maxArrayLength ?? 2 * pdfProcessingLimits.documents) &&
    Reflect.ownKeys(value).length === value.length + 1
  ) {
    return Array.from({ length: value.length }, (_, index) =>
      snapshot(readData(value, String(index)), depth + 1, budget),
    );
  }
  if (isRecord(value)) {
    const keys = Reflect.ownKeys(value);
    if (keys.length <= (budget.maxRecordLength ?? 16)) {
      return Object.fromEntries(
        keys.map((key) => {
          if (
            typeof key !== "string" ||
            key.length > 40 ||
            key === "__proto__"
          ) {
            throw new Error("Invalid review projection.");
          }
          return [key, snapshot(readData(value, key), depth + 1, budget, key)];
        }),
      );
    }
  }
  throw new Error("Invalid review projection.");
}

export function sameReview(left: ReviewIdentity, right: ReviewIdentity) {
  return (
    left.companyId === right.companyId &&
    left.envelopeId === right.envelopeId &&
    left.reviewRevisionId === right.reviewRevisionId &&
    left.reviewRevisionNumber === right.reviewRevisionNumber &&
    left.mode === right.mode
  );
}

export function sameScope(left: ReviewScope, right: ReviewScope) {
  return left.purpose === right.purpose && sameReview(left, right);
}
