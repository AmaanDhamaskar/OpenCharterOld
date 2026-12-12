import { z } from "zod";
import { workspaceAssignmentSchema } from "./roles.ts";

export const invitationAssignmentSchema = workspaceAssignmentSchema.safeExtend({
  email: z.string().trim().toLowerCase().pipe(z.email()),
});

const storedEmailSchema = z
  .email({ pattern: /^[^\s@]+@[^\s@]+$/u })
  .refine(
    (email) => email === email.toLowerCase(),
    "Invitation email must be lowercase",
  );

const timestampSchema = z.iso
  .datetime({ offset: true })
  .refine(
    (value) => Number.isFinite(Date.parse(value)) && !/\.\d{7}/u.test(value),
    "Expected a timestamp with up to six fractional digits",
  );

function submillisecondPart(timestamp: string): number {
  const fraction = /\.(\d{1,6})/u.exec(timestamp)?.[1] ?? "";
  return Number(fraction.padEnd(6, "0").slice(3));
}

function compareTimestamps(left: string, right: string): number {
  const milliseconds = Date.parse(left) - Date.parse(right);
  // PostgreSQL can distinguish two times within the same JavaScript millisecond.
  return milliseconds === 0
    ? submillisecondPart(left) - submillisecondPart(right)
    : milliseconds;
}

// Project only the columns readable by a tenant admin. The token hash stays server-side.
export const invitationSchema = workspaceAssignmentSchema
  .safeExtend({
    id: z.guid(),
    company_id: z.guid(),
    email: storedEmailSchema,
    created_at: timestampSchema,
    updated_at: timestampSchema,
    created_by: z.guid().nullable(),
    expires_at: timestampSchema,
    accepted_at: timestampSchema.nullable(),
    revoked_at: timestampSchema.nullable(),
  })
  .superRefine((invitation, context) => {
    const { created_at, expires_at, accepted_at, revoked_at } = invitation;
    if (compareTimestamps(expires_at, created_at) <= 0) {
      context.addIssue({
        code: "custom",
        path: ["expires_at"],
        message: "Invitation must expire after creation",
      });
    }
    if (
      accepted_at !== null &&
      (compareTimestamps(accepted_at, created_at) < 0 ||
        compareTimestamps(accepted_at, expires_at) >= 0)
    ) {
      context.addIssue({
        code: "custom",
        path: ["accepted_at"],
        message: "Invitation must be accepted between creation and expiry",
      });
    }
    if (
      revoked_at !== null &&
      (accepted_at !== null || compareTimestamps(revoked_at, created_at) < 0)
    ) {
      context.addIssue({
        code: "custom",
        path: ["revoked_at"],
        message:
          "Revocation requires an unaccepted invitation and a time at or after creation",
      });
    }
  });

export type InvitationAssignment = z.input<typeof invitationAssignmentSchema>;
export type Invitation = z.infer<typeof invitationSchema>;
export type InvitationStatus = "pending" | "expired" | "accepted" | "revoked";

// Status describes a database row. Acceptance and revocation themselves are database operations.
export function getInvitationStatus(
  invitation: Invitation,
  asOf: Date,
): InvitationStatus {
  const { revoked_at, accepted_at, expires_at } =
    invitationSchema.parse(invitation);
  const currentTime = z.date().parse(asOf).toISOString();

  if (revoked_at !== null) return "revoked";
  if (accepted_at !== null) return "accepted";
  return compareTimestamps(currentTime, expires_at) >= 0
    ? "expired"
    : "pending";
}
