import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import { Button, PageHeader } from "@opencharter/ui";
import Link from "next/link";
import { CapTableViews } from "../../../components/equity/cap-table";
import {
  equityDashboardDate,
  readEquityDashboard,
} from "../../../lib/equity/dashboard";
import { vaultPath } from "../../../lib/vault/paths";
import { requireWorkspaceMembership } from "../../../lib/workspace/membership";
import { LedgerChecks, TransactionEvidence } from "./dashboard-evidence";
import { CompletedFinancings } from "./dashboard-financings";

async function EquityNavigation({
  asOf,
  canReview,
}: {
  asOf: string;
  canReview: boolean;
}) {
  const { membership } = await requireWorkspaceMembership();
  const { role, workspace_scopes } = membership;
  const { canSimulate } = getEquityPermissions({ role, workspace_scopes });
  return (
    <nav aria-label="Equity sections" className="flex flex-wrap gap-2">
      <Link href="/equity/timeline" prefetch={false} className="oc-button">
        Open timeline
      </Link>
      <Link href={vaultPath("equity")} prefetch={false} className="oc-button">
        Open vault
      </Link>
      {canReview && (
        <Link href="/equity/review" prefetch={false} className="oc-button">
          Review postings
        </Link>
      )}
      {canSimulate && (
        <Link
          href={`/equity/simulator?asOf=${asOf}`}
          prefetch={false}
          className="oc-button"
        >
          Open simulator
        </Link>
      )}
      <Link href="/equity/download" prefetch={false} className="oc-button">
        Equity downloads
      </Link>
    </nav>
  );
}

export async function EquityDashboard({
  companyId,
  searchParams,
}: {
  companyId: string;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { asOf, invalid } = equityDashboardDate(await searchParams);
  const data = invalid ? null : await readEquityDashboard(companyId, asOf);
  return (
    <div className="grid min-w-0 gap-5">
      <PageHeader title="Equity" />
      {data && data.status !== "unavailable" && (
        <EquityNavigation asOf={asOf} canReview={data.canReview} />
      )}
      <form
        action="/equity"
        method="get"
        aria-label="Cap table date"
        className="flex flex-wrap items-end gap-2"
      >
        <label className="grid gap-1 text-sm font-semibold">
          As-of date (UTC)
          <input
            type="date"
            name="asOf"
            min="0001-01-01"
            max="9999-12-31"
            defaultValue={asOf}
            required
            className="oc-input"
          />
        </label>
        <Button type="submit">Apply date</Button>
      </form>
      {data === null ? (
        <p role="status">Choose a valid as-of date.</p>
      ) : data.status === "unavailable" ? (
        <p role="status">
          The Equity ledger is unavailable. Reload to check the current ledger
          and access.
        </p>
      ) : data.status === "empty" ? (
        <p role="status">No equity records</p>
      ) : (
        <>
          <p className="text-text-secondary">
            Ledger revision <bdi className="tabular-nums">{data.revision}</bdi>
          </p>
          <CapTableViews table={data.table} />
          <LedgerChecks checks={data.checks} evidence={data.evidence} />
          <CompletedFinancings
            financings={data.table.financings}
            evidence={data.evidence}
          />
          <TransactionEvidence evidence={data.evidence} />
        </>
      )}
    </div>
  );
}
