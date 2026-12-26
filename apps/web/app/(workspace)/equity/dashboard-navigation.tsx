import type { EquityPermissions } from "@opencharter/core";
import Link from "next/link";
import { vaultPath } from "../../../lib/vault/paths";

type Destination = readonly [href: string, label: string];

function WorkflowLinks({
  title,
  links,
}: {
  title: string;
  links: readonly Destination[];
}) {
  return (
    <section className="grid gap-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      <ul className="flex flex-wrap gap-2">
        {links.map(([href, label]) => (
          <li key={href}>
            <Link href={href} prefetch={false} className="oc-button">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function EquityNavigation({
  asOf,
  permissions,
}: {
  asOf: string | undefined;
  permissions: EquityPermissions;
}) {
  const date = asOf === undefined ? "" : `?asOf=${asOf}`;
  const posting: Destination[] = [];
  if (permissions.canProposeLedgerChange) {
    posting.push(
      ["/equity/setup", "Equity setup"],
      ["/equity/import", "Import OCF"],
      ["/equity/issuance", "Issue securities"],
      ["/equity/changes", "Propose equity changes"],
    );
  }
  if (permissions.canApproveLedgerChange) {
    posting.push(
      ["/equity/review", "Review postings"],
      ["/equity/holder-access", "Manage holder access"],
    );
  }

  const scenarios: Destination[] = [["/equity/sharing", "Scenario sharing"]];
  if (permissions.canSimulate) {
    scenarios.unshift(
      [`/equity/simulator${date}`, "Open simulator"],
      ["/equity/simulator/question", "Ask a financing question"],
    );
  }

  return (
    <nav aria-label="Equity sections" className="grid gap-4">
      <WorkflowLinks
        title="Records"
        links={[
          [`/equity/grants${date}`, "Plans and grants"],
          ["/equity/timeline", "Open timeline"],
          ["/equity/findings", "Equity findings"],
          [vaultPath("equity"), "Open vault"],
          ["/equity/download", "Equity downloads"],
        ]}
      />
      {posting.length > 0 && (
        <WorkflowLinks title="Posting and access" links={posting} />
      )}
      <WorkflowLinks title="Financing scenarios" links={scenarios} />
    </nav>
  );
}
