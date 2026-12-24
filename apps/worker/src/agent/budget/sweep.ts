import type { ModelSettings } from "@opencharter/agent";
import type { OwnedSweepBudget } from "../invocations/sweep-budget.ts";
import { createMeteredModelCall, sharedModelRunHalt } from "./index.ts";
import { confirmReservation, type ModelCallIdentity } from "./rpc.ts";

export const sweepModelTask = "drafting";

export function createSweepGuardedModelCall(
  { run, runId, database }: OwnedSweepBudget,
  settings: ModelSettings,
) {
  const { companyId } = run;
  function callArgs<T extends ModelCallIdentity>(args: T) {
    const { p_company_id, p_run_id, ...call } = args;
    if (p_company_id !== companyId || p_run_id !== runId) throw new Error();
    return call;
  }

  return createMeteredModelCall({
    identify: (callId) => ({
      p_company_id: companyId,
      p_run_id: runId,
      p_call_id: callId,
    }),
    settings,
    task: sweepModelTask,
    awaitAccountingCleanup: true,
    runHalt: sharedModelRunHalt(companyId, runId),
    database: {
      reserve: (args, activity) => database.reserve(callArgs(args), activity),
      settle: (args, activity) => database.settle(callArgs(args), activity),
      confirm: (args, receipt, state, activity) =>
        confirmReservation(
          database.reserve(callArgs(args), activity),
          args,
          receipt,
          state,
        ),
      check: database.check,
    },
  });
}
