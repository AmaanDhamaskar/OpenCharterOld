import { PageHeader } from "@opencharter/ui";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireAgentPageMembership } from "../../../lib/agent/page-membership.ts";
import { AgentRunHistory } from "./history.tsx";

export const runtime = "nodejs";

export default async function AgentRunHistoryPage() {
  const { membership, user, view } = await requireAgentPageMembership();
  if (
    process.env.WEB_AGENT_HISTORY_ENABLED !== "1" ||
    user.is_anonymous !== false ||
    view.role === "guest" ||
    view.workspaces.length === 0
  )
    notFound();

  return (
    <div className="grid min-w-0 gap-5">
      <PageHeader title="Agent run history" />
      <Suspense fallback={<p role="status">Loading run history…</p>}>
        <AgentRunHistory
          companyId={membership.company_id}
          workspaces={view.workspaces.map(({ scope }) => scope)}
        />
      </Suspense>
    </div>
  );
}
