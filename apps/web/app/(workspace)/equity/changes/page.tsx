import { getEquityPermissions } from "@opencharter/core";
import { EmptyState, PageHeader } from "@opencharter/ui";
import Link from "next/link";
import { createHash } from "node:crypto";
import { getSessionUser } from "../../../../lib/auth/session";
import { readBoundEquityLedger } from "../../../../lib/equity/ledger-read";
import { requireWorkspaceMembership } from "../../../../lib/workspace/membership";
import { getWorkspace } from "../../../../lib/workspace/routes";
import { prepareChanges } from "./actions";
import { changeChoices } from "./choices";
import { ChangesForm } from "./form";

export default async function EquityChangesPage() {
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

  const canEdit =
    ledger &&
    getEquityPermissions({
      role: ledger.selection.role,
      workspace_scopes: ledger.selection.workspaceScopes,
    }).canProposeLedgerChange;

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Equity changes"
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
          description="Company administrators and members with Equity access can propose changes."
        />
      ) : !canEdit ? (
        <EmptyState
          title="Equity changes are unavailable"
          description="Reload this page to check the current ledger and access."
        />
      ) : (
        <ChangesEditor ledger={ledger} />
      )}
    </div>
  );
}

function ChangesEditor({
  ledger: { selection, snapshot },
}: {
  ledger: Awaited<ReturnType<typeof readBoundEquityLedger>>;
}) {
  const choices = changeChoices(snapshot);
  const recoveryScope = createHash("sha256")
    .update(
      JSON.stringify([
        "opencharter.equity.changes.recovery.v1",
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
        Ledger revision {selection.revision}. Propose a security or plan change
        for administrator review.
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
      <ChangesForm
        key={
          selection.membershipId +
          selection.membershipUpdatedAt +
          selection.revision
        }
        recoveryScope={recoveryScope}
        choices={choices}
        {...prepareChanges(selection)}
      />
    </>
  );
}
