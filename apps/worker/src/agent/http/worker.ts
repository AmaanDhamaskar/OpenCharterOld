import { loadMasterKey } from "@opencharter/signing";
import { interpretFinancingQuestion } from "../../../../web/lib/equity/simulator-question.ts";
import { createWorkerAssistant } from "../assistant/index.ts";
import { createWorkerClosure } from "../closure/index.ts";
import { agentBrokerSecretPattern, type AgentRouteOptions } from "./route.ts";
import { createAgentRouteSupabase } from "./supabase.ts";

export function createWorkerAgentOptions(
  env: NodeJS.ProcessEnv,
): AgentRouteOptions {
  const brokerSecret = env.WORKER_SECRET;
  if (
    env.WORKER_AGENT_RUN_ENABLED !== "1" ||
    !brokerSecret ||
    !agentBrokerSecretPattern.test(brokerSecret)
  ) {
    return {};
  }

  const supabase = createAgentRouteSupabase(env);
  if (!supabase) return {};
  try {
    const options = {
      env,
      companyKeys: loadMasterKey(),
      readWrappedCompanyKey: supabase.readWrappedCompanyKey,
    };
    const assistant = createWorkerAssistant({
      ...options,
      interpretFinancingOffline: async (question, signal) => {
        signal.throwIfAborted();
        const result = await interpretFinancingQuestion(question);
        signal.throwIfAborted();
        return result;
      },
    });
    const closure = createWorkerClosure(options);
    if (!assistant || !closure) return {};
    return {
      worker: {
        brokerSecret,
        confirmRegistration: supabase.confirmRegistration,
        assistant,
        closure,
      },
    };
  } catch {
    return {};
  }
}
