import { PageHeader } from "@opencharter/ui";
import { notFound, redirect } from "next/navigation";
import { getSessionUser } from "../../../lib/auth/session";
import { requireWorkspaceMembership } from "../../../lib/workspace/membership";
import { DocumentSearch } from "./document-search";

export default async function SearchPage() {
  const { membership, view } = await requireWorkspaceMembership();
  if (!view.workspaces.length) notFound();
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");

  return (
    <>
      <PageHeader title="Search documents" />
      <DocumentSearch
        key={`${membership.company_id}/${user.id}`}
        expectedCompanyId={membership.company_id}
        expectedUserId={user.id}
      />
    </>
  );
}
