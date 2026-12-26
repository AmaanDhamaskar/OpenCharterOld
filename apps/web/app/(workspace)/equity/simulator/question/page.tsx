import { getEquityPermissions } from "@opencharter/core";
import { EmptyState, PageHeader } from "@opencharter/ui";
import { requireFinancingQuestionMembership } from "../../../../../lib/agent/page-membership.ts";
import { createAgentWorkerTransport } from "../../../../../lib/agent/transport.ts";
import { financingQuestionMode } from "../../../../../lib/agent/workspace-entry.ts";
import { questionOpening } from "../../../../../lib/equity/simulator-question-run.ts";
import { proposeSimulatorQuestion } from "./actions.tsx";
import { QuestionForm } from "./question-form.tsx";

function isAgentAvailable() {
  try {
    createAgentWorkerTransport();
    return true;
  } catch {
    return false;
  }
}

export default async function SimulatorQuestionPage() {
  const mode = financingQuestionMode();
  const { membership } = await requireFinancingQuestionMembership(mode);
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
          agentAvailable={mode === "agent" && isAgentAvailable()}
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
