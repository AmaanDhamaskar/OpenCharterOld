import "server-only";

import Link from "next/link";
import {
  Identity,
  makeLabels,
} from "../../../components/equity/cap-table/table";
import { readCompanyAuthorizations } from "../../../lib/equity/dashboard";

export async function AuthorizedShares({ companyId }: { companyId: string }) {
  const asOf = new Date().toISOString().slice(0, 10);
  const classes = await readCompanyAuthorizations(companyId, asOf);
  if (classes === undefined) return null;
  const labels = makeLabels([], classes ?? []);
  return (
    <section
      aria-labelledby="authorized-shares-title"
      className="grid min-w-0 gap-2"
    >
      <h2 id="authorized-shares-title" className="text-base font-semibold">
        Authorized shares by class
      </h2>
      {classes === null ? (
        <p role="status">Share authorizations are unavailable.</p>
      ) : classes.length === 0 ? (
        <p className="text-text-secondary">No stock classes as of {asOf}.</p>
      ) : (
        <>
          <p className="text-text-secondary">
            As of <time dateTime={asOf}>{asOf}</time>
          </p>
          <dl className="min-w-0 divide-y divide-outline-subtle rounded-card border border-outline-subtle">
            {classes.map(({ id, authorization }) => (
              <div
                key={id}
                className="grid min-w-0 gap-1 px-4 py-3 wrap-anywhere sm:grid-cols-2"
              >
                <dt>
                  <Identity label={labels.stockClass(id)} />
                </dt>
                <dd className="tabular-nums">
                  <bdi>
                    {authorization.kind === "limited"
                      ? authorization.shares
                      : {
                          unlimited: "Unlimited",
                          unknown: "Unknown",
                          "not-applicable": "Not applicable",
                        }[authorization.kind]}
                  </bdi>
                  <Identity
                    label={{ name: "Source", id: authorization.sourceId }}
                  />
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {classes !== null && (
        <Link
          href="/equity"
          prefetch={false}
          className="w-fit text-accent underline underline-offset-2"
        >
          Open Equity
        </Link>
      )}
    </section>
  );
}
