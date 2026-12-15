import { describe, expect, it } from "vitest";
import {
  agentAuthoritySchema,
  agentToolCallSchema,
  agentToolCatalog,
  deriveAgentRunGrant,
  getDefaultWorkspaceScopes,
  parseAgentToolCall,
  type Role,
} from "./index.ts";

const binding = {
  companyId: "00000000-0000-4000-8000-000000000001",
  userId: "00000000-0000-4000-8000-000000000002",
  membershipId: "00000000-0000-4000-8000-000000000003",
  membershipUpdatedAt: "2026-12-01T00:00:00.000001Z",
};
const otherId = "00000000-0000-4000-8000-000000000004";
const scheduleId = "00000000-0000-4000-8000-000000000005";

function authority(
  role: Role,
  scopes: string[] = getDefaultWorkspaceScopes(role),
) {
  return {
    companyId: binding.companyId,
    userId: binding.userId,
    access: "membership",
    membership: {
      companyId: binding.companyId,
      userId: binding.userId,
      id: binding.membershipId,
      updatedAt: binding.membershipUpdatedAt,
      role,
      workspace_scopes: scopes,
    },
  };
}

const allRoles = [
  "admin",
  "member",
  "counsel",
  "finance",
  "advisor",
  "guest",
] as const;
const tasks = [
  {
    task: "equity_cap_table",
    workspace: "equity",
    tools: ["read_cap_table"],
    roles: ["admin", "member", "counsel", "finance"],
  },
  {
    task: "equity_simulation",
    workspace: "equity",
    tools: ["read_cap_table", "draft_simulation"],
    roles: ["admin", "member"],
  },
  {
    task: "vault_read",
    workspace: "record",
    tools: ["read_vault"],
    roles: ["admin", "member"],
  },
  {
    task: "vault_read",
    workspace: "equity",
    tools: ["read_vault"],
    roles: ["admin", "member", "counsel", "finance"],
  },
  {
    task: "vault_read",
    workspace: "legal",
    tools: ["read_vault"],
    roles: ["admin", "member", "counsel"],
  },
  {
    task: "vault_read",
    workspace: "compliance",
    tools: ["read_vault"],
    roles: ["admin", "member", "finance"],
  },
  {
    task: "vault_read",
    workspace: "governance",
    tools: ["read_vault"],
    roles: ["admin", "member", "counsel"],
  },
  {
    task: "vault_read",
    workspace: "fundraising",
    tools: ["read_vault"],
    roles: ["admin", "member", "advisor"],
  },
  {
    task: "compliance_obligations",
    workspace: "compliance",
    tools: ["read_obligations"],
    roles: ["admin", "member", "finance"],
  },
  {
    task: "compliance_close",
    workspace: "compliance",
    tools: ["read_obligations", "read_vault", "propose_close_obligation"],
    roles: ["admin", "member", "finance"],
  },
];

const capTable = {
  ...binding,
  task: "equity_cap_table",
  workspace: "equity",
  kind: "interactive",
};

describe("interactive agent grants", () => {
  it.each(tasks)(
    "uses the role boundary for $task in $workspace",
    ({ task, workspace, tools, roles }) => {
      for (const role of allRoles) {
        const scopes =
          role === "member" ? [workspace] : getDefaultWorkspaceScopes(role);
        const request = { ...capTable, task, workspace };
        const grant = deriveAgentRunGrant(authority(role, scopes), request);
        expect(grant, role).toEqual(
          roles.includes(role) ? { ...request, tools } : undefined,
        );
      }
    },
  );

  it("honors effective admin and explicit operator scopes only", () => {
    for (const { task, workspace, tools } of tasks) {
      const run = { ...capTable, task, workspace };
      expect(deriveAgentRunGrant(authority("admin", []), run)?.tools).toEqual(
        tools,
      );
      for (const role of allRoles.slice(1)) {
        expect(deriveAgentRunGrant(authority(role, []), run)).toBeUndefined();
      }
    }

    const vault = { ...capTable, task: "vault_read", workspace: "fundraising" };
    const counsel = authority("counsel", ["fundraising"]);
    expect(deriveAgentRunGrant(counsel, vault)?.tools).toEqual(["read_vault"]);
    expect(deriveAgentRunGrant(counsel, capTable)).toBeUndefined();
    for (const current of [
      authority("counsel", ["equity", "compliance"]),
      authority("advisor", ["fundraising", "equity"]),
      authority("member", ["equity", "equity"]),
    ]) {
      expect(deriveAgentRunGrant(current, capTable)).toBeUndefined();
    }
  });

  it("requires the trusted actor, tenant and exact current membership", () => {
    const current = authority("admin");
    for (const [key, value] of Object.entries({
      companyId: otherId,
      userId: otherId,
      membershipId: otherId,
      membershipUpdatedAt: "2026-12-01T00:00:00.000002Z",
    })) {
      expect(
        deriveAgentRunGrant(current, { ...capTable, [key]: value }),
      ).toBeUndefined();
    }
    for (const membership of [
      { ...current.membership, companyId: otherId },
      { ...current.membership, userId: otherId },
      { ...current.membership, updatedAt: "2026-12-01T00:00:00.000Z" },
      null,
    ]) {
      expect(
        deriveAgentRunGrant({ ...current, membership }, capTable),
      ).toBeUndefined();
    }
    expect(
      deriveAgentRunGrant({ ...current, access: "holder_only" }, capTable),
    ).toBeUndefined();
  });

  it("denies mixed scopes and model-controlled authority", () => {
    const current = authority("admin");
    for (const fields of [
      { workspace: "record" },
      { workspace: ["equity", "record"] },
      { workspace: "privileged" },
      { workspace: "equity", workspaceScopes: ["equity"] },
      { privileged: false },
      { tools: ["read_cap_table"] },
      { scheduleId },
      { kind: "scheduled" },
    ]) {
      expect(
        deriveAgentRunGrant(current, { ...capTable, ...fields }),
      ).toBeUndefined();
    }
  });

  it("rejects prototype keys and inherited or hidden properties", () => {
    const current = authority("admin");
    const invalidKeys = [
      "__proto__",
      "constructor",
      "prototype",
      Symbol("tools"),
    ];
    for (const key of invalidKeys) {
      const extra = { [key]: "unexpected" };
      expect(
        deriveAgentRunGrant(current, { ...capTable, ...extra }),
      ).toBeUndefined();
      expect(
        agentAuthoritySchema.safeParse({
          ...current,
          membership: { ...current.membership, ...extra },
        }).success,
      ).toBe(false);
    }
    const inherited: unknown = Object.create(capTable);
    expect(deriveAgentRunGrant(current, inherited)).toBeUndefined();
    const hidden = Object.defineProperty({ ...capTable }, "tools", {
      value: [],
    });
    expect(deriveAgentRunGrant(current, hidden)).toBeUndefined();
  });

  it("denies accessors without reading them or allowing array extras", () => {
    const current = authority("admin");
    let accessed = false;
    const accessor = Object.defineProperty({ ...capTable }, "task", {
      get() {
        accessed = true;
        return capTable.task;
      },
    });
    expect(deriveAgentRunGrant(current, accessor)).toBeUndefined();
    expect(accessed).toBe(false);
    const scopesWithExtra = Object.assign(["equity"], { injected: true });
    expect(
      deriveAgentRunGrant(authority("member", scopesWithExtra), capTable),
    ).toBeUndefined();
  });
});

describe("scheduled agent grants", () => {
  it.each([
    ["record_integrity", "equity", "detect_record_integrity"],
    ["compliance_deadlines", "compliance", "detect_compliance_deadlines"],
  ] as const)(
    "binds %s to its exact schedule and detection tool",
    (task, workspace, tool) => {
      const schedule = {
        ...binding,
        id: scheduleId,
        enabled: true,
        scope: { task, workspace },
      };
      const run = {
        ...binding,
        task,
        workspace,
        kind: "scheduled",
        scheduleId,
      };
      const current = { ...authority("admin"), schedule };
      const grant = deriveAgentRunGrant(current, run);
      expect(grant).toEqual({ ...run, tools: [tool] });
      if (!grant) throw new Error("Expected a scheduled grant");
      expect(parseAgentToolCall(grant, { tool, input: {} })).toBeDefined();
      expect(
        parseAgentToolCall(grant, { tool: "read_cap_table", input: {} }),
      ).toBeUndefined();
      expect(
        parseAgentToolCall(grant, {
          tool: "read_vault",
          input: { query: "test" },
        }),
      ).toBeUndefined();
      expect(deriveAgentRunGrant(current, capTable)).toBeUndefined();
      expect(deriveAgentRunGrant(authority("admin"), run)).toBeUndefined();
      expect(
        deriveAgentRunGrant(current, { ...run, scheduleId: otherId }),
      ).toBeUndefined();

      const otherScope =
        task === "record_integrity"
          ? { task: "compliance_deadlines", workspace: "compliance" }
          : { task: "record_integrity", workspace: "equity" };
      for (const changes of [
        { companyId: otherId },
        { userId: otherId },
        { membershipId: otherId },
        { membershipUpdatedAt: "2026-12-01T00:00:00.000002Z" },
        { enabled: false },
        { scope: { task, workspace: "record" } },
        { scope: otherScope },
      ]) {
        expect(
          deriveAgentRunGrant(
            { ...current, schedule: { ...schedule, ...changes } },
            run,
          ),
        ).toBeUndefined();
      }
      for (const role of allRoles.slice(1)) {
        expect(
          deriveAgentRunGrant({ ...authority(role), schedule }, run),
        ).toBeUndefined();
      }
    },
  );
});

describe("agent tool calls", () => {
  const validCalls = [
    { tool: "read_cap_table", input: {} },
    { tool: "read_cap_table", input: { asOf: "2026-12-01" } },
    {
      tool: "draft_simulation",
      input: {
        newCash: "100000.50",
        preMoneyValuation: "400000.123456",
        currency: "USD",
      },
    },
    { tool: "read_vault", input: { query: "fixture receipt" } },
    { tool: "read_obligations", input: {} },
    {
      tool: "propose_close_obligation",
      input: { obligationRef: 1, evidenceRefs: [2, 3] },
    },
    { tool: "detect_compliance_deadlines", input: {} },
    { tool: "detect_record_integrity", input: {} },
  ];

  it.each(validCalls)("validates a scoped $tool call", (call) => {
    expect(agentToolCallSchema.parse(call)).toEqual(call);
  });

  it.each([
    { tool: "approve_close_obligation", input: {} },
    { tool: "execute_close_obligation", input: {} },
    { tool: "send_email", input: {} },
    { tool: "constructor", input: {} },
    { tool: "read_cap_table", input: { companyId: otherId } },
    { tool: "read_cap_table", input: { asOf: "2026-02-30" } },
    {
      tool: "draft_simulation",
      input: { newCash: 1, preMoneyValuation: "2", currency: "USD" },
    },
    {
      tool: "draft_simulation",
      input: { newCash: "0.000000", preMoneyValuation: "2", currency: "USD" },
    },
    { tool: "read_vault", input: { query: "test", privileged: true } },
    { tool: "read_vault", input: { query: "test", workspace: "legal" } },
    { tool: "read_vault", input: { query: "test", afterDocumentId: otherId } },
    { tool: "read_vault", input: { query: " " } },
    { tool: "read_vault", input: { query: "x".repeat(513) } },
    { tool: "read_vault", input: { query: "test", ["__proto__"]: {} } },
    { tool: "read_obligations", input: { obligationId: otherId } },
    {
      tool: "propose_close_obligation",
      input: { obligationRef: 1, evidenceRefs: [] },
    },
    {
      tool: "propose_close_obligation",
      input: { obligationRef: 1, evidenceRefs: [2, 2] },
    },
    {
      tool: "propose_close_obligation",
      input: { obligationRef: 1, evidenceRefs: [0] },
    },
    {
      tool: "propose_close_obligation",
      input: { obligationRef: 1, evidenceRefs: [otherId] },
    },
    { tool: "detect_record_integrity", input: { documentId: otherId } },
  ])("denies invalid tool input for $tool", (call) => {
    expect(agentToolCallSchema.safeParse(call).success).toBe(false);
  });

  it("keeps the issued grant fixed", () => {
    const current = authority("member", ["equity"]);
    const request = { ...capTable };
    const grant = deriveAgentRunGrant(current, request);
    if (!grant) throw new Error("Expected an interactive grant");
    current.membership.workspace_scopes[0] = "compliance";
    request.companyId = otherId;
    expect(deriveAgentRunGrant(current, capTable)).toBeUndefined();
    expect(grant.companyId).toBe(binding.companyId);
    expect(grant.tools).toEqual(["read_cap_table"]);
    expect(Reflect.set(grant, "workspace", "compliance")).toBe(false);
    expect(Reflect.set(grant.tools, "0", "read_vault")).toBe(false);
    expect(Reflect.set(agentToolCatalog, "send", {})).toBe(false);
    expect(
      Reflect.set(agentToolCatalog.read_cap_table, "tier", "effectful"),
    ).toBe(false);
    expect(parseAgentToolCall(grant, validCalls[0])).toEqual(validCalls[0]);
    expect(parseAgentToolCall(grant, validCalls[3])).toBeUndefined();
    expect(parseAgentToolCall({ ...grant }, validCalls[0])).toBeUndefined();
    expect(agentToolCatalog.propose_close_obligation).toEqual({
      tier: "effectful",
      stage: "proposal",
      approvalRequired: true,
    });
  });
});
