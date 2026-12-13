import "server-only";

import {
  membershipRoleSchema,
  workspaceAssignmentSchema,
} from "@opencharter/core";
import { z } from "zod";

const id = z.guid().toLowerCase();
export const storedId = z
  .guid()
  .refine((value) => value === value.toLowerCase());
const revision = z.int().min(1).max(2_147_483_647);
const civilDate = z.iso.date().refine((date) => !date.startsWith("0000-"));
const status = z.enum(["open", "completed"]);

export const utcTimestamp = z.iso
  .datetime({ offset: true })
  .transform((value, ctx) => {
    const match =
      /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(?:Z|\+00:00)$/u.exec(
        value,
      );
    if (!match || value.startsWith("0000-")) {
      ctx.issues.push({
        code: "custom",
        input: value,
        message: "Expected a UTC timestamp",
      });
      return z.NEVER;
    }
    return `${match[1]}.${(match[2] ?? "").padEnd(6, "0")}Z`;
  });

function manualText(limit: number) {
  return z
    .string()
    .refine(
      (value) =>
        value.length <= limit * 2 &&
        [...value].length <= limit &&
        /\S/u.test(value) &&
        !/[\p{Cc}\u2028\u2029\uD800-\uDFFF]/u.test(value),
    );
}

const details = {
  title: manualText(200),
  kind: z.enum(["deadline", "recurring"]),
  cadence: z
    .enum(["daily", "weekly", "monthly", "quarterly", "yearly"])
    .nullable(),
  due_on: civilDate,
  owner_id: id,
  rule_reference: manualText(200),
  source_citation: manualText(1000),
  last_reviewed_on: civilDate,
};

function validSchedule({
  kind,
  cadence,
}: {
  kind: z.output<typeof details.kind>;
  cadence: z.output<typeof details.cadence>;
}): boolean {
  return (kind === "deadline") === (cadence === null);
}

export const obligationFields = z.strictObject(details).refine(validSchedule);

const stored = z.strictObject({
  ...details,
  owner_id: storedId,
  source_type: z.literal("manual"),
  revision,
});

const openState = stored.extend({
  status: z.literal("open"),
  evidence_document_id: z.null(),
  evidence_document_version_id: z.null(),
  completed_at: z.null(),
  completed_by: z.null(),
});

const completedState = stored.extend({
  status: z.literal("completed"),
  evidence_document_id: storedId,
  evidence_document_version_id: storedId,
  completed_at: utcTimestamp,
  completed_by: storedId,
});

export const obligationState = z
  .discriminatedUnion("status", [openState, completedState])
  .refine(validSchedule);

const rowMetadata = {
  id: storedId,
  company_id: storedId,
  created_at: utcTimestamp,
  updated_at: utcTimestamp,
  created_by: storedId,
};

export const obligationRow = z
  .discriminatedUnion("status", [
    openState.extend(rowMetadata),
    completedState.extend(rowMetadata),
  ])
  .refine(
    (row) =>
      validSchedule(row) &&
      (row.revision === 1
        ? row.updated_at === row.created_at
        : row.updated_at > row.created_at) &&
      (row.status === "open" ||
        (row.revision > 1 && row.completed_at === row.updated_at)),
  );

export const companyTarget = z.strictObject({ companyId: id });
export const obligationSelection = z.strictObject({ obligationId: id });
export const obligationTarget = companyTarget.extend({
  obligationId: id,
  revision,
});
export const evidenceSelection = z.strictObject({
  documentId: id,
  versionId: id,
});
export const listInput = z.strictObject({
  status: status.optional(),
  limit: z.int().min(1).max(50).default(20),
  cursor: z.strictObject({ dueOn: civilDate, id }).optional(),
});

const assignment = workspaceAssignmentSchema.safeExtend({
  role: membershipRoleSchema,
});
export const membershipRow = assignment.safeExtend({
  company_id: storedId,
  user_id: storedId,
});
export const ownerRow = assignment.safeExtend({
  user_id: storedId,
  email: z.string().max(320).nullable(),
});

export function grantsCompliance({
  role,
  workspace_scopes,
}: z.infer<typeof assignment>) {
  return role === "admin" || workspace_scopes.includes("compliance");
}
