import { actionJob, actionResolution, closureReceipt } from "./schema.ts";
import { createActionTransport } from "./transport.ts";

const unavailable = Object.freeze({ status: "unavailable" as const });

// The caller passes a claim obtained by the private worker from T30.
export function createAgentActionExecutor(
  env: NodeJS.ProcessEnv,
  timeoutMs?: number,
) {
  const transport = createActionTransport(env, timeoutMs);
  if (!transport) return null;

  return async function executeClaimedAction(
    claim: unknown,
    signal?: AbortSignal,
  ) {
    try {
      const job = actionJob.parse(claim);
      const args = {
        p_company_id: job.company_id,
        p_run_id: job.run_id,
        p_job_id: job.job_id,
        p_lease_token: job.lease_token,
      };
      const resolve = async () => {
        const result = actionResolution.parse(
          await transport.resolve(args, signal),
        );
        if (
          result.company_id !== job.company_id ||
          result.run_id !== job.run_id ||
          result.job_id !== job.job_id ||
          result.decision_id !== job.decision_id ||
          result.replacement_action_id === result.action_id ||
          Object.values(result).includes(job.lease_token)
        ) {
          throw new Error();
        }
        return result;
      };

      const action = await resolve();
      if (action.status !== "approved" && action.status !== "executed") {
        return action;
      }

      const receipt = closureReceipt.parse(
        await transport.execute(
          {
            ...args,
            p_action_id: action.action_id,
            p_decision_id: action.decision_id,
          },
          signal,
        ),
      );
      if (
        receipt.company_id !== action.company_id ||
        receipt.run_id !== action.run_id ||
        receipt.action_id !== action.action_id ||
        receipt.decision_id !== action.decision_id ||
        receipt.completed_by !== action.decided_by ||
        Object.values(receipt).includes(job.lease_token) ||
        (action.status === "executed" &&
          receipt.execution_id !== action.execution_id)
      ) {
        return unavailable;
      }

      // A separate lease-bound transaction must see the committed execution.
      const committed = await resolve();
      if (
        committed.status !== "executed" ||
        committed.action_id !== action.action_id ||
        committed.review_id !== action.review_id ||
        committed.decided_by !== action.decided_by ||
        committed.execution_id !== receipt.execution_id
      ) {
        return unavailable;
      }
      return { ...committed, receipt };
    } catch {
      return unavailable;
    }
  };
}
