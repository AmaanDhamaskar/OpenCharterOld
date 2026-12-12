import {
  invitationAssignmentSchema,
  membershipRoleSchema,
  workspaceAssignmentSchema,
} from "@opencharter/core";
import { z } from "zod";

export const companyIdSchema = z.guid();
export const membershipTimestampSchema = z.iso.datetime({ offset: true });
const assignmentSchema = workspaceAssignmentSchema.safeExtend({
  role: membershipRoleSchema,
});
const invitationSchema = invitationAssignmentSchema.safeExtend({
  role: membershipRoleSchema,
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
});

function assignmentFields(form: FormData) {
  return {
    role: form.get("role"),
    workspace_scopes: form.getAll("workspace_scopes"),
  };
}

export function parseInvitationForm(form: FormData) {
  return invitationSchema.safeParse({
    ...assignmentFields(form),
    email: form.get("email"),
  });
}

export function parseMembershipForm(form: FormData) {
  return assignmentSchema.safeParse(assignmentFields(form));
}

export function isAccessApproved(form: FormData) {
  return z.tuple([z.literal("yes")]).safeParse(form.getAll("approved")).success;
}
