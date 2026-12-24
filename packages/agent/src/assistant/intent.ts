import type { AgentToolCall } from "@opencharter/core";
import { z } from "zod";
import type { AssistantSkillPlan } from "./skills/plan.ts";

const evidence = z.array(z.string()).max(16);

// Each response has the exact tool name and required input fields. T05 checks
// the grant and source handles and T81 checks equality with the registered call.
export const assistantReadIntentSchemas = {
  read_cap_table: z.strictObject({
    call: z.strictObject({
      tool: z.literal("read_cap_table"),
      input: z.strictObject({ asOf: z.string() }),
    }),
    evidence,
  }),
  read_vault: z.strictObject({
    call: z.strictObject({
      tool: z.literal("read_vault"),
      input: z.strictObject({ query: z.string() }),
    }),
    evidence,
  }),
  read_obligations: z.strictObject({
    call: z.strictObject({
      tool: z.literal("read_obligations"),
      input: z.strictObject({}),
    }),
    evidence,
  }),
} as const;

export type AssistantReadModel = Readonly<{
  invoke(
    callId: string,
    sources: unknown,
    signal: AbortSignal,
  ): Promise<
    | { ok: false }
    | {
        ok: true;
        value: unknown;
        parseIntent(value: unknown): { call: AgentToolCall } | undefined;
      }
  >;
}>;

export function assistantReadIntentSchema(
  command: AssistantSkillPlan["request"]["command"],
) {
  switch (command.task) {
    case "equity_cap_table":
      return assistantReadIntentSchemas.read_cap_table;
    case "vault_read":
      return assistantReadIntentSchemas.read_vault;
    case "compliance_obligations":
      return assistantReadIntentSchemas.read_obligations;
    default:
      return undefined;
  }
}

export function assistantModelSources(plan: AssistantSkillPlan) {
  const { binding, command } = plan.request;
  if (
    command.task === "compliance_close" ||
    command.task === "equity_simulation"
  ) {
    return [];
  }

  // Only the selected measure and cutoff go to the model. Holder and class
  // identifiers, document results and underlying reader scopes stay private.
  const text =
    command.task === "equity_cap_table"
      ? JSON.stringify({ measure: command.question.kind, asOf: command.asOf })
      : command.question;
  return [
    {
      kind: "user",
      companyId: binding.run.companyId,
      workspace: binding.run.workspace,
      visibility: "model_safe",
      reference: "submitted-question",
      text,
    },
  ];
}
