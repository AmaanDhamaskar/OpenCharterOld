import {
  createComplianceSweepGraph,
  createRecordIntegritySweepGraph,
  type GraphData,
  JournalCheckpointSaver,
  type SweepAdapters,
} from "@opencharter/agent";
import type { RunInvocationOwnership } from "../checkpoints/invoke.ts";
import { createLeasedCheckpointStorage } from "../checkpoints/leased.ts";
import type { DecisionLineage } from "../invocations/decision-lineage.ts";
import {
  agentJobClaimSchema,
  createAgentInvocationGuard,
  type TrackJobCleanup,
} from "../invocations/index.ts";
import type { LeasedJournalKeyOptions } from "../journal/leased.ts";
import { createWorkerSweepExplainer } from "../models/index.ts";

type Guard = NonNullable<ReturnType<typeof createAgentInvocationGuard>>;
type Storage = ReturnType<typeof createLeasedCheckpointStorage>;
type SweepFacts = Omit<
  Awaited<ReturnType<Guard["sweepFacts"]>>,
  "budgetBinding"
>;

type SweepOperations = Pick<
  SweepAdapters,
  "readCurrent" | "preview" | "file" | "readReceipt"
>;
export type BindSweepOperations = (
  context: Readonly<{
    binding: Readonly<SweepAdapters["binding"]>;
    facts: SweepFacts;
    history: Storage["history"];
    ownership: RunInvocationOwnership;
  }>,
) => Promise<SweepOperations> | SweepOperations;

type RunDecision<Result> = (
  context: Readonly<{
    lineage: DecisionLineage;
    readLineage(): Promise<DecisionLineage>;
    checkpointSaver(data: GraphData): JournalCheckpointSaver;
    outputJournal: Storage["outputJournal"];
    ownership: RunInvocationOwnership;
  }>,
) => Promise<{ result: Result; durableLineage?: DecisionLineage }>;

function parseClaim(receipt: unknown) {
  const claim = agentJobClaimSchema.safeParse(receipt);
  if (!claim.success) throw new Error("AGENT_INVOCATION_UNAVAILABLE");
  return Object.freeze(claim.data);
}

export function createAgentJobAdapters({
  guard,
  journal,
  env = process.env,
}: {
  guard: Guard;
  journal: LeasedJournalKeyOptions;
  env?: NodeJS.ProcessEnv;
}) {
  function storage(
    claim: ReturnType<typeof parseClaim>,
    ownership: RunInvocationOwnership,
  ) {
    return createLeasedCheckpointStorage(guard, ownership, {
      ...journal,
      companyId: claim.company_id,
      runId: claim.run_id,
    });
  }

  return {
    async runSweep(
      receipt: unknown,
      signal: AbortSignal,
      bindOperations: BindSweepOperations,
      trackCleanup?: TrackJobCleanup,
    ) {
      const claim = parseClaim(receipt);
      if (
        claim.kind !== "record_integrity_sweep" &&
        claim.kind !== "compliance_sweep"
      ) {
        throw new Error("AGENT_INVOCATION_UNAVAILABLE");
      }

      const compile =
        claim.kind === "record_integrity_sweep"
          ? createRecordIntegritySweepGraph
          : createComplianceSweepGraph;
      const { result } = await guard.verifiedJob(
        claim,
        signal,
        async (ownership) => {
          const { signal, verify } = ownership;
          const { budgetBinding, ...facts } = await guard.sweepFacts(
            ownership,
            signal,
          );
          const { grant } = facts.snapshot;
          const binding = Object.freeze({
            companyId: grant.companyId,
            runId: budgetBinding.run_id,
            jobId: budgetBinding.job_id,
            attempt: budgetBinding.attempt,
            workspace: facts.snapshot.workspace,
            userId: grant.userId,
            membershipId: grant.membershipId,
            membershipUpdatedAt: grant.membershipUpdatedAt,
          });
          const { journal, outputJournal, history } = storage(claim, ownership);
          const explain = await createWorkerSweepExplainer({
            guard,
            ownership,
            binding: budgetBinding,
            env,
          });
          await verify(signal);
          const operations = await bindOperations(
            Object.freeze({
              binding,
              facts: Object.freeze(facts),
              history,
              ownership,
            }),
          );
          await verify(signal);

          // Select capabilities explicitly. Graph options cannot supply authority.
          const graph = compile({
            binding,
            journal,
            outputJournal,
            signal,
            verify,
            explain,
            readCurrent: operations.readCurrent,
            preview: operations.preview,
            file: operations.file,
            readReceipt: operations.readReceipt,
          });
          const result = await graph.run();
          await verify(signal);
          return result;
        },
        { finish: () => "succeeded", trackCleanup },
      );
      return result;
    },

    async runDecision<Result>(
      receipt: unknown,
      signal: AbortSignal,
      run: RunDecision<Result>,
      trackCleanup?: TrackJobCleanup,
    ) {
      const claim = parseClaim(receipt);
      if (claim.kind !== "action_resume") {
        throw new Error("AGENT_INVOCATION_UNAVAILABLE");
      }

      const { result, settlement } = await guard.verifiedJob(
        claim,
        signal,
        async (ownership) => {
          const { signal, verify } = ownership;
          const { journal, outputJournal } = storage(claim, ownership);
          const readLineage = () => guard.decisionLineage(ownership, signal);
          const lineage = await readLineage();
          const { result, durableLineage } = await run(
            Object.freeze({
              lineage,
              readLineage,
              checkpointSaver: (data: GraphData) =>
                new JournalCheckpointSaver(claim.run_id, journal, data),
              outputJournal,
              ownership,
            }),
          );
          await verify(signal);
          return { result, durableLineage };
        },
        { durableResult: ({ durableLineage }) => durableLineage, trackCleanup },
      );
      return { result: result.result, settlement };
    },
  };
}
