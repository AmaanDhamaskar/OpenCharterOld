import type { SweepAdapters } from "@opencharter/agent";
import {
  agentJobClaimSchema,
  createAgentInvocationGuard,
  type TrackJobCleanup,
} from "../invocations/index.ts";
import {
  type BindSweepOperations,
  createAgentJobAdapters,
} from "../jobs/index.ts";
import type { LeasedJournalKeyOptions } from "../journal/leased.ts";
import {
  createSweepDetectorInputReader,
  type SweepComplianceClock,
} from "./detector-inputs.ts";
import { createSweepFindingRpc, type SweepFindingCall } from "./finding-rpc.ts";

/** Run one private, leased sweep using the T58 job lifecycle. */
export function createWorkerSweepRunner({
  journal,
  compliance,
  env = process.env,
}: {
  journal: LeasedJournalKeyOptions;
  compliance: SweepComplianceClock;
  env?: NodeJS.ProcessEnv;
}) {
  const guard = createAgentInvocationGuard(env);
  const rpc = createSweepFindingRpc(env);
  if (!guard || !rpc) return null;

  const jobs = createAgentJobAdapters({ guard, journal, env });
  return async (
    receipt: unknown,
    signal: AbortSignal,
    trackCleanup?: TrackJobCleanup,
  ) => {
    const parsed = agentJobClaimSchema.safeParse(receipt);
    if (
      !parsed.success ||
      (parsed.data.kind !== "record_integrity_sweep" &&
        parsed.data.kind !== "compliance_sweep")
    ) {
      throw new Error("AGENT_INVOCATION_UNAVAILABLE");
    }

    const claim = Object.freeze(parsed.data);
    const bindOperations: BindSweepOperations = ({ binding, ownership }) => {
      const readCurrent = createSweepDetectorInputReader({
        binding,
        readSweepFacts: (signal) => guard.sweepFacts(ownership, signal),
        companyKeys: journal.companyKeys,
        compliance,
      });
      const scope = {
        p_company_id: claim.company_id,
        p_run_id: claim.run_id,
        p_job_id: claim.job_id,
        p_lease_token: claim.lease_token,
      };

      // T32 locks the job lease and enrolled authority itself. T78 also checks
      // the invocation fence on either side of each separate T32 request.
      const exchange = async (call: SweepFindingCall, signal: AbortSignal) => {
        const cancellation = AbortSignal.any([signal, ownership.signal]);
        await ownership.verify(cancellation);
        cancellation.throwIfAborted();
        const reply = await rpc(call, cancellation).finally(() =>
          ownership.verify(cancellation),
        );
        cancellation.throwIfAborted();
        return reply;
      };

      return {
        readCurrent,
        preview: (p_fact, signal) =>
          exchange(
            { operation: "preview", args: { ...scope, p_fact } },
            signal,
          ),
        file: (p_fact, p_filing_id, signal) =>
          exchange(
            { operation: "file", args: { ...scope, p_fact, p_filing_id } },
            signal,
          ),
        readReceipt: (p_fact, p_filing_id, signal) =>
          exchange(
            {
              operation: "readReceipt",
              args: { ...scope, p_fact, p_filing_id },
            },
            signal,
          ),
      } satisfies Pick<
        SweepAdapters,
        "readCurrent" | "preview" | "file" | "readReceipt"
      >;
    };
    return jobs.runSweep(claim, signal, bindOperations, trackCleanup);
  };
}
