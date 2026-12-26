import { describe, expect, it } from "vitest";
import {
  agentHistoryDetailSchema,
  agentHistoryLimits,
  agentHistoryRequestSchema,
  agentHistoryResponseSchema,
  encodeAgentHistoryRequest,
  encodeAgentHistoryResponse,
  parseAgentHistoryRequest,
  parseAgentHistoryResponse,
  type AgentHistoryDetail,
  type AgentHistoryRequest,
} from "./index.ts";

const encoder = new TextEncoder();
const id = (number: number) =>
  "10000000-0000-4000-8000-" + number.toString(16).padStart(12, "0");
const request = {
  runId: id(1),
  run: {
    kind: "interactive",
    companyId: id(2),
    userId: id(3),
    membershipId: id(4),
    membershipUpdatedAt: "2026-01-01T00:00:00.000001Z",
    workspace: "compliance",
    task: "compliance_obligations",
  },
} satisfies AgentHistoryRequest;

const command = {
  task: "compliance_obligations",
  question: "When is the example review?",
} as const;
const selection = {
  kind: "exact",
  obligationId: id(5),
  revision: 2,
  status: "open",
} as const;
const obligation = {
  obligationId: selection.obligationId,
  revision: selection.revision,
  status: selection.status,
  dueOn: "2026-02-01",
  title: "Example review",
};
const assistant = {
  kind: "assistant",
  input: { command, selection },
  tool: { status: "completed", call: { tool: "read_obligations", input: {} } },
  output: { kind: "obligations_answer", obligations: [obligation] },
} as const;
const base = {
  runId: request.runId,
  workspace: request.run.workspace,
  task: request.run.task,
  status: "succeeded",
} as const;
const detail = { ...base, history: assistant };
const envelope = { version: 1, binding: request, detail };
const json = (value: unknown) => encoder.encode(JSON.stringify(value));

const closing = {
  task: "compliance_close",
  obligationId: selection.obligationId,
  obligationRevision: selection.revision,
  evidence: { document_id: id(6), document_version_id: id(7) },
} as const;
const proposal = {
  actionId: id(8),
  effect: "close_obligation",
  obligationId: closing.obligationId,
  obligationRevision: closing.obligationRevision,
  evidence: closing.evidence,
  proposedAt: "2026-01-01T00:00:00.000001Z",
  expiresAt: "2026-01-02T00:00:00.000001Z",
  status: "pending",
  replacementActionId: null,
  decision: null,
  execution: null,
} as const;
const decidedAt = "2026-01-01T00:00:00.000002Z";
const review = {
  action: "edit",
  decisionId: id(9),
  decidedAt,
  decidedBy: id(10),
  reviewedAt: proposal.proposedAt,
} as const;
const replacement = {
  ...proposal,
  actionId: id(11),
  evidence: { document_id: id(12), document_version_id: id(13) },
  proposedAt: "2026-01-01T01:00:00.000002+01:00",
  expiresAt: "2026-01-02T00:00:00.000002Z",
};
const edited = {
  ...proposal,
  status: "edited",
  replacementActionId: replacement.actionId,
  decision: review,
} as const;
const executed = {
  ...replacement,
  status: "executed",
  decision: {
    ...review,
    action: "approve",
    decisionId: id(14),
    reviewedAt: decidedAt,
  },
  execution: {
    executionId: id(15),
    executedAt: decidedAt,
    obligationRevision: proposal.obligationRevision + 1,
  },
} as const;

function closure(actions: readonly unknown[], status = "running") {
  return {
    ...base,
    task: "compliance_close",
    status,
    history: { kind: "closure", input: closing, actions },
  };
}

function ledgerDetail() {
  const question = { kind: "outstanding" } as const;
  const asOf = "2026-01-01";
  return {
    ...base,
    task: "equity_cap_table",
    workspace: "equity",
    history: {
      kind: "assistant",
      input: {
        command: {
          task: "equity_cap_table",
          asOf,
          revision: "2",
          question,
          output: "answer",
        },
        selection: null,
      },
      tool: {
        status: "completed",
        call: { tool: "read_cap_table", input: { asOf } },
      },
      output: {
        kind: "ledger_answer",
        ledger: {
          question,
          value: { unit: "shares", shares: "1000000" },
          evidence: {
            revision: "2",
            asOf,
            lines: [
              {
                rowId: id(21),
                ocfId: "example-issuance",
                objectType: "STOCK_ISSUANCE",
                postedRevision: "1",
                position: 1,
                kind: "answer",
              },
            ],
          },
        },
      },
    },
  } satisfies AgentHistoryDetail;
}

describe("private history transport", () => {
  it("round-trips selection and returns only the projection", () => {
    const selectionBytes = encodeAgentHistoryRequest(request);
    expect(parseAgentHistoryRequest(selectionBytes!)).toEqual(request);
    const bytes = encodeAgentHistoryResponse(request, detail);
    expect(bytes).toEqual(json(envelope));
    expect(parseAgentHistoryResponse(bytes!, request)).toEqual(detail);
  });

  it("rejects scheduled runs, extra fields and invalid grants", () => {
    const requests = [
      { ...request, requestId: id(16) },
      { ...request, bearer: "example" },
      { ...request, runId: id(26).toUpperCase() },
      { ...request, run: { ...request.run, tools: ["read_obligations"] } },
      { ...request, run: { ...request.run, workspace: "equity" } },
      {
        ...request,
        run: {
          ...request.run,
          kind: "scheduled",
          task: "compliance_deadlines",
          scheduleId: id(19),
        },
      },
      {
        ...request,
        run: { ...request.run, membershipUpdatedAt: "2026-01-01T00:00:00Z" },
      },
    ];
    for (const candidate of requests) {
      expect(agentHistoryRequestSchema.safeParse(candidate).success).toBe(
        false,
      );
      expect(parseAgentHistoryRequest(json(candidate))).toBeUndefined();
    }
  });

  it("checks every private identity and the repeated public identity", () => {
    const wrongRuns = [
      { ...request.run, companyId: id(16) },
      { ...request.run, userId: id(16) },
      { ...request.run, membershipId: id(16) },
      { ...request.run, membershipUpdatedAt: "2026-01-01T00:00:00.000002Z" },
      { ...request.run, task: "vault_read" as const },
      {
        ...request.run,
        task: "vault_read" as const,
        workspace: "equity" as const,
      },
    ];
    for (const run of wrongRuns) {
      expect(
        parseAgentHistoryResponse(json(envelope), { ...request, run }),
      ).toBeUndefined();
    }
    expect(
      parseAgentHistoryResponse(json(envelope), { ...request, runId: id(16) }),
    ).toBeUndefined();
    for (const history of [
      { ...detail, runId: id(16) },
      { ...detail, workspace: "equity" },
      { ...detail, task: "vault_read" },
    ]) {
      expect(encodeAgentHistoryResponse(request, history)).toBeUndefined();
    }
  });

  it("rejects private fields at each layer and unsupported versions", () => {
    const replies = [
      { ...envelope, version: 2 },
      { ...envelope, claims: {} },
      { ...envelope, binding: { ...request, requestId: id(16) } },
      { ...envelope, detail: { ...detail, membershipId: id(4) } },
      {
        ...envelope,
        detail: { ...detail, history: { ...assistant, checkpoint: {} } },
      },
      {
        ...envelope,
        detail: {
          ...detail,
          history: {
            ...assistant,
            output: { ...assistant.output, journalReference: id(16) },
          },
        },
      },
    ];
    for (const reply of replies) {
      expect(parseAgentHistoryResponse(json(reply), request)).toBeUndefined();
    }
  });

  it("rejects ambiguous JSON and incomplete framing", () => {
    const text = JSON.stringify(request);
    for (const value of [
      text + "\n",
      "\uFEFF" + text,
      text.slice(0, -1),
      text + text,
      text.replace("{", '{"runId":"' + request.runId + '",'),
      text.replace("{", '{"__proto__":{},'),
    ]) {
      expect(parseAgentHistoryRequest(encoder.encode(value))).toBeUndefined();
    }
    expect(parseAgentHistoryRequest(Uint8Array.of(0xff))).toBeUndefined();
    const body = JSON.stringify(envelope);
    expect(
      parseAgentHistoryResponse(encoder.encode(body + "\n"), request),
    ).toBeUndefined();
    expect(
      parseAgentHistoryResponse(encoder.encode(body.slice(0, -1)), request),
    ).toBeUndefined();
  });

  it("rejects oversized requests", () => {
    expect(
      parseAgentHistoryRequest(
        new Uint8Array(agentHistoryLimits.requestBytes + 1),
      ),
    ).toBeUndefined();
  });

  it("rejects a shape-valid response over the UTF-8 byte limit", () => {
    const ledgerRequest = {
      ...request,
      run: { ...request.run, workspace: "equity", task: "equity_cap_table" },
    } satisfies AgentHistoryRequest;
    const ledger = ledgerDetail();
    const evidence = ledger.history.output.ledger.evidence;
    const line = evidence.lines[0];
    const label = "界".repeat(180);
    evidence.lines = Array.from({ length: 128 }, (_, index) => ({
      ...line,
      rowId: label + id(100 + index),
      ocfId: label + index,
      position: index + 1,
    }));

    const reply = { version: 1, binding: ledgerRequest, detail: ledger };
    const bytes = json(reply);
    expect(agentHistoryResponseSchema.safeParse(reply).success).toBe(true);
    expect(JSON.stringify(reply).length).toBeLessThan(
      agentHistoryLimits.responseBytes,
    );
    expect(bytes.byteLength).toBeGreaterThan(agentHistoryLimits.responseBytes);
    expect(parseAgentHistoryResponse(bytes, ledgerRequest)).toBeUndefined();
    expect(encodeAgentHistoryResponse(ledgerRequest, ledger)).toBeUndefined();
  });
});

describe("public history projection", () => {
  it("accepts status-only and authenticated assistant prefixes", () => {
    const statuses = ["queued", "running", "succeeded", "failed", "cancelled"];
    for (const status of statuses) {
      expect(
        agentHistoryDetailSchema.safeParse({ ...base, status, history: null })
          .success,
      ).toBe(true);
    }
    for (const tool of [null, { ...assistant.tool, status: "selected" }]) {
      expect(
        agentHistoryDetailSchema.safeParse({
          ...base,
          status: "running",
          history: { ...assistant, tool, output: null },
        }).success,
      ).toBe(true);
    }
  });

  it("checks the tool, selection, result and status together", () => {
    const histories = [
      { ...assistant, input: { command, selection: null } },
      {
        ...assistant,
        input: { command, selection: { ...selection, claims: {} } },
      },
      { ...assistant, tool: null },
      { ...assistant, tool: { ...assistant.tool, status: "selected" } },
      {
        ...assistant,
        tool: {
          ...assistant.tool,
          call: { tool: "read_cap_table", input: { asOf: "2026-01-01" } },
        },
      },
      { ...assistant, output: null },
      { ...assistant, output: { kind: "failure", code: "denied" } },
      { ...assistant, output: { ...assistant.output, obligations: [] } },
      {
        ...assistant,
        output: {
          ...assistant.output,
          obligations: [{ ...obligation, status: "completed" }],
        },
      },
      {
        ...assistant,
        input: { command, selection: { kind: "list" } },
        output: { ...assistant.output, obligations: [obligation, obligation] },
      },
    ];
    for (const history of histories) {
      const checked = agentHistoryDetailSchema.safeParse({ ...base, history });
      expect(checked.success).toBe(false);
    }
    for (const status of ["queued", "running", "failed", "cancelled"]) {
      const checked = agentHistoryDetailSchema.safeParse({ ...detail, status });
      expect(checked.success).toBe(false);
    }
  });

  it("checks financing question and confirmation", () => {
    const question = "Model a fictional Series A.";
    const simulation = {
      ...base,
      task: "equity_simulation",
      workspace: "equity",
      history: {
        kind: "assistant",
        input: {
          command: { task: "equity_simulation", question },
          selection: null,
        },
        tool: {
          status: "completed",
          call: { tool: "draft_simulation", input: { question } },
        },
        output: {
          kind: "financing_draft",
          requiresConfirmation: true,
          proposal: {
            cash: "1000000",
            valuation: "5000000",
            valuationBasis: "pre-money",
            poolKind: null,
            poolValue: null,
            poolTiming: null,
            leadCash: null,
          },
        },
      },
    };
    expect(agentHistoryDetailSchema.safeParse(simulation).success).toBe(true);
    simulation.history.tool.call.input.question = "Different question";
    expect(agentHistoryDetailSchema.safeParse(simulation).success).toBe(false);
  });

  it("binds public ledger evidence to the command", () => {
    const ledger = ledgerDetail();
    expect(agentHistoryDetailSchema.safeParse(ledger).success).toBe(true);
    ledger.history.output.ledger.evidence.revision = "3";
    expect(agentHistoryDetailSchema.safeParse(ledger).success).toBe(false);
  });

  it("carries a large cited result above the T93 inline threshold", () => {
    const vaultRequest = {
      ...request,
      run: { ...request.run, task: "vault_read" },
    } satisfies AgentHistoryRequest;
    const question = "Find the example terms.";
    const vault = {
      original: Array.from({ length: 8 }, (_, page) => ({
        documentId: id(30),
        versionId: id(31),
        title: "📄".repeat(255),
        page: page + 1,
        start: 0,
        end: 2048,
        quote: "📄".repeat(1024),
      })),
      reviewed: [],
    };
    const result = {
      ...base,
      task: "vault_read",
      history: {
        kind: "assistant",
        input: {
          command: { task: "vault_read", output: "answer", question },
          selection: null,
        },
        tool: {
          status: "completed",
          call: { tool: "read_vault", input: { query: question } },
        },
        output: { kind: "incomplete", reason: "partial_record", vault },
      },
    };
    const bytes = encodeAgentHistoryResponse(vaultRequest, result);
    expect(bytes?.byteLength).toBeGreaterThan(36_000);
    expect(parseAgentHistoryResponse(bytes!, vaultRequest)).toEqual(result);
    result.history.tool.call.input.query = "Different question";
    expect(encodeAgentHistoryResponse(vaultRequest, result)).toBeUndefined();
  });
});

describe("ordered closure history", () => {
  it("accepts pending, rejected, edited and executed actions", () => {
    const rejected = {
      ...proposal,
      status: "rejected",
      decision: { ...review, action: "reject" },
    };
    for (const [actions, status] of [
      [[proposal], "running"],
      [[rejected], "succeeded"],
      [[edited, executed], "succeeded"],
    ] as const) {
      const checked = agentHistoryDetailSchema.safeParse(
        closure(actions, status),
      );
      expect(checked.success).toBe(true);
    }
    const closeRequest = {
      ...request,
      run: { ...request.run, task: "compliance_close" },
    } satisfies AgentHistoryRequest;
    const history = closure([edited, executed], "succeeded");
    const bytes = encodeAgentHistoryResponse(closeRequest, history);
    expect(parseAgentHistoryResponse(bytes!, closeRequest)).toEqual(history);
  });

  it("checks cancellation against the run status and approval", () => {
    const cancelled = { ...proposal, status: "cancelled" };
    const withDecision = { ...cancelled, decision: executed.decision };
    expect(
      agentHistoryDetailSchema.safeParse(closure([cancelled], "cancelled"))
        .success,
    ).toBe(true);
    expect(
      agentHistoryDetailSchema.safeParse(closure([withDecision], "running"))
        .success,
    ).toBe(true);
    for (const status of ["running", "succeeded", "failed"]) {
      expect(
        agentHistoryDetailSchema.safeParse(closure([cancelled], status))
          .success,
      ).toBe(false);
    }
  });

  it("accepts 32 linked actions and rejects a 33rd", () => {
    const timestamp = (day: string, index: number) =>
      `2026-01-${day}T00:00:00.${String(index + 1).padStart(6, "0")}Z`;
    const proposals = Array.from({ length: 33 }, (_, index) => ({
      ...proposal,
      actionId: id(100 + index),
      evidence:
        index === 0
          ? proposal.evidence
          : { ...proposal.evidence, document_version_id: id(200 + index) },
      proposedAt: timestamp("01", index),
      expiresAt: timestamp("02", index),
    }));

    for (const [count, valid] of [
      [32, true],
      [33, false],
    ] as const) {
      const chain = proposals.slice(0, count);
      const actions = chain.map((action, index) => {
        const next = chain[index + 1];
        if (!next) return action;
        return {
          ...action,
          status: "edited",
          replacementActionId: next.actionId,
          decision: {
            ...review,
            decisionId: id(300 + index),
            reviewedAt: action.proposedAt,
            decidedAt: next.proposedAt,
          },
        };
      });
      const checked = agentHistoryDetailSchema.safeParse(closure(actions));
      expect(checked.success).toBe(valid);
    }
  });

  it("rejects invalid action order, identities, status and provenance", () => {
    const cases = [
      [],
      [edited],
      [executed, edited],
      [edited, { ...executed, actionId: edited.actionId }],
      [edited, { ...executed, decision: review }],
      [
        edited,
        {
          ...executed,
          decision: { ...executed.decision, decisionId: review.decisionId },
        },
      ],
      [edited, { ...executed, obligationId: id(16) }],
      [edited, { ...executed, proposedAt: proposal.proposedAt }],
      [edited, { ...executed, evidence: proposal.evidence }],
      [
        edited,
        {
          ...executed,
          execution: { ...executed.execution, obligationRevision: 2 },
        },
      ],
      [
        edited,
        {
          ...executed,
          execution: { ...executed.execution, executedAt: proposal.proposedAt },
        },
      ],
      [
        edited,
        { ...executed, execution: { ...executed.execution, receipt: {} } },
      ],
      [{ ...proposal, decision: review }],
      [{ ...proposal, evidence: replacement.evidence }],
      [{ ...proposal, expiresAt: "2026-01-02T00:00:00.000002Z" }],
      [{ ...proposal, proposedAt: "not a timestamp" }],
      [{ ...proposal, status: "approved" }],
      [{ ...proposal, jobId: id(19) }],
    ];
    for (const actions of cases) {
      const checked = agentHistoryDetailSchema.safeParse(closure(actions));
      expect(checked.success).toBe(false);
    }
    for (const status of ["failed", "cancelled"]) {
      const checked = agentHistoryDetailSchema.safeParse(
        closure([proposal], status),
      );
      expect(checked.success).toBe(false);
    }
  });
});
