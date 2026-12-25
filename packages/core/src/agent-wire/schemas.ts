import { z } from "zod";
import { agentRunRequestSchema } from "../agent-grants.ts";
import { civilDateSchema } from "../company-record.ts";
import { vaultSearchLimits } from "../vault-search.ts";
import type { AssistantBrowserResult } from "./browser-events.ts";
import {
  agentProgressEventSchema,
  agentWireLimits,
  assistantResultVariants,
  closureSelection,
  id,
  ledgerEvidenceShape,
  ledgerQuestion,
  revision,
  text,
  validLedgerEvidence,
} from "./events.ts";

export {
  agentWireLimits,
  progressSteps,
  projectLedgerWireSubjectLabel,
  projectVaultWireEvidence,
} from "./events.ts";

const binding = z.strictObject({
  runId: id,
  requestId: id,
  run: agentRunRequestSchema.refine(({ kind }) => kind === "interactive"),
});

const ledgerSelection = {
  revision,
  asOf: civilDateSchema,
  question: ledgerQuestion,
};
export const agentSimulationQuestionSchema = text(600);
const assistantCommands = [
  z.strictObject({
    task: z.literal("equity_cap_table"),
    ...ledgerSelection,
    output: z.enum(["answer", "record_summary"]),
  }),
  z.strictObject({
    task: z.literal("equity_simulation"),
    question: agentSimulationQuestionSchema,
  }),
  z.strictObject({
    task: z.literal("vault_read"),
    question: text(vaultSearchLimits.queryUnits),
    output: z.enum(["answer", "record_summary"]),
  }),
  z.strictObject({
    task: z.literal("compliance_obligations"),
    question: text(512),
  }),
] as const;

export const agentClosureCommandSchema = z.strictObject({
  task: z.literal("compliance_close"),
  ...closureSelection,
});
const agentCommandSchema = z.discriminatedUnion("task", [
  ...assistantCommands,
  agentClosureCommandSchema,
]);

function validCommand(command: z.infer<typeof agentCommandSchema>) {
  return (
    command.task !== "equity_cap_table" ||
    command.output === "answer" ||
    command.question.kind === "outstanding" ||
    command.question.kind === "fully_diluted"
  );
}

export const agentAssistantCommandSchema = z
  .discriminatedUnion("task", assistantCommands)
  .refine(validCommand);

export const agentWireRequestSchema = z
  .strictObject({
    version: z.literal(1),
    binding,
    command: agentCommandSchema,
  })
  .refine(
    ({ binding, command }) =>
      binding.run.task === command.task && validCommand(command),
  );

const ledgerEvidence = z
  .strictObject({ companyId: id, ...ledgerEvidenceShape })
  .refine(validLedgerEvidence);
const ledger = assistantResultVariants.ledgerAnswer.shape.ledger.extend({
  evidence: ledgerEvidence,
});
const result = z.discriminatedUnion("kind", [
  assistantResultVariants.ledgerAnswer.extend({ ledger }),
  assistantResultVariants.vaultAnswer,
  assistantResultVariants.obligationsAnswer,
  assistantResultVariants.recordDraft.extend({ ledger: ledger.nullable() }),
  assistantResultVariants.financingDraft,
  assistantResultVariants.pendingAction,
  assistantResultVariants.incomplete,
  assistantResultVariants.failure,
]);

const lastSequence = agentWireLimits.frames - 1;
export const agentWireFrameSchema = z.strictObject({
  version: z.literal(1),
  binding,
  sequence: z.int().min(0).max(lastSequence),
  event: z.discriminatedUnion("type", [
    agentProgressEventSchema,
    z.strictObject({ type: z.literal("final"), result }),
  ]),
});

export type AgentWireRequest = z.infer<typeof agentWireRequestSchema>;
export type AgentWireEvent = z.infer<typeof agentWireFrameSchema>["event"];

export function matchesAgentBinding(
  left: AgentWireRequest["binding"],
  right: AgentWireRequest["binding"],
): boolean {
  const a = left.run;
  const b = right.run;
  return (
    left.runId === right.runId &&
    left.requestId === right.requestId &&
    a.companyId === b.companyId &&
    a.userId === b.userId &&
    a.membershipId === b.membershipId &&
    a.membershipUpdatedAt === b.membershipUpdatedAt &&
    a.kind === b.kind &&
    a.workspace === b.workspace &&
    a.task === b.task
  );
}

export function matchesAgentEvent(
  request: AgentWireRequest,
  event: AgentWireEvent,
) {
  if (event.type === "progress") return true;
  const { result } = event;
  const ledger = "ledger" in result ? result.ledger : null;
  return (
    (!ledger || ledger.evidence.companyId === request.binding.run.companyId) &&
    matchesAgentCommandResult(request.command, result)
  );
}

export function matchesAgentCommandResult(
  command: AgentWireRequest["command"],
  result: AssistantBrowserResult,
) {
  const matchesLedger = (
    read: z.infer<typeof assistantResultVariants.ledgerAnswer.shape.ledger>,
  ) =>
    command.task === "equity_cap_table" &&
    read.evidence.revision === command.revision &&
    read.evidence.asOf === command.asOf &&
    read.question.kind === command.question.kind &&
    (!("id" in read.question) ||
      ("id" in command.question && read.question.id === command.question.id)) &&
    (read.value.unit === "common-equivalent shares") ===
      (command.question.kind === "fully_diluted");

  switch (result.kind) {
    case "failure":
      return true;
    case "incomplete":
      return (
        !result.vault ||
        (command.task === "vault_read" && result.reason === "partial_record")
      );
    case "ledger_answer":
      return (
        command.task === "equity_cap_table" &&
        command.output === "answer" &&
        matchesLedger(result.ledger)
      );
    case "vault_answer":
      return command.task === "vault_read" && command.output === "answer";
    case "obligations_answer":
      return command.task === "compliance_obligations";
    case "financing_draft":
      return command.task === "equity_simulation";
    case "record_draft":
      return (
        (command.task === "equity_cap_table" &&
          command.output === "record_summary" &&
          !result.vault &&
          !result.partialSearch &&
          (!result.ledger || matchesLedger(result.ledger))) ||
        (command.task === "vault_read" &&
          command.output === "record_summary" &&
          !result.ledger &&
          (!result.partialSearch || !!result.vault))
      );
    case "pending_action":
      return (
        command.task === "compliance_close" &&
        result.obligationId === command.obligationId &&
        result.obligationRevision === command.obligationRevision &&
        result.evidence.document_id === command.evidence.document_id &&
        result.evidence.document_version_id ===
          command.evidence.document_version_id
      );
  }
}
