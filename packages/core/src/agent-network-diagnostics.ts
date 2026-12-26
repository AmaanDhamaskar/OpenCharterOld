import { createAgentNetworkDiagnostics } from "./agent-network-diagnostics-runtime.ts";
import { readAgentStartupEnvironment } from "./agent-startup-env.ts";

export const hasUnsafeAgentNetworkDiagnostics = createAgentNetworkDiagnostics(
  readAgentStartupEnvironment,
);
