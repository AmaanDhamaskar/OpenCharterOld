import "server-only";

import { createStandaloneSupabaseFetch } from "@opencharter/core/server/standalone-verified-fetch";
import { supabaseConfig } from "../auth/config.ts";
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

function createOfflineQuestionTransport(
  origin: string | undefined,
  onRefusal?: (error: AgentRunError) => void,
) {
  const configuredOrigin = origin ?? supabaseConfig()?.url;
  if (!configuredOrigin) throw new AgentRunError("unavailable");

  let refused = false;
  function checkBeforeFetch() {
    if (refused || process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
      throw new AgentRunError("unavailable");
  }

  checkBeforeFetch();
  try {
    const verifiedFetch = createStandaloneSupabaseFetch(configuredOrigin);
    const requestFetch: typeof fetch = async (input, init) => {
      checkBeforeFetch();
      try {
        return await verifiedFetch(input, init);
      } catch {
        // Auth can retry a rejected refresh. Close the operation immediately
        // and keep any later SDK attempts from dispatching.
        refused = true;
        const error = new AgentRunError("unavailable");
        onRefusal?.(error);
        throw error;
      }
    };
    return { checkBeforeFetch, requestFetch };
  } catch {
    throw new AgentRunError("unavailable");
  }
}

export function createFinancingQuestionTransport(
  mode: FinancingQuestionMode,
  origin?: string,
) {
  return mode === "agent"
    ? createAgentSupabaseTransport(origin)
    : createOfflineQuestionTransport(origin);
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
    let onRefusal: ((error: AgentRunError) => void) | undefined;
    const refusal =
      mode === "offline"
        ? new Promise<never>((_, reject) => {
            onRefusal = reject;
          })
        : null;
    const transport = refusal
      ? createOfflineQuestionTransport(origin, onRefusal)
      : createFinancingQuestionTransport(mode, origin);
    function checkBeforeFetch() {
      check();
      transport.checkBeforeFetch();
    }

    const pending = operation({
      signal,
      checkBeforeFetch,
      requestFetch: transport.requestFetch,
    });
    const result = await (refusal ? Promise.race([pending, refusal]) : pending);
    checkBeforeFetch();
    return result;
  });
}
