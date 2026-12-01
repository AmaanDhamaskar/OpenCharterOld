import { describe, expect, it } from "vitest";
import {
  canViewPrivileged,
  getDefaultWorkspaceScopes,
  membershipRoleSchema,
  privilegedRoleSchema,
  roleSchema,
  roleViewSchema,
  type Role,
  workspaceAssignmentSchema,
  workspaceScopeSchema,
  type WorkspaceScope,
  workspaceScopesSchema,
} from "./index.ts";

const allScopes = [
  "record",
  "equity",
  "legal",
  "compliance",
  "governance",
  "fundraising",
] as const;

const roleCases: {
  role: Role;
  defaults: readonly WorkspaceScope[];
  assignable: readonly WorkspaceScope[];
  privileged: boolean;
}[] = [
  {
    role: "admin",
    defaults: allScopes,
    assignable: allScopes,
    privileged: true,
  },
  { role: "member", defaults: [], assignable: allScopes, privileged: false },
  {
    role: "counsel",
    defaults: ["legal", "governance", "equity"],
    assignable: ["legal", "governance", "equity", "fundraising"],
    privileged: true,
  },
  {
    role: "finance",
    defaults: ["compliance", "equity"],
    assignable: ["compliance", "equity"],
    privileged: false,
  },
  {
    role: "advisor",
    defaults: ["fundraising"],
    assignable: ["fundraising"],
    privileged: false,
  },
  { role: "guest", defaults: [], assignable: [], privileged: false },
];

describe("role and workspace boundaries", () => {
  it("recognizes the six company workspace scopes", () => {
    expect(workspaceScopeSchema.options).toEqual(allScopes);
    expect(workspaceScopeSchema.safeParse("privileged").success).toBe(false);
    expect(roleSchema.safeParse("owner").success).toBe(false);
    expect(roleSchema.safeParse("ADMIN").success).toBe(false);
  });

  it.each(roleCases)(
    "validates $role against the tenancy scope limits",
    ({ role, assignable }) => {
      expect(roleSchema.parse(role)).toBe(role);
      expect(membershipRoleSchema.safeParse(role).success).toBe(
        role !== "guest",
      );
      const assignment = { role, workspace_scopes: assignable };
      expect(workspaceAssignmentSchema.parse(assignment)).toEqual(assignment);
      for (const scope of allScopes) {
        const result = workspaceAssignmentSchema.safeParse({
          role,
          workspace_scopes: [scope],
        });
        expect(result.success).toBe(assignable.includes(scope));
      }
    },
  );

  it.each(
    [
      ["record", "record"],
      ["Legal"],
      ["record", null],
      [["record"]],
      "record",
      null,
    ].map((value) => ({ value })),
  )("rejects invalid scope sets %j", ({ value }) => {
    expect(workspaceScopesSchema.safeParse(value).success).toBe(false);
  });

  it("requires a scope set", () => {
    const result = workspaceAssignmentSchema.safeParse({ role: "counsel" });
    expect(result.success).toBe(false);
  });
});

describe("role views", () => {
  it.each(roleCases)(
    "has the expected $role defaults and privilege eligibility",
    ({ role, defaults, privileged }) => {
      const scopes = getDefaultWorkspaceScopes(role);
      const view = roleViewSchema.parse({ role, workspace_scopes: scopes });
      expect(scopes).toEqual(defaults);
      expect(view.workspaces.map(({ scope }) => scope)).toEqual(defaults);
      expect(privilegedRoleSchema.safeParse(role).success).toBe(privileged);
      for (const scope of allScopes) {
        expect(canViewPrivileged(view, scope)).toBe(
          privileged && scopes.includes(scope),
        );
      }
    },
  );

  it.each([
    {
      role: "counsel",
      scope: "legal",
      operatorTools: [
        "review_queue",
        "redlines",
        "templates",
        "privileged_notes",
        "sign_off",
      ],
    },
    {
      role: "finance",
      scope: "compliance",
      operatorTools: ["filing_tracker", "document_requests", "sign_off"],
    },
    {
      role: "advisor",
      scope: "fundraising",
      operatorTools: ["crm", "materials", "data_room_preparation"],
    },
  ])("exposes the $role tools in $scope", ({ role, scope, operatorTools }) => {
    const view = roleViewSchema.parse({ role, workspace_scopes: [scope] });
    expect(view.workspaces).toEqual([{ scope, operatorTools }]);
  });

  it.each(["member", "counsel", "finance", "advisor", "guest"] as const)(
    "uses only assigned scopes for %s, even with an empty assignment",
    (role) => {
      expect(roleViewSchema.parse({ role, workspace_scopes: [] })).toEqual({
        role,
        workspaces: [],
      });
    },
  );

  it("honors an explicit counsel fundraising grant and removes tools from unassigned scopes", () => {
    const view = roleViewSchema.parse({
      role: "counsel",
      workspace_scopes: ["fundraising"],
    });
    expect(view.workspaces).toEqual([
      { scope: "fundraising", operatorTools: [] },
    ]);
    expect(canViewPrivileged(view, "legal")).toBe(false);
    expect(canViewPrivileged(view, "fundraising")).toBe(true);
  });

  it("gives admins all six scopes even when stored assignments are empty or narrower", () => {
    for (const workspace_scopes of [[], ["legal"]]) {
      const view = roleViewSchema.parse({ role: "admin", workspace_scopes });
      expect(view.workspaces.map(({ scope }) => scope)).toEqual(allScopes);
    }
  });

  it("keeps ordinary legal work separate from privileged access", () => {
    const view = roleViewSchema.parse({
      role: "member",
      workspace_scopes: ["legal"],
    });
    expect(view.workspaces).toEqual([{ scope: "legal", operatorTools: [] }]);
    expect(canViewPrivileged(view, "legal")).toBe(false);
  });

  it("rejects caller-provided tools", () => {
    const result = roleViewSchema.safeParse({
      role: "guest",
      workspace_scopes: [],
      workspaces: [{ scope: "legal", operatorTools: ["privileged_notes"] }],
    });
    expect(result.success).toBe(false);
  });

  it("returns defaults and tools that callers can modify without changing later views", () => {
    getDefaultWorkspaceScopes("admin").pop();
    expect(getDefaultWorkspaceScopes("admin")).toEqual(allScopes);
    const assignment = { role: "advisor", workspace_scopes: ["fundraising"] };
    roleViewSchema.parse(assignment).workspaces[0]?.operatorTools.pop();
    expect(
      roleViewSchema.parse(assignment).workspaces[0]?.operatorTools,
    ).toContain("data_room_preparation");
  });
});
