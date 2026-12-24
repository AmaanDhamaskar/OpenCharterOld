import {
  matchesAgentBinding,
  parseAgentRequest,
  parseAgentToolCall,
  type AgentRunGrant,
  type AgentToolCall,
  type AgentWireRequest,
} from "@opencharter/core";

type Binding = AgentWireRequest["binding"];
type ReadCall = Exclude<AgentToolCall, { tool: "draft_simulation" }>;
type FinancingCall = {
  tool: "draft_simulation";
  input: { question: string };
};
type SkillCall = ReadCall | FinancingCall;

type Frozen<T> = T extends object
  ? { readonly [Key in keyof T]: Frozen<T[Key]> }
  : T;

export type AssistantSkillPlan = Frozen<{
  request: AgentWireRequest;
  call: SkillCall;
}>;

const issuedPlans = new WeakMap<AssistantSkillPlan, AgentRunGrant>();

function freeze<T>(value: T): Frozen<T> {
  if (value !== null && typeof value === "object") {
    for (const field of Object.values(value)) freeze(field);
    Object.freeze(value);
  }
  return value as Frozen<T>;
}

function permittedCall(
  grant: AgentRunGrant,
  command: AgentWireRequest["command"],
): SkillCall | undefined {
  const allowed = (call: ReadCall) =>
    parseAgentToolCall(grant, call) ? call : undefined;

  switch (command.task) {
    case "equity_cap_table":
      return allowed({
        tool: "read_cap_table",
        input: { asOf: command.asOf },
      });
    case "vault_read":
      return allowed({
        tool: "read_vault",
        input: { query: command.question },
      });
    case "compliance_obligations":
      return allowed({
        tool: "read_obligations",
        input: {},
      });
    case "equity_simulation": {
      // The Core call is a permission probe for T25, whose actual input is
      // the submitted question. Do not record probe amounts as financing terms.
      const permission = parseAgentToolCall(grant, {
        tool: "draft_simulation",
        input: { newCash: "1", preMoneyValuation: "1", currency: "USD" },
      });
      if (permission) {
        return {
          tool: "draft_simulation",
          input: { question: command.question },
        };
      }
      return undefined;
    }
    case "compliance_close":
      return undefined;
  }
}

/** The caller supplies the trusted accepted binding from run registration. */
export function prepareAssistantSkill(
  bytes: Uint8Array,
  binding: Binding,
  grant: AgentRunGrant,
): AssistantSkillPlan | undefined {
  const request = parseAgentRequest(bytes);
  if (
    !request ||
    !matchesAgentBinding(binding, request.binding) ||
    !matchesAgentBinding({ ...binding, run: grant }, request.binding)
  ) {
    return undefined;
  }

  const call = permittedCall(grant, request.command);
  if (!call) return undefined;
  const plan = freeze({ request, call });
  issuedPlans.set(plan, grant);
  return plan;
}

export function canRunAssistantSkill(
  plan: AssistantSkillPlan,
  grant: AgentRunGrant,
  proposedCall?: unknown,
) {
  const issued = issuedPlans.get(plan);
  if (!issued || issued !== grant) return false;
  if (proposedCall === undefined) return true;

  const expected = plan.call;
  if (expected.tool === "draft_simulation") return false;
  const proposed = parseAgentToolCall(grant, proposedCall);
  switch (proposed?.tool) {
    case "read_cap_table":
      return (
        expected.tool === proposed.tool &&
        expected.input.asOf === proposed.input.asOf
      );
    case "read_vault":
      return (
        expected.tool === proposed.tool &&
        expected.input.query === proposed.input.query
      );
    case "read_obligations":
      return expected.tool === proposed.tool;
    default:
      return false;
  }
}
