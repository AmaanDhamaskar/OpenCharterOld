import type { AgentHistoryDetail } from "@opencharter/core";
import {
  historyRunStatuses,
  historyTasks,
} from "../../../lib/agent/history/labels";
import { AssistantHistory } from "./assistant-history";
import { ClosureHistory } from "./closure-history";
import { Facts, Identifier } from "./facts";
import styles from "./history.module.css";

const workspaces = {
  record: "Record",
  equity: "Equity",
  legal: "Legal",
  compliance: "Compliance",
  governance: "Governance",
  fundraising: "Fundraising",
} satisfies Record<AgentHistoryDetail["workspace"], string>;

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
          ["Task", historyTasks[task]],
          ["Workspace", workspaces[workspace]],
          ["Observed run status", historyRunStatuses[status]],
        ]}
      />
      {history === null && <p>No additional history is available.</p>}
      {history?.kind === "assistant" && <AssistantHistory history={history} />}
      {history?.kind === "closure" && <ClosureHistory history={history} />}
    </section>
  );
}
