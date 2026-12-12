import { notFound } from "next/navigation";
import { requireWorkspaceMembership } from "../../../lib/workspace/membership";
import {
  canOpenCompanyPage,
  getWorkspace,
  getWorkspaceScope,
} from "../../../lib/workspace/routes";
import { CompanyContent } from "./company-content";
import { WorkspaceContent } from "./workspace-content";

export default async function WorkspacePage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace: segment } = await params;
  const { membership, view } = await requireWorkspaceMembership();

  if (segment === "inbox" || segment === "vault" || segment === "settings") {
    if (!canOpenCompanyPage(view, segment)) notFound();
    return (
      <CompanyContent
        page={segment}
        companyId={membership.company_id}
        companyName={membership.company_name}
      />
    );
  }

  const scope = getWorkspaceScope(segment);
  const workspace = scope && getWorkspace(view, scope);
  if (!workspace) notFound();
  return <WorkspaceContent workspace={workspace} view={view} />;
}
