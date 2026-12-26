import { PageHeader } from "@opencharter/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  dismissWorkspaceFinding,
  listWorkspaceFindings,
} from "../../../../lib/agent/findings/index.ts";
import { requireAgentPageMembership } from "../../../../lib/agent/page-membership.ts";
import { allowsPrivateViewOpen } from "../../../../lib/equity/private-view-request.ts";
import { workspacePages } from "../../../../lib/workspace/routes.ts";
import { FindingInbox } from "./inbox.tsx";
import {
  dismissalSelection,
  findingWorkspace,
  findingWorkspaces,
  mayDismissFinding,
} from "./model.ts";

export default async function WorkspaceFindingsPage({
  params,
}: PageProps<"/[workspace]/findings">) {
  const scope = findingWorkspace.safeParse((await params).workspace);
  const { membership, view } = await requireAgentPageMembership();
  if (!scope.success || !findingWorkspaces(view).includes(scope.data))
    notFound();
  const workspace = scope.data;
  const companyId = membership.company_id;
  const canDismiss = mayDismissFinding(view, workspace);
  const title = `${workspacePages[workspace].label} findings`;

  async function loadAction(after?: unknown) {
    "use server";
    if (!(await allowsPrivateViewOpen()))
      return { status: "unavailable" } as const;
    return listWorkspaceFindings({ companyId, workspace, after });
  }

  async function dismissAction(input: unknown) {
    "use server";
    const selected = dismissalSelection.safeParse(input);
    if (!canDismiss || !selected.success || !(await allowsPrivateViewOpen()))
      return { status: "unavailable" } as const;
    const result = await dismissWorkspaceFinding({
      companyId,
      workspace,
      ...selected.data,
    });
    return result.status === "dismissed"
      ? { status: "dismissed" as const, reason: result.receipt.reason }
      : result;
  }

  return (
    <div className="grid min-w-0 gap-5">
      <PageHeader
        title={title}
        action={
          <Link href="/inbox" prefetch={false} className="oc-button">
            Back to inbox
          </Link>
        }
      />
      <FindingInbox
        key={`${companyId}/${workspace}`}
        workspace={workspace}
        loadAction={loadAction}
        dismissAction={canDismiss ? dismissAction : undefined}
      />
    </div>
  );
}
