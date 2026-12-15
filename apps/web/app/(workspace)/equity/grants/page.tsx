import { Button, PageHeader } from "@opencharter/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import { equityDashboardDate } from "../../../../lib/equity/dashboard";
import { readGrantReview } from "../../../../lib/equity/grants";
import { requireWorkspaceMembership } from "../../../../lib/workspace/membership";
import { getWorkspace } from "../../../../lib/workspace/routes";
import { GrantList } from "./grant";
import { PlanBalance } from "./plan";
import { CurrentStockPositions } from "./stock";

export default async function EquityGrantsPage({
  searchParams,
}: PageProps<"/equity/grants">) {
  const { membership, view } = await requireWorkspaceMembership();
  if (!getWorkspace(view, "equity")) notFound();
  const now = new Date();
  const { asOf, invalid } = equityDashboardDate(await searchParams, now);
  const packetThrough =
    view.role === "admin" ? equityDashboardDate({}, now).asOf : undefined;
  const data = invalid
    ? null
    : await readGrantReview(membership.company_id, asOf);
  return (
    <div className="grid min-w-0 gap-5 wrap-anywhere">
      <PageHeader title="Equity plans and grants" />
      <Link
        href={`/equity?asOf=${asOf}`}
        prefetch={false}
        className="w-fit text-accent underline underline-offset-2"
      >
        Back to Equity
      </Link>
      <form
        action="/equity/grants"
        method="get"
        aria-label="Grant review date"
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
          Equity plans and grants are unavailable. Reload to check current
          access and ledger data.
        </p>
      ) : (
        <>
          <p className="text-text-secondary">
            Ledger revision <bdi className="tabular-nums">{data.revision}</bdi>
          </p>
          {data.status === "empty" ? (
            <p role="status">No equity records.</p>
          ) : (
            <section aria-labelledby="plans-and-grants" className="grid gap-5">
              <h2 id="plans-and-grants" className="text-lg font-semibold">
                Plans and grants by holder
              </h2>
              {!data.vestingAvailable && (
                <p role="status">
                  Vesting balances are unavailable for this revision and date.
                </p>
              )}
              {data.plans.ok ? (
                data.plans.value.length === 0 && (
                  <p>No plans through this date.</p>
                )
              ) : (
                <p role="status">
                  Pool balances are unavailable for this revision and date.
                </p>
              )}
              {data.plans.ok &&
                data.plans.value.map((plan) => (
                  <section
                    key={plan.plan.id}
                    className="grid gap-4 rounded-card border border-outline-subtle p-3"
                  >
                    <PlanBalance plan={plan} evidence={data.evidence} />
                    <GrantList
                      grants={data.byPlan.get(plan.plan.id) ?? []}
                      evidence={data.evidence}
                      vestingAvailable={data.vestingAvailable}
                      packetThrough={packetThrough}
                    />
                  </section>
                ))}
              {data.otherGrants.length > 0 && (
                <section className="grid gap-3">
                  <h3 className="text-lg font-semibold">Other grants</h3>
                  <GrantList
                    grants={data.otherGrants}
                    evidence={data.evidence}
                    vestingAvailable={data.vestingAvailable}
                    packetThrough={packetThrough}
                  />
                </section>
              )}
              {data.vestingAvailable && (
                <CurrentStockPositions
                  asOf={asOf}
                  positions={data.currentStock}
                  evidence={data.evidence}
                />
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
