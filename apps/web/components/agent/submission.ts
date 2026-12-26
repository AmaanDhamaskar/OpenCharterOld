import {
  vaultSearchLimits,
  type AgentWireRequest,
  type WorkspaceScope,
} from "@opencharter/core";

type Command = AgentWireRequest["command"];
type LedgerCommand = Extract<Command, { task: "equity_cap_table" }>;
type VaultCommand = Extract<Command, { task: "vault_read" }>;
type FinancingCommand = Extract<Command, { task: "equity_simulation" }>;
type ComplianceCommand = Extract<Command, { task: "compliance_obligations" }>;
type ClosureCommand = Extract<Command, { task: "compliance_close" }>;

type ObligationStatus = "open" | "completed";
type ComplianceSelection =
  | { kind: "list"; status?: ObligationStatus }
  | {
      kind: "exact";
      obligationId: string;
      revision: number;
      status: ObligationStatus;
    };

export type AssistantSubmission = { workspace: WorkspaceScope } & (
  | {
      command: Exclude<Command, ComplianceCommand>;
      complianceSelection?: never;
    }
  | { command: ComplianceCommand; complianceSelection: ComplianceSelection }
);

export type AssistantTransport = {
  (
    request: AssistantSubmission,
    signal: AbortSignal,
  ): Promise<ReadableStream<Uint8Array>>;
  reset?: () => void;
};

type RequestOption = {
  id: string;
  label: string;
} & (
  | {
      command:
        | LedgerCommand
        | Omit<VaultCommand, "question">
        | Omit<FinancingCommand, "question">;
    }
  | {
      command: Omit<ComplianceCommand, "question">;
      complianceSelection: ComplianceSelection;
    }
  | {
      command: ClosureCommand;
      obligationLabel: string;
      evidenceLabel: string;
    }
);

export type AssistantWorkspace = {
  workspace: WorkspaceScope;
  label: string;
  requests: readonly RequestOption[];
  canProposeClosure?: true;
};

export const questionLimits = {
  equity_cap_table: 0,
  equity_simulation: 600,
  vault_read: vaultSearchLimits.queryUnits,
  compliance_obligations: 512,
  compliance_close: 0,
} satisfies Record<Command["task"], number>;

export function buildAssistantSubmission(
  workspace: WorkspaceScope,
  option: RequestOption,
  question: string,
): { submission?: AssistantSubmission; questionError?: string } {
  const { command } = option;
  const limit = questionLimits[command.task];
  if (limit) {
    const questionError = validateQuestion(question, limit);
    if (questionError) return { questionError };
  }

  switch (command.task) {
    case "equity_cap_table":
    case "compliance_close":
      return { submission: { workspace, command } };
    case "vault_read":
    case "equity_simulation":
      return { submission: { workspace, command: { ...command, question } } };
    case "compliance_obligations":
      if ("complianceSelection" in option) {
        return {
          submission: {
            workspace,
            command: { ...command, question },
            complianceSelection: option.complianceSelection,
          },
        };
      }
      return {};
  }
}

function validateQuestion(question: string, limit: number): string | undefined {
  // Each code point uses at most two UTF-16 units. Bound the work on long pastes.
  if (
    question.length > limit * 2 ||
    (question.length > limit && [...question].length > limit)
  ) {
    return `Use at most ${limit} Unicode characters.`;
  }
  if (!question.trim()) return "Enter a question.";
  if (question.includes("\0") || /[\uD800-\uDFFF]/u.test(question)) {
    return "Remove unsupported characters from the question.";
  }
}
