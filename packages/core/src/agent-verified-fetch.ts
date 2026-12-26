import { hasUnsafeAgentNetworkDiagnostics } from "./agent-network-diagnostics.ts";
import { createVerifiedSupabaseFetch } from "./verified-supabase-fetch.ts";

export function createAgentSupabaseFetch(
  configuredOrigin: string,
): typeof fetch {
  return createVerifiedSupabaseFetch(
    configuredOrigin,
    hasUnsafeAgentNetworkDiagnostics,
  );
}
