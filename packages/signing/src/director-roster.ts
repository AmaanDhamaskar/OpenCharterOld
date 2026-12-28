// SPDX-License-Identifier: AGPL-3.0-or-later

import { types } from "node:util";
import { z } from "zod";
import {
  assertDistinctDirectorContacts,
  assertReviewedDirectorContact,
  type AuthenticatedDirectorContact,
} from "./director-contact.ts";
import { checkDocumentGrants } from "./document-grants.ts";
import { envelopePlanLimits } from "./envelope-plan.ts";
import { signingMailboxSchema } from "./signing-mailbox.ts";

const directorCount = 2;
const idSchema = z
  .guid()
  .length(36)
  .refine((id) => id === id.toLowerCase());
export const directorCivilDateSchema = z.iso
  .date()
  .refine((date) => !date.startsWith("0000-"));
const appointmentVersionSchema = z.iso
  .datetime({ offset: true })
  .refine(
    (value) =>
      (value.endsWith("Z") || value.endsWith("+00:00")) &&
      !value.startsWith("0000-") &&
      !/\.\d{7}/u.test(value),
  );

const approvalIdentity = {
  companyId: idSchema,
  approvalId: idSchema,
  subjectId: idSchema,
  approvalRevisionId: idSchema,
};
const reviewIdentity = {
  companyId: idSchema,
  envelopeId: idSchema,
  reviewRevisionId: idSchema,
};
const requiredDirectorSchema = z.strictObject({
  appointmentId: idSchema,
  appointmentUpdatedAt: appointmentVersionSchema,
  personId: idSchema,
});
const deliverySchema = z.strictObject({
  assignmentId: idSchema,
  deliveryContactVersionId: idSchema,
  email: signingMailboxSchema,
});
const proposedSignerSchema = deliverySchema.extend({
  serialSlot: z.int().min(1).max(directorCount).nullable(),
});
const reviewedDirectorSchema = requiredDirectorSchema.extend({
  ...deliverySchema.shape,
  contactRecordId: idSchema,
  contactRevisionId: idSchema,
  evidenceVersionId: idSchema,
});
export const directorAppointmentSchema = z.strictObject({
  company_id: idSchema,
  id: idSchema,
  person_id: idSchema,
  kind: z.literal("director"),
  updated_at: appointmentVersionSchema,
  starts_on: directorCivilDateSchema,
  ends_on: directorCivilDateSchema.nullable(),
});
const authoritySchema = z.strictObject({
  appointment: directorAppointmentSchema,
  // T26 checks the runtime brand before any use of this object.
  contact: z.custom<AuthenticatedDirectorContact>(
    (value) => value !== null && typeof value === "object",
  ),
});
const approvedDocumentSchema = z.strictObject({
  documentId: idSchema,
  documentVersionId: idSchema,
});
const inputSchema = z.strictObject({
  asOf: directorCivilDateSchema,
  approval: z.strictObject({
    ...approvalIdentity,
    status: z.literal("pending"),
    requiredDirectors: z.tuple([
      requiredDirectorSchema,
      requiredDirectorSchema,
    ]),
    documents: z
      .array(approvedDocumentSchema)
      .min(1)
      .max(envelopePlanLimits.documents),
  }),
  currentDirectors: z.tuple([authoritySchema, authoritySchema]),
  review: z.strictObject({
    ...approvalIdentity,
    ...reviewIdentity,
    directorAssignments: z.tuple([
      reviewedDirectorSchema,
      reviewedDirectorSchema,
    ]),
    grantReview: z.unknown(),
  }),
  proposedAssignments: z.strictObject({
    ...reviewIdentity,
    mode: z.enum(["standard", "sealed"]),
    signers: z.tuple([proposedSignerSchema, proposedSignerSchema]),
  }),
});

type RosterResult =
  | { success: true }
  | {
      success: false;
      code:
        | "invalid_shape"
        | "approval_mismatch"
        | "document_mismatch"
        | "roster_mismatch"
        | "assignment_mismatch";
    };

const maxRecordKeys = Object.keys(reviewedDirectorSchema.shape).length;
const arrayLimits = new Map([
  ["requiredDirectors", directorCount],
  ["currentDirectors", directorCount],
  ["directorAssignments", directorCount],
  ["signers", directorCount],
  ["documents", envelopePlanLimits.documents],
  ["reviewedDocuments", envelopePlanLimits.documents],
  ["grants", directorCount * envelopePlanLimits.documents],
  ["recipients", directorCount],
  ["recipientIds", directorCount],
  ["fields", envelopePlanLimits.fields],
]);

function ownDataProperty(record: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
    throw new Error("Invalid director roster projection.");
  }
  return descriptor.value;
}

// Snapshot only bounded own data properties. Preserve the two authenticated
// contacts themselves because a copy loses the T26 runtime brand.
function snapshot(
  value: unknown,
  budget: { nodes: number },
  path: string[] = [],
): unknown {
  if (--budget.nodes < 0) {
    throw new Error("Invalid director roster projection.");
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (types.isProxy(value) || path.length > 6) {
    throw new Error("Invalid director roster projection.");
  }
  if (
    path.length === 3 &&
    path[0] === "currentDirectors" &&
    path[2] === "contact"
  ) {
    return value;
  }

  const prototype: unknown = Object.getPrototypeOf(value);
  if (Array.isArray(value)) {
    const limit = arrayLimits.get(path.at(-1) ?? "");
    if (
      prototype !== Array.prototype ||
      limit === undefined ||
      value.length > limit ||
      Reflect.ownKeys(value).length !== value.length + 1
    ) {
      throw new Error("Invalid director roster projection.");
    }
    return Array.from({ length: value.length }, (_, index) => {
      const key = String(index);
      return snapshot(ownDataProperty(value, key), budget, [...path, key]);
    });
  }

  const keys = Reflect.ownKeys(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    keys.length > maxRecordKeys
  ) {
    throw new Error("Invalid director roster projection.");
  }
  return Object.fromEntries(
    keys.map((key) => {
      if (typeof key !== "string" || key === "__proto__") {
        throw new Error("Invalid director roster projection.");
      }
      return [
        key,
        snapshot(ownDataProperty(value, key), budget, [...path, key]),
      ];
    }),
  );
}

function readInput(input: unknown): z.infer<typeof inputSchema> | undefined {
  try {
    const parsed = inputSchema.safeParse(snapshot(input, { nodes: 16_384 }));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Compare private service projections resolved independently under lock. */
export function checkDirectorRoster(input: unknown): RosterResult {
  const data = readInput(input);
  if (!data) {
    return { success: false, code: "invalid_shape" };
  }
  const { asOf, approval, currentDirectors, review, proposedAssignments } =
    data;
  const { companyId, requiredDirectors, documents } = approval;
  const { directorAssignments } = review;
  if (
    review.companyId !== companyId ||
    review.approvalId !== approval.approvalId ||
    review.subjectId !== approval.subjectId ||
    review.approvalRevisionId !== approval.approvalRevisionId
  ) {
    return { success: false, code: "approval_mismatch" };
  }

  const checked = checkDocumentGrants(review.grantReview);
  if (!checked.success || checked.review.plan.purpose !== "signing") {
    return { success: false, code: "document_mismatch" };
  }
  const { plan, mode, reviewedDocuments } = checked.review;
  const approvedVersions = new Map(
    documents.map(({ documentId, documentVersionId }) => [
      documentId,
      documentVersionId,
    ]),
  );
  if (
    approvedVersions.size !== documents.length ||
    reviewedDocuments.length !== documents.length ||
    reviewedDocuments.some(
      ({ documentId, documentVersionId }) =>
        approvedVersions.get(documentId) !== documentVersionId,
    )
  ) {
    return { success: false, code: "document_mismatch" };
  }

  const required = new Map(
    requiredDirectors.map((row) => [row.appointmentId, row]),
  );
  const reviewed = new Map(
    directorAssignments.map((row) => [row.appointmentId, row]),
  );
  if (
    required.size !== directorCount ||
    reviewed.size !== directorCount ||
    new Set(currentDirectors.map(({ appointment }) => appointment.id)).size !==
      directorCount ||
    new Set(requiredDirectors.map(({ personId }) => personId)).size !==
      directorCount
  ) {
    return { success: false, code: "roster_mismatch" };
  }

  const proposed = new Map(
    proposedAssignments.signers.map((row) => [row.assignmentId, row]),
  );
  const recipientIds = new Set(plan.recipients.map(({ id }) => id));
  const reviewedAssignmentIds = new Set(
    directorAssignments.map(({ assignmentId }) => assignmentId),
  );
  if (
    proposedAssignments.companyId !== companyId ||
    proposedAssignments.envelopeId !== review.envelopeId ||
    proposedAssignments.reviewRevisionId !== review.reviewRevisionId ||
    proposedAssignments.mode !== mode ||
    proposed.size !== directorCount ||
    recipientIds.size !== directorCount ||
    reviewedAssignmentIds.size !== directorCount ||
    new Set(
      directorAssignments.map(
        ({ deliveryContactVersionId }) => deliveryContactVersionId,
      ),
    ).size !== directorCount
  ) {
    return { success: false, code: "assignment_mismatch" };
  }

  try {
    assertDistinctDirectorContacts(
      currentDirectors[0].contact,
      currentDirectors[1].contact,
    );
    for (const { appointment, contact } of currentDirectors) {
      const requirement = required.get(appointment.id);
      const assignment = reviewed.get(appointment.id);
      if (
        !requirement ||
        !assignment ||
        appointment.company_id !== companyId ||
        appointment.person_id !== requirement.personId ||
        appointment.person_id !== assignment.personId ||
        appointment.updated_at !== requirement.appointmentUpdatedAt ||
        appointment.updated_at !== assignment.appointmentUpdatedAt ||
        appointment.starts_on > asOf ||
        (appointment.ends_on !== null && appointment.ends_on < asOf)
      ) {
        return { success: false, code: "roster_mismatch" };
      }
      assertReviewedDirectorContact(contact, {
        companyId,
        personId: appointment.person_id,
        contactRecordId: assignment.contactRecordId,
        contactRevisionId: assignment.contactRevisionId,
        evidenceVersionId: assignment.evidenceVersionId,
        email: assignment.email,
      });

      const signer = proposed.get(assignment.assignmentId);
      const expectedSlot =
        plan.routing.kind === "serial"
          ? plan.routing.recipientIds.indexOf(assignment.assignmentId) + 1
          : null;
      if (
        !signer ||
        !recipientIds.has(assignment.assignmentId) ||
        signer.serialSlot !== expectedSlot ||
        signer.deliveryContactVersionId !==
          assignment.deliveryContactVersionId ||
        signer.email !== assignment.email
      ) {
        return { success: false, code: "assignment_mismatch" };
      }
    }
  } catch {
    return { success: false, code: "roster_mismatch" };
  }

  return { success: true };
}
