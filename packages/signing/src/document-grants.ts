// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { envelopePlanLimits, type EnvelopePlan } from "./envelope-plan.ts";
import { checkFieldPlacements } from "./placement-checks.ts";

const maxGrants = envelopePlanLimits.documents * envelopePlanLimits.recipients;
const idSchema = z.guid().length(36).toLowerCase();

const reviewedDocumentSchema = z.strictObject({
  documentId: idSchema,
  documentVersionId: idSchema,
  privileged: z.boolean(),
});

const grantSchema = z.strictObject({
  recipientId: idSchema,
  documentId: idSchema,
  documentVersionId: idSchema,
  access: z.enum(["preview-only", "preview-and-download"]),
});

const reviewSchema = z.strictObject({
  plan: z.unknown(),
  mode: z.enum(["standard", "sealed"]),
  reviewedDocuments: z
    .array(reviewedDocumentSchema)
    .min(1)
    .max(envelopePlanLimits.documents),
  grants: z.array(grantSchema).min(1).max(maxGrants),
});

type DocumentGrantReview = z.infer<typeof reviewSchema> & {
  plan: EnvelopePlan;
};

type DocumentGrantResult =
  | { success: true; review: DocumentGrantReview }
  | Extract<ReturnType<typeof checkFieldPlacements>, { success: false }>
  | {
      success: false;
      code:
        | "invalid_document_reference"
        | "privileged_source"
        | "invalid_grant_reference"
        | "duplicate_grant"
        | "missing_grant"
        | "incompatible_sealed_grants";
    };

function readDataProperty(source: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(source, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
    throw new Error("Invalid document grant data.");
  }
  return descriptor.value;
}

function readRecord(input: unknown, maxKeys: number, scalar = false) {
  if (input === null || typeof input !== "object") {
    throw new Error("Invalid document grant record.");
  }
  const prototype: unknown = Object.getPrototypeOf(input);
  const keys = Reflect.ownKeys(input);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    keys.length > maxKeys
  ) {
    throw new Error("Invalid document grant record.");
  }
  return Object.fromEntries(
    keys.map((key) => {
      if (typeof key !== "string" || key === "__proto__") {
        throw new Error("Invalid document grant key.");
      }
      const value = readDataProperty(input, key);
      if (scalar && typeof value !== "string" && typeof value !== "boolean") {
        throw new Error("Invalid document grant value.");
      }
      return [key, value] as const;
    }),
  );
}

// Enforce bounds before reading rows. Reject sparse entries and extra keys.
function readRows(input: unknown, limit: number, maxKeys: number) {
  if (
    !Array.isArray(input) ||
    Object.getPrototypeOf(input) !== Array.prototype
  ) {
    throw new Error("Invalid document grant rows.");
  }
  const lengthDescriptor = Object.getOwnPropertyDescriptor(input, "length");
  const length: unknown = lengthDescriptor?.value;
  if (
    typeof length !== "number" ||
    !Number.isInteger(length) ||
    length < 1 ||
    length > limit ||
    Reflect.ownKeys(input).length !== length + 1
  ) {
    throw new Error("Invalid document grant rows.");
  }
  return Array.from({ length }, (_, index) =>
    readRecord(readDataProperty(input, String(index)), maxKeys, true),
  );
}

function readReview(input: unknown): z.infer<typeof reviewSchema> | undefined {
  try {
    const data = readRecord(input, 4);
    const { mode, plan, reviewedDocuments, grants, ...extra } = data;
    if (Object.keys(extra).length > 0 || typeof mode !== "string") {
      return undefined;
    }
    const parsed = reviewSchema.safeParse({
      mode,
      plan,
      reviewedDocuments: readRows(
        reviewedDocuments,
        envelopePlanLimits.documents,
        3,
      ),
      grants: readRows(grants, maxGrants, 4),
    });
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Validate the document access matrix proposed for one immutable review. */
export function checkDocumentGrants(input: unknown): DocumentGrantResult {
  const review = readReview(input);
  if (!review) {
    return { success: false, code: "invalid_shape" };
  }
  const checked = checkFieldPlacements(review.plan);
  if (!checked.success) {
    return checked;
  }

  const { plan } = checked;
  const { mode, reviewedDocuments, grants } = review;
  const plannedDocuments = new Set(plan.documents.map(({ id }) => id));
  const documentVersions = new Map<string, string>();
  if (reviewedDocuments.length !== plannedDocuments.size) {
    return { success: false, code: "invalid_document_reference" };
  }
  for (const document of reviewedDocuments) {
    const { documentId, documentVersionId, privileged } = document;
    if (!plannedDocuments.has(documentId) || documentVersions.has(documentId)) {
      return { success: false, code: "invalid_document_reference" };
    }
    if (privileged) {
      return { success: false, code: "privileged_source" };
    }
    documentVersions.set(documentId, documentVersionId);
  }

  const grantsByRecipient = new Map(
    plan.recipients.map(({ id }) => [id, new Set<string>()]),
  );
  const grantedDocuments = new Set<string>();
  for (const { recipientId, documentId, documentVersionId } of grants) {
    const allowedDocuments = grantsByRecipient.get(recipientId);
    const reviewedVersion = documentVersions.get(documentId);
    if (!allowedDocuments || reviewedVersion !== documentVersionId) {
      return { success: false, code: "invalid_grant_reference" };
    }
    if (allowedDocuments.has(documentId)) {
      return { success: false, code: "duplicate_grant" };
    }
    allowedDocuments.add(documentId);
    grantedDocuments.add(documentId);
  }

  if (
    grantedDocuments.size !== plannedDocuments.size ||
    Array.from(grantsByRecipient.values()).some((scope) => scope.size === 0) ||
    plan.fields.some(
      ({ recipientId, documentId }) =>
        !grantsByRecipient.get(recipientId)?.has(documentId),
    )
  ) {
    return { success: false, code: "missing_grant" };
  }
  if (
    mode === "sealed" &&
    (plan.purpose !== "signing" ||
      grants.length !== plannedDocuments.size * plan.recipients.length ||
      grants.some(({ access }) => access !== "preview-and-download"))
  ) {
    return { success: false, code: "incompatible_sealed_grants" };
  }

  return { success: true, review: { mode, plan, reviewedDocuments, grants } };
}
