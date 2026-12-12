import { EmptyState, PageHeader, Tabs } from "@opencharter/ui";
import Link from "next/link";
import { companyPages, type CompanyPage } from "../../../lib/workspace/routes";

type TopLevelCompanyPage = Exclude<CompanyPage, "privileged">;

export function CompanyContent({
  page,
  companyId,
  companyName,
}: {
  page: TopLevelCompanyPage;
  companyId: string;
  companyName: string;
}) {
  return (
    <>
      <PageHeader title={companyPages[page].label} />
      {page === "inbox" && <Inbox />}
      {page === "vault" && (
        <EmptyState
          title="No documents"
          description="Company documents and their versions will appear here."
          action={
            <Link href="/record" className="oc-button" data-variant="primary">
              Open company record
            </Link>
          }
        />
      )}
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

function Inbox() {
  return (
    <Tabs
      label="Inbox views"
      defaultValue="approvals"
      items={[
        {
          value: "approvals",
          label: "Approvals",
          content: (
            <EmptyState
              title="No pending approvals"
              description="Actions awaiting approval will appear here."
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
