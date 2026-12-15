import { z } from "zod";
import {
  civilDateSchema,
  documentVersionReferenceSchema,
  utcTimestampSchema,
} from "./company-record.ts";
import { getEquityPermissions } from "./equity-permissions.ts";
import { roleViewSchema } from "./role-views.ts";
import {
  membershipRoleSchema,
  workspaceAssignmentSchema,
  workspaceScopeSchema,
} from "./roles.ts";
import { vaultSearchRequestSchema } from "./vault-search.ts";

const maxDataArrayLength = 8;

function readDataProperty(value: object, key: string, depth: number): unknown {
  const property = Object.getOwnPropertyDescriptor(value, key);
  if (!property?.enumerable || !Object.hasOwn(property, "value")) {
    throw new TypeError("Expected an enumerable data property");
  }
  return copyData(property.value, depth + 1);
}

// Zod validates the resulting data. Inspect own keys first so special keys,
// accessors and inherited values cannot disappear or supply a required field.
function copyData(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== "object") return value;
  if (depth >= 4) throw new TypeError("Input is too deeply nested");

  const prototype: unknown = Object.getPrototypeOf(value);
  const keys = Reflect.ownKeys(value);
  if (Array.isArray(value)) {
    const length = value.length;
    if (
      prototype !== Array.prototype ||
      length > maxDataArrayLength ||
      keys.length !== length + 1
    ) {
      throw new TypeError("Expected a bounded data array");
    }
    return Array.from({ length }, (_, index) =>
      readDataProperty(value, String(index), depth),
    );
  }

  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Expected a plain data object");
  }
  const copy: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    if (
      typeof key !== "string" ||
      key === "__proto__" ||
      key === "prototype" ||
      key === "constructor"
    ) {
      throw new TypeError("Invalid data key");
    }
    copy[key] = readDataProperty(value, key, depth);
  }
  return copy;
}

function ownData(value: unknown): unknown {
  try {
    return copyData(value);
  } catch {
    return null;
  }
}

const id = z.guid().refine((value) => value === value.toLowerCase());
const membershipUpdatedAt = utcTimestampSchema.refine((value) =>
  /\.\d{6}Z$/u.test(value),
);

const binding = {
  companyId: id,
  userId: id,
  membershipId: id,
  membershipUpdatedAt,
};

const sweep = z.discriminatedUnion("task", [
  z.strictObject({
    task: z.literal("record_integrity"),
    workspace: z.literal("equity"),
  }),
  z.strictObject({
    task: z.literal("compliance_deadlines"),
    workspace: z.literal("compliance"),
  }),
]);

const schedule = z.strictObject({
  id,
  ...binding,
  enabled: z.literal(true),
  scope: sweep,
});

const membership = workspaceAssignmentSchema.safeExtend({
  role: membershipRoleSchema,
  companyId: id,
  userId: id,
  id,
  updatedAt: membershipUpdatedAt,
});

export const agentAuthoritySchema = z.preprocess(
  ownData,
  z.strictObject({
    companyId: id,
    userId: id,
    access: z.literal("membership"),
    membership,
    schedule: schedule.optional(),
  }),
);

const interactive = { ...binding, kind: z.literal("interactive") };
const scheduled = {
  ...binding,
  kind: z.literal("scheduled"),
  scheduleId: id,
};

export const agentRunRequestSchema = z.preprocess(
  ownData,
  z.discriminatedUnion("task", [
    z.strictObject({
      ...interactive,
      task: z.literal("equity_cap_table"),
      workspace: z.literal("equity"),
    }),
    z.strictObject({
      ...interactive,
      task: z.literal("equity_simulation"),
      workspace: z.literal("equity"),
    }),
    z.strictObject({
      ...interactive,
      task: z.literal("vault_read"),
      workspace: workspaceScopeSchema,
    }),
    z.strictObject({
      ...interactive,
      task: z.literal("compliance_obligations"),
      workspace: z.literal("compliance"),
    }),
    z.strictObject({
      ...interactive,
      task: z.literal("compliance_close"),
      workspace: z.literal("compliance"),
    }),
    z.strictObject({
      ...scheduled,
      task: z.literal("record_integrity"),
      workspace: z.literal("equity"),
    }),
    z.strictObject({
      ...scheduled,
      task: z.literal("compliance_deadlines"),
      workspace: z.literal("compliance"),
    }),
  ]),
);

// The catalogue describes both model tools and trusted server or worker
// permissions. Use grant.tools to select tools for the model.
export const agentToolCatalog = Object.freeze({
  read_cap_table: Object.freeze({ tier: "read", approvalRequired: false }),
  draft_simulation: Object.freeze({ tier: "draft", approvalRequired: false }),
  read_vault: Object.freeze({ tier: "read", approvalRequired: false }),
  read_obligations: Object.freeze({ tier: "read", approvalRequired: false }),
  propose_close_obligation: Object.freeze({
    tier: "effectful",
    stage: "proposal",
    approvalRequired: true,
  }),
  detect_record_integrity: Object.freeze({
    tier: "read",
    approvalRequired: false,
  }),
  detect_compliance_deadlines: Object.freeze({
    tier: "read",
    approvalRequired: false,
  }),
} as const);

export type AgentToolName = keyof typeof agentToolCatalog;
export type AgentAuthority = z.output<typeof agentAuthoritySchema>;
export type AgentRunRequest = z.output<typeof agentRunRequestSchema>;

const decimalAmount = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,17})(?:\.\d{1,6})?$/u)
  .refine((value) => /[1-9]/u.test(value));

const noInputs = z.strictObject({});

export const agentToolCallSchema = z.preprocess(
  ownData,
  z.discriminatedUnion("tool", [
    z.strictObject({
      tool: z.literal("read_cap_table"),
      input: z.strictObject({ asOf: civilDateSchema.optional() }),
    }),
    z.strictObject({
      tool: z.literal("draft_simulation"),
      input: z.strictObject({
        newCash: decimalAmount,
        preMoneyValuation: decimalAmount,
        currency: z.string().regex(/^[A-Z]{3}$/u),
      }),
    }),
    z.strictObject({
      tool: z.literal("read_vault"),
      input: z.strictObject({
        query: vaultSearchRequestSchema.shape.query.refine(
          (query) => query.trim().length > 0,
        ),
      }),
    }),
    z.strictObject({ tool: z.literal("read_obligations"), input: noInputs }),
  ]),
);

export type AgentToolCall = z.output<typeof agentToolCallSchema>;

type AgentToolGrant = {
  tools: readonly AgentToolCall["tool"][];
  trustedTool?: Exclude<AgentToolName, AgentToolCall["tool"]>;
};

export type AgentRunGrant = Readonly<AgentRunRequest & AgentToolGrant>;

const closureSelectionSchema = z.preprocess(
  ownData,
  z.strictObject({
    obligationId: id,
    evidence: documentVersionReferenceSchema,
  }),
);

export type AgentClosureSelection = z.output<typeof closureSelectionSchema>;

const issuedGrants = new WeakSet<AgentRunGrant>();

function getInteractiveTools(
  request: Extract<AgentRunRequest, { kind: "interactive" }>,
  assignment: Pick<AgentAuthority["membership"], "role" | "workspace_scopes">,
): AgentToolGrant | undefined {
  switch (request.task) {
    case "equity_cap_table":
      return getEquityPermissions(assignment).canReadLedger
        ? { tools: ["read_cap_table"] }
        : undefined;
    case "equity_simulation":
      return getEquityPermissions(assignment).canSimulate
        ? { tools: ["read_cap_table", "draft_simulation"] }
        : undefined;
    case "vault_read":
      return { tools: ["read_vault"] };
    case "compliance_obligations":
      return { tools: ["read_obligations"] };
    case "compliance_close":
      // The workspace assignment already limits Compliance to admin, member
      // and finance. These roles may submit a proposal from that workspace.
      return {
        tools: ["read_obligations", "read_vault"],
        trustedTool: "propose_close_obligation",
      };
  }
}

function getScheduledTools(
  request: Extract<AgentRunRequest, { kind: "scheduled" }>,
  authority: AgentAuthority,
): AgentToolGrant | undefined {
  const { schedule, membership } = authority;
  if (
    membership.role !== "admin" ||
    !schedule ||
    schedule.id !== request.scheduleId ||
    schedule.companyId !== request.companyId ||
    schedule.userId !== request.userId ||
    schedule.membershipId !== request.membershipId ||
    schedule.membershipUpdatedAt !== request.membershipUpdatedAt ||
    schedule.scope.workspace !== request.workspace ||
    schedule.scope.task !== request.task
  ) {
    return undefined;
  }

  return {
    tools: [],
    trustedTool:
      request.task === "record_integrity"
        ? "detect_record_integrity"
        : "detect_compliance_deadlines",
  };
}

/** Call with a verified server authority projection before processing model data. */
export function deriveAgentRunGrant(
  authority: unknown,
  requestedRun: unknown,
): AgentRunGrant | undefined {
  const current = agentAuthoritySchema.safeParse(authority);
  const requested = agentRunRequestSchema.safeParse(requestedRun);
  if (!current.success || !requested.success) return undefined;

  const { companyId, userId, membership, schedule } = current.data;
  const request = requested.data;
  if (
    request.companyId !== companyId ||
    membership.companyId !== companyId ||
    request.userId !== userId ||
    membership.userId !== userId ||
    request.membershipId !== membership.id ||
    request.membershipUpdatedAt !== membership.updatedAt
  ) {
    return undefined;
  }

  const { role, workspace_scopes } = membership;
  const assignment = { role, workspace_scopes };
  const view = roleViewSchema.parse(assignment);
  if (!view.workspaces.some(({ scope }) => scope === request.workspace)) {
    return undefined;
  }

  if (request.kind === "interactive" && schedule !== undefined) {
    return undefined;
  }
  const toolGrant =
    request.kind === "scheduled"
      ? getScheduledTools(request, current.data)
      : getInteractiveTools(request, assignment);
  if (!toolGrant) return undefined;

  const grant = Object.freeze({
    ...request,
    ...toolGrant,
    tools: Object.freeze(toolGrant.tools),
  });
  issuedGrants.add(grant);
  return grant;
}

/** Validate model call data against an in-process grant. Recheck live authority at dispatch. */
export function parseAgentToolCall(
  grant: AgentRunGrant,
  input: unknown,
): AgentToolCall | undefined {
  if (!issuedGrants.has(grant)) return undefined;
  const result = agentToolCallSchema.safeParse(input);
  return result.success && grant.tools.includes(result.data.tool)
    ? result.data
    : undefined;
}

/** Validate a selection from a verified user interaction. The server verifies provenance and access. */
export function parseAgentClosureSelection(
  grant: AgentRunGrant,
  input: unknown,
): AgentClosureSelection | undefined {
  if (
    !issuedGrants.has(grant) ||
    grant.trustedTool !== "propose_close_obligation"
  ) {
    return undefined;
  }
  const result = closureSelectionSchema.safeParse(input);
  return result.success ? result.data : undefined;
}
