import { z } from "zod";
import type { GraphData } from "../checkpoints/format.ts";

const id = z.guid().refine((value) => value === value.toLowerCase());
export const closureDecisionId = id;
const revision = z.int().min(1).max(2_147_483_647);
const timestamp = z.iso
  .datetime({ offset: true })
  .refine((value) => !/\.\d{7}/u.test(value));

export const closureApprovalInputSchema = z.strictObject({
  request: z.strictObject({
    companyId: id,
    runId: id,
    userId: id,
    membershipId: id,
    membershipUpdatedAt: timestamp,
    requestId: id,
    displayedObligation: z.strictObject({ id, revision }),
    selection: z.strictObject({
      obligationId: id,
      evidence: z.strictObject({ document_id: id, document_version_id: id }),
    }),
  }),
});

export const closureApprovalProposalSchema = z.strictObject({
  company_id: id,
  run_id: id,
  action_id: id,
  actor_id: id,
  membership_id: id,
  membership_updated_at: timestamp,
  effect: z.literal("close_obligation"),
  obligation_id: id,
  obligation_revision: revision,
  evidence_document_id: id,
  evidence_document_version_id: id,
  proposed_at: timestamp,
  expires_at: timestamp,
  requestId: id,
});

export const closureDecisionJobSchema = z.strictObject({
  company_id: id,
  run_id: id,
  job_id: id,
  decision_id: closureDecisionId,
});
const reviewed = closureDecisionJobSchema.extend({
  action_id: id,
  review_id: id,
  decided_by: id,
});

const unexecuted = reviewed.extend({
  replacement_action_id: z.null(),
  execution_id: z.null(),
});
const negative = unexecuted.extend({
  status: z.enum(["rejected", "expired"]),
});
const edited = reviewed.extend({
  status: z.literal("edited"),
  replacement_action_id: id,
  execution_id: z.null(),
});
const executed = reviewed.extend({
  status: z.literal("executed"),
  replacement_action_id: z.null(),
  execution_id: id,
});

export const closureDecisionSchema = z.discriminatedUnion("status", [
  unexecuted.extend({ status: z.literal("approved") }),
  negative,
  edited,
  executed,
]);

const receipt = z.strictObject({
  company_id: id,
  run_id: id,
  action_id: id,
  decision_id: closureDecisionId,
  execution_id: id,
  obligation_id: id,
  obligation_revision: revision.min(2),
  evidence_document_id: id,
  evidence_document_version_id: id,
  completed_by: id,
  executed_at: timestamp,
});
export const closureOutcomeSchema = z.discriminatedUnion("status", [
  negative,
  edited,
  executed.extend({ receipt }),
]);

export const closureApprovalStateSchema = closureApprovalInputSchema.extend({
  proposal: closureApprovalProposalSchema.optional(),
  outcome: closureOutcomeSchema.optional(),
});

export const closureApprovalGraphData = {
  channels: closureApprovalStateSchema.shape,
  nodes: ["propose", "approval"],
  interrupt: closureApprovalProposalSchema,
  resume: closureDecisionId,
} satisfies GraphData;

export type ClosureApprovalInput = z.infer<typeof closureApprovalInputSchema>;
export type ClosureApprovalProposal = z.infer<
  typeof closureApprovalProposalSchema
>;
export type ClosureDecisionJob = z.infer<typeof closureDecisionJobSchema>;
