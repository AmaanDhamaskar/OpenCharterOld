import type { AgentHistoryDetail } from "@opencharter/core";

type History = NonNullable<AgentHistoryDetail["history"]>;
type Closure = Extract<History, { kind: "closure" }>;
type Action = Closure["actions"][number];
type Assistant = Extract<History, { kind: "assistant" }>;
export type Result = NonNullable<Assistant["output"]>;

export const id = (number: number) =>
  "10000000-0000-4000-8000-" + number.toString(16).padStart(12, "0");

export const sampleRun = {
  runId: id(1),
  workspace: "legal",
  task: "vault_read",
  status: "running",
  history: null,
} satisfies AgentHistoryDetail;

export const sampleText =
  '<a href="https://example.invalid">Example</a>\n  Keep  this';
export const sampleVault = {
  original: [
    {
      documentId: id(2),
      versionId: id(3),
      title: "<Example agreement>",
      page: 4,
      quote: sampleText,
      start: 7,
      end: 7 + sampleText.length,
    },
  ],
  reviewed: [],
} satisfies Extract<Result, { kind: "vault_answer" }>["vault"];

export function vaultRun(
  toolState: "selected" | "completed" | null,
  output: Result | null = null,
): AgentHistoryDetail {
  return {
    ...sampleRun,
    status: output ? "succeeded" : "running",
    history: {
      kind: "assistant",
      input: {
        command: {
          task: "vault_read",
          question: sampleText,
          output: output?.kind === "record_draft" ? "record_summary" : "answer",
        },
        selection: null,
      },
      tool: toolState
        ? {
            status: toolState,
            call: { tool: "read_vault", input: { query: sampleText } },
          }
        : null,
      output,
    },
  };
}

export const obligation = {
  obligationId: id(16),
  revision: 3,
  status: "open",
} as const;

export function obligationsRun(kind: "list" | "exact"): AgentHistoryDetail {
  const exact = kind === "exact";
  return {
    ...sampleRun,
    workspace: "compliance",
    task: "compliance_obligations",
    status: exact ? "succeeded" : "running",
    history: {
      kind: "assistant",
      input: {
        command: {
          task: "compliance_obligations",
          question: "When is the review?",
        },
        selection: exact ? { kind, ...obligation } : { kind },
      },
      tool: exact
        ? { status: "completed", call: { tool: "read_obligations", input: {} } }
        : null,
      output: exact
        ? {
            kind: "obligations_answer",
            obligations: [
              { ...obligation, title: "Example review", dueOn: "2026-02-01" },
            ],
          }
        : null,
    },
  };
}

const asOf = "2026-01-31";

export const capitalizationRun = {
  ...sampleRun,
  workspace: "equity",
  task: "equity_cap_table",
  history: {
    kind: "assistant",
    input: {
      command: {
        task: "equity_cap_table",
        question: { kind: "holder", id: "holder\u200b" },
        revision: "9223372036854775807",
        asOf,
        output: "answer",
      },
      selection: null,
    },
    tool: {
      status: "selected",
      call: { tool: "read_cap_table", input: { asOf } },
    },
    output: null,
  },
} satisfies AgentHistoryDetail;

const financingQuestion = "Record example financing assumptions";

export const financingRun = {
  ...sampleRun,
  workspace: "equity",
  task: "equity_simulation",
  status: "succeeded",
  history: {
    kind: "assistant",
    input: {
      command: { task: "equity_simulation", question: financingQuestion },
      selection: null,
    },
    tool: {
      status: "completed",
      call: { tool: "draft_simulation", input: { question: financingQuestion } },
    },
    output: {
      kind: "financing_draft",
      requiresConfirmation: true,
      proposal: {
        cash: "100000.25",
        valuation: null,
        valuationBasis: null,
        poolKind: null,
        poolValue: null,
        poolTiming: null,
        leadCash: null,
      },
    },
  },
} satisfies AgentHistoryDetail;

const closureInput = {
  task: "compliance_close",
  obligationId: id(4),
  obligationRevision: 5,
  evidence: { document_id: id(5), document_version_id: id(6) },
} satisfies Closure["input"];

export const proposal = {
  actionId: id(7),
  effect: "close_obligation",
  obligationId: closureInput.obligationId,
  obligationRevision: closureInput.obligationRevision,
  evidence: closureInput.evidence,
  proposedAt: "2026-01-01T00:00:00.000001Z",
  expiresAt: "2026-01-02T00:00:00.000001Z",
  status: "pending",
  replacementActionId: null,
  decision: null,
  execution: null,
} satisfies Action;

export const edited = {
  ...proposal,
  status: "edited",
  replacementActionId: id(8),
  decision: {
    action: "edit",
    decisionId: id(9),
    decidedBy: id(10),
    reviewedAt: proposal.proposedAt,
    decidedAt: "2026-01-01T00:00:00.000002Z",
  },
} satisfies Action;

export const replacement = {
  ...proposal,
  actionId: edited.replacementActionId,
  evidence: { document_id: id(11), document_version_id: id(12) },
  proposedAt: "2026-01-01T01:00:00.000002+01:00",
  expiresAt: "2026-01-02T00:00:00.000002Z",
} satisfies Action;

export const approval = {
  action: "approve",
  decisionId: id(13),
  decidedBy: id(14),
  reviewedAt: replacement.proposedAt,
  decidedAt: "2026-01-01T00:00:00.000003Z",
} satisfies NonNullable<Action["decision"]>;

export const execution = {
  executionId: id(15),
  executedAt: "2026-01-01T00:00:00.000004Z",
  obligationRevision: closureInput.obligationRevision + 1,
} satisfies NonNullable<Action["execution"]>;

export function closureRun(
  actions: Action[],
  status: AgentHistoryDetail["status"] = "running",
): AgentHistoryDetail {
  return {
    ...sampleRun,
    status,
    task: "compliance_close",
    workspace: "compliance",
    history: { kind: "closure", input: closureInput, actions },
  };
}
