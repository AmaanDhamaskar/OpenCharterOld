import {
  canViewPrivileged,
  workspaceScopeSchema,
  type RoleView,
  type WorkspaceScope,
} from "@opencharter/core";

export const workspacePages = {
  record: {
    label: "Company record",
    emptyTitle: "No company records",
    description: "Company details and related records will appear here.",
  },
  equity: {
    label: "Equity",
    emptyTitle: "No equity records",
    description:
      "The cap table, transactions and equity plans will appear here.",
  },
  legal: {
    label: "Legal",
    emptyTitle: "No legal matters",
    description: "Company matters and legal requests will appear here.",
  },
  compliance: {
    label: "Compliance",
    emptyTitle: "No obligations",
    description: "Tracked obligations and their evidence will appear here.",
  },
  governance: {
    label: "Governance",
    emptyTitle: "No governance records",
    description:
      "Board and stockholder records, meetings and consents will appear here.",
  },
  fundraising: {
    label: "Fundraising",
    emptyTitle: "No fundraising records",
    description: "Fundraising activity and shared materials will appear here.",
  },
} satisfies Record<
  WorkspaceScope,
  {
    label: string;
    emptyTitle: string;
    description: string;
  }
>;

export const companyPages = {
  inbox: { label: "Inbox", href: "/inbox" },
  vault: { label: "Vault", href: "/vault" },
  settings: { label: "Settings", href: "/settings" },
  privileged: { label: "Privileged legal", href: "/legal/privileged" },
} as const;

export type CompanyPage = keyof typeof companyPages;

export function getWorkspaceScope(segment: string) {
  const scope = workspaceScopeSchema.safeParse(segment);
  return scope.success ? scope.data : null;
}

export function getWorkspace(view: RoleView, scope: WorkspaceScope) {
  return view.workspaces.find((workspace) => workspace.scope === scope);
}

export function canOpenCompanyPage(view: RoleView, page: CompanyPage) {
  if (view.role === "guest") return false;

  switch (page) {
    case "inbox":
      return true;
    case "vault":
      return Boolean(getWorkspace(view, "record"));
    case "settings":
      return view.role === "admin";
    case "privileged":
      return canViewPrivileged(view, "legal");
  }
}

export function getWorkspaceNavigation(
  view: RoleView,
  signedIn: boolean,
  historyEnabled = false,
) {
  const workspaces = workspaceScopeSchema.options
    .filter((scope) => getWorkspace(view, scope))
    .map((scope) => ({
      label: workspacePages[scope].label,
      href: `/${scope}`,
    }));

  if (canOpenCompanyPage(view, "privileged")) {
    workspaces.push(companyPages.privileged);
  }

  return [
    {
      label: "Company",
      items: (["inbox", "vault", "settings"] as const)
        .filter((page) => canOpenCompanyPage(view, page))
        .map((page) => companyPages[page]),
    },
    { label: "Workspaces", items: workspaces },
    {
      label: "Personal",
      items:
        signedIn && view.role !== "guest"
          ? [
              { label: "My holdings", href: "/holdings" },
              ...(historyEnabled && view.workspaces.length
                ? [{ label: "Agent run history", href: "/agent-history" }]
                : []),
            ]
          : [],
    },
  ].filter((group) => group.items.length > 0);
}
