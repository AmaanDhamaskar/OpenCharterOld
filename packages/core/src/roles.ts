import { z } from "zod";

export const roleSchema = z.enum([
  "admin",
  "member",
  "counsel",
  "finance",
  "advisor",
  "guest",
]);
export const membershipRoleSchema = roleSchema.exclude(["guest"]);
export const privilegedRoleSchema = roleSchema.extract(["admin", "counsel"]);

export const workspaceScopeSchema = z.enum([
  "record",
  "equity",
  "legal",
  "compliance",
  "governance",
  "fundraising",
]);

export type Role = z.infer<typeof roleSchema>;
export type MembershipRole = z.infer<typeof membershipRoleSchema>;
export type WorkspaceScope = z.infer<typeof workspaceScopeSchema>;

export const workspaceScopesSchema = z
  .array(workspaceScopeSchema)
  .refine(
    (scopes) => new Set(scopes).size === scopes.length,
    "Workspace scopes must be unique",
  );

const defaultWorkspaceScopes: Record<Role, readonly WorkspaceScope[]> = {
  admin: [...workspaceScopeSchema.options],
  member: [],
  counsel: ["legal", "governance", "equity"],
  finance: ["compliance", "equity"],
  advisor: ["fundraising"],
  guest: [],
};

// Match the tenancy migration's role ceilings. RLS is authoritative for every query.
const assignableWorkspaceScopes: Record<Role, readonly WorkspaceScope[]> = {
  ...defaultWorkspaceScopes,
  member: defaultWorkspaceScopes.admin,
  counsel: [...defaultWorkspaceScopes.counsel, "fundraising"],
};

export const workspaceAssignmentSchema = z
  .strictObject({ role: roleSchema, workspace_scopes: workspaceScopesSchema })
  .refine(
    ({ role, workspace_scopes }) =>
      workspace_scopes.every((scope) =>
        assignableWorkspaceScopes[role].includes(scope),
      ),
    {
      path: ["workspace_scopes"],
      error: "Workspace scopes must be assignable to the role",
    },
  );

// Defaults are suggestions for new assignments. Use persisted scopes to build a role view.
export function getDefaultWorkspaceScopes(role: Role): WorkspaceScope[] {
  return [...defaultWorkspaceScopes[roleSchema.parse(role)]];
}
