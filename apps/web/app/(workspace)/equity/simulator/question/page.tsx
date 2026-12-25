import { getEquityPermissions } from "@opencharter/core";
import { EmptyState, PageHeader } from "@opencharter/ui";
import { createAgentWorkerTransport } from "../../../../../lib/agent/transport";
import { questionOpening } from "../../../../../lib/equity/simulator-question-run";
import { requireWorkspaceMembership } from "../../../../../lib/workspace/membership";
import { proposeSimulatorQuestion } from "./actions";
import { QuestionForm } from "./question-form";

function isAgentAvailable() {
  try {
    createAgentWorkerTransport();
    return true;
  } catch {
    return false;
  }
}

export default async function SimulatorQuestionPage() {
  const { membership } = await requireWorkspaceMembership();
  const { canSimulate } = getEquityPermissions({
    role: membership.role,
    workspace_scopes: membership.workspace_scopes,
  });
  const diluted = BigInt(questionOpening.fullyDilutedShares).toLocaleString(
    "en-US",
  );
  const reserve = BigInt(questionOpening.availablePool.shares).toLocaleString(
    "en-US",
  );
  return (
    <div className="grid min-w-0 gap-5">
      <PageHeader title="Ask a financing question" />
      {canSimulate ? (
        <QuestionForm
          proposeAction={proposeSimulatorQuestion}
          agentAvailable={isAgentAvailable()}
          opening={
            <p>
              Fictional opening with {diluted} fully diluted shares, including{" "}
              {reserve} available option shares. Founders hold the remaining
              common shares.
            </p>
          }
        />
      ) : (
        <EmptyState
          title="Simulation unavailable"
          description="Your current access does not allow Equity simulations."
        />
      )}
    </div>
  );
}
