import { EmptyState, PageHeader, Tabs } from "@opencharter/ui";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  companyPages,
  workspacePages,
  type CompanyPage,
} from "../../../lib/workspace/routes";
import type { FindingWorkspace } from "./findings/model.ts";

type TopLevelCompanyPage = Extract<CompanyPage, "inbox" | "settings">;

export function CompanyContent({
  page,
  companyId,
  companyName,
  approvals,
  findings,
}: {
  page: TopLevelCompanyPage;
  companyId: string;
  companyName: string;
  approvals?: ReactNode;
  findings: FindingWorkspace[];
}) {
  return (
    <>
      <PageHeader title={companyPages[page].label} />
      {page === "inbox" && <Inbox approvals={approvals} findings={findings} />}
      {page === "settings" && (
        <section className="grid max-w-lg gap-4 border-t border-outline-subtle py-4">
          <h2 className="text-xl font-semibold">Company</h2>
          <dl>
            <dt className="text-text-secondary">Name</dt>
            <dd className="font-semibold">{companyName}</dd>
          </dl>
          <Link
            href={`/settings/access/${companyId}`}
            className="oc-button w-fit"
            data-variant="primary"
          >
            Manage access
          </Link>
        </section>
      )}
    </>
  );
}

function Inbox({
  approvals,
  findings,
}: {
  approvals?: ReactNode;
  findings: FindingWorkspace[];
}) {
  return (
    <Tabs
      label="Inbox views"
      defaultValue="approvals"
      items={[
        {
          value: "approvals",
          label: "Approvals",
          content: approvals ?? (
            <EmptyState
              title="Administrator access required"
              description="Company administrators can review and decide proposed agent actions."
            />
          ),
        },
        {
          value: "findings",
          label: "Findings",
          content: findings.length ? (
            <ul
              className="flex flex-wrap gap-2"
              aria-label="Workspace findings"
            >
              {findings.map((scope) => (
                <li key={scope}>
                  <Link
                    href={`/${scope}/findings`}
                    prefetch={false}
                    className="oc-button"
                  >
                    {workspacePages[scope].label} findings
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              title="No findings workspaces"
              description="Findings are available with an Equity or Compliance grant."
            />
          ),
        },
      ]}
    />
  );
}
