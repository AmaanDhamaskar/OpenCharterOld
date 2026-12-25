import type { AgentHistoryDetail } from "@opencharter/core";
import { AssistantHistory } from "./assistant-history";
import { ClosureHistory } from "./closure-history";
import { Facts, Identifier } from "./facts";
import styles from "./history.module.css";

const tasks = {
  equity_cap_table: "Capitalization question",
  equity_simulation: "Financing assumptions",
  vault_read: "Document search",
  compliance_obligations: "Obligations question",
  compliance_close: "Obligation closure",
} satisfies Record<AgentHistoryDetail["task"], string>;

const workspaces = {
  record: "Record",
  equity: "Equity",
  legal: "Legal",
  compliance: "Compliance",
  governance: "Governance",
  fundraising: "Fundraising",
} satisfies Record<AgentHistoryDetail["workspace"], string>;

const runStatuses = {
  queued: "Queued",
  running: "Running",
  succeeded: "Succeeded",
  failed: "Failed",
  cancelled: "Cancelled",
} satisfies Record<AgentHistoryDetail["status"], string>;

/** Render the verified public projection from readAgentHistoryDetail. */
export function AgentHistoryDetailView({
  detail,
}: {
  detail: AgentHistoryDetail;
}) {
  const { runId, workspace, task, status, history } = detail;
  return (
    <section aria-label="Agent run details" className={styles.stack}>
      <Facts
        facts={[
          ["Run ID", <Identifier value={runId} />],
          ["Task", tasks[task]],
          ["Workspace", workspaces[workspace]],
          ["Observed run status", runStatuses[status]],
        ]}
      />
      {history === null && <p>No additional history is available.</p>}
      {history?.kind === "assistant" && <AssistantHistory history={history} />}
      {history?.kind === "closure" && <ClosureHistory history={history} />}
    </section>
  );
}
