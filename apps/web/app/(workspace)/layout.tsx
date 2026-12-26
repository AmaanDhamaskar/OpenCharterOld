import { headers } from "next/headers";
import type { ReactNode } from "react";
import { requireAgentPageMembership } from "../../lib/agent/page-membership.ts";
import { agentWorkspaceHeader } from "../../lib/agent/workspace-entry.ts";
import { getSessionUser } from "../../lib/auth/session.ts";
import { requireWorkspaceMembership } from "../../lib/workspace/membership.ts";
import { getWorkspaceNavigation } from "../../lib/workspace/routes.ts";
import { WorkspaceShell } from "./workspace-shell.tsx";

async function readSharedLayoutAccess() {
  const workspace = await requireWorkspaceMembership();
  return { ...workspace, user: await getSessionUser() };
}

export default async function ApplicationLayout({
  children,
}: {
  children: ReactNode;
}) {
  // This marker selects a transport. Both branches verify Auth and membership.
  const guarded = (await headers()).get(agentWorkspaceHeader) === "1";
  const { membership, view, user } = guarded
    ? await requireAgentPageMembership()
    : await readSharedLayoutAccess();
  const signedIn = user?.is_anonymous === false;

  return (
    <WorkspaceShell
      company={membership.company_name}
      groups={getWorkspaceNavigation(
        view,
        signedIn,
        process.env.WEB_AGENT_HISTORY_ENABLED === "1",
      )}
      canSearch={view.workspaces.length > 0}
    >
      {children}
    </WorkspaceShell>
  );
}
