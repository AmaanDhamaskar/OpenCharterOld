import type { ReactNode } from "react";
import { getSessionUser } from "../../lib/auth/session";
import { requireWorkspaceMembership } from "../../lib/workspace/membership";
import { getWorkspaceNavigation } from "../../lib/workspace/routes";
import { WorkspaceShell } from "./workspace-shell";

export default async function ApplicationLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { membership, view } = await requireWorkspaceMembership();
  const signedIn = (await getSessionUser())?.is_anonymous === false;

  return (
    <WorkspaceShell
      company={membership.company_name}
      groups={getWorkspaceNavigation(view, signedIn)}
      canSearch={view.workspaces.length > 0}
    >
      {children}
    </WorkspaceShell>
  );
}
