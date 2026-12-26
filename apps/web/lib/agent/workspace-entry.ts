import "server-only";

import { fetchFromSupabase } from "../auth/supabase.ts";
import {
  AgentRunError,
  createAgentSupabaseTransport,
  withAgentRunDeadline,
} from "./run/request-transport.ts";

export {
  isAgentWorkspaceEntry,
  isFinancingQuestionEntry,
} from "./workspace-path.ts";

export const agentWorkspaceHeader = "x-opencharter-agent-workspace-entry";
export const sharedWorkspaceEntry = "shared";
export const offlineQuestionEntry = "offline-question";

export type FinancingQuestionMode = "agent" | "offline";

export function financingQuestionMode(): FinancingQuestionMode {
  return process.env.WEB_FINANCING_QUESTION_OFFLINE_ONLY === "1" ||
    !process.env.VAULT_WORKER_ORIGIN
    ? "offline"
    : "agent";
}

export function createFinancingQuestionTransport(
  mode: FinancingQuestionMode,
  origin?: string,
) {
  if (mode === "agent") return createAgentSupabaseTransport(origin);

  function checkBeforeFetch() {
    if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
      throw new AgentRunError("unavailable");
  }

  checkBeforeFetch();
  const requestFetch: typeof fetch = (input, init) => {
    checkBeforeFetch();
    return fetchFromSupabase(input, init);
  };
  return { checkBeforeFetch, requestFetch };
}

type PageTransport = ReturnType<typeof createAgentSupabaseTransport> & {
  signal: AbortSignal;
};

export function withAgentPageTransport<T>(
  origin: string | undefined,
  cancellation: AbortSignal,
  operation: (transport: PageTransport) => Promise<T>,
  mode: FinancingQuestionMode = "agent",
) {
  return withAgentRunDeadline(cancellation, async ({ signal, check }) => {
    const transport = createFinancingQuestionTransport(mode, origin);
    function checkBeforeFetch() {
      check();
      transport.checkBeforeFetch();
    }

    const result = await operation({
      signal,
      checkBeforeFetch,
      requestFetch: transport.requestFetch,
    });
    checkBeforeFetch();
    return result;
  });
}
