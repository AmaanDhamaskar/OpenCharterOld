import { z } from "zod";
import { agentRunRequestSchema, agentToolCallSchema } from "./agent-grants.ts";
import { agentClosureHistorySchema } from "./agent-history-actions.ts";
import { assistantBrowserSuccessSchema } from "./agent-wire/browser-events.ts";
import { assistantResultVariants, id } from "./agent-wire/events.ts";
import {
  agentAssistantCommandSchema,
  agentSimulationQuestionSchema,
  matchesAgentCommandResult,
} from "./agent-wire/schemas.ts";
import { workspaceScopeSchema } from "./roles.ts";

export const agentHistoryRequestSchema = z.strictObject({
  run: agentRunRequestSchema.refine(({ kind }) => kind === "interactive"),
  runId: id,
});

const obligation =
  assistantResultVariants.obligationsAnswer.shape.obligations.element.shape;
const complianceSelection = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("list"),
    status: obligation.status.optional(),
  }),
  z.strictObject({
    kind: z.literal("exact"),
    obligationId: obligation.obligationId,
    revision: obligation.revision,
    status: obligation.status,
  }),
]);

const toolCall = z.union([
  agentToolCallSchema,
  z.strictObject({
    tool: z.literal("draft_simulation"),
    input: z.strictObject({ question: agentSimulationQuestionSchema }),
  }),
]);

type Command = z.infer<typeof agentAssistantCommandSchema>;
type ToolCall = z.infer<typeof toolCall>;

function matchesTool(command: Command, call: ToolCall) {
  switch (command.task) {
    case "equity_cap_table":
      return call.tool === "read_cap_table" && call.input.asOf === command.asOf;
    case "equity_simulation":
      return (
        call.tool === "draft_simulation" &&
        "question" in call.input &&
        call.input.question === command.question
      );
    case "vault_read":
      return (
        call.tool === "read_vault" && call.input.query === command.question
      );
    case "compliance_obligations":
      return call.tool === "read_obligations";
  }
}

function matchesObligations(
  selection: z.infer<typeof complianceSelection> | null,
  output: z.infer<typeof assistantBrowserSuccessSchema>,
) {
  if (output.kind !== "obligations_answer") return true;
  if (!selection) return false;

  const { obligations } = output;
  if (selection.kind === "exact" && obligations.length !== 1) return false;

  const seen = new Set<string>();
  for (const { obligationId, revision, status } of obligations) {
    if (
      seen.has(obligationId) ||
      (selection.status !== undefined && selection.status !== status) ||
      (selection.kind === "exact" &&
        (selection.obligationId !== obligationId ||
          selection.revision !== revision))
    ) {
      return false;
    }
    seen.add(obligationId);
  }
  return true;
}

const assistantHistorySchema = z
  .strictObject({
    kind: z.literal("assistant"),
    input: z.strictObject({
      command: agentAssistantCommandSchema,
      selection: complianceSelection.nullable(),
    }),
    tool: z
      .strictObject({
        call: toolCall,
        status: z.enum(["selected", "completed"]),
      })
      .nullable(),
    output: assistantBrowserSuccessSchema.nullable(),
  })
  .refine(({ input: { command, selection }, tool, output }) => {
    if (
      (command.task === "compliance_obligations") !== (selection !== null) ||
      (tool && !matchesTool(command, tool.call)) ||
      (tool?.status === "completed") !== (output !== null)
    ) {
      return false;
    }
    return (
      output === null ||
      (matchesAgentCommandResult(command, output) &&
        matchesObligations(selection, output))
    );
  });

const tasks = {
  equity_cap_table: "equity",
  equity_simulation: "equity",
  vault_read: null,
  compliance_obligations: "compliance",
  compliance_close: "compliance",
} as const;

export const agentHistoryDetailSchema = z
  .strictObject({
    runId: id,
    workspace: workspaceScopeSchema,
    task: z.enum(Object.keys(tasks) as (keyof typeof tasks)[]),
    status: z.enum(["queued", "running", "succeeded", "failed", "cancelled"]),
    history: z
      .discriminatedUnion("kind", [
        assistantHistorySchema,
        agentClosureHistorySchema,
      ])
      .nullable(),
  })
  .refine(({ workspace, task, status, history }) => {
    const fixedWorkspace = tasks[task];
    if (fixedWorkspace && fixedWorkspace !== workspace) return false;
    if (!history) return true;
    if (status === "queued") return false;
    if (history.kind === "assistant") {
      return (
        history.input.command.task === task &&
        (status === "succeeded") === (history.output !== null)
      );
    }
    return (
      history.input.task === task &&
      history.actions.every(({ status: actionStatus, decision }) => {
        if (actionStatus === "cancelled") {
          return status === "cancelled" || decision !== null;
        }
        if (status === "failed") {
          return actionStatus !== "pending" && actionStatus !== "approved";
        }
        if (status === "cancelled") {
          return (
            actionStatus !== "pending" &&
            actionStatus !== "approved" &&
            actionStatus !== "expired" &&
            actionStatus !== "unavailable"
          );
        }
        return true;
      })
    );
  });

export const agentHistoryResponseSchema = z
  .strictObject({
    version: z.literal(1),
    binding: agentHistoryRequestSchema,
    detail: agentHistoryDetailSchema,
  })
  .refine(
    ({ binding, detail }) =>
      binding.runId === detail.runId &&
      binding.run.workspace === detail.workspace &&
      binding.run.task === detail.task,
  );

export type AgentHistoryRequest = z.infer<typeof agentHistoryRequestSchema>;
export type AgentHistoryDetail = z.infer<typeof agentHistoryDetailSchema>;
export type AgentHistoryResponse = z.infer<typeof agentHistoryResponseSchema>;
