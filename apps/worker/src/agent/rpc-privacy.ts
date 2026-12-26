import { hasUnsafeAgentNetworkDiagnostics } from "@opencharter/core/server/agent-network-diagnostics";

export function assertAgentRpcPrivacy() {
  if (hasUnsafeAgentNetworkDiagnostics()) {
    throw new Error("Agent RPC is unavailable.");
  }
}
