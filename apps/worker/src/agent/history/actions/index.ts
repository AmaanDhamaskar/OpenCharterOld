import { closureApprovalProposalSchema } from "@opencharter/agent";
import { agentRunRequestSchema, matchesAgentBinding } from "@opencharter/core";
import { z } from "zod";
import { claimsSchema } from "../../journal/schema.ts";
import { micros, type Outcome, outcomeSchema } from "../../resume/history.ts";
import type { recoverInteractiveAgentHistory } from "../recovery/index.ts";
import {
  type ActionReceipt,
  checkReceiptChain,
  invalid,
  maxActionReceiptBytes,
} from "./receipts.ts";

type Recovery = Awaited<ReturnType<typeof recoverInteractiveAgentHistory>>;
type Registration = Parameters<
  typeof recoverInteractiveAgentHistory
>[0]["registration"];
type ViewerClaims = z.output<typeof claimsSchema>;

const id = closureApprovalProposalSchema.shape.action_id;
const bindingSchema = z.strictObject({
  run: agentRunRequestSchema,
  runId: id,
  requestId: id,
});

type ReceiptLookup = Readonly<{
  p_company_id: string;
  p_actor_id: string;
  p_membership_id: string;
  p_membership_updated_at: string;
  p_run_id: string;
  p_request_id: string;
  p_action_id: string;
  p_obligation_id: string;
  p_obligation_revision: number;
  p_evidence_document_id: string;
  p_evidence_document_version_id: string;
  p_verified_claims: Readonly<ViewerClaims>;
}>;

// T106 supplies the commit-only RPC and bounds a successful UTF-8 body before decoding.
type ReadReceipts = (
  args: ReceiptLookup,
  signal: AbortSignal,
  maxBytes: number,
) => Promise<string>;

function checkOutcome(
  saved: Outcome,
  current: ActionReceipt,
  binding: z.output<typeof bindingSchema>,
) {
  const sameStatus =
    saved.status === current.status ||
    // T123 reports cancellation ahead of an unexecuted approval's expiry.
    (saved.status === "expired" &&
      current.status === "cancelled" &&
      current.decision === "approve");
  if (
    !sameStatus ||
    saved.company_id !== binding.run.companyId ||
    saved.run_id !== binding.runId ||
    saved.action_id !== current.action_id ||
    saved.decision_id !== current.decision_id ||
    saved.review_id !== current.review_id ||
    saved.decided_by !== current.decided_by ||
    saved.replacement_action_id !== current.replacement_action_id ||
    saved.job_id !== current.job_id ||
    saved.execution_id !== current.execution_id
  ) {
    invalid();
  }

  if (saved.status === "executed") {
    const { receipt } = saved;
    if (
      receipt.company_id !== saved.company_id ||
      receipt.run_id !== saved.run_id ||
      receipt.action_id !== saved.action_id ||
      receipt.decision_id !== saved.decision_id ||
      receipt.execution_id !== saved.execution_id ||
      receipt.completed_by !== saved.decided_by ||
      receipt.obligation_id !== current.obligation_id ||
      receipt.obligation_revision !== current.executed_obligation_revision ||
      receipt.evidence_document_id !== current.evidence_document_id ||
      receipt.evidence_document_version_id !==
        current.evidence_document_version_id ||
      !current.executed_at ||
      micros(receipt.executed_at) !== micros(current.executed_at)
    ) {
      invalid();
    }
  }
}

const deadlineMs = 10_000;

/** Verify private evidence for T106. The caller owns live authorization and release. */
export async function verifyClosureHistoryReceipts({
  recovery,
  registration,
  viewerClaims,
  readReceipts,
  signal: cancellation,
}: {
  recovery: Recovery;
  registration: Registration;
  viewerClaims: ViewerClaims;
  readReceipts: ReadReceipts;
  signal: AbortSignal;
}) {
  const deadline = performance.now() + deadlineMs;
  const signal = AbortSignal.any([
    cancellation,
    AbortSignal.timeout(deadlineMs),
  ]);
  try {
    const claims = claimsSchema.parse(viewerClaims);
    const check = () => {
      signal.throwIfAborted();
      if (performance.now() >= deadline || Date.now() >= claims.exp * 1000)
        invalid();
    };
    check();
    const binding = bindingSchema.parse(registration.binding);
    const { run, runId, requestId } = binding;
    if (run.task !== "compliance_close" || claims.sub !== run.userId) invalid();

    const { projection, revision, replacementOutputs, runStatus } = recovery;
    if (!projection) {
      if (replacementOutputs.length) invalid();
      return undefined;
    }
    if (
      projection.kind !== "closure" ||
      projection.revision !== revision ||
      !matchesAgentBinding(projection.request.binding, binding) ||
      projection.request.command.task !== "compliance_close"
    ) {
      invalid();
    }

    const { proposal: root, pause, decisionId, outcome, complete } = projection;
    if (!root) {
      if (
        pause ||
        decisionId ||
        outcome ||
        complete ||
        replacementOutputs.length
      ) {
        invalid();
      }
      return undefined;
    }

    const proposal = closureApprovalProposalSchema.parse(root);
    const { command } = projection.request;
    if (
      proposal.company_id !== run.companyId ||
      proposal.run_id !== runId ||
      proposal.actor_id !== run.userId ||
      proposal.membership_id !== run.membershipId ||
      micros(proposal.membership_updated_at) !==
        micros(run.membershipUpdatedAt) ||
      proposal.requestId !== requestId ||
      proposal.obligation_id !== command.obligationId ||
      proposal.obligation_revision !== command.obligationRevision ||
      proposal.evidence_document_id !== command.evidence.document_id ||
      proposal.evidence_document_version_id !==
        command.evidence.document_version_id ||
      (!pause && (decisionId || outcome || replacementOutputs.length)) ||
      (outcome && outcome.decision_id !== decisionId) ||
      (complete && !outcome)
    ) {
      invalid();
    }

    // The replacement job has its own journal outcome for its action.
    if (replacementOutputs.length > 31) invalid();
    const outputs = new Map<string, Outcome>();
    if (outcome) outputs.set(proposal.action_id, outcomeSchema.parse(outcome));
    for (const output of replacementOutputs) {
      const saved = outcomeSchema.parse(output.outcome);
      if (
        output.rootActionId !== proposal.action_id ||
        saved.action_id === proposal.action_id ||
        outputs.has(saved.action_id)
      ) {
        invalid();
      }
      outputs.set(saved.action_id, saved);
    }
    check();
    const body = await readReceipts(
      {
        p_company_id: run.companyId,
        p_actor_id: run.userId,
        p_membership_id: run.membershipId,
        p_membership_updated_at: run.membershipUpdatedAt,
        p_run_id: runId,
        p_request_id: requestId,
        p_action_id: proposal.action_id,
        p_obligation_id: proposal.obligation_id,
        p_obligation_revision: proposal.obligation_revision,
        p_evidence_document_id: proposal.evidence_document_id,
        p_evidence_document_version_id: proposal.evidence_document_version_id,
        p_verified_claims: claims,
      },
      signal,
      maxActionReceiptBytes,
    );
    check();

    const receipts = checkReceiptChain(body, proposal, runStatus);
    const [rootReceipt] = receipts;
    if (
      (decisionId !== undefined && decisionId !== rootReceipt.decision_id) ||
      (rootReceipt.job_status === "succeeded" && !complete)
    ) {
      invalid();
    }

    const actions = receipts.map((receipt) => {
      const saved = outputs.get(receipt.action_id);
      if (saved) {
        checkOutcome(saved, receipt, binding);
        outputs.delete(receipt.action_id);
      } else if (
        receipt.status === "executed" ||
        receipt.job_status === "succeeded"
      ) {
        // Require journal evidence of execution or durable continuation.
        invalid();
      }
      return { receipt, journalOutcome: saved?.status ?? null };
    });
    if (outputs.size) invalid();
    check();
    return {
      revision,
      actions,
      graph: {
        paused: !!pause && !decisionId,
        decisionSaved: !!decisionId,
        complete,
      },
    };
  } catch {
    if (cancellation.aborted) throw new Error("AGENT_HISTORY_CANCELLED");
    invalid();
  }
}
