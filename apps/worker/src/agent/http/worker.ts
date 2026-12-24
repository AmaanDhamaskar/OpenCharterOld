import { loadMasterKey } from "@opencharter/signing";
import { createWorkerAssistant } from "../assistant/index.ts";
import { createWorkerClosure } from "../closure/index.ts";
import { agentBrokerSecretPattern, type AgentRouteOptions } from "./route.ts";
import { createAgentRouteSupabase } from "./supabase.ts";

// The worker uses Node's native TypeScript loader for the pure M2 interpreter
// in the web package. Keep the Next.js package outside the NodeNext typecheck.
const financingModule = new URL(
  "../../../../web/lib/equity/simulator-question.ts",
  import.meta.url,
);

type FinancingModule = {
  interpretFinancingQuestion(question: string): Promise<unknown>;
};

export async function interpretFinancingOffline(
  question: string,
  signal: AbortSignal,
): Promise<unknown> {
  signal.throwIfAborted();
  const offline: FinancingModule = await import(financingModule.href);
  signal.throwIfAborted();
  const result = await offline.interpretFinancingQuestion(question);
  signal.throwIfAborted();
  return result;
}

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
      interpretFinancingOffline,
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
