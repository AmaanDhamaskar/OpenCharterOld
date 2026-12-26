import type { AgentHistoryDetail } from "@opencharter/core";

export const historyTasks = {
  equity_cap_table: "Capitalization question",
  equity_simulation: "Financing assumptions",
  vault_read: "Document search",
  compliance_obligations: "Obligations question",
  compliance_close: "Obligation closure",
} satisfies Record<AgentHistoryDetail["task"], string>;

export const historyRunStatuses = {
  queued: "Queued",
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
  cancelled: "Cancelled",
} satisfies Record<AgentHistoryDetail["status"], string>;
