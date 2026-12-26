import type { AgentHistoryDetail } from "@opencharter/core";
import { UtcTime } from "../results/presentation";
import { type Fact, Facts, Identifier } from "./facts";
import styles from "./history.module.css";

type History = Extract<AgentHistoryDetail["history"], { kind: "closure" }>;
type Action = History["actions"][number];
type Decision = NonNullable<Action["decision"]>;

const actionStatuses = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  edited: "Edited",
  expired: "Expired",
  cancelled: "Cancelled",
  executed: "Executed",
  unavailable: "Unavailable",
} satisfies Record<Action["status"], string>;

const decisions = {
  approve: "Approve",
  reject: "Reject",
  edit: "Edit",
} satisfies Record<Decision["action"], string>;

function selectionFacts({
  obligationId,
  obligationRevision,
  evidence,
}: History["input"] | Action): Fact[] {
  return [
    ["Obligation ID", <Identifier value={obligationId} />],
    ["Obligation revision", obligationRevision],
    ["Evidence document ID", <Identifier value={evidence.document_id} />],
    [
      "Evidence version ID",
      <Identifier value={evidence.document_version_id} />,
    ],
  ];
}

function ActionVersion({ action }: { action: Action }) {
  const { decision, execution, replacementActionId } = action;
  const facts: Fact[] = [
    ["Action ID", <Identifier value={action.actionId} />],
    ["Observed action state", actionStatuses[action.status]],
    ["Proposed effect", "Close the obligation"],
    ...selectionFacts(action),
    ["Proposed at", <UtcTime timestamp={action.proposedAt} />],
    ["Expires at", <UtcTime timestamp={action.expiresAt} />],
  ];
  if (replacementActionId) {
    facts.push([
      "Replacement action ID",
      <Identifier value={replacementActionId} />,
    ]);
  }

  return (
    <>
      <Facts facts={facts} />
      <section className={styles.stack}>
        <h4>Decision record</h4>
        {decision ? (
          <Facts
            facts={[
              ["Decision", decisions[decision.action]],
              ["Decision ID", <Identifier value={decision.decisionId} />],
              ["Decision actor ID", <Identifier value={decision.decidedBy} />],
              ["Reviewed at", <UtcTime timestamp={decision.reviewedAt} />],
              ["Decided at", <UtcTime timestamp={decision.decidedAt} />],
            ]}
          />
        ) : (
          <p>No decision is shown in this history.</p>
        )}
      </section>
      <section className={styles.stack}>
        <h4>Execution receipt</h4>
        {execution ? (
          <Facts
            facts={[
              ["Execution ID", <Identifier value={execution.executionId} />],
              ["Executed at", <UtcTime timestamp={execution.executedAt} />],
              ["Resulting obligation revision", execution.obligationRevision],
            ]}
          />
        ) : (
          <p>No execution receipt is shown in this history.</p>
        )}
      </section>
    </>
  );
}

export function ClosureHistory({ history }: { history: History }) {
  return (
    <>
      <section className={styles.stack}>
        <h2>Original closure input</h2>
        <Facts facts={selectionFacts(history.input)} />
      </section>
      <section className={styles.stack}>
        <h2>Action versions</h2>
        <ol className={styles.versions}>
          {history.actions.map((action, index) => (
            <li key={action.actionId}>
              <div className="oc-card">
                <h3>
                  {index === 0 ? "Original proposal" : "Replacement proposal"}
                </h3>
                <ActionVersion action={action} />
              </div>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
