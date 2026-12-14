import { describe, expect, it } from "vitest";
import { type EquityPermissions, getEquityPermissions } from "./index.ts";

const denied: EquityPermissions = {
  canReadLedger: false,
  canProposeLedgerChange: false,
  canApproveLedgerChange: false,
  canSimulate: false,
  canManagePrivateScenarios: false,
  canApproveScenarioShare: false,
};

const readOnly: EquityPermissions = { ...denied, canReadLedger: true };
const member: EquityPermissions = {
  ...readOnly,
  canProposeLedgerChange: true,
  canSimulate: true,
  canManagePrivateScenarios: true,
};
const admin: EquityPermissions = {
  ...member,
  canApproveLedgerChange: true,
  canApproveScenarioShare: true,
};

describe("Equity permissions", () => {
  it.each([
    { role: "admin", scopes: ["equity"], expected: admin },
    { role: "admin", scopes: ["legal"], expected: admin },
    { role: "admin", scopes: [], expected: admin },
    { role: "member", scopes: ["record", "equity"], expected: member },
    { role: "member", scopes: ["fundraising"], expected: denied },
    { role: "member", scopes: [], expected: denied },
    {
      role: "counsel",
      scopes: ["fundraising", "equity", "legal"],
      expected: readOnly,
    },
    { role: "counsel", scopes: ["legal", "governance"], expected: denied },
    { role: "counsel", scopes: [], expected: denied },
    { role: "finance", scopes: ["compliance", "equity"], expected: readOnly },
    { role: "finance", scopes: ["compliance"], expected: denied },
    { role: "finance", scopes: [], expected: denied },
    { role: "advisor", scopes: ["fundraising"], expected: denied },
    { role: "advisor", scopes: [], expected: denied },
    { role: "guest", scopes: [], expected: denied },
  ])("uses $role with scopes $scopes", ({ role, scopes, expected }) => {
    expect(getEquityPermissions({ role, workspace_scopes: scopes })).toEqual(
      expected,
    );
  });

  it.each(
    [
      undefined,
      null,
      "admin",
      [],
      {},
      { workspace_scopes: ["equity"] },
      { role: "admin" },
      { role: "admin", workspace_scopes: null },
      { role: "admin", workspace_scopes: ["equity", "equity"] },
      { role: "admin", workspace_scopes: ["equity", "unknown"] },
      { role: "member", workspace_scopes: "equity" },
      { role: "member", workspace_scopes: ["equity", null] },
      { role: "counsel", workspace_scopes: ["equity", "compliance"] },
      { role: "finance", workspace_scopes: ["legal", "equity"] },
      { role: "advisor", workspace_scopes: ["fundraising", "equity"] },
      { role: "guest", workspace_scopes: ["equity"] },
      { role: "owner", workspace_scopes: ["equity"] },
      { role: "ADMIN", workspace_scopes: ["equity"] },
      {
        role: "member",
        workspace_scopes: ["equity"],
        canApproveLedgerChange: true,
      },
      {
        role: "advisor",
        workspace_scopes: ["fundraising"],
        stakeholder_id: "test",
      },
    ].map((assignment) => ({ assignment })),
  )("denies invalid assignment $assignment", ({ assignment }) => {
    expect(getEquityPermissions(assignment)).toEqual(denied);
  });

  it("denies membership fields inherited through a prototype", () => {
    const inheritedRole = Object.create({ role: "admin" }) as object;
    Object.assign(inheritedRole, { workspace_scopes: [] });
    const inheritedScopes = Object.create({ workspace_scopes: [] }) as object;
    Object.assign(inheritedScopes, { role: "admin" });

    expect(getEquityPermissions(inheritedRole)).toEqual(denied);
    expect(getEquityPermissions(inheritedScopes)).toEqual(denied);
  });

  it("reflects the next membership change immediately", () => {
    const assignment = { role: "admin", workspace_scopes: ["equity"] };
    expect(getEquityPermissions(assignment)).toEqual(admin);

    assignment.role = "member";
    expect(getEquityPermissions(assignment)).toEqual(member);

    assignment.role = "finance";
    expect(getEquityPermissions(assignment)).toEqual(readOnly);

    assignment.workspace_scopes[0] = "compliance";
    expect(getEquityPermissions(assignment)).toEqual(denied);
    expect(getEquityPermissions(null)).toEqual(denied);
  });
});
