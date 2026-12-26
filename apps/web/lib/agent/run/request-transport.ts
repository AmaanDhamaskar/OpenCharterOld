import "server-only";

import { hasUnsafeAgentNetworkDiagnostics } from "@opencharter/core/server/agent-network-diagnostics";
import { createAgentSupabaseFetch } from "@opencharter/core/server/agent-verified-fetch";
import { supabaseConfig } from "../../auth/config.ts";

type AgentRunErrorCode =
  | "invalid_request"
  | "unauthenticated"
  | "forbidden"
  | "unavailable"
  | "cancelled"
  | "timeout";

export class AgentRunError extends Error {
  readonly code: AgentRunErrorCode;

  constructor(code: AgentRunErrorCode) {
    super(code);
    this.name = "AgentRunError";
    this.code = code;
  }
}

export function requireSafeAgentSupabaseTransport() {
  if (
    process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0" ||
    hasUnsafeAgentNetworkDiagnostics()
  ) {
    throw new AgentRunError("unavailable");
  }
}

export function createAgentSupabaseTransport(origin = supabaseConfig()?.url) {
  requireSafeAgentSupabaseTransport();
  if (!origin) throw new AgentRunError("unavailable");
  try {
    return {
      checkBeforeFetch: requireSafeAgentSupabaseTransport,
      requestFetch: createAgentSupabaseFetch(origin),
    };
  } catch {
    throw new AgentRunError("unavailable");
  }
}

export type RunActivity = {
  signal: AbortSignal;
  check: () => void;
};

const timeoutMs = 10_000;

export async function withAgentRunDeadline<T>(
  cancellation: AbortSignal,
  operation: (activity: RunActivity) => Promise<T>,
): Promise<T> {
  const deadline = performance.now() + timeoutMs;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = AbortSignal.any([cancellation, timeout]);
  let stop: (() => void) | undefined;
  const check = () => {
    if (cancellation.aborted) throw new AgentRunError("cancelled");
    if (timeout.aborted || performance.now() >= deadline)
      throw new AgentRunError("timeout");
  };
  try {
    check();
    const interrupted = new Promise<never>((_, reject) => {
      stop = () => reject(new AgentRunError("cancelled"));
      signal.addEventListener("abort", stop, { once: true });
    });
    const result = await Promise.race([
      interrupted,
      operation({ signal, check }),
    ]);
    check();
    return result;
  } catch (error) {
    check();
    if (error instanceof AgentRunError) throw error;
    throw new AgentRunError("unavailable");
  } finally {
    if (stop) signal.removeEventListener("abort", stop);
  }
}
