import { getEquityPermissions, roleViewSchema } from "@opencharter/core";
import { EmptyState, PageHeader } from "@opencharter/ui";
import Link from "next/link";
import { createHash } from "node:crypto";
import { getSessionUser } from "../../../../lib/auth/session";
import { readBoundEquityLedger } from "../../../../lib/equity/ledger-read";
import { requireWorkspaceMembership } from "../../../../lib/workspace/membership";
import { getWorkspace } from "../../../../lib/workspace/routes";
import { prepareSetup } from "./setup-actions";
import { SetupForm } from "./setup-form";
import type { SetupKind } from "./setup-input";

export default async function EquitySetupPage() {
  const { membership, view } = await requireWorkspaceMembership();
  const user = await getSessionUser();
  const permissions = getEquityPermissions({
    role: membership.role,
    workspace_scopes: membership.workspace_scopes,
  });
  const canPropose =
    user?.is_anonymous === false && permissions.canProposeLedgerChange;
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
        title="Equity setup"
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
          description="Company administrators and members with Equity access can propose setup records."
        />
      ) : !ledger ||
        !getEquityPermissions({
          role: ledger.selection.role,
          workspace_scopes: ledger.selection.workspaceScopes,
        }).canProposeLedgerChange ? (
        <EmptyState
          title="Equity setup is unavailable"
          description="Reload setup to check the current ledger and access."
        />
      ) : (
        <SetupEditor ledger={ledger} />
      )}
    </div>
  );
}

function SetupEditor({
  ledger,
}: {
  ledger: Awaited<ReturnType<typeof readBoundEquityLedger>>;
}) {
  const { selection, snapshot } = ledger;
  const recoveryScope = createHash("sha256")
    .update(
      JSON.stringify([
        "opencharter.equity.setup.recovery.v1",
        selection.companyId,
        selection.userId,
      ]),
    )
    .digest("hex");
  const assignment = {
    role: selection.role,
    workspace_scopes: selection.workspaceScopes,
  };
  const canReview = getEquityPermissions(assignment).canApproveLedgerChange;
  const view = roleViewSchema.parse(assignment);
  const classes = snapshot.objects.flatMap(({ id, ocf_id, payload }) =>
    payload.object_type === "STOCK_CLASS" && typeof payload.name === "string"
      ? [
          {
            value: id,
            label: `${payload.name} (${encodeURIComponent(ocf_id)})`,
          },
        ]
      : [],
  );
  const empty = selection.revision === "0";
  const kinds: SetupKind[] = empty
    ? ["issuer"]
    : [
        "stakeholder",
        "class",
        "stock-vesting",
        "option-vesting",
        "issuer-authorization",
      ];
  if (classes.length) kinds.push("plan", "valuation", "class-authorization");

  return (
    <>
      <p className="text-text-secondary">
        Ledger revision {selection.revision}.{" "}
        {empty
          ? "Propose an issuer to start. After it posts, reload to add other records."
          : "Choose a record to propose. Class selections come from posted records."}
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
      <SetupForm
        key={
          selection.membershipId +
          selection.membershipUpdatedAt +
          selection.revision
        }
        recoveryScope={recoveryScope}
        kinds={kinds}
        classes={classes}
        canUseDirectory={Boolean(getWorkspace(view, "record"))}
        {...prepareSetup(ledger, kinds)}
      />
    </>
  );
}
