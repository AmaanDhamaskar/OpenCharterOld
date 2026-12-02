import type { z } from "zod";
import {
  getDefaultWorkspaceScopes,
  privilegedRoleSchema,
  type Role,
  type WorkspaceScope,
  workspaceAssignmentSchema,
} from "./roles.ts";

type OperatorTool =
  | "review_queue"
  | "redlines"
  | "templates"
  | "privileged_notes"
  | "sign_off"
  | "filing_tracker"
  | "document_requests"
  | "crm"
  | "materials"
  | "data_room_preparation";

const pairedWorkspaceTools: Partial<
  Record<Role, Partial<Record<WorkspaceScope, OperatorTool[]>>>
> = {
  counsel: {
    legal: [
      "review_queue",
      "redlines",
      "templates",
      "privileged_notes",
      "sign_off",
    ],
  },
  finance: {
    compliance: ["filing_tracker", "document_requests", "sign_off"],
  },
  advisor: {
    fundraising: ["crm", "materials", "data_room_preparation"],
  },
};

// Parse a projection of a company-scoped membership for navigation. Resource reads and
// tool actions still require server-side authority. A guest has no company workspace.
export const roleViewSchema = workspaceAssignmentSchema.transform(
  ({ role, workspace_scopes }) => {
    const scopes =
      role === "admin" ? getDefaultWorkspaceScopes(role) : workspace_scopes;

    return {
      role,
      workspaces: scopes.map((scope) => ({
        scope,
        operatorTools: [...(pairedWorkspaceTools[role]?.[scope] ?? [])],
      })),
    };
  },
);

export type RoleView = z.infer<typeof roleViewSchema>;

// Privileged visibility requires both the role and a scope from the validated view.
export function canViewPrivileged(
  view: RoleView,
  scope: WorkspaceScope,
): boolean {
  return (
    privilegedRoleSchema.safeParse(view.role).success &&
    view.workspaces.some((workspace) => workspace.scope === scope)
  );
}
