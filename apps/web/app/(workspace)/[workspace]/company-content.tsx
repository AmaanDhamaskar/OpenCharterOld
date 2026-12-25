import { EmptyState, PageHeader, Tabs } from "@opencharter/ui";
import Link from "next/link";
import type { ReactNode } from "react";
import { companyPages, type CompanyPage } from "../../../lib/workspace/routes";

type TopLevelCompanyPage = Extract<CompanyPage, "inbox" | "settings">;

export function CompanyContent({
  page,
  companyId,
  companyName,
  approvals,
}: {
  page: TopLevelCompanyPage;
  companyId: string;
  companyName: string;
  approvals?: ReactNode;
}) {
  return (
    <>
      <PageHeader title={companyPages[page].label} />
      {page === "inbox" && <Inbox approvals={approvals} />}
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

function Inbox({ approvals }: { approvals?: ReactNode }) {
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
          content: (
            <EmptyState
              title="No findings"
              description="Issues found during workspace reviews will appear here."
            />
          ),
        },
      ]}
    />
  );
}
