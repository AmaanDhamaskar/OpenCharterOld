import { createStandaloneNetworkDiagnostics } from "./agent-network-diagnostics-runtime.ts";
import { readAgentStartupEnvironment } from "./agent-startup-env.ts";
import { createVerifiedSupabaseFetch } from "./verified-supabase-fetch.ts";

const hasUnsafeNetworkDiagnostics = createStandaloneNetworkDiagnostics(
  readAgentStartupEnvironment,
);

export function createStandaloneSupabaseFetch(
  configuredOrigin: string,
): typeof fetch {
  return createVerifiedSupabaseFetch(
    configuredOrigin,
    hasUnsafeNetworkDiagnostics,
  );
}
