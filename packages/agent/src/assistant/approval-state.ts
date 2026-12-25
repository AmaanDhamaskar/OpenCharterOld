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

function micros(timestamp: string) {
  const millis = Date.parse(timestamp.replace(/\.\d+/u, ""));
  const fraction = /\.(\d+)/u.exec(timestamp)?.[1] ?? "";
  if (!Number.isFinite(millis)) {
    throw new Error("AGENT_CLOSURE_APPROVAL_DENIED");
  }
  return BigInt(millis) * 1000n + BigInt(fraction.padEnd(6, "0"));
}

export function matchesClosureProposal(
  request: ClosureApprovalInput["request"],
  proposal: ClosureApprovalProposal,
) {
  const { displayedObligation, selection } = request;
  return (
    proposal.company_id === request.companyId &&
    proposal.run_id === request.runId &&
    proposal.actor_id === request.userId &&
    proposal.membership_id === request.membershipId &&
    micros(proposal.membership_updated_at) ===
      micros(request.membershipUpdatedAt) &&
    proposal.requestId === request.requestId &&
    proposal.obligation_id === displayedObligation.id &&
    proposal.obligation_id === selection.obligationId &&
    proposal.obligation_revision === displayedObligation.revision &&
    proposal.evidence_document_id === selection.evidence.document_id &&
    proposal.evidence_document_version_id ===
      selection.evidence.document_version_id &&
    micros(proposal.expires_at) - micros(proposal.proposed_at) ===
      86_400_000_000n
  );
}

export function matchesClosureReceipt(
  proposal: ClosureApprovalProposal,
  outcome: Extract<
    z.output<typeof closureOutcomeSchema>,
    { status: "executed" }
  >,
) {
  const { receipt } = outcome;
  return (
    receipt.company_id === outcome.company_id &&
    receipt.run_id === outcome.run_id &&
    receipt.action_id === outcome.action_id &&
    receipt.decision_id === outcome.decision_id &&
    receipt.execution_id === outcome.execution_id &&
    receipt.completed_by === outcome.decided_by &&
    receipt.obligation_id === proposal.obligation_id &&
    receipt.obligation_revision === proposal.obligation_revision + 1 &&
    receipt.evidence_document_id === proposal.evidence_document_id &&
    receipt.evidence_document_version_id ===
      proposal.evidence_document_version_id &&
    micros(receipt.executed_at) >= micros(proposal.proposed_at) &&
    micros(receipt.executed_at) < micros(proposal.expires_at)
  );
}
