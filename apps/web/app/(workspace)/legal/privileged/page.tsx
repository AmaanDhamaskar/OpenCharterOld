import { EmptyState, PageHeader } from "@opencharter/ui";
import { notFound } from "next/navigation";
import { requireWorkspaceMembership } from "../../../../lib/workspace/membership";
import {
  canOpenCompanyPage,
  companyPages,
} from "../../../../lib/workspace/routes";

export default async function PrivilegedLegalPage() {
  const { view } = await requireWorkspaceMembership();
  if (!canOpenCompanyPage(view, "privileged")) notFound();

  return (
    <>
      <PageHeader title={companyPages.privileged.label} />
      <EmptyState
        title="No privileged records"
        description="Privileged legal matters and notes will appear here."
      />
    </>
  );
}
