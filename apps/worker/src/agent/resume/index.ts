import {
  closureApprovalGraphData,
  compileClosureApprovalGraph,
  verifyClosureApprovalDecision,
} from "@opencharter/agent";
import { isDeepStrictEqual } from "node:util";
import { createAgentActionExecutor } from "../actions/index.ts";
import { actionJob } from "../actions/schema.ts";
import type { DecisionLineage } from "../invocations/decision-lineage.ts";
import { createAgentInvocationGuard } from "../invocations/index.ts";
import { createAgentJobAdapters } from "../jobs/index.ts";
import type { JournalKeyOptions } from "../journal/index.ts";
import {
  micros,
  type Outcome,
  outcomeSchema,
  readClosureHistory,
  readReplacementHistory,
  unavailable,
} from "./history.ts";

function lineageIdentity(lineage: DecisionLineage) {
  const { decision } = lineage;
  return [
    decision.company_id,
    decision.run_id,
    decision.job_id,
    decision.action_id,
    decision.decision_id,
    decision.review_id,
    decision.decided_by,
    decision.replacement_action_id,
    lineage.actor_id,
    lineage.membership_id,
    lineage.membership_updated_at,
    lineage.effect,
    lineage.obligation_id,
    lineage.obligation_revision,
    lineage.root,
    lineage.evidence_document_id,
    lineage.evidence_document_version_id,
  ];
}

function verifyOutcome(
  outcome: Outcome,
  lineage: DecisionLineage,
  approvalWindow?: { proposed_at: string; expires_at: string },
) {
  const { receipt, ...decision } =
    outcome.status === "executed"
      ? outcome
      : { ...outcome, receipt: undefined };
  if (!isDeepStrictEqual(decision, lineage.decision)) unavailable();
  if (
    receipt &&
    (receipt.company_id !== decision.company_id ||
      receipt.run_id !== decision.run_id ||
      receipt.action_id !== decision.action_id ||
      receipt.decision_id !== decision.decision_id ||
      receipt.execution_id !== decision.execution_id ||
      receipt.completed_by !== decision.decided_by ||
      receipt.obligation_id !== lineage.obligation_id ||
      receipt.obligation_revision !== lineage.obligation_revision + 1 ||
      receipt.evidence_document_id !== lineage.evidence_document_id ||
      receipt.evidence_document_version_id !==
        lineage.evidence_document_version_id ||
      (approvalWindow &&
        (micros(receipt.executed_at) < micros(approvalWindow.proposed_at) ||
          micros(receipt.executed_at) >= micros(approvalWindow.expires_at))))
  ) {
    unavailable();
  }
}

/** Continue only the T30 claim supplied by the private worker. */
export function createWorkerDecisionContinuation({
  env,
  ...journal
}: JournalKeyOptions & { env: NodeJS.ProcessEnv }) {
  const guard = createAgentInvocationGuard(env);
  const executeClaim = createAgentActionExecutor(env);
  if (!guard || !executeClaim) return null;
  const adapters = createAgentJobAdapters({ guard, journal, env });

  return async function continueDecision(
    receipt: unknown,
    signal: AbortSignal,
  ) {
    try {
      const claim = Object.freeze(actionJob.parse(receipt));
      const job = {
        company_id: claim.company_id,
        run_id: claim.run_id,
        job_id: claim.job_id,
        decision_id: claim.decision_id,
      };
      const { settlement } = await adapters.runDecision(
        claim,
        signal,
        async ({
          lineage,
          readLineage,
          checkpointSaver,
          outputJournal,
          ownership,
        }) => {
          const signal = ownership.signal;
          const verify = () => ownership.verify(signal);
          const saver = checkpointSaver(closureApprovalGraphData);
          const readHistory = () =>
            readClosureHistory(saver, lineage, job, signal);
          const history = await readHistory();
          if (!history) return { result: undefined };
          const isRoot = lineage.decision.action_id === lineage.root.action_id;
          if (
            !isRoot &&
            history.outcome &&
            history.outcome.status !== "edited"
          ) {
            unavailable();
          }
          const replacement = await readReplacementHistory(
            outputJournal,
            lineage,
          );
          if (isRoot && replacement.outcome) unavailable();

          let latest = lineage;
          const readCurrentLineage = async () => {
            try {
              return await readLineage();
            } catch {
              // T68 and T101 can observe opposite sides of the expiry boundary.
              if (latest.decision.status !== "approved") unavailable();
              await verify();
              const current = await readLineage();
              if (current.decision.status !== "expired") unavailable();
              return current;
            }
          };
          const refresh = async () => {
            const current = await readCurrentLineage();
            if (
              !isDeepStrictEqual(
                lineageIdentity(current),
                lineageIdentity(lineage),
              ) ||
              (latest.decision.status !== "approved" &&
                !isDeepStrictEqual(current.decision, latest.decision))
            ) {
              unavailable();
            }
            latest = current;
            return current;
          };

          let confirmed: Outcome | undefined;
          const confirmExecution = async () => {
            const before = await refresh();
            if (
              before.decision.status !== "approved" &&
              before.decision.status !== "executed"
            ) {
              return outcomeSchema.parse(before.decision);
            }

            // T26 owns effect dispatch and independently confirms its receipt.
            await verify();
            const result = await executeClaim(claim, signal);
            const after = await refresh();
            // Expiry can occur after either resolver but before the effect RPC.
            if (
              result.status === "unavailable" &&
              after.decision.status === "expired"
            ) {
              return outcomeSchema.parse(after.decision);
            }
            const outcome = outcomeSchema.parse(result);
            verifyOutcome(outcome, after, isRoot ? after.root : undefined);
            confirmed = outcome;
            return outcome;
          };

          let durable: Outcome;
          if (isRoot) {
            if (!history.completed) {
              const exact = await refresh();
              const answer = verifyClosureApprovalDecision(
                history.proposal,
                job,
                exact.decision,
              );
              if (history.outcome) {
                verifyOutcome(history.outcome, exact, exact.root);
              }
              const graph = compileClosureApprovalGraph(saver, {
                kind: "decision",
                job,
                signal,
                verify,
                resolve: async () => (await refresh()).decision,
                execute: confirmExecution,
              });
              await verify();
              await saver.resume(
                graph,
                history.checkpointId,
                history.interruptId,
                answer,
                signal,
              );
            }
            const saved = await readHistory();
            if (!saved?.completed || !saved.outcome) unavailable();
            durable = saved.outcome;
          } else {
            // The immutable edit links are verified by T101. The replacement
            // writes a separate result and never supplies the pause's answer.
            if (!replacement.outcome) {
              const outcome = await confirmExecution();
              await outputJournal.append(
                replacement.revision,
                JSON.stringify({
                  version: 1,
                  rootActionId: lineage.root.action_id,
                  outcome,
                }),
              );
            }
            const saved = await readReplacementHistory(outputJournal, lineage);
            if (!saved.outcome) unavailable();
            durable = saved.outcome;
          }

          const current = await refresh();
          verifyOutcome(durable, current, isRoot ? current.root : undefined);
          if (durable.status === "executed") {
            const execution = confirmed ?? (await confirmExecution());
            if (!isDeepStrictEqual(durable, execution)) unavailable();
          }
          // Only the latest T108 lineage can select atomic job settlement.
          return { result: undefined, durableLineage: latest };
        },
      );
      return { settlement };
    } catch {
      unavailable();
    }
  };
}
