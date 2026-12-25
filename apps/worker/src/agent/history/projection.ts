import {
  matchesAgentBinding,
  type AgentWireEvent,
  type AgentWireRequest,
} from "@opencharter/core";
import { assistantBrowserEventSchema } from "@opencharter/core/agent-browser-events";
import type { verifyClosureHistoryReceipts } from "./actions/index.ts";
import type { ActionReceipt } from "./actions/receipts.ts";
import type { recoverInteractiveAgentHistory } from "./recovery/index.ts";

type Recovery = Awaited<ReturnType<typeof recoverInteractiveAgentHistory>>;
type VerifiedActions = Awaited<ReturnType<typeof verifyClosureHistoryReceipts>>;
type Final = Extract<AgentWireEvent, { type: "final" }>;
type Ledger = Extract<Final["result"], { kind: "ledger_answer" }>["ledger"];

function projectLedger({ question, value, evidence, subjectLabel }: Ledger) {
  const { revision, asOf, lines } = evidence;
  return { question, value, evidence: { revision, asOf, lines }, subjectLabel };
}

function projectAssistantResult(result: Final["result"]) {
  let projected: unknown = result;
  if (result.kind === "ledger_answer") {
    projected = { kind: result.kind, ledger: projectLedger(result.ledger) };
  } else if (result.kind === "record_draft") {
    projected = {
      kind: result.kind,
      ledger: result.ledger ? projectLedger(result.ledger) : null,
      vault: result.vault,
      partialSearch: result.partialSearch,
    };
  }

  const event = assistantBrowserEventSchema.parse({
    type: "final",
    result: projected,
  });
  if (
    event.type !== "final" ||
    event.result.kind === "failure" ||
    event.result.kind === "pending_action"
  ) {
    throw new Error();
  }
  return event.result;
}

function projectAction(receipt: ActionReceipt) {
  const {
    action_id: actionId,
    effect,
    obligation_id: obligationId,
    obligation_revision: obligationRevision,
    evidence_document_id: documentId,
    evidence_document_version_id: versionId,
    proposed_at: proposedAt,
    expires_at: expiresAt,
    status,
    replacement_action_id: replacementActionId,
    decision: action,
    decision_id: decisionId,
    decided_at: decidedAt,
    decided_by: decidedBy,
    reviewed_at: reviewedAt,
    execution_id: executionId,
    executed_at: executedAt,
    executed_obligation_revision: executedRevision,
  } = receipt;

  return {
    actionId,
    effect,
    obligationId,
    obligationRevision,
    evidence: { document_id: documentId, document_version_id: versionId },
    proposedAt,
    expiresAt,
    status,
    replacementActionId,
    decision:
      action && decisionId && decidedAt && decidedBy && reviewedAt
        ? { action, decisionId, decidedAt, decidedBy, reviewedAt }
        : null,
    execution:
      executionId && executedAt && executedRevision !== null
        ? { executionId, executedAt, obligationRevision: executedRevision }
        : null,
  };
}

/** Build the release data from already authenticated and reauthorized evidence. */
export function projectHistory(
  binding: AgentWireRequest["binding"],
  recovery: Recovery,
  verifiedActions: VerifiedActions,
) {
  const { projection, revision, runStatus: status } = recovery;
  const { runId, run } = binding;
  const base = { runId, workspace: run.workspace, task: run.task, status };
  if (!projection) return { ...base, history: null };

  if (
    projection.revision !== revision ||
    !matchesAgentBinding(projection.request.binding, binding)
  ) {
    throw new Error();
  }

  const { command } = projection.request;
  if (projection.kind === "closure") {
    if (command.task !== "compliance_close") throw new Error();
    if (!verifiedActions) {
      // An initial checkpoint alone cannot authorize the selected IDs.
      if (projection.proposal) throw new Error();
      return { ...base, history: null };
    }
    if (verifiedActions.revision !== revision) throw new Error();
    return {
      ...base,
      history: {
        kind: projection.kind,
        input: command,
        actions: verifiedActions.actions.map(({ receipt }) =>
          projectAction(receipt),
        ),
      },
    };
  }

  if (command.task === "compliance_close" || verifiedActions) throw new Error();
  const { complete, result, route, selection } = projection;
  if (status === "succeeded" && (!complete || !result)) throw new Error();
  const output =
    status === "succeeded" && result ? projectAssistantResult(result) : null;
  return {
    ...base,
    history: {
      kind: projection.kind,
      input: { command, selection },
      tool:
        route?.kind === "dispatch"
          ? {
              call: route.call,
              status: output ? ("completed" as const) : ("selected" as const),
            }
          : null,
      output,
    },
  };
}
