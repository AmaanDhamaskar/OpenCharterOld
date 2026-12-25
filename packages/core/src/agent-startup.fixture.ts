import { createAgentNetworkDiagnostics } from "./agent-network-diagnostics-runtime.ts";

export const hasUnsafeAgentNetworkDiagnostics = createAgentNetworkDiagnostics(
  () => Buffer.alloc(0),
);
