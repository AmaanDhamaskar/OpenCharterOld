import { loadMasterKey, type CompanyKeyWrapper } from "@opencharter/signing";
import { createAgentRouteSupabase } from "../http/supabase.ts";
import { agentJobClaimSchema } from "../invocations/index.ts";
import { createWorkerDecisionContinuation } from "../resume/index.ts";
import { createWorkerSweepRunner } from "../sweeps/index.ts";
import { runAgentPolling } from "./polling.ts";
import { createAgentQueue } from "./rpc.ts";

export function createWorkerAgentPoller(
  env: NodeJS.ProcessEnv,
  companyKeys?: CompanyKeyWrapper,
) {
  const company = agentJobClaimSchema.shape.company_id.safeParse(
    env.WORKER_AGENT_POLL_COMPANY_ID?.toLowerCase(),
  );
  const timeZone = env.WORKER_AGENT_COMPLIANCE_TIME_ZONE;
  const lead = env.WORKER_AGENT_COMPLIANCE_LEAD_DAYS ?? "";
  const leadDays = Number(lead);
  if (
    env.WORKER_AGENT_POLL_ENABLED !== "1" ||
    !company.success ||
    !timeZone ||
    !/^[A-Za-z][A-Za-z0-9_+/-]{0,63}$/u.test(timeZone) ||
    !/^\d{1,3}$/u.test(lead) ||
    leadDays > 365
  ) {
    throw new Error();
  }
  new Intl.DateTimeFormat("en", { timeZone });

  const companyId = company.data;
  const queue = createAgentQueue(env, companyId);
  const supabase = createAgentRouteSupabase(env);
  if (!queue || !supabase) throw new Error();
  const journal = {
    companyKeys: companyKeys ?? loadMasterKey(),
    readWrappedCompanyKey(id: string, signal: AbortSignal) {
      if (id !== companyId) throw new Error();
      return supabase.readWrappedCompanyKey(companyId, signal);
    },
  };
  const sweep = createWorkerSweepRunner({
    env,
    journal,
    compliance: { now: () => new Date(), timeZone, leadDays },
  });
  const decision = createWorkerDecisionContinuation({ env, ...journal });
  if (!sweep || !decision) throw new Error();
  const poller = { companyId, queue, sweep, decision };
  return (signal: AbortSignal) => runAgentPolling(poller, signal);
}
