import { membershipRoleSchema, workspaceAssignmentSchema } from "./roles.ts";

const equityMembershipSchema = workspaceAssignmentSchema.safeExtend({
  role: membershipRoleSchema,
});

export type EquityPermissions = Readonly<{
  canReadLedger: boolean;
  canProposeLedgerChange: boolean;
  canApproveLedgerChange: boolean;
  canSimulate: boolean;
  canManagePrivateScenarios: boolean;
  canApproveScenarioShare: boolean;
}>;

function getEquityRole(assignment: unknown) {
  if (
    typeof assignment !== "object" ||
    assignment === null ||
    !Object.hasOwn(assignment, "role") ||
    !Object.hasOwn(assignment, "workspace_scopes")
  ) {
    return undefined;
  }

  const result = equityMembershipSchema.safeParse(assignment);
  if (!result.success) return undefined;

  const { role, workspace_scopes } = result.data;
  return role === "admin" || workspace_scopes.includes("equity")
    ? role
    : undefined;
}

// Project the current membership for one actor and company. Resource checks, RLS
// and recorded approvals remain authoritative.
export function getEquityPermissions(assignment: unknown): EquityPermissions {
  const role = getEquityRole(assignment);
  const isAdmin = role === "admin";
  const canDraft = isAdmin || role === "member";
  return {
    canReadLedger: canDraft || role === "counsel" || role === "finance",
    canProposeLedgerChange: canDraft,
    canApproveLedgerChange: isAdmin,
    canSimulate: canDraft,
    canManagePrivateScenarios: canDraft,
    canApproveScenarioShare: isAdmin,
  };
}
