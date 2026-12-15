import "server-only";

import { z } from "zod";
import { reviewSelection, reviewTimestamp } from "./review-input";

const uuid = reviewSelection.shape.company_id.length(36);
const timestamp = reviewTimestamp.refine((value) => value.endsWith("+00:00"));
const maxRevision = "9223372036854775807";
const revision = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,18})(?![\s\S])/u)
  .refine((value) => value.length < 19 || value <= maxRevision);
const action = z.enum(["assign", "revoke"]);

const actor = reviewSelection.extend({
  company_id: uuid,
  actor_id: uuid,
  actor_membership_id: uuid,
  actor_membership_updated_at: timestamp,
});

export const lookupInput = actor.extend({ recipient_id: uuid.optional() });
export const decisionInput = actor
  .extend({
    recipient_id: uuid,
    recipient_membership_id: uuid,
    recipient_membership_updated_at: timestamp,
    stakeholder_id: uuid,
    expected_revision: revision.refine((value) => value !== maxRevision),
    action,
    mapping_id: uuid.nullable(),
    approved: z.literal(true),
  })
  .refine(
    (input) =>
      (input.action === "assign") === (input.mapping_id === null) &&
      (input.recipient_id !== input.actor_id ||
        (input.recipient_membership_id === input.actor_membership_id &&
          input.recipient_membership_updated_at ===
            input.actor_membership_updated_at)),
  );

export const mapping = z.strictObject({
  company_id: uuid,
  mapping_id: uuid,
  recipient_id: uuid,
  recipient_membership_id: uuid,
  recipient_membership_updated_at: timestamp,
  stakeholder_id: uuid,
  recipient_verified: z.boolean(),
});

export const adminSnapshot = z
  .strictObject({ mapping: mapping.nullable(), revision })
  .refine((value) => value.mapping === null || value.revision !== "0");

export const decisionReceipt = z.strictObject({
  company_id: uuid,
  decision_id: uuid,
  revision,
  mapping_id: uuid,
  action,
  decided_at: timestamp,
  audit_id: uuid,
});

export const holderAuditActions = {
  assign: "equity.holder_mapping.assigned",
  revoke: "equity.holder_mapping.revoked",
} as const;

export const holderDecisionAudit = z.tuple([
  z.strictObject({
    id: uuid,
    company_id: uuid,
    action: z.enum(holderAuditActions),
    resource_type: z.literal("holder_mapping"),
    created_by: uuid,
    created_at: timestamp,
  }),
]);

export type LookupInput = z.infer<typeof lookupInput>;
export type DecisionInput = z.infer<typeof decisionInput>;
export type Mapping = z.infer<typeof mapping>;
