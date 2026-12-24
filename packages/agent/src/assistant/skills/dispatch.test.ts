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

const ledgerCommand = {
  task: "equity_cap_table",
  revision: "1",
  asOf: "2025-12-31",
  question: { kind: "fully_diluted" },
  output: "answer",
} as const;

function prepared(command: AgentWireRequest["command"]) {
  const input = fixture(command);
  if (!input.plan) throw new Error("Expected an authorized skill plan");
  return { ...input, plan: input.plan };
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
  const { grant, request, plan } = prepared(ledgerCommand);
  const { read, objects } = ledgerReader();
  const checkAccess = vi.fn(async () => true);
  const result = await runAssistantSkill(plan, grant, {
    checkAccess,
    readLedger: read,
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
  const dependencies = { checkAccess: async () => true, readLedger: read };
  const holder = prepared({
    ...ledgerCommand,
    question: { kind: "holder", id: "lumen-holder-founder-a" },
  });
  const answer = await runAssistantSkill(
    holder.plan,
    holder.grant,
    dependencies,
  );
  expect(answer.event.result).toMatchObject({
    kind: "ledger_answer",
    ledger: {
      question: { kind: "holder", id: "lumen-holder-founder-a" },
      value: { unit: "shares", shares: "5325000" },
    },
  });
  await verifyWire(holder.request, answer.event);
  const summary = prepared({ ...ledgerCommand, output: "record_summary" });
  const draft = await runAssistantSkill(
    summary.plan,
    summary.grant,
    dependencies,
  );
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
    const { plan, request, grant } = prepared({
      task: "vault_read",
      question: query,
      output,
    });
    const result = await runAssistantSkill(
      plan,
      grant,
      { checkAccess: async () => true, vaultReaders: readers },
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

it("projects verified manual obligations", async () => {
  const { request, grant, plan } = prepared({
    task: "compliance_obligations",
    question: "Which obligations are due?",
  });
  const fact = {
    obligationId: id(12),
    revision: 2,
    status: "open" as const,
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
      readObligations: async () => ({
        kind: "verified",
        coverage,
        facts: [item],
      }),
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
  expect((await run("complete", wrong)).event.result).toEqual({
    kind: "incomplete",
    reason: "missing_evidence",
  });
});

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

it("rejects substituted selections, grants and tool inputs", async () => {
  const { bytes, request, plan, grant } = prepared(ledgerCommand);
  const forged = { ...grant };
  const other = prepared(ledgerCommand);
  const denied = {
    event: { type: "final", result: { kind: "failure", code: "denied" } },
  };
  const readLedger = ledgerReader().read;
  const checkAccess = vi.fn(async () => true);
  const dependencies = { readLedger, checkAccess };

  expect(prepareAssistantSkill(bytes, request.binding, forged)).toBeUndefined();
  expect(
    prepareAssistantSkill(bytes, { ...request.binding, runId: id(14) }, grant),
  ).toBeUndefined();
  expect(
    prepareAssistantSkill(
      bytes,
      { ...request.binding, run: { ...request.binding.run, userId: id(15) } },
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
  const { grant, plan } = prepared(ledgerCommand);
  const { read } = ledgerReader();
  const checkAccess = vi
    .fn(async () => true)
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false);
  const result = await runAssistantSkill(plan, grant, {
    checkAccess,
    readLedger: read,
  });
  expect(result).toEqual({
    event: { type: "final", result: { kind: "failure", code: "denied" } },
  });
  expect(read).toHaveBeenCalledTimes(1);
});

it("cancels a pending read and never releases late evidence", async () => {
  const { grant, plan } = prepared(ledgerCommand);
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
    readLedger,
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
