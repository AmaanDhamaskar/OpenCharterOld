import type { RoleView, WorkspaceScope } from "@opencharter/core";
import { EmptyState, PageHeader, Tabs } from "@opencharter/ui";
import Link from "next/link";
import type { ReactNode } from "react";
import { vaultPath } from "../../../lib/vault/paths";
import {
  canOpenCompanyPage,
  companyPages,
  workspacePages,
} from "../../../lib/workspace/routes";

type Workspace = RoleView["workspaces"][number];
type OperatorTool = Workspace["operatorTools"][number];

const operatorTools: Record<
  OperatorTool,
  { label: string; emptyTitle: string; description: string }
> = {
  review_queue: {
    label: "Review queue",
    emptyTitle: "No items to review",
    description: "Items routed to counsel will appear here.",
  },
  redlines: {
    label: "Redlines",
    emptyTitle: "No redlines",
    description: "Document revisions for legal review will appear here.",
  },
  templates: {
    label: "Templates",
    emptyTitle: "No templates",
    description: "Templates available to counsel will appear here.",
  },
  privileged_notes: {
    label: "Privileged notes",
    emptyTitle: "Privileged legal workspace",
    description: "Open the privileged workspace to review matters and notes.",
  },
  sign_off: {
    label: "Sign-off",
    emptyTitle: "No items awaiting sign-off",
    description: "Items routed for your sign-off will appear here.",
  },
  filing_tracker: {
    label: "Filing tracker",
    emptyTitle: "No filings",
    description: "Filings tracked for this company will appear here.",
  },
  document_requests: {
    label: "Document requests",
    emptyTitle: "No document requests",
    description: "Requests for documents and evidence will appear here.",
  },
  crm: {
    label: "Investor CRM",
    emptyTitle: "No investor activity",
    description:
      "Investor conversations and pipeline records will appear here.",
  },
  materials: {
    label: "Materials",
    emptyTitle: "No fundraising materials",
    description: "Materials prepared for fundraising will appear here.",
  },
  data_room_preparation: {
    label: "Data room preparation",
    emptyTitle: "No data rooms",
    description: "Data rooms in preparation will appear here.",
  },
};

export function WorkspaceContent({
  workspace,
  view,
  filingTracker,
  showFindings,
}: {
  workspace: Workspace;
  view: RoleView;
  filingTracker?: ReactNode;
  showFindings?: boolean;
}) {
  const copy = workspacePages[workspace.scope];
  const showPrivileged = canOpenCompanyPage(view, "privileged");
  const tools = workspace.operatorTools.filter(
    (tool) => tool !== "privileged_notes" || showPrivileged,
  );

  return (
    <>
      <PageHeader
        title={copy.label}
        action={
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/${workspace.scope}/timeline`}
              prefetch={false}
              className="oc-button"
            >
              Open timeline
            </Link>
            {showFindings && (
              <Link
                href="/compliance/findings"
                prefetch={false}
                className="oc-button"
              >
                Compliance findings
              </Link>
            )}
            {workspace.scope !== "record" && (
              <WorkspaceVaultLink scope={workspace.scope} />
            )}
          </div>
        }
      />
      {tools.length ? (
        <Tabs
          label={`${copy.label} tools`}
          defaultValue={tools[0]}
          items={tools.map((tool) => ({
            value: tool,
            label: operatorTools[tool].label,
            content:
              tool === "filing_tracker" && filingTracker ? (
                filingTracker
              ) : (
                <EmptyState
                  title={operatorTools[tool].emptyTitle}
                  description={operatorTools[tool].description}
                  action={
                    tool === "privileged_notes" ? <PrivilegedLink /> : undefined
                  }
                />
              ),
          }))}
        />
      ) : (
        (filingTracker ?? (
          <EmptyState
            title={copy.emptyTitle}
            description={copy.description}
            action={getWorkspaceAction(workspace.scope, showPrivileged)}
          />
        ))
      )}
    </>
  );
}

function getWorkspaceAction(scope: WorkspaceScope, showPrivileged: boolean) {
  if (scope === "legal" && showPrivileged) {
    return <PrivilegedLink />;
  }
  if (scope === "record") {
    return (
      <div className="flex flex-wrap gap-2">
        <Link
          href="/record/directory"
          className="oc-button"
          data-variant="primary"
        >
          Open directory
        </Link>
        <WorkspaceVaultLink scope={scope} />
      </div>
    );
  }
}

function PrivilegedLink() {
  return (
    <Link
      href={companyPages.privileged.href}
      className="oc-button"
      data-variant="primary"
    >
      Open privileged legal
    </Link>
  );
}

function WorkspaceVaultLink({ scope }: { scope: WorkspaceScope }) {
  return (
    <Link href={vaultPath(scope)} prefetch={false} className="oc-button">
      Open vault
    </Link>
  );
}
