import "server-only";

import { getEquityPermissions } from "@opencharter/core";
import { Button, PageHeader } from "@opencharter/ui";
import Link from "next/link";
import { CapTableViews } from "../../../components/equity/cap-table";
import { PrivateEquityView } from "../../../components/equity/private-equity-view";
import {
  getDefaultCompanyId,
  getSessionMembership,
  getSessionUser,
} from "../../../lib/auth/session";
import {
  equityDashboardDate,
  readEquityDashboard,
} from "../../../lib/equity/dashboard";
import { allowsPrivateViewOpen } from "../../../lib/equity/private-view-request";
import { vaultPath } from "../../../lib/vault/paths";
import { LedgerChecks, TransactionEvidence } from "./dashboard-evidence";
import { CompletedFinancings } from "./dashboard-financings";

function EquityNavigation({
  asOf,
  canReview,
  canSimulate,
}: {
  asOf: string;
  canReview: boolean;
  canSimulate: boolean;
}) {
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

async function loadDashboardAccess(companyId: string) {
  if (!(await allowsPrivateViewOpen())) return null;
  const user = await getSessionUser();
  if (user?.is_anonymous !== false) return null;
  if ((await getDefaultCompanyId()) !== companyId) return null;
  const membership = await getSessionMembership(companyId);
  if (!membership) return null;
  const { role, workspace_scopes } = membership;
  const { canReadLedger, canSimulate } = getEquityPermissions({
    role,
    workspace_scopes,
  });
  if (!canReadLedger) return null;

  return { canSimulate };
}

export function EquityDashboard({ companyId }: { companyId: string }) {
  async function openAction(search: unknown) {
    "use server";

    const access = await loadDashboardAccess(companyId);
    if (!access) return null;

    const params =
      typeof search === "string" ? new URLSearchParams(search) : null;
    const dates = params?.getAll("asOf") ?? [];
    const query =
      params?.size === dates.length
        ? { asOf: dates.length > 1 ? dates : dates[0] }
        : null;
    const { asOf, invalid } = equityDashboardDate(query);
    const data = invalid ? null : await readEquityDashboard(companyId, asOf);

    return (
      <>
        {data && data.status !== "unavailable" && (
          <EquityNavigation
            asOf={asOf}
            canReview={data.canReview}
            canSimulate={access.canSimulate}
          />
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
              Ledger revision{" "}
              <bdi className="tabular-nums">{data.revision}</bdi>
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
      </>
    );
  }

  return (
    <div className="grid min-w-0 gap-5">
      <PageHeader title="Equity" />
      <PrivateEquityView
        pathname="/equity"
        openAction={openAction}
        pending="Opening Equity…"
        unavailable="The Equity ledger is unavailable. Reload to check the current ledger and access."
      />
    </div>
  );
}
