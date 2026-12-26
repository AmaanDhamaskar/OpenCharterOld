import { headers } from "next/headers";
import type { ReactNode } from "react";
import {
  requireAgentPageMembership,
  requireFinancingQuestionMembership,
} from "../../lib/agent/page-membership.ts";
import {
  agentWorkspaceHeader,
  financingQuestionMode,
  offlineQuestionEntry,
  sharedWorkspaceEntry,
} from "../../lib/agent/workspace-entry.ts";
import { getSessionUser } from "../../lib/auth/session.ts";
import { requireWorkspaceMembership } from "../../lib/workspace/membership.ts";
import { getWorkspaceNavigation } from "../../lib/workspace/routes.ts";
import { WorkspaceShell } from "./workspace-shell.tsx";

async function readSharedLayoutAccess() {
  const workspace = await requireWorkspaceMembership();
  return { ...workspace, user: await getSessionUser() };
}

async function readLayoutAccess() {
  // Only the proxy's affirmative route selections can use standalone Auth.
  const entry = (await headers()).get(agentWorkspaceHeader);
  if (entry === sharedWorkspaceEntry) return readSharedLayoutAccess();
  if (entry === offlineQuestionEntry && financingQuestionMode() === "offline")
    return requireFinancingQuestionMembership("offline");
  return requireAgentPageMembership();
}

export default async function ApplicationLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { membership, view, user } = await readLayoutAccess();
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
