import "server-only";

import { createStandaloneSupabaseFetch } from "@opencharter/core/server/standalone-verified-fetch";
import { supabaseConfig } from "../auth/config.ts";
import {
  AgentRunError,
  createAgentSupabaseTransport,
  withAgentRunDeadline,
} from "./run/request-transport.ts";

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

function decodeSegment(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function pageSegments(pathname: string) {
  // Next can present a segment prefetch with the final .rsc already stripped.
  const pagePath = pathname
    .replace(/\.segments\/.+\.segment(?:\.rsc)?$/u, "")
    .replace(/\.rsc$/u, "")
    .replace(/\/$/u, "");
  return pagePath.slice(1).split("/");
}

export function isFinancingQuestionEntry(pathname: string) {
  const segments = pageSegments(pathname);
  const [first, second, third] = segments.map(decodeSegment);
  return (
    segments.length === 3 &&
    first === "equity" &&
    second === "simulator" &&
    third === "question"
  );
}

export function isAgentWorkspaceEntry({
  pathname,
  searchParams,
}: {
  pathname: string;
  searchParams: URLSearchParams;
}) {
  const segments = pageSegments(pathname);
  const [first, second] = segments.slice(0, 2).map(decodeSegment);
  if (segments.length === 1)
    return first === "agent-history" || first === "inbox";
  if (second === "findings") return segments.length <= 3;
  return (
    segments.length === 3 &&
    first === "compliance" &&
    second === "obligations" &&
    segments[2] !== "new" &&
    searchParams.has("mode", "propose")
  );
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
    const result = await (refusal
      ? Promise.race([pending, refusal.promise])
      : pending);
    checkBeforeFetch();
    return result;
  });
}
