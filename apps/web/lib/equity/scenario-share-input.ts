import "server-only";

import {
  membershipRoleSchema,
  workspaceScopesSchema,
} from "@opencharter/core";
import { z } from "zod";

export const shareId = z
  .guid()
  .refine((value) => value === value.toLowerCase());
const timestamp = z.iso
  .datetime({ offset: true })
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/u)
  .refine((value) => !value.startsWith("0000-"));
const revision = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,18})$/u)
  .refine((value) => value.length < 19 || value <= "9223372036854775807");

// Compare equivalent UTC spellings without rounding to milliseconds.
export function comparableTimestamp(value: string) {
  const [seconds, fraction = ""] = value
    .replace(/(?:Z|\+00:00)$/u, "")
    .split(".");
  return seconds + "." + fraction.padEnd(6, "0");
}

export const shareActor = z.strictObject({
  companyId: shareId,
  userId: shareId,
  membershipId: shareId,
  membershipUpdatedAt: timestamp,
});
export const shareSelection = z.strictObject({
  actor: shareActor,
  requestId: shareId,
});
export const shareGrantRows = z
  .array(
    z.strictObject({
      company_id: shareId,
      user_id: shareId,
      id: shareId,
      updated_at: timestamp,
      role: membershipRoleSchema,
      workspace_scopes: workspaceScopesSchema,
    }),
  )
  .max(1);

const scope = z.strictObject({
  company_id: shareId,
  id: shareId,
  scenario_id: shareId,
  owner_id: shareId,
  owner_membership_id: shareId,
  owner_membership_updated_at: timestamp,
  engine_version: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u),
  ledger_revision: revision,
  recipient_id: shareId,
  recipient_membership_id: shareId,
  recipient_membership_updated_at: timestamp,
  expires_at: timestamp,
});
export const storedShareRequest = scope
  .extend({ created_at: timestamp })
  .refine(
    (request) =>
      request.owner_id !== request.recipient_id &&
      comparableTimestamp(request.created_at) <
        comparableTimestamp(request.expires_at),
  );

const decision = z.strictObject({
  actor_id: shareId,
  membership_id: shareId,
  membership_updated_at: timestamp,
  decided_at: timestamp,
});
export const shareReceipt = z
  .strictObject({
    request: storedShareRequest,
    approval: decision.nullable(),
    revocation: decision.nullable(),
    eligible_to_open: z.boolean(),
  })
  .refine(
    ({ approval, revocation, eligible_to_open }) =>
      !eligible_to_open || (approval !== null && revocation === null),
  );

const requestConfirmation = z.strictObject({
  action: z.literal("request"),
  scope: scope.refine((request) => request.owner_id !== request.recipient_id),
});
const approvalConfirmation = z.strictObject({
  action: z.literal("approve"),
  scope: storedShareRequest,
});
const revocationConfirmation = z.strictObject({
  action: z.literal("revoke"),
  scope: storedShareRequest,
});
const confirmation = z.discriminatedUnion("action", [
  requestConfirmation,
  approvalConfirmation,
  revocationConfirmation,
]);

export const shareAttempt = z.strictObject({ actor: shareActor, confirmation });
export const shareRecovery = z.strictObject({
  actor: shareActor,
  attempt: shareAttempt,
});

export type ShareActor = z.infer<typeof shareActor>;
export type ShareAttempt = z.infer<typeof shareAttempt>;
export type ShareReceipt = z.infer<typeof shareReceipt>;
export type StoredShareRequest = z.infer<typeof storedShareRequest>;
