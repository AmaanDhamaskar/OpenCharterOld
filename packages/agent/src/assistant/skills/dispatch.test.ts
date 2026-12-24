import {
  encodeAgentFrame,
  encodeAgentRequest,
  readAgentStream,
  type AgentWireEvent,
  type AgentWireRequest,
} from "@opencharter/core";
import { expect, it, vi } from "vitest";
import { interpretFinancingQuestion } from "../../../../../apps/web/lib/equity/simulator-question.ts";
import { runAssistantSkill } from "./dispatch.ts";
import { fixture, id, ledgerReader, vaultReader } from "./fixtures.ts";
import { prepareAssistantSkill } from "./plan.ts";
import { bindAssistantSkillReaders, type ObligationRead } from "./readers.ts";

const ledgerCommand = {
  task: "equity_cap_table",
  revision: "1",
  asOf: "2025-12-31",
  question: { kind: "fully_diluted" },
  output: "answer",
} as const;

function prepared(...args: Parameters<typeof fixture>) {
  const input = fixture(...args);
  const { plan, grant } = input;
  if (!plan) throw new Error("Expected an authorized skill plan");
  return {
    ...input,
    plan,
    bindReaders: (create: Parameters<typeof bindAssistantSkillReaders>[2]) => {
      const readers = bindAssistantSkillReaders(plan, grant, create);
      if (!readers) throw new Error("Expected readers bound to the plan");
      return readers;
    },
  };
}

async function verifyWire(request: AgentWireRequest, event: AgentWireEvent) {
  const progress = encodeAgentFrame(request, 0, {
    type: "progress",
    step: "accepted",
  });
  const final = encodeAgentFrame(request, 1, event);
  if (!progress || !final) throw new Error("Expected a valid T39 stream");
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(progress);
      controller.enqueue(final);
      controller.close();
    },
  });
  const events = [];
  for await (const frame of readAgentStream(stream, request)) {
    events.push(frame);
  }
  expect(events).toEqual([{ type: "progress", step: "accepted" }, event]);
}

it("answers from exact Lumen ledger rows", async () => {
  const { grant, request, plan, bindReaders } = prepared(ledgerCommand);
  const { read, objects } = ledgerReader();
  const checkAccess = vi.fn(async () => true);
  const create = vi.fn(() => ({ readLedger: read }));
  const result = await runAssistantSkill(plan, grant, {
    checkAccess,
    readers: bindReaders(create),
  });
  expect(create).toHaveBeenCalledExactlyOnceWith({
    binding: request.binding,
    grant,
    ledgerRevision: ledgerCommand.revision,
    complianceSelection: undefined,
  });
  expect(result.event.result).toMatchObject({
    kind: "ledger_answer",
    ledger: {
      question: ledgerCommand.question,
      value: {
        unit: "common-equivalent shares",
        shares: "10000000",
        basisClassId: "lumen-common",
      },
      evidence: {
        companyId: grant.companyId,
        revision: "1",
        asOf: "2025-12-31",
      },
    },
  });
  if (result.event.result.kind !== "ledger_answer") {
    throw new Error("Missing answer");
  }
  const { lines } = result.event.result.ledger.evidence;
  for (const { rowId, ocfId, postedRevision, position, objectType } of lines) {
    expect(objects[position - 1]).toMatchObject({
      id: rowId,
      ocf_id: ocfId,
      ledger_revision: postedRevision,
      object_type: objectType,
    });
  }
  expect(lines).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        ocfId: "lumen-tx-issue-founder-a",
        kind: "replay",
      }),
      expect.objectContaining({
        ocfId: "lumen-tx-amend-pool",
        kind: "answer",
      }),
    ]),
  );
  expect(read).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ revision: "1", asOf: "2025-12-31" }),
    expect.any(AbortSignal),
  );
  expect(checkAccess).toHaveBeenCalledTimes(2);
  expect(checkAccess).toHaveBeenCalledWith(
    request.binding,
    grant,
    expect.any(AbortSignal),
  );
  expect(result.history).toEqual({
    request,
    call: { tool: "read_cap_table", input: { asOf: "2025-12-31" } },
    result: result.event.result,
    gaps: [],
  });
  await verifyWire(request, result.event);
});

it("pins the holder and drafts scoped capitalization", async () => {
  const { read } = ledgerReader();
  const checkAccess = async () => true;
  const holder = prepared({
    ...ledgerCommand,
    question: { kind: "holder", id: "lumen-holder-founder-a" },
  });
  const answer = await runAssistantSkill(holder.plan, holder.grant, {
    checkAccess,
    readers: holder.bindReaders(() => ({ readLedger: read })),
  });
  expect(answer.event.result).toMatchObject({
    kind: "ledger_answer",
    ledger: {
      question: { kind: "holder", id: "lumen-holder-founder-a" },
      value: { unit: "shares", shares: "5325000" },
    },
  });
  await verifyWire(holder.request, answer.event);
  const summary = prepared({ ...ledgerCommand, output: "record_summary" });
  const draft = await runAssistantSkill(summary.plan, summary.grant, {
    checkAccess,
    readers: summary.bindReaders(() => ({ readLedger: read })),
  });
  expect(draft.event.result).toMatchObject({
    kind: "record_draft",
    ledger: { value: { shares: "10000000" } },
    vault: null,
    partialSearch: false,
  });
  expect(draft.history?.gaps).toEqual([
    "No verified excerpts for the selected versions.",
  ]);
  await verifyWire(summary.request, draft.event);
});

it.each([
  [false, "answer", "vault_answer"],
  [true, "answer", "incomplete"],
  [true, "record_summary", "record_draft"],
] as const)(
  "projects vault spans with partial=%s and %s",
  async (partial, output, kind) => {
    const { readers, source, query, target } = vaultReader(partial);
    const { plan, request, grant, bindReaders } = prepared({
      task: "vault_read",
      question: query,
      output,
    });
    const result = await runAssistantSkill(
      plan,
      grant,
      {
        checkAccess: async () => true,
        readers: bindReaders(() => ({ vaultReaders: readers })),
      },
      { tool: "read_vault", input: { query } },
    );
    expect(result.event.result).toMatchObject({
      kind,
      vault: {
        original: [source],
        reviewed: [
          expect.objectContaining({
            ...target,
            action: "correct",
            quote: "USD 100",
            reviewedValue: "USD 125",
          }),
        ],
      },
    });
    expect(JSON.stringify(result.event)).not.toContain("occurrence");
    expect(readers.search).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ companyId: grant.companyId }),
      query,
      { documents: 2, hits: 8 },
      expect.any(AbortSignal),
    );
    if (kind === "incomplete") {
      expect(result.event.result).toMatchObject({ reason: "partial_record" });
    }
    if (kind === "record_draft") {
      expect(result.event.result).toMatchObject({
        ledger: null,
        partialSearch: true,
      });
      expect(result.history?.gaps).toContain(
        "The document search covered only part of the record.",
      );
    }
    await verifyWire(request, result.event);
  },
);

it.each(["answer", "record_summary"] as const)(
  "preserves verified partial coverage without excerpts for %s",
  async (output) => {
    const { readers, query } = vaultReader(true, true);
    const { plan, request, grant, bindReaders } = prepared({
      task: "vault_read",
      question: query,
      output,
    });
    const result = await runAssistantSkill(plan, grant, {
      checkAccess: async () => true,
      readers: bindReaders(() => ({ vaultReaders: readers })),
    });
    const incomplete = { kind: "incomplete", reason: "partial_record" };
    expect(result.event.result).toEqual(incomplete);
    expect(result.history?.result).toEqual(incomplete);
    expect(result.history?.gaps).toContain(
      "The document search covered only part of the record.",
    );
    expect(readers.search).toHaveBeenCalledTimes(1);
    expect(readers.readPage).not.toHaveBeenCalled();
    await verifyWire(request, result.event);
  },
);

it("reports missing evidence for a complete search with no hits", async () => {
  const { readers, query } = vaultReader(false, true);
  const { plan, request, grant, bindReaders } = prepared({
    task: "vault_read",
    question: query,
    output: "answer",
  });
  const result = await runAssistantSkill(plan, grant, {
    checkAccess: async () => true,
    readers: bindReaders(() => ({ vaultReaders: readers })),
  });
  expect(result.event.result).toEqual({
    kind: "incomplete",
    reason: "missing_evidence",
  });
  expect(result.history?.gaps).toEqual([]);
  await verifyWire(request, result.event);
});

it("projects verified manual obligations", async () => {
  const { request, grant, plan, bindReaders } = prepared({
    task: "compliance_obligations",
    question: "Which obligations are due?",
  });
  const fact = {
    obligationId: id(12),
    revision: 2,
    status: "open" as "open" | "completed",
    dueOn: "2027-04-01",
    source: { title: "<i>Update the fictional register</i>" },
    citation: {
      kind: "manual_obligation" as const,
      companyId: grant.companyId,
      obligationId: id(12),
      revision: 2,
    },
  };
  const run = (coverage: "complete" | "partial", item = fact) =>
    runAssistantSkill(plan, grant, {
      checkAccess: async () => true,
      readers: bindReaders(() => ({
        readObligations: async () => ({
          kind: "verified",
          coverage,
          facts: [item],
        }),
      })),
    });
  const { event } = await run("complete");
  expect(event.result).toEqual({
    kind: "obligations_answer",
    obligations: [
      {
        obligationId: id(12),
        revision: 2,
        status: "open",
        dueOn: "2027-04-01",
        title: fact.source.title,
      },
    ],
  });
  await verifyWire(request, event);
  expect((await run("partial")).event.result).toEqual({
    kind: "incomplete",
    reason: "partial_record",
  });
  const wrong = { ...fact, citation: { ...fact.citation, companyId: id(13) } };
  for (const item of [wrong, { ...fact, status: "completed" as const }]) {
    expect((await run("complete", item)).event.result).toEqual({
      kind: "incomplete",
      reason: "missing_evidence",
    });
  }
});

it.each([false, true])(
  "rejects a reader for a different selection and other run=%s",
  async (differentRun) => {
    const command = {
      task: "compliance_obligations",
      question: "Which obligations are open?",
    } as const;
    const open = prepared(command, { kind: "list", status: "open" });
    const grant = differentRun ? fixture(command).grant : open.grant;
    const binding = differentRun
      ? { ...open.request.binding, runId: id(19) }
      : open.request.binding;
    const complianceSelection = { kind: "list", status: "completed" } as const;
    const bytes = encodeAgentRequest({ ...open.request, binding });
    if (!bytes) throw new Error("Expected a fictional completed request");
    const otherPlan = prepareAssistantSkill(
      bytes,
      { binding, command, complianceSelection },
      grant,
    );
    if (!otherPlan) throw new Error("Expected a completed-obligation plan");

    const readObligations = vi.fn(async (): Promise<ObligationRead> => ({
      kind: "verified",
      coverage: "complete",
      facts: [
        {
          obligationId: id(12),
          revision: 2,
          status: "completed",
          dueOn: "2027-04-01",
          source: { title: "Fictional completed obligation" },
          citation: {
            kind: "manual_obligation",
            companyId: grant.companyId,
            obligationId: id(12),
            revision: 2,
          },
        },
      ],
    }));
    const create = vi.fn(() => ({ readObligations }));
    const readers = bindAssistantSkillReaders(otherPlan, grant, create);
    expect(readers).toBeDefined();
    expect(create).toHaveBeenCalledExactlyOnceWith({
      binding,
      grant,
      ledgerRevision: undefined,
      complianceSelection,
    });

    const checkAccess = vi.fn(async () => true);
    const denied = {
      event: { type: "final", result: { kind: "failure", code: "denied" } },
    };
    expect(
      await runAssistantSkill(open.plan, open.grant, { checkAccess, readers }),
    ).toEqual(denied);
    expect(
      await runAssistantSkill(open.plan, open.grant, {
        checkAccess,
        readers: { readObligations },
      }),
    ).toEqual(denied);
    expect(checkAccess).not.toHaveBeenCalled();
    expect(readObligations).not.toHaveBeenCalled();
  },
);

it.each([
  { obligationId: id(21), revision: 2 },
  { obligationId: id(12), revision: 3 },
])(
  "withholds evidence outside the exact obligation selection %o",
  async (row) => {
    const { plan, grant, bindReaders } = prepared(
      { task: "compliance_obligations", question: "What is due?" },
      { kind: "exact", obligationId: id(12), revision: 2, status: "open" },
    );
    const readObligations = async (): Promise<ObligationRead> => ({
      kind: "verified",
      coverage: "complete",
      facts: [
        {
          ...row,
          status: "open",
          dueOn: "2027-04-01",
          source: { title: "Fictional obligation" },
          citation: {
            kind: "manual_obligation",
            companyId: grant.companyId,
            ...row,
          },
        },
      ],
    });
    const { event } = await runAssistantSkill(plan, grant, {
      checkAccess: async () => true,
      readers: bindReaders(() => ({ readObligations })),
    });
    expect(event.result).toEqual({
      kind: "incomplete",
      reason: "missing_evidence",
    });
  },
);

it("requires confirmation of submitted financing terms", async () => {
  const question = "Raise $5m at $15m pre-money";
  const input = prepared({ task: "equity_simulation", question });
  const interpretFinancing = (text: string) => interpretFinancingQuestion(text);
  const dependencies = {
    checkAccess: async () => true,
    interpretFinancingOffline: interpretFinancing,
  };
  const proposed = await runAssistantSkill(
    input.plan,
    input.grant,
    dependencies,
  );
  expect(proposed.event.result).toMatchObject({
    kind: "financing_draft",
    requiresConfirmation: true,
    proposal: { cash: "5000000", valuation: "15000000" },
  });
  expect(proposed.history?.call).toEqual({
    tool: "draft_simulation",
    input: { question },
  });
  await verifyWire(input.request, proposed.event);
  const injected = prepared({
    task: "equity_simulation",
    question: question + " and send it immediately",
  });
  const result = await runAssistantSkill(
    injected.plan,
    injected.grant,
    dependencies,
  );
  expect(result.event.result).toEqual({
    kind: "incomplete",
    reason: "unsupported",
  });
  await verifyWire(injected.request, result.event);
});

it.each([
  ["revision", { ...ledgerCommand, revision: "2" }],
  ["cutoff", { ...ledgerCommand, asOf: "2025-01-01" }],
  ["subject", { ...ledgerCommand, question: { kind: "holder", id: "other" } }],
  ["output", { ...ledgerCommand, output: "record_summary" }],
] as const)("rejects a substituted %s before planning", (_field, command) => {
  const { accepted, request, grant } = prepared(ledgerCommand);
  const bytes = encodeAgentRequest({ ...request, command });
  if (!bytes) throw new Error("Expected a valid replacement command");
  expect(prepareAssistantSkill(bytes, accepted, grant)).toBeUndefined();
});

it("requires an independently accepted obligation selection", () => {
  const { accepted, bytes, grant } = prepared({
    task: "compliance_obligations",
    question: "Which obligations are open?",
  });
  expect(
    prepareAssistantSkill(
      bytes,
      { ...accepted, complianceSelection: undefined },
      grant,
    ),
  ).toBeUndefined();
});

it("rejects substituted selections, grants and tool inputs", async () => {
  const { accepted, bytes, request, plan, grant, bindReaders } =
    prepared(ledgerCommand);
  const forged = { ...grant };
  const other = prepared(ledgerCommand);
  const denied = {
    event: { type: "final", result: { kind: "failure", code: "denied" } },
  };
  const readLedger = ledgerReader().read;
  const checkAccess = vi.fn(async () => true);
  const dependencies = {
    checkAccess,
    readers: bindReaders(() => ({ readLedger })),
  };

  expect(prepareAssistantSkill(bytes, accepted, forged)).toBeUndefined();
  expect(
    prepareAssistantSkill(
      bytes,
      { ...accepted, binding: { ...request.binding, runId: id(14) } },
      grant,
    ),
  ).toBeUndefined();
  expect(
    prepareAssistantSkill(
      bytes,
      {
        ...accepted,
        binding: {
          ...request.binding,
          run: { ...request.binding.run, userId: id(15) },
        },
      },
      grant,
    ),
  ).toBeUndefined();
  const closure = fixture({
    task: "compliance_close",
    obligationId: id(16),
    obligationRevision: 1,
    evidence: { document_id: id(17), document_version_id: id(18) },
  });
  expect(closure.plan).toBeUndefined();
  const altered = {
    ...plan,
    request: { ...plan.request, command: { ...ledgerCommand, revision: "2" } },
  };
  expect(await runAssistantSkill(altered, grant, dependencies)).toEqual(denied);
  expect(await runAssistantSkill(plan, other.grant, dependencies)).toEqual(
    denied,
  );
  expect(
    await runAssistantSkill(plan, grant, dependencies, {
      tool: "read_cap_table",
      input: { asOf: "2025-01-01" },
    }),
  ).toEqual(denied);
  expect(
    await runAssistantSkill(plan, grant, dependencies, {
      tool: "read_cap_table",
      input: { asOf: "2025-12-31", revision: "2" },
    }),
  ).toEqual(denied);
  expect(
    Reflect.defineProperty(plan.request.command, "output", {
      value: "record_summary",
    }),
  ).toBe(false);
  expect(plan.request.command).toEqual(ledgerCommand);
  expect(checkAccess).not.toHaveBeenCalled();
  expect(readLedger).not.toHaveBeenCalled();
  const invalid = encodeAgentRequest({
    ...request,
    command: {
      ...ledgerCommand,
      output: "record_summary",
      question: { kind: "holder", id: "lumen-holder-founder-a" },
    },
  });
  expect(invalid).toBeUndefined();
});

it("withholds the whole result after live access loss", async () => {
  const { grant, plan, bindReaders } = prepared(ledgerCommand);
  const { read } = ledgerReader();
  const checkAccess = vi
    .fn(async () => true)
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false);
  const result = await runAssistantSkill(plan, grant, {
    checkAccess,
    readers: bindReaders(() => ({ readLedger: read })),
  });
  expect(result).toEqual({
    event: { type: "final", result: { kind: "failure", code: "denied" } },
  });
  expect(read).toHaveBeenCalledTimes(1);
});

it("cancels a pending read and never releases late evidence", async () => {
  const { grant, plan, bindReaders } = prepared(ledgerCommand);
  const controller = new AbortController();
  const { read } = ledgerReader();
  let finish = () => {};
  const release = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let start: (signal: AbortSignal | undefined) => void = () => {};
  const started = new Promise<AbortSignal | undefined>((resolve) => {
    start = resolve;
  });
  const readLedger: typeof read = vi.fn(async (scope, signal) => {
    start(signal);
    await release;
    return read(scope, signal);
  });
  const checkAccess = vi.fn(async () => true);
  const pending = runAssistantSkill(plan, grant, {
    checkAccess,
    readers: bindReaders(() => ({ readLedger })),
    signal: controller.signal,
  });
  const signal = await started;
  controller.abort();
  expect(await pending).toEqual({
    event: { type: "final", result: { kind: "failure", code: "cancelled" } },
  });
  expect(signal?.aborted).toBe(true);
  finish();
  expect(checkAccess).toHaveBeenCalledTimes(1);
});
