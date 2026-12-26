import {
  matchesAgentBinding,
  parseAgentRequest,
  type AgentWireRequest,
} from "@opencharter/core";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { invalid } from "../checkpoints/format.ts";
import {
  closureApprovalGraphData,
  closureApprovalInputSchema,
  closureApprovalProposalSchema,
  closureDecisionId,
  closureOutcomeSchema,
  matchesClosureProposal,
  matchesClosureReceipt,
} from "./approval-state.ts";
import {
  readHistoryFrame,
  type ReadAuthenticatedAssistantOutput,
} from "./history-frame.ts";
import {
  readGraphLineage,
  type InteractiveHistorySnapshot,
} from "./history-lineage.ts";
import {
  assistantSkillCall,
  complianceSelectionSchema,
} from "./skills/plan.ts";
import {
  assistantGraphData,
  assistantGraphInputSchema,
  assistantStateSchema,
  type FinalEvent,
} from "./state.ts";

const start = { node: "__start__", output: ["request"] };
const closurePhases = [
  start,
  { node: "propose", output: ["proposal"] },
  { node: "approval", output: ["outcome"] },
];
const assistantPhases = [
  { ...start, output: ["request", "selection", "mode"] },
  { node: "select", output: ["route"] },
  { node: "execute", output: ["outcome"] },
  { node: "verify", output: ["verificationFailure"] },
];

type Selection = z.output<typeof complianceSelectionSchema>;
type ClosureCommand = Extract<
  AgentWireRequest["command"],
  { task: "compliance_close" }
>;
type ToolResult = FinalEvent["result"];
const pauseSchema = z.tuple([
  z.strictObject({ id: z.string(), value: closureApprovalProposalSchema }),
]);

type ProjectionInput = Readonly<{
  snapshot: InteractiveHistorySnapshot;
  binding: AgentWireRequest["binding"];
  /** Exact T39 request bytes used for graph registration. */
  requestBytes: Uint8Array;
  originalSessionId: string;
  complianceSelection?: Selection;
  readExternal?: ReadAuthenticatedAssistantOutput;
  signal: AbortSignal;
}>;

function projectClosure(
  snapshot: InteractiveHistorySnapshot,
  binding: AgentWireRequest["binding"],
  command: ClosureCommand,
) {
  const { run, runId, requestId } = binding;
  const input = closureApprovalInputSchema.parse({
    request: {
      companyId: run.companyId,
      runId,
      userId: run.userId,
      membershipId: run.membershipId,
      membershipUpdatedAt: run.membershipUpdatedAt,
      requestId,
      displayedObligation: {
        id: command.obligationId,
        revision: command.obligationRevision,
      },
      selection: {
        obligationId: command.obligationId,
        evidence: command.evidence,
      },
    },
  });
  const { complete, stages } = readGraphLineage(
    snapshot,
    runId,
    closureApprovalGraphData,
    () => input,
    closurePhases,
  );
  const [, proposalStage, approvalStage] = stages;
  const proposal = proposalStage?.completion
    ? closureApprovalProposalSchema.parse(proposalStage.completion.proposal)
    : undefined;
  if (proposal && !matchesClosureProposal(input.request, proposal)) invalid();

  const paused =
    approvalStage?.pause === undefined
      ? undefined
      : pauseSchema.parse(approvalStage.pause)[0];
  if (paused && !isDeepStrictEqual(paused.value, proposal)) invalid();
  const pause =
    paused && approvalStage
      ? {
          checkpointId: approvalStage.checkpointId,
          taskId: approvalStage.taskId,
          interruptId: paused.id,
        }
      : undefined;
  const decisionId =
    approvalStage?.decision === undefined
      ? undefined
      : closureDecisionId.parse(approvalStage.decision);
  const outcome = approvalStage?.completion
    ? closureOutcomeSchema.parse(approvalStage.completion.outcome)
    : undefined;
  if (
    outcome &&
    (!proposal ||
      outcome.company_id !== proposal.company_id ||
      outcome.run_id !== proposal.run_id ||
      outcome.action_id !== proposal.action_id ||
      outcome.decision_id !== decisionId ||
      outcome.replacement_action_id === proposal.action_id ||
      (outcome.status === "executed" &&
        !matchesClosureReceipt(proposal, outcome)))
  ) {
    invalid();
  }
  return {
    kind: "closure" as const,
    complete,
    proposal,
    pause,
    decisionId,
    outcome,
  };
}

function checkObligationResult(
  result: ToolResult,
  selection: Selection | null,
) {
  if (result.kind !== "obligations_answer") return;
  if (!selection) invalid();
  const { obligations } = result;
  if (selection.kind === "exact" && obligations.length !== 1) invalid();
  const seen = new Set<string>();
  for (const obligation of obligations) {
    if (
      (selection.status !== undefined &&
        obligation.status !== selection.status) ||
      (selection.kind === "exact" &&
        (obligation.obligationId !== selection.obligationId ||
          obligation.revision !== selection.revision)) ||
      seen.has(obligation.obligationId)
    ) {
      invalid();
    }
    seen.add(obligation.obligationId);
  }
}

async function projectAssistant(
  options: ProjectionInput,
  request: AgentWireRequest,
  selection: Selection | null,
) {
  const { snapshot, requestBytes } = options;
  const expectedRequest = Buffer.from(
    requestBytes.buffer,
    requestBytes.byteOffset,
    requestBytes.byteLength,
  ).toString("utf8");
  const { complete, stages, writeSequence } = readGraphLineage(
    snapshot,
    request.binding.runId,
    assistantGraphData,
    (saved) => {
      const { mode } = assistantGraphInputSchema.parse(saved);
      if (
        request.command.task === "equity_simulation" &&
        mode !== "deterministic"
      ) {
        invalid();
      }
      return { request: expectedRequest, selection, mode };
    },
    assistantPhases,
  );
  const [, selected, executed, verified] = stages;
  const route = assistantStateSchema.shape.route.parse(
    selected?.completion?.route,
  );
  if (
    route?.kind === "dispatch" &&
    !isDeepStrictEqual(route.call, assistantSkillCall(request.command))
  ) {
    invalid();
  }
  const stored = assistantStateSchema.shape.outcome.parse(
    executed?.completion?.outcome,
  );
  if (
    stored?.failedAttempt &&
    (route?.kind !== "dispatch" ||
      stored.failedAttempt.tool !== route.call.tool)
  ) {
    invalid();
  }
  const verificationFailure =
    assistantStateSchema.shape.verificationFailure.parse(
      verified?.completion?.verificationFailure,
    );
  const outcomeSequence = writeSequence("outcome");
  const verifiedResult = complete && verificationFailure === null;
  let result: ToolResult | undefined;
  let outputReference: Awaited<
    ReturnType<typeof readHistoryFrame>
  >["reference"];
  // A durable external frame must authenticate even before graph verification.
  if (verifiedResult || (stored && !Array.isArray(stored.frame))) {
    if (!stored || !outcomeSequence || route?.kind !== "dispatch") invalid();
    const { event, reference } = await readHistoryFrame({
      ...options,
      stored: stored.frame,
      request,
      revision: snapshot.revision,
      outcomeSequence,
    });
    if (verifiedResult) {
      if (event.result.kind === "failure") invalid();
      checkObligationResult(event.result, selection);
      result = event.result;
      outputReference = reference;
    }
  }
  return {
    kind: "assistant" as const,
    complete,
    selection,
    route,
    verificationFailure,
    result,
    outputReference,
  };
}

/** Project private evidence from a trusted, authenticated journal snapshot. */
export async function projectInteractiveAgentHistory(options: ProjectionInput) {
  const { snapshot, binding, requestBytes, originalSessionId, signal } =
    options;
  try {
    signal.throwIfAborted();
    const request = parseAgentRequest(requestBytes);
    if (
      !request ||
      !matchesAgentBinding(binding, request.binding) ||
      !z.uuid().safeParse(originalSessionId).success
    ) {
      invalid();
    }
    const { complianceSelection } = options;
    if (
      request.command.task !== "compliance_obligations" &&
      complianceSelection !== undefined
    ) {
      invalid();
    }
    const selection =
      request.command.task === "compliance_obligations"
        ? complianceSelectionSchema.parse(complianceSelection)
        : null;
    // Match T88's checkpoint encoding for an unset list filter.
    if (selection?.kind === "list" && selection.status === undefined) {
      delete selection.status;
    }
    const history =
      request.command.task === "compliance_close"
        ? projectClosure(snapshot, binding, request.command)
        : await projectAssistant(options, request, selection);
    signal.throwIfAborted();
    return { request, revision: snapshot.revision, ...history };
  } catch {
    throw new Error(
      signal.aborted ? "AGENT_HISTORY_CANCELLED" : "AGENT_HISTORY_INVALID",
    );
  }
}
