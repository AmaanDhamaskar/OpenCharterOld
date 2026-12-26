import {
  closureApprovalGraphData,
  closureApprovalInputSchema,
  closureApprovalProposalSchema,
  closureApprovalStateSchema,
  type ClosureDecisionJob,
  compileClosureApprovalGraph,
  JournalCheckpointSaver,
  runWithAgentPrivacy,
} from "@opencharter/agent";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { DecisionLineage } from "../invocations/decision-lineage.ts";

export const outcomeSchema = closureApprovalStateSchema.shape.outcome.unwrap();
export type Outcome = z.output<typeof outcomeSchema>;

export function unavailable(): never {
  throw new Error("WORKER_DECISION_CONTINUATION_UNAVAILABLE");
}

export function micros(timestamp: string) {
  const milliseconds = Date.parse(timestamp);
  const fraction = /\.\d{3}(\d{1,3})/u.exec(timestamp)?.[1] ?? "";
  if (!Number.isFinite(milliseconds)) unavailable();
  return BigInt(milliseconds) * 1000n + BigInt(fraction.padEnd(3, "0"));
}

const interrupt = z.tuple([
  z.strictObject({ id: z.string(), value: closureApprovalProposalSchema }),
]);

type CheckpointTuple = NonNullable<
  Awaited<ReturnType<JournalCheckpointSaver["getTuple"]>>
>;

function readScheduledState(
  tuple: CheckpointTuple,
  job: ClosureDecisionJob,
  signal: AbortSignal,
) {
  const deny = async () => unavailable();
  class SnapshotSaver extends JournalCheckpointSaver {
    override async getTuple() {
      // Derive the task from the checkpoint, independently of its writes.
      return { ...tuple, pendingWrites: [] };
    }
  }
  const saver = new SnapshotSaver(
    job.run_id,
    { read: deny, append: deny },
    closureApprovalGraphData,
  );
  const graph = compileClosureApprovalGraph(saver, {
    kind: "decision",
    job,
    signal,
    verify: deny,
    resolve: deny,
    execute: deny,
  });
  return runWithAgentPrivacy(graph, "getState", { ...tuple.config, signal });
}

export async function readClosureHistory(
  saver: JournalCheckpointSaver,
  lineage: DecisionLineage,
  job: ClosureDecisionJob,
  signal: AbortSignal,
) {
  const { decision, root } = lineage;
  const config = saver.invocationConfig();
  const history = saver.list(config);
  let current = await history.next();
  if (current.done) return undefined;
  const head = current.value;

  let saved:
    | {
        checkpointId: string;
        interruptId: string;
        proposal: z.output<typeof closureApprovalProposalSchema>;
        outcome?: Outcome;
        completed: boolean;
      }
    | undefined;
  for (; !current.done; current = await history.next()) {
    const tuple = current.value;
    for (const [taskId, channel, payload] of tuple.pendingWrites ?? []) {
      if (channel !== "__interrupt__") continue;
      if (saved) unavailable();
      const [{ id: interruptId, value: proposal }] = interrupt.parse(payload);
      const channels = tuple.checkpoint.channel_values;
      const { request } = closureApprovalInputSchema.parse({
        request: channels.request,
      });
      if (
        !isDeepStrictEqual(channels.proposal, proposal) ||
        proposal.company_id !== decision.company_id ||
        proposal.run_id !== decision.run_id ||
        proposal.action_id !== root.action_id ||
        proposal.actor_id !== lineage.actor_id ||
        proposal.membership_id !== lineage.membership_id ||
        micros(proposal.membership_updated_at) !==
          micros(lineage.membership_updated_at) ||
        proposal.requestId !== root.request_id ||
        proposal.effect !== lineage.effect ||
        proposal.obligation_id !== lineage.obligation_id ||
        proposal.obligation_revision !== lineage.obligation_revision ||
        proposal.evidence_document_id !== root.evidence_document_id ||
        proposal.evidence_document_version_id !==
          root.evidence_document_version_id ||
        micros(proposal.proposed_at) !== micros(root.proposed_at) ||
        micros(proposal.expires_at) !== micros(root.expires_at) ||
        !isDeepStrictEqual(request, {
          companyId: proposal.company_id,
          runId: proposal.run_id,
          userId: proposal.actor_id,
          membershipId: proposal.membership_id,
          membershipUpdatedAt: request.membershipUpdatedAt,
          requestId: proposal.requestId,
          displayedObligation: {
            id: proposal.obligation_id,
            revision: proposal.obligation_revision,
          },
          selection: {
            obligationId: proposal.obligation_id,
            evidence: {
              document_id: proposal.evidence_document_id,
              document_version_id: proposal.evidence_document_version_id,
            },
          },
        }) ||
        micros(request.membershipUpdatedAt) !==
          micros(proposal.membership_updated_at)
      ) {
        unavailable();
      }

      const write = tuple.pendingWrites?.find(
        ([task, name]) => task === taskId && name === "outcome",
      );
      const outcome = write && outcomeSchema.parse(write[2]);
      const answer = tuple.pendingWrites?.find(
        ([task, name]) => task === taskId && name === "__resume__",
      );
      if (
        (outcome &&
          (outcome.company_id !== proposal.company_id ||
            outcome.run_id !== proposal.run_id ||
            outcome.action_id !== proposal.action_id ||
            !isDeepStrictEqual(answer?.[2], [outcome.decision_id]))) ||
        (!outcome && answer)
      ) {
        unavailable();
      }

      const completed = head !== tuple;
      if (
        completed &&
        (!outcome ||
          head.parentConfig?.configurable?.checkpoint_id !==
            tuple.checkpoint.id ||
          head.pendingWrites?.length ||
          !isDeepStrictEqual(head.checkpoint.channel_values.request, request) ||
          !isDeepStrictEqual(
            head.checkpoint.channel_values.proposal,
            proposal,
          ) ||
          !isDeepStrictEqual(head.checkpoint.channel_values.outcome, outcome))
      ) {
        unavailable();
      }
      const pause = await readScheduledState(tuple, job, signal);
      const [approval] = pause.tasks;
      if (
        pause.tasks.length !== 1 ||
        approval?.name !== "approval" ||
        approval.id !== taskId
      ) {
        unavailable();
      }
      if (completed) {
        const final = await readScheduledState(head, job, signal);
        if (final.tasks.length || final.next.length) unavailable();
      }
      saved = {
        checkpointId: tuple.checkpoint.id,
        interruptId,
        proposal,
        outcome,
        completed,
      };
    }
  }
  return saved;
}

const replacementRecord = z.strictObject({
  version: z.literal(1),
  rootActionId: closureApprovalProposalSchema.shape.action_id,
  outcome: outcomeSchema,
});

export async function readReplacementHistory(
  journal: {
    read(): Promise<{ revision: number; records: readonly string[] }>;
  },
  lineage: DecisionLineage,
) {
  const { revision, records } = await journal.read();
  const actions = new Set<string>();
  const decisions = new Set<string>();
  const jobs = new Set<string>();
  let outcome: Outcome | undefined;
  for (const record of records) {
    const entry = replacementRecord.parse(JSON.parse(record));
    const candidate = entry.outcome;
    if (
      entry.rootActionId !== lineage.root.action_id ||
      candidate.action_id === entry.rootActionId ||
      candidate.company_id !== lineage.decision.company_id ||
      candidate.run_id !== lineage.decision.run_id ||
      actions.has(candidate.action_id) ||
      decisions.has(candidate.decision_id) ||
      jobs.has(candidate.job_id)
    ) {
      unavailable();
    }
    actions.add(candidate.action_id);
    decisions.add(candidate.decision_id);
    jobs.add(candidate.job_id);
    if (
      candidate.action_id === lineage.decision.action_id ||
      candidate.decision_id === lineage.decision.decision_id ||
      candidate.job_id === lineage.decision.job_id
    ) {
      outcome = candidate;
    }
  }
  return { revision, outcome };
}
