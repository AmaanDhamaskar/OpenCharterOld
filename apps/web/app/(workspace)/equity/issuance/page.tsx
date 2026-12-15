import { getEquityPermissions } from "@opencharter/core";
import { EmptyState, PageHeader } from "@opencharter/ui";
import Link from "next/link";
import { createHash } from "node:crypto";
import { getSessionUser } from "../../../../lib/auth/session";
import { readBoundEquityLedger } from "../../../../lib/equity/ledger-read";
import { requireWorkspaceMembership } from "../../../../lib/workspace/membership";
import { getWorkspace } from "../../../../lib/workspace/routes";
import { canProposeIssuance, prepareIssuance } from "./actions";
import { availableKinds, issuanceChoices } from "./choices";
import { IssuanceForm } from "./form";

export default async function EquityIssuancePage() {
  const { membership, view } = await requireWorkspaceMembership();
  const user = await getSessionUser();
  const canPropose =
    user?.is_anonymous === false &&
    getEquityPermissions({
      role: membership.role,
      workspace_scopes: membership.workspace_scopes,
    }).canProposeLedgerChange;
  const ledger = canPropose
    ? await readBoundEquityLedger({
        mode: "initial",
        companyId: membership.company_id,
        userId: user.id,
      }).catch(() => null)
    : null;

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Equity issuance"
        action={
          getWorkspace(view, "equity") && (
            <Link href="/equity" prefetch={false} className="oc-button">
              Back to Equity
            </Link>
          )
        }
      />
      {!canPropose ? (
        <EmptyState
          title="Equity proposal access required"
          description="Company administrators and members with Equity access can propose issuances."
        />
      ) : !ledger || !canProposeIssuance(ledger.selection) ? (
        <EmptyState
          title="Equity issuance is unavailable"
          description="Reload issuance to check the current ledger and access."
        />
      ) : (
        <IssuanceEditor ledger={ledger} />
      )}
    </div>
  );
}

function IssuanceEditor({
  ledger: { selection, snapshot },
}: {
  ledger: Awaited<ReturnType<typeof readBoundEquityLedger>>;
}) {
  const choices = issuanceChoices(snapshot);
  const recoveryScope = createHash("sha256")
    .update(
      JSON.stringify([
        "opencharter.equity.issuance.recovery.v1",
        selection.companyId,
        selection.userId,
      ]),
    )
    .digest("hex");
  const canReview = getEquityPermissions({
    role: selection.role,
    workspace_scopes: selection.workspaceScopes,
  }).canApproveLedgerChange;

  return (
    <>
      <p className="text-text-secondary">
        Ledger revision {selection.revision}. Propose an issuance or record a
        completed financing for administrator review.
      </p>
      {canReview && (
        <Link
          href="/equity/review"
          prefetch={false}
          className="oc-button w-fit"
        >
          Review posting requests
        </Link>
      )}
      <IssuanceForm
        key={
          selection.membershipId +
          selection.membershipUpdatedAt +
          selection.revision
        }
        recoveryScope={recoveryScope}
        kinds={availableKinds(choices)}
        choices={choices}
        {...prepareIssuance(selection)}
      />
    </>
  );
}
