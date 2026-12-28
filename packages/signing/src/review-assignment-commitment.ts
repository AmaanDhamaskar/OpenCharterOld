// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from "node:crypto";
import { types } from "node:util";
import { z } from "zod";
import { checkDocumentGrants } from "./document-grants.ts";
import { envelopePlanLimits } from "./envelope-plan.ts";
import { pdfProcessingLimits } from "./pdf/limits.ts";
import { signingDeliveryContactWrapperSchema } from "./signing-metadata.ts";

const domain = "opencharter.signing.review-assignments";
const encodingVersion = 1;
const maxGrants = pdfProcessingLimits.documents * envelopePlanLimits.recipients;

const id = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const purpose = z.enum(["signing", "secure-send"]);
const role = z.enum(["signer", "viewer"]);
const routing = z.enum(["serial", "parallel"]);
const rowScope = {
  companyId: id,
  envelopeId: id,
  reviewRevisionId: id,
  reviewRevisionNumber: z.int().min(1).max(2_147_483_647),
  mode: z.enum(["standard", "sealed"]),
};

const contextSchema = z.strictObject({ ...rowScope, purpose });
const assignmentSchema = z.strictObject({
  ...rowScope,
  purpose,
  assignmentId: id,
  principalId: id,
  contactVersionId: id,
  role,
  routing,
  serialSlot: z.int().min(1).max(envelopePlanLimits.recipients).nullable(),
  wrappedDeliveryContact: signingDeliveryContactWrapperSchema,
});
const documentSchema = z.strictObject({
  ...rowScope,
  purpose,
  documentId: id,
  documentVersionId: id,
  documentSlot: z.int().min(1).max(pdfProcessingLimits.documents),
  pageCount: z.int().min(1).max(pdfProcessingLimits.pagesPerDocument),
});
const grantSchema = z.strictObject({
  ...rowScope,
  assignmentId: id,
  documentId: id,
  documentVersionId: id,
  access: z.enum(["preview-only", "preview-and-download"]),
});
const fieldSchema = z.strictObject({
  ...rowScope,
  fieldId: id,
  fieldSlot: z.int().min(1).max(envelopePlanLimits.fields),
  assignmentId: id,
  documentId: id,
  documentVersionId: id,
  recipientRole: z.literal("signer"),
  kind: z.enum(["signature", "initials", "date", "text", "checkbox"]),
  pageCount: z.int().min(1).max(pdfProcessingLimits.pagesPerDocument),
  pageNumber: z.int().min(1).max(pdfProcessingLimits.pagesPerDocument),
  x: z.int().min(0).max(envelopePlanLimits.pageUnits),
  y: z.int().min(0).max(envelopePlanLimits.pageUnits),
  width: z.int().min(1).max(envelopePlanLimits.pageUnits),
  height: z.int().min(1).max(envelopePlanLimits.pageUnits),
});

const inputSchema = z.strictObject({
  context: contextSchema,
  review: z.unknown(),
  assignments: z
    .array(assignmentSchema)
    .min(1)
    .max(envelopePlanLimits.recipients),
  documents: z.array(documentSchema).min(1).max(pdfProcessingLimits.documents),
  grants: z.array(grantSchema).min(1).max(maxGrants),
  fields: z.array(fieldSchema).max(envelopePlanLimits.fields),
});

type Input = z.output<typeof inputSchema>;
type Context = Input["context"];
type Plan = Extract<
  ReturnType<typeof checkDocumentGrants>,
  { success: true }
>["review"];
type Result =
  | { success: true; commitment: Uint8Array }
  | { success: false; code: "invalid_input" };

const arrayBounds = new Map([
  [".assignments", envelopePlanLimits.recipients],
  [".documents", pdfProcessingLimits.documents],
  [".grants", maxGrants],
  [".fields", envelopePlanLimits.fields],
  [".review.reviewedDocuments", pdfProcessingLimits.documents],
  [".review.grants", maxGrants],
  [".review.plan.documents", pdfProcessingLimits.documents],
  [".review.plan.recipients", envelopePlanLimits.recipients],
  [".review.plan.routing.recipientIds", envelopePlanLimits.recipients],
  [".review.plan.fields", envelopePlanLimits.fields],
]);
const recordBounds = new Map([
  ["", Object.keys(inputSchema.shape).length],
  [".context", Object.keys(contextSchema.shape).length],
  [".assignments[]", Object.keys(assignmentSchema.shape).length],
  [".assignments[].wrappedDeliveryContact", 4],
  [".documents[]", Object.keys(documentSchema.shape).length],
  [".grants[]", Object.keys(grantSchema.shape).length],
  [".fields[]", Object.keys(fieldSchema.shape).length],
  [".review", 4],
  [".review.reviewedDocuments[]", 3],
  [".review.grants[]", 4],
  [".review.plan", 5],
  [".review.plan.documents[]", 2],
  [".review.plan.recipients[]", 2],
  [".review.plan.routing", 2],
  [".review.plan.fields[]", 6],
  [".review.plan.fields[].rect", 4],
]);

function invalid(): never {
  throw new Error("Invalid review assignment input.");
}

function ownData(value: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
    invalid();
  }
  return descriptor.value;
}

// Bound structure before passing owned, inert data to the existing validators.
function snapshot(value: unknown, path = ""): unknown {
  if (typeof value === "string" && value.length <= 512) {
    return value;
  }
  if (
    value === null ||
    typeof value === "boolean" ||
    (typeof value === "number" &&
      Number.isSafeInteger(value) &&
      !Object.is(value, -0))
  ) {
    return value;
  }
  if (typeof value !== "object" || types.isProxy(value)) {
    invalid();
  }

  const prototype: unknown = Object.getPrototypeOf(value);
  if (Array.isArray(value)) {
    const limit = arrayBounds.get(path);
    if (
      prototype !== Array.prototype ||
      limit === undefined ||
      value.length > limit ||
      Reflect.ownKeys(value).length !== value.length + 1
    ) {
      invalid();
    }
    return Array.from({ length: value.length }, (_, index) =>
      snapshot(ownData(value, String(index)), path + "[]"),
    );
  }

  const limit = recordBounds.get(path);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    limit === undefined
  ) {
    invalid();
  }

  const keys = Reflect.ownKeys(value);
  if (keys.length > limit) {
    invalid();
  }
  return Object.fromEntries(
    keys.map((key) => {
      if (typeof key !== "string" || !/^[a-zA-Z]{1,24}$/.test(key)) {
        invalid();
      }
      return [key, snapshot(ownData(value, key), path + "." + key)];
    }),
  );
}

function sameScope(row: Omit<Context, "purpose">, context: Context): boolean {
  return (
    row.companyId === context.companyId &&
    row.envelopeId === context.envelopeId &&
    row.reviewRevisionId === context.reviewRevisionId &&
    row.reviewRevisionNumber === context.reviewRevisionNumber &&
    row.mode === context.mode
  );
}

function matchAssignments({ assignments, context }: Input, { plan }: Plan) {
  const roles = new Map(plan.recipients.map(({ id, role }) => [id, role]));
  const order = new Map(
    plan.routing.kind === "serial"
      ? plan.routing.recipientIds.map((id, index) => [id, index + 1])
      : [],
  );
  const principals = new Set<string>();
  const contacts = new Set<string>();

  if (assignments.length !== roles.size) {
    return false;
  }
  for (const row of assignments) {
    const { assignmentId, principalId, contactVersionId } = row;
    if (
      !sameScope(row, context) ||
      row.purpose !== context.purpose ||
      row.role !== roles.get(assignmentId) ||
      row.routing !== plan.routing.kind ||
      row.serialSlot !== (order.get(assignmentId) ?? null) ||
      new Set([assignmentId, principalId, contactVersionId]).size !== 3 ||
      principals.has(principalId) ||
      contacts.has(contactVersionId)
    ) {
      return false;
    }
    roles.delete(assignmentId);
    principals.add(principalId);
    contacts.add(contactVersionId);
  }
  return true;
}

function matchDocuments(
  { documents, context }: Input,
  { plan, reviewedDocuments }: Plan,
) {
  const versions = new Map(
    reviewedDocuments.map(({ documentId, documentVersionId }) => [
      documentId,
      documentVersionId,
    ]),
  );
  const distinctVersions = new Set<string>();
  let totalPages = 0;

  if (documents.length !== plan.documents.length) {
    return false;
  }
  for (const row of documents) {
    const planned = plan.documents[row.documentSlot - 1];
    if (
      !sameScope(row, context) ||
      row.purpose !== context.purpose ||
      row.documentId !== planned?.id ||
      row.pageCount !== planned.pageCount ||
      row.documentVersionId !== versions.get(row.documentId) ||
      distinctVersions.has(row.documentVersionId)
    ) {
      return false;
    }
    versions.delete(row.documentId);
    distinctVersions.add(row.documentVersionId);
    totalPages += row.pageCount;
  }
  return totalPages <= pdfProcessingLimits.pagesPerSet;
}

function grantKey(assignmentId: string, documentId: string): string {
  return assignmentId + ":" + documentId;
}

function matchGrants({ grants, context }: Input, review: Plan) {
  const planned = new Map(
    review.grants.map((grant) => [
      grantKey(grant.recipientId, grant.documentId),
      grant,
    ]),
  );
  if (grants.length !== planned.size) {
    return false;
  }
  for (const row of grants) {
    const key = grantKey(row.assignmentId, row.documentId);
    const grant = planned.get(key);
    if (
      !sameScope(row, context) ||
      row.documentVersionId !== grant?.documentVersionId ||
      row.access !== grant.access
    ) {
      return false;
    }
    planned.delete(key);
  }
  return true;
}

function matchFields({ fields, documents, context }: Input, { plan }: Plan) {
  const documentsById = new Map(documents.map((row) => [row.documentId, row]));
  const slots = new Set<number>();
  if (fields.length !== plan.fields.length) {
    return false;
  }
  for (const row of fields) {
    const field = plan.fields[row.fieldSlot - 1];
    const document = documentsById.get(row.documentId);
    if (
      !sameScope(row, context) ||
      slots.has(row.fieldSlot) ||
      row.fieldId !== field?.id ||
      row.assignmentId !== field.recipientId ||
      row.documentId !== field.documentId ||
      row.kind !== field.kind ||
      row.pageNumber !== field.page ||
      row.documentVersionId !== document?.documentVersionId ||
      row.pageCount !== document.pageCount ||
      row.x !== field.rect.x ||
      row.y !== field.rect.y ||
      row.width !== field.rect.width ||
      row.height !== field.rect.height
    ) {
      return false;
    }
    slots.add(row.fieldSlot);
  }
  return true;
}

function compareId(left: string, right: string): number {
  return left < right ? -1 : Number(left > right);
}

function hashProjection(
  { context, assignments, documents, grants, fields }: Input,
  routingKind: Plan["plan"]["routing"]["kind"],
): Uint8Array {
  assignments.sort((a, b) => {
    if (a.serialSlot !== null && b.serialSlot !== null) {
      return a.serialSlot - b.serialSlot;
    }
    return compareId(a.assignmentId, b.assignmentId);
  });
  documents.sort((a, b) => a.documentSlot - b.documentSlot);
  grants.sort(
    (a, b) =>
      compareId(a.assignmentId, b.assignmentId) ||
      compareId(a.documentId, b.documentId),
  );
  fields.sort((a, b) => a.fieldSlot - b.fieldSlot);

  const canonical = JSON.stringify([
    domain,
    encodingVersion,
    [
      context.companyId,
      context.envelopeId,
      context.reviewRevisionId,
      context.reviewRevisionNumber,
      context.purpose,
      context.mode,
    ],
    routingKind,
    documents.map((row) => [
      row.documentSlot,
      row.documentId,
      row.documentVersionId,
      row.pageCount,
    ]),
    assignments.map((row) => [
      row.serialSlot,
      row.assignmentId,
      row.role,
      row.principalId,
      row.contactVersionId,
      [
        row.wrappedDeliveryContact.formatVersion,
        row.wrappedDeliveryContact.nonce.toString("base64url"),
        row.wrappedDeliveryContact.ciphertext.toString("base64url"),
        row.wrappedDeliveryContact.tag.toString("base64url"),
      ],
    ]),
    grants.map((row) => [
      row.assignmentId,
      row.documentId,
      row.documentVersionId,
      row.access,
    ]),
    fields.map((row) => [
      row.fieldSlot,
      row.fieldId,
      row.assignmentId,
      row.documentId,
      row.documentVersionId,
      row.recipientRole,
      row.kind,
      row.pageCount,
      row.pageNumber,
      row.x,
      row.y,
      row.width,
      row.height,
    ]),
  ]);
  return createHash("sha256").update(canonical, "utf8").digest();
}

/** Return the checked rows used to join the other immutable review projections. */
export function readReviewAssignmentProjection(input: unknown) {
  try {
    const { context, review, ...rows } = inputSchema.parse(snapshot(input));
    const checked = checkDocumentGrants(review);
    if (
      checked.success &&
      context.reviewRevisionId !== context.envelopeId &&
      context.purpose === checked.review.plan.purpose &&
      context.mode === checked.review.mode
    ) {
      const projection = { context, review, ...rows };
      if (
        matchAssignments(projection, checked.review) &&
        matchDocuments(projection, checked.review) &&
        matchGrants(projection, checked.review) &&
        matchFields(projection, checked.review)
      ) {
        return {
          context,
          routing: checked.review.plan.routing,
          documents: projection.documents,
          assignments: projection.assignments.map(
            ({ assignmentId, principalId, contactVersionId, role }) => ({
              assignmentId,
              principalId,
              contactVersionId,
              role,
            }),
          ),
          commitment: hashProjection(
            projection,
            checked.review.plan.routing.kind,
          ),
        };
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/** Commit the checked plan and independently resolved rows for one immutable review. */
export function computeReviewAssignmentCommitment(input: unknown): Result {
  const projection = readReviewAssignmentProjection(input);
  return projection
    ? { success: true, commitment: projection.commitment }
    : { success: false, code: "invalid_input" };
}
