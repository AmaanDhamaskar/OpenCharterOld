import { loadMasterKey, type CompanyKeyWrapper } from "@opencharter/signing";
import { agentBrokerSecretPattern } from "../http/route.ts";
import type { AgentHistoryRouteOptions } from "./http.ts";
import { createWorkerAgentHistory } from "./index.ts";

export function createWorkerAgentHistoryOptions(
  env: NodeJS.ProcessEnv,
  companyKeys?: CompanyKeyWrapper,
): AgentHistoryRouteOptions {
  const brokerSecret = env.WORKER_SECRET;
  const gateway = env.NEXT_PUBLIC_SUPABASE_URL;
  if (
    env.WORKER_AGENT_HISTORY_ENABLED !== "1" ||
    !gateway ||
    env.AGENT_INVOCATION_COMMIT_ONLY_GATEWAY !== gateway ||
    !brokerSecret ||
    !agentBrokerSecretPattern.test(brokerSecret)
  ) {
    return {};
  }

  try {
    const read = createWorkerAgentHistory({
      env,
      companyKeys: companyKeys ?? loadMasterKey(),
    });
    if (read) return { worker: { brokerSecret, read } };
  } catch {
    // Keep configuration diagnostics private.
  }
  return {};
}
