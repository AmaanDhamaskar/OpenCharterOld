import type { ReactNode } from "react";
import { requireWorkspaceMembership } from "../../lib/workspace/membership";
import { getWorkspaceNavigation } from "../../lib/workspace/routes";
import { WorkspaceShell } from "./workspace-shell";

export default async function ApplicationLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { membership, view } = await requireWorkspaceMembership();

  return (
    <WorkspaceShell
      company={membership.company_name}
      groups={getWorkspaceNavigation(view)}
    >
      {children}
    </WorkspaceShell>
  );
}
