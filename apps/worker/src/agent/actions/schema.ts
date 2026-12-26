import { z } from "zod";

const id = z.guid().refine((value) => value === value.toLowerCase());
const timestamp = z.iso
  .datetime({ offset: true })
  .refine((value) => !/\.\d{7}/u.test(value));

const jobIdentity = {
  company_id: id,
  run_id: id,
  job_id: id,
  decision_id: id,
};

export const actionJob = z.strictObject({
  ...jobIdentity,
  kind: z.literal("action_resume"),
  lease_token: id,
  lease_expires_at: timestamp,
  attempt: z.int().min(1).max(4),
});

const reviewedAction = z.strictObject({
  ...jobIdentity,
  action_id: id,
  review_id: id,
  decided_by: id,
});

export const actionResolution = z.discriminatedUnion("status", [
  reviewedAction.extend({
    status: z.enum(["approved", "rejected", "expired"]),
    replacement_action_id: z.null(),
    execution_id: z.null(),
  }),
  reviewedAction.extend({
    status: z.literal("edited"),
    replacement_action_id: id,
    execution_id: z.null(),
  }),
  reviewedAction.extend({
    status: z.literal("executed"),
    replacement_action_id: z.null(),
    execution_id: id,
  }),
]);

export const closureReceipt = z.strictObject({
  company_id: id,
  run_id: id,
  action_id: id,
  decision_id: id,
  execution_id: id,
  obligation_id: id,
  obligation_revision: z.int().min(2).max(2_147_483_647),
  evidence_document_id: id,
  evidence_document_version_id: id,
  completed_by: id,
  executed_at: timestamp,
});
