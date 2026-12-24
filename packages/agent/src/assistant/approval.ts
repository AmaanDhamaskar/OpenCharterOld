import { isDeepStrictEqual } from "node:util";
import { END, interrupt, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import type { JournalCheckpointSaver } from "../checkpoints/saver.ts";
import { runPlainToolWithAgentPrivacy } from "../privacy/runtime.ts";
import {
  type ClosureApprovalInput,
  type ClosureApprovalProposal,
  type ClosureDecisionJob,
  closureApprovalInputSchema,
  closureApprovalProposalSchema,
  closureApprovalStateSchema,
  closureDecisionId,
  closureDecisionJobSchema,
  closureDecisionSchema,
  closureOutcomeSchema,
} from "./approval-state.ts";

type Decision = z.infer<typeof closureDecisionSchema>;
type Outcome = z.infer<typeof closureOutcomeSchema>;

export type ClosureApprovalContext = {
  signal: AbortSignal;
  verify(): Promise<void>;
} & (
  | {
      kind: "proposal";
      input: ClosureApprovalInput;
      propose(signal: AbortSignal): Promise<unknown>;
    }
  | {
      kind: "decision";
      job: ClosureDecisionJob;
      resolve(signal: AbortSignal): Promise<unknown>;
      execute(signal: AbortSignal): Promise<unknown>;
    }
);

function denied(): never {
  throw new Error("AGENT_CLOSURE_APPROVAL_DENIED");
}

function unavailable(): never {
  throw new Error("AGENT_CLOSURE_APPROVAL_UNAVAILABLE");
}

function checked<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : denied();
}

function micros(timestamp: string) {
  const millis = Date.parse(timestamp.replace(/\.\d+/u, ""));
  const fraction = /\.(\d+)/u.exec(timestamp)?.[1] ?? "";
  if (!Number.isFinite(millis)) denied();
  return BigInt(millis) * 1000n + BigInt(fraction.padEnd(6, "0"));
}

function matchesProposal(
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

function matchDecision(
  proposal: ClosureApprovalProposal,
  job: ClosureDecisionJob,
  resolution: unknown,
): Decision {
  const decision = checked(closureDecisionSchema, resolution);
  if (
    decision.company_id !== job.company_id ||
    decision.run_id !== job.run_id ||
    decision.job_id !== job.job_id ||
    decision.decision_id !== job.decision_id ||
    decision.company_id !== proposal.company_id ||
    decision.run_id !== proposal.run_id ||
    decision.action_id !== proposal.action_id ||
    decision.replacement_action_id === decision.action_id
  ) {
    denied();
  }
  return decision;
}

// Use the exact T68 resolution under the active lease before allowing the
// saver to append a scalar against the current pause address.
export function verifyClosureApprovalDecision(
  pause: unknown,
  job: ClosureDecisionJob,
  resolution: unknown,
): string {
  return matchDecision(
    checked(closureApprovalProposalSchema, pause),
    checked(closureDecisionJobSchema, job),
    resolution,
  ).decision_id;
}

function confirmedOutcome(
  proposal: ClosureApprovalProposal,
  decision: Extract<Decision, { status: "approved" | "executed" }>,
  result: unknown,
): Outcome {
  const parsed = closureOutcomeSchema.safeParse(result);
  if (!parsed.success) unavailable();
  const outcome = parsed.data;
  if (
    outcome.company_id !== decision.company_id ||
    outcome.run_id !== decision.run_id ||
    outcome.job_id !== decision.job_id ||
    outcome.action_id !== decision.action_id ||
    outcome.decision_id !== decision.decision_id ||
    outcome.review_id !== decision.review_id ||
    outcome.decided_by !== decision.decided_by
  ) {
    unavailable();
  }
  if (outcome.status === "expired" && decision.status === "approved") {
    return outcome;
  }
  if (outcome.status !== "executed") unavailable();
  const { receipt } = outcome;
  if (
    (decision.status === "executed" &&
      outcome.execution_id !== decision.execution_id) ||
    receipt.company_id !== outcome.company_id ||
    receipt.run_id !== outcome.run_id ||
    receipt.action_id !== outcome.action_id ||
    receipt.decision_id !== outcome.decision_id ||
    receipt.execution_id !== outcome.execution_id ||
    receipt.completed_by !== outcome.decided_by ||
    receipt.obligation_id !== proposal.obligation_id ||
    receipt.obligation_revision !== proposal.obligation_revision + 1 ||
    receipt.evidence_document_id !== proposal.evidence_document_id ||
    receipt.evidence_document_version_id !==
      proposal.evidence_document_version_id ||
    micros(receipt.executed_at) < micros(proposal.proposed_at) ||
    micros(receipt.executed_at) >= micros(proposal.expires_at)
  ) {
    unavailable();
  }
  return outcome;
}

const savedInterrupt = z.tuple([
  z.strictObject({ id: z.string(), value: closureApprovalProposalSchema }),
]);

export function compileClosureApprovalGraph(
  saver: JournalCheckpointSaver,
  context: ClosureApprovalContext,
) {
  const { signal, verify } = context;
  const initial =
    context.kind === "proposal"
      ? checked(closureApprovalInputSchema, context.input)
      : undefined;
  const job =
    context.kind === "decision"
      ? checked(closureDecisionJobSchema, context.job)
      : undefined;

  const thread = saver.invocationConfig().configurable?.thread_id;
  if ((initial?.request.runId ?? job?.run_id) !== thread) denied();

  async function verifyAuthority() {
    if (signal.aborted) denied();
    await runPlainToolWithAgentPrivacy(async () => verify()).catch(denied);
    if (signal.aborted) denied();
  }

  async function dispatch(operation: (signal: AbortSignal) => Promise<unknown>) {
    await verifyAuthority();
    const result = await runPlainToolWithAgentPrivacy(async () =>
      operation(signal),
    ).catch(unavailable);
    await verifyAuthority();
    return result;
  }

  return new StateGraph({
    state: closureApprovalStateSchema,
    input: closureApprovalInputSchema,
  })
    .addNode("propose", async ({ request }) => {
      if (
        context.kind !== "proposal" ||
        !isDeepStrictEqual(request, initial?.request) ||
        request.displayedObligation.id !== request.selection.obligationId
      ) {
        denied();
      }
      const proposal = checked(
        closureApprovalProposalSchema,
        await dispatch(context.propose),
      );
      if (!matchesProposal(request, proposal)) denied();
      return { proposal };
    })
    .addNode("approval", async ({ request, proposal }) => {
      if (!proposal || !matchesProposal(request, proposal)) denied();
      const answer = interrupt<ClosureApprovalProposal, unknown>(proposal);
      if (
        context.kind !== "decision" ||
        !job ||
        checked(closureDecisionId, answer) !== job.decision_id
      ) {
        denied();
      }

      // On restart, compare the journal's interrupt payload with the state
      // entering this node. The saver already authenticates the pause address.
      const tuple = await saver.getTuple(saver.invocationConfig());
      const write = tuple?.pendingWrites?.find(
        ([, channel]) => channel === "__interrupt__",
      );
      const [saved] = checked(savedInterrupt, write?.[2]);
      if (!isDeepStrictEqual(saved.value, proposal)) denied();

      const decision = matchDecision(
        proposal,
        job,
        await dispatch(context.resolve),
      );
      if (decision.status !== "approved" && decision.status !== "executed") {
        return { outcome: decision };
      }
      // T26 independently confirms effect identity and the committed receipt.
      // Reclaiming the same job recovers that receipt after ambiguous delivery.
      const outcome = confirmedOutcome(
        proposal,
        decision,
        await dispatch(context.execute),
      );
      return { outcome };
    })
    .addEdge(START, "propose")
    .addEdge("propose", "approval")
    .addEdge("approval", END)
    .compile({ checkpointer: saver });
}
