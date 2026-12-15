import { notFound } from "next/navigation";
import { requireWorkspaceMembership } from "../../../lib/workspace/membership";
import {
  canOpenCompanyPage,
  getWorkspace,
  getWorkspaceScope,
} from "../../../lib/workspace/routes";
import { CompanyContent } from "./company-content";
import { WorkspaceContent } from "./workspace-content";
import { ObligationTracker } from "../compliance/_obligations/tracker";
import { EquityDashboard } from "../equity/dashboard";

export default async function WorkspacePage({
  params,
  searchParams,
}: PageProps<"/[workspace]">) {
  const { workspace: segment } = await params;
  const { membership, view } = await requireWorkspaceMembership();

  if (segment === "inbox" || segment === "settings") {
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
  if (scope === "equity") {
    return (
      <EquityDashboard
        companyId={membership.company_id}
        searchParams={searchParams}
      />
    );
  }
  return (
    <WorkspaceContent
      workspace={workspace}
      view={view}
      filingTracker={
        scope === "compliance" ? (
          <ObligationTracker
            companyId={membership.company_id}
            searchParams={searchParams}
          />
        ) : undefined
      }
    />
  );
}
