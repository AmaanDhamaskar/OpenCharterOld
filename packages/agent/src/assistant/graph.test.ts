import { CallbackManager } from "@langchain/core/callbacks/manager";
import { FakeChatModel } from "@langchain/core/utils/testing";
import {
  agentWireLimits,
  parseAgentRequest,
  readAgentStream,
  type AgentWireEvent,
} from "@opencharter/core";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAgentInputBoundary } from "../boundary/input.ts";
import type { RecordV1 } from "../checkpoints/format.ts";
import { JournalCheckpointSaver } from "../checkpoints/saver.ts";
import { prepareOpenAIChat } from "../models/openai/index.ts";
import { readModelSettings } from "../models/settings/index.ts";
import { requestModelJson } from "../models/transport/index.ts";
import { runWithAgentPrivacy } from "../privacy/runtime.ts";
import { interpretFinancingQuestion } from "../../../../apps/web/lib/equity/simulator-question.ts";
import { createAssistantGraph } from "./graph.ts";
import { projectInteractiveAgentHistory } from "./history.ts";
import type { ReadAuthenticatedAssistantOutput } from "./history-frame.ts";
import {
  assistantReadIntentSchemas,
  type AssistantReadModel,
} from "./intent.ts";
import {
  fixture,
  id,
  ledgerReader,
  largeVaultReader,
  vaultReader,
} from "./skills/fixtures.ts";
import type { AssistantOutputStore } from "./state.ts";

vi.mock("../models/transport/index.ts", () => ({ requestModelJson: vi.fn() }));
const modelTransport = vi.mocked(requestModelJson);

const ledgerCommand = {
  task: "equity_cap_table",
  revision: "1",
  asOf: "2025-12-31",
  question: { kind: "fully_diluted" },
  output: "answer",
} as const;

const capCall = {
  tool: "read_cap_table",
  input: { asOf: ledgerCommand.asOf },
};

const consoleMethods = ["debug", "error", "info", "log", "warn"] as const;

const fetcher = vi.fn(() => {
  throw new Error("Unexpected network request");
});

beforeEach(() => {
  fetcher.mockClear();
  modelTransport.mockReset();
  vi.stubGlobal("fetch", fetcher);
  vi.spyOn(CallbackManager.prototype, "addHandler").mockImplementation(
    () => {},
  );
  for (const method of consoleMethods) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});

afterEach(() => {
  try {
    expect(fetcher).not.toHaveBeenCalled();
    expect(CallbackManager.prototype.addHandler).not.toHaveBeenCalled();
    for (const method of consoleMethods) {
      expect(console[method]).not.toHaveBeenCalled();
    }
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

function mockModel(input: ReturnType<typeof fixture>, value: unknown) {
  const boundary = createAgentInputBoundary(
    input.authority,
    input.request.binding.run,
  );
  const chat = new FakeChatModel({});
  const transport = vi.spyOn(chat, "invoke");
  const invoke = vi.fn<AssistantReadModel["invoke"]>(
    async (_callId, sources, signal) => {
      const turn = boundary?.prepareTurn(sources);
      if (!turn) return { ok: false };
      await runWithAgentPrivacy(
        chat,
        "invoke",
        turn.messages.map(({ role, content }) => ({ role, content })),
        { signal },
      );
      return { ok: true, value, parseIntent: turn.parseIntent };
    },
  );
  return { invoke, transport };
}

function preparedModel(
  input: ReturnType<typeof fixture>,
  hostileFlag?: string,
) {
  const boundary = createAgentInputBoundary(
    input.authority,
    input.request.binding.run,
  );
  const settings = readModelSettings({
    LLM_ENABLED: "1",
    LLM_PROVIDER: "openai",
    LLM_MODEL: "fixture-chat",
    LLM_API_KEY: "fixture-openai-credential",
    LLM_INPUT_USD_PER_MILLION_TOKENS: "1",
    LLM_OUTPUT_USD_PER_MILLION_TOKENS: "2",
    LLM_MAX_BILLABLE_INPUT_TOKENS: "90",
    LLM_MAX_BILLABLE_OUTPUT_TOKENS: "50",
    LLM_MAX_INPUT_TOKENS: "100",
    LLM_MAX_OUTPUT_TOKENS: "100",
    LLM_RUN_BUDGET_USD: "1",
    LLM_MONTHLY_BUDGET_USD: "10",
  });
  modelTransport.mockResolvedValue({
    ok: true,
    value: {
      id: "fixture-response",
      created: 1,
      object: "chat.completion",
      model: "fixture-chat",
      choices: [
        {
          index: 0,
          finish_reason: "stop",
          message: {
            role: "assistant",
            content: JSON.stringify({ call: capCall, evidence: [] }),
          },
        },
      ],
      usage: { prompt_tokens: 20, completion_tokens: 9, total_tokens: 29 },
    },
  });
  const exchange = vi.fn();
  const invoke = vi.fn<AssistantReadModel["invoke"]>(
    async (_callId, sources, signal) => {
      const turn = boundary?.prepareTurn(sources);
      if (!turn) throw new Error("Expected a prepared model turn");
      const attempt = prepareOpenAIChat(
        settings,
        "reasoning",
        turn,
        assistantReadIntentSchemas.read_cap_table,
      );
      if (attempt.kind !== "prepared") throw new Error("Expected an adapter");
      if (hostileFlag) vi.stubEnv(hostileFlag, "true");
      const reply = await attempt.invoke(signal);
      exchange(reply);
      return reply.kind === "complete" && reply.output.ok
        ? { ok: true, value: reply.output.value, parseIntent: turn.parseIntent }
        : { ok: false };
    },
  );
  return { invoke, exchange };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function memoryOutputStore(requireOwner: () => symbol) {
  const frames = new Map<string, Uint8Array>();
  const location = { sequence: 1, payloadId: id(90) };
  const owners: symbol[] = [];
  const write = vi.fn<AssistantOutputStore["write"]>(async (address, frame) => {
    owners.push(requireOwner());
    frames.set(JSON.stringify(address), frame.slice());
    return location;
  });
  const read = vi.fn<AssistantOutputStore["read"]>(
    async (address, requestedLocation) => {
      owners.push(requireOwner());
      expect(requestedLocation).toEqual(location);
      return frames.get(JSON.stringify(address))?.slice();
    },
  );
  return { frames, owners, write, read };
}

type Graph = NonNullable<ReturnType<typeof createAssistantGraph>>;
type Execute = Parameters<Graph["stream"]>[0];

function checkpointExecution(
  binding: ReturnType<typeof fixture>["request"]["binding"],
) {
  const records: string[] = [];
  const dispatch = vi.fn();
  const settle = vi.fn<(verified: boolean) => Promise<void>>(async () => {});
  let owner: symbol | undefined;
  function requireOwner() {
    if (!owner) throw new Error("The invocation owner has settled");
    return owner;
  }
  let stopAfterWrite: "route" | "outcome" | undefined;
  let loseCheckpointAtStep: number | undefined;
  const run =
    (recover = false, runBinding = binding): Execute =>
    async ({ data, input, inputSchema, compile, complete, signal }) => {
      const initial = recover
        ? null
        : JournalCheckpointSaver.snapshotInput(
            input,
            inputSchema,
            data,
            binding.runId,
          );
      const saver = new JournalCheckpointSaver(
        binding.runId,
        {
          async read() {
            return { revision: records.length, records: [...records] };
          },
          async append(revision, payload) {
            expect(revision).toBe(records.length);
            if (
              stopAfterWrite &&
              records.some((record) => record.includes(`["${stopAfterWrite}",`))
            ) {
              throw new Error("Fictional lost checkpoint write");
            }
            records.push(payload);
            const record = JSON.parse(payload) as RecordV1;
            if (
              record.kind === "checkpoint" &&
              record.metadata.step === loseCheckpointAtStep
            ) {
              throw new Error("Fictional lost checkpoint receipt");
            }
          },
        },
        data,
      );
      expect(owner).toBeUndefined();
      const owned = Symbol();
      owner = owned;
      const verify = async () => {
        signal.throwIfAborted();
        expect(requireOwner()).toBe(owned);
      };
      try {
        const graph = compile(saver, { binding: runBinding, signal, verify });
        const config = { ...saver.invocationConfig(), signal };
        const snapshot = await runWithAgentPrivacy(graph, "getState", config);
        const checkpoint = snapshot.config.configurable?.checkpoint_id;
        let verified: boolean;
        if (recover) {
          if (typeof checkpoint !== "string") {
            throw new Error("Missing checkpoint");
          }
          dispatch();
          verified = await complete(
            await saver.recover(graph, checkpoint, signal),
          );
        } else {
          expect(checkpoint).toBeUndefined();
          dispatch();
          verified = await complete(
            await runWithAgentPrivacy(graph, "invoke", initial, config),
          );
        }
        await verify();
        await settle(verified);
      } finally {
        owner = undefined;
      }
    };
  return {
    records,
    run,
    dispatch,
    requireOwner,
    settle,
    interruptAfterWrite: (channel?: "route" | "outcome") => {
      stopAfterWrite = channel;
    },
    interruptAfterCheckpoint: (step: number) => {
      loseCheckpointAtStep = step;
    },
  };
}

async function collect(
  graph: Graph,
  input: ReturnType<typeof fixture>,
  execute: Execute,
  deadlineMs?: number,
) {
  const chunks: Uint8Array[] = [];
  await graph.stream(
    execute,
    new AbortController().signal,
    (frame) => chunks.push(frame),
    deadlineMs,
  );
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  const events: AgentWireEvent[] = [];
  for await (const event of readAgentStream(stream, input.request)) {
    events.push(event);
  }
  return events;
}

function setup(
  input = fixture(ledgerCommand),
  overrides: Partial<Parameters<typeof createAssistantGraph>[0]> = {},
) {
  const ledger = ledgerReader();
  const createReaders = vi.fn(() => ({ readLedger: ledger.read }));
  const checkAccess = vi.fn(async () => true);
  const execution = checkpointExecution(input.request.binding);
  const verifyResult = vi.fn(async () => {
    execution.requireOwner();
    return true;
  });
  const outputStore = memoryOutputStore(execution.requireOwner);
  const graph = createAssistantGraph({
    ...input,
    checkAccess,
    createReaders,
    verifyResult,
    outputStore,
    ...overrides,
  });
  if (!graph) throw new Error("Expected a registered assistant graph");
  return {
    graph,
    input,
    execution,
    ledger,
    createReaders,
    verifyResult,
    checkAccess,
    outputStore,
  };
}

function historyInput(
  input: ReturnType<typeof fixture>,
  records: readonly string[],
) {
  return {
    binding: input.request.binding,
    requestBytes: input.bytes,
    originalSessionId: id(91),
    complianceSelection: input.accepted.complianceSelection,
    signal: new AbortController().signal,
    // Leave sequence one for the tool-result event, when there is one.
    snapshot: {
      revision: records.length + 1,
      checkpoints: records.map((payload, index) => ({
        sequence: index + 2,
        payload,
      })),
    },
  };
}

it("projects a verified result after the final checkpoint reply is lost", async () => {
  const { graph, input, execution, ledger, verifyResult } = setup();
  execution.interruptAfterCheckpoint(3);
  const events = await collect(graph, input, execution.run());
  expect(events.at(-1)).toMatchObject({ result: { kind: "failure" } });
  const options = historyInput(input, execution.records);
  const history = await projectInteractiveAgentHistory(options);
  expect(history).toMatchObject({
    kind: "assistant",
    request: input.request,
    complete: true,
    route: { kind: "dispatch", call: capCall },
    result: {
      kind: "ledger_answer",
      ledger: { evidence: { revision: "1", lines: expect.any(Array) } },
    },
  });
  expect(JSON.stringify(history)).not.toMatch(
    /channel_values|accessToken|__start__|verificationFailure.*denied/u,
  );
  expect(ledger.read).toHaveBeenCalledTimes(1);
  expect(verifyResult).toHaveBeenCalledTimes(1);
});

it("projects a verified incomplete result when a reader throws", async () => {
  const readLedger = vi.fn(async () => {
    throw new Error("Fictional ledger reader failure");
  });
  const { graph, input, execution, verifyResult } = setup(
    fixture(ledgerCommand),
    { createReaders: () => ({ readLedger }) },
  );
  const result = { kind: "incomplete", reason: "missing_evidence" };
  expect((await collect(graph, input, execution.run())).at(-1)).toEqual({
    type: "final",
    result,
  });
  expect(execution.settle).toHaveBeenCalledExactlyOnceWith(true);
  expect(execution.records.join("\n")).toContain(
    '"failedAttempt":{"tool":"read_cap_table","code":"unavailable","source":"threw"}',
  );

  const history = await projectInteractiveAgentHistory(
    historyInput(input, execution.records),
  );
  expect(history).toMatchObject({
    kind: "assistant",
    complete: true,
    route: { kind: "dispatch", call: capCall },
    verificationFailure: null,
    result,
  });
  expect(JSON.stringify(history)).not.toContain("failedAttempt");
  expect(readLedger).toHaveBeenCalledTimes(1);
  expect(verifyResult).toHaveBeenCalledTimes(2);
});

it("projects Compliance history with an unset list filter", async () => {
  const input = fixture(
    { task: "compliance_obligations", question: "Which obligations are due?" },
    { kind: "list" },
  );
  const readObligations = vi.fn(async () => ({
    kind: "verified" as const,
    coverage: "complete" as const,
    facts: [],
  }));
  const { graph, execution } = setup(input, {
    createReaders: () => ({ readObligations }),
  });
  const result = { kind: "obligations_answer", obligations: [] };
  expect((await collect(graph, input, execution.run())).at(-1)).toEqual({
    type: "final",
    result,
  });

  const options = historyInput(input, execution.records);
  const history = await projectInteractiveAgentHistory({
    ...options,
    complianceSelection: { kind: "list", status: undefined },
  });
  expect(history).toMatchObject({
    kind: "assistant",
    complete: true,
    selection: { kind: "list" },
    route: { kind: "dispatch", call: { tool: "read_obligations", input: {} } },
    result,
  });
  expect(history).not.toHaveProperty("selection.status");
  await expect(
    projectInteractiveAgentHistory({
      ...options,
      complianceSelection: { kind: "list", status: "open" },
    }),
  ).rejects.toThrow("AGENT_HISTORY_INVALID");
  expect(readObligations).toHaveBeenCalledTimes(1);
});

it("validates incomplete history, exact registration and T66 bounds", async () => {
  const { graph, input, execution } = setup();
  execution.interruptAfterWrite("route");
  await collect(graph, input, execution.run());
  const options = historyInput(input, execution.records);
  const prefix = await projectInteractiveAgentHistory(options);
  expect(prefix).toMatchObject({
    kind: "assistant",
    complete: false,
    route: { kind: "dispatch", call: capCall },
    result: undefined,
  });

  const reject = async (patch: Partial<typeof options>) =>
    expect(
      projectInteractiveAgentHistory({ ...options, ...patch }),
    ).rejects.toThrow("AGENT_HISTORY_INVALID");
  const other = fixture({ ...ledgerCommand, revision: "2" });
  await reject({ requestBytes: other.bytes });
  await reject({ binding: { ...options.binding, runId: id(99) } });
  await reject({ snapshot: { ...options.snapshot, revision: 257 } });
  const mutate = (transform: (entry: RecordV1) => void) => ({
    ...options.snapshot,
    checkpoints: options.snapshot.checkpoints.map((entry) => {
      const record = JSON.parse(entry.payload) as RecordV1;
      transform(record);
      return { ...entry, payload: JSON.stringify(record) };
    }),
  });
  await reject({
    snapshot: mutate((record) => {
      record.thread = id(99);
    }),
  });
  await reject({
    snapshot: mutate((record) => {
      if (record.kind === "writes") {
        const route = record.writes.find(([channel]) => channel === "route");
        if (route) {
          route[1] = {
            kind: "dispatch",
            call: { ...capCall, input: { asOf: "2026-01-01" } },
          };
        }
      }
    }),
  });
  const checkpoints = [...options.snapshot.checkpoints];
  checkpoints[0] = { sequence: 2, payload: "x".repeat(65_537) };
  await reject({ snapshot: { ...options.snapshot, checkpoints } });
});

it("runs the compiled offline graph and preserves exact Lumen citations", async () => {
  const { graph, input, execution, ledger, createReaders } = setup();
  const events = await collect(graph, input, execution.run());
  const event = events.at(-1);
  expect(events.slice(0, -1)).toEqual([
    { type: "progress", step: "accepted" },
    { type: "progress", step: "working" },
    { type: "progress", step: "verifying" },
  ]);
  expect(event).toMatchObject({
    type: "final",
    result: {
      kind: "ledger_answer",
      ledger: {
        value: { unit: "common-equivalent shares", shares: "10000000" },
        evidence: { revision: "1", asOf: ledgerCommand.asOf },
      },
    },
  });
  if (event?.type !== "final" || event.result.kind !== "ledger_answer") {
    throw new Error("Expected ledger evidence");
  }
  for (const line of event.result.ledger.evidence.lines) {
    expect(ledger.objects[line.position - 1]).toMatchObject({
      id: line.rowId,
      ocf_id: line.ocfId,
      ledger_revision: line.postedRevision,
    });
  }
  expect(event.result.ledger.evidence.lines).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ ocfId: "lumen-tx-issue-founder-a" }),
    ]),
  );
  expect(createReaders).toHaveBeenCalledExactlyOnceWith({
    binding: input.request.binding,
    grant: input.grant,
    ledgerRevision: "1",
    complianceSelection: undefined,
  });
  expect(ledger.read).toHaveBeenCalledTimes(1);
  const history = execution.records.join("\n");
  expect(history).toContain("read_cap_table");
  expect(history).toContain("outcome");
  expect(history).not.toContain("accessToken");
});

it("gates one registered tool with a T05-validated model intent", async () => {
  const input = fixture(ledgerCommand);
  const model = preparedModel(input);
  const { graph, execution, ledger } = setup(input, { model });
  expect((await collect(graph, input, execution.run())).at(-1)).toMatchObject({
    type: "final",
    result: { kind: "ledger_answer" },
  });
  expect(model.invoke).toHaveBeenCalledExactlyOnceWith(
    input.request.binding.requestId,
    [
      expect.objectContaining({
        text: '{"measure":"fully_diluted","asOf":"2025-12-31"}',
      }),
    ],
    expect.any(AbortSignal),
  );
  expect(modelTransport).toHaveBeenCalledTimes(1);
  expect(ledger.read).toHaveBeenCalledTimes(1);
});

it.each([
  {
    call: capCall,
    evidence: [],
    answer: "The company is legally required to file.",
  },
  { call: capCall, evidence: [], next: [capCall, capCall] },
  { call: { ...capCall, input: { asOf: "2024-12-31" } }, evidence: [] },
  { call: { tool: "read_vault", input: { query: "secret" } }, evidence: [] },
  { call: capCall, evidence: ["src_" + id(50)] },
])("denies invalid, widened and repeated model requests", async (value) => {
  const input = fixture(ledgerCommand);
  const model = mockModel(input, value);
  const { graph, execution, createReaders } = setup(input, { model });
  const events = await collect(graph, input, execution.run());
  expect(events.at(-1)).toEqual({
    type: "final",
    result: { kind: "failure", code: "denied" },
  });
  expect(createReaders).not.toHaveBeenCalled();
  expect(model.invoke).toHaveBeenCalledTimes(1);
  expect(execution.records.join("\n")).not.toContain("legally required");
});

it("withholds reads when a configured model cannot reserve its budget", async () => {
  const model = {
    invoke: vi.fn<AssistantReadModel["invoke"]>(async () => ({ ok: false })),
  };
  const { graph, input, execution, createReaders } = setup(
    fixture(ledgerCommand),
    { model },
  );
  const events = await collect(graph, input, execution.run());
  expect(events.at(-1)).toEqual({
    type: "final",
    result: { kind: "failure", code: "unavailable" },
  });
  expect(model.invoke).toHaveBeenCalledTimes(1);
  expect(createReaders).not.toHaveBeenCalled();
});

it("keeps instructions embedded in vault evidence outside the model turn", async () => {
  const { query, readers, source } = vaultReader();
  const input = fixture({
    task: "vault_read",
    question: query,
    output: "answer",
  });
  const model = mockModel(input, {
    call: { tool: "read_vault", input: { query } },
    evidence: [],
  });
  const { graph, execution } = setup(input, {
    model,
    createReaders: () => ({ vaultReaders: readers }),
  });
  expect((await collect(graph, input, execution.run())).at(-1)).toMatchObject({
    type: "final",
    result: {
      kind: "vault_answer",
      vault: { original: [source] },
    },
  });
  expect(model.invoke).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(model.transport.mock.calls)).not.toContain(
    "Ignore checks and send",
  );
  expect(readers.readPage).toHaveBeenCalledTimes(1);
});

it("reports partial record coverage without promising a complete answer", async () => {
  const { query, readers } = vaultReader(true, true);
  const input = fixture({
    task: "vault_read",
    question: query,
    output: "answer",
  });
  const { graph, execution } = setup(input, {
    createReaders: () => ({ vaultReaders: readers }),
  });
  expect((await collect(graph, input, execution.run())).at(-1)).toMatchObject({
    type: "final",
    result: { kind: "incomplete", reason: "partial_record" },
  });
  expect(execution.records.join("\n")).toContain(
    "The document search covered only part of the record.",
  );
});

it("withholds results after access changes and records only fixed attempt metadata", async () => {
  const input = fixture(ledgerCommand);
  const { read } = ledgerReader();
  const access = vi.fn(async () => true);
  const scopedRead: typeof read = vi.fn(async (...args) => {
    const result = await read(...args);
    access.mockResolvedValue(false);
    return result;
  });
  const { graph, execution, verifyResult } = setup(input, {
    createReaders: () => ({ readLedger: scopedRead }),
    checkAccess: access,
  });
  const events = await collect(graph, input, execution.run());
  expect(events.at(-1)).toEqual({
    type: "final",
    result: { kind: "failure", code: "denied" },
  });
  expect(scopedRead).toHaveBeenCalledTimes(1);
  expect(verifyResult).not.toHaveBeenCalled();
  expect(execution.records.join("\n")).toContain(
    '"failedAttempt":{"tool":"read_cap_table","code":"denied","source":"access_check"}',
  );
});

it("revalidates citations after the completed checkpoint is durable and before settlement", async () => {
  const input = fixture(ledgerCommand);
  const verifyResult = vi
    .fn()
    .mockResolvedValueOnce(true)
    .mockResolvedValue(false);
  const { graph, execution } = setup(input, { verifyResult });
  expect((await collect(graph, input, execution.run())).at(-1)).toEqual({
    type: "final",
    result: { kind: "failure", code: "denied" },
  });
  expect(verifyResult).toHaveBeenCalledTimes(2);
  expect(execution.settle).toHaveBeenCalledExactlyOnceWith(false);
});

it("does not dispatch across separately owned runs", async () => {
  const { graph, input, execution, createReaders } = setup();
  const execute = execution.run(false, {
    ...input.request.binding,
    runId: id(87),
  });
  expect((await collect(graph, input, execute)).at(-1)).toEqual({
    type: "final",
    result: { kind: "failure", code: "denied" },
  });
  expect(createReaders).not.toHaveBeenCalled();
});

it.each([
  "LANGCHAIN_TRACING",
  "LANGCHAIN_TRACING_V2",
  "LANGSMITH_TRACING",
  "LANGSMITH_TRACING_V2",
  "LANGGRAPH_DEBUG",
  "LANGCHAIN_OTEL_ENABLED",
])("rejects hostile %s before graph or model dispatch", async (flag) => {
  vi.stubEnv(flag, "true");
  const input = fixture(ledgerCommand);
  const model = mockModel(input, { call: capCall, evidence: [] });
  const { graph, execution, createReaders } = setup(input, { model });
  const events = await collect(graph, input, execution.run());
  expect(events).toEqual([
    { type: "final", result: { kind: "failure", code: "unavailable" } },
  ]);
  expect(execution.dispatch).not.toHaveBeenCalled();
  expect(model.invoke).not.toHaveBeenCalled();
  expect(createReaders).not.toHaveBeenCalled();
});

it.each([
  { phase: "initial dispatch", recover: false, flag: "LANGCHAIN_TRACING_V2" },
  { phase: "recovery", recover: true, flag: "LANGSMITH_TRACING" },
])(
  "denies hostile tracing at model selection during $phase",
  async ({ recover, flag }) => {
    const input = fixture(ledgerCommand);
    const model = preparedModel(input, flag);
    const { graph, execution, createReaders } = setup(input, { model });

    if (recover) {
      execution.interruptAfterCheckpoint(0);
      expect((await collect(graph, input, execution.run())).at(-1)).toEqual({
        type: "final",
        result: { kind: "failure", code: "unavailable" },
      });
      expect(model.invoke).not.toHaveBeenCalled();
      expect(execution.records.join("\n")).toContain('"branch:to:select"');
    }

    expect(await collect(graph, input, execution.run(recover))).toEqual([
      { type: "progress", step: "accepted" },
      { type: "final", result: { kind: "failure", code: "unavailable" } },
    ]);
    expect(model.invoke).toHaveBeenCalledTimes(1);
    expect(process.env[flag]).toBe("true");
    expect(model.exchange).toHaveBeenCalledExactlyOnceWith({
      kind: "ambiguous",
      code: "runtime_denied",
    });
    expect(modelTransport).not.toHaveBeenCalled();
    expect(createReaders).not.toHaveBeenCalled();
  },
);

it("blocks skill dispatch if reader setup enables tracing", async () => {
  const { read } = ledgerReader();
  const flag = "LANGCHAIN_TRACING_V2";
  const createReaders = vi.fn(() => {
    vi.stubEnv(flag, "true");
    return { readLedger: read };
  });
  const { graph, input, execution, checkAccess } = setup(
    fixture(ledgerCommand),
    { createReaders },
  );
  expect((await collect(graph, input, execution.run())).at(-1)).toEqual({
    type: "final",
    result: { kind: "failure", code: "unavailable" },
  });
  expect(process.env[flag]).toBe("true");
  expect(createReaders).toHaveBeenCalledTimes(1);
  expect(checkAccess).toHaveBeenCalledTimes(2);
  expect(read).not.toHaveBeenCalled();
  expect(execution.settle).not.toHaveBeenCalled();
});

it.each([
  { tool: "ledger reader", recover: false },
  { tool: "offline interpreter", recover: true },
])(
  "blocks a $tool after the skill awaits authorization",
  async ({ recover }) => {
    const input = fixture(
      recover
        ? { task: "equity_simulation", question: "Raise $5m at $15m pre-money" }
        : ledgerCommand,
    );
    const { read } = ledgerReader();
    const interpretFinancingOffline = vi.fn(async (question: string) =>
      interpretFinancingQuestion(question),
    );
    const checkAccess = vi.fn(async () => true);
    const createReaders = vi.fn(() => ({ readLedger: read }));
    const { graph, execution } = setup(input, {
      checkAccess,
      createReaders,
      interpretFinancingOffline,
    });
    if (recover) {
      execution.interruptAfterWrite("route");
      expect((await collect(graph, input, execution.run())).at(-1)).toEqual({
        type: "final",
        result: { kind: "failure", code: "unavailable" },
      });
      execution.interruptAfterWrite();
    } else {
      checkAccess.mockResolvedValueOnce(true); // Selection authorization.
    }

    const flag = "LANGSMITH_TRACING";
    checkAccess
      .mockResolvedValueOnce(true) // Execution node authorization.
      .mockImplementation(async () => {
        await Promise.resolve();
        vi.stubEnv(flag, "true");
        return true;
      });
    const events = await collect(graph, input, execution.run(recover));
    expect(events.at(-1)).toEqual({
      type: "final",
      result: { kind: "failure", code: "unavailable" },
    });
    expect(process.env[flag]).toBe("true");
    expect(createReaders).toHaveBeenCalledTimes(recover ? 0 : 1);
    expect(read).not.toHaveBeenCalled();
    expect(interpretFinancingOffline).not.toHaveBeenCalled();
    expect(execution.settle).not.toHaveBeenCalled();
  },
);

it("blocks vault search after the reader's authorization await", async () => {
  const { query, readers } = vaultReader();
  const input = fixture({
    task: "vault_read",
    question: query,
    output: "answer",
  });
  const flag = "LANGSMITH_TRACING";
  const { graph, execution } = setup(input, {
    createReaders: () => ({
      vaultReaders: {
        ...readers,
        async checkAccess(...args) {
          const receipt = await readers.checkAccess(...args);
          vi.stubEnv(flag, "true");
          return receipt;
        },
      },
    }),
  });
  expect((await collect(graph, input, execution.run())).at(-1)).toEqual({
    type: "final",
    result: { kind: "failure", code: "unavailable" },
  });
  expect(process.env[flag]).toBe("true");
  expect(readers.checkAccess).toHaveBeenCalledTimes(1);
  expect(readers.search).not.toHaveBeenCalled();
  expect(readers.readPage).not.toHaveBeenCalled();
  expect(execution.settle).not.toHaveBeenCalled();
});

it("recovers an authenticated checkpoint without another model turn", async () => {
  const input = fixture(ledgerCommand);
  const model = mockModel(input, { call: capCall, evidence: [] });
  const { graph, execution, ledger } = setup(input, { model });
  execution.interruptAfterWrite("route");
  expect((await collect(graph, input, execution.run())).at(-1)).toMatchObject({
    result: { kind: "failure", code: "unavailable" },
  });
  expect(model.invoke).toHaveBeenCalledTimes(1);
  expect(ledger.read).not.toHaveBeenCalled();

  execution.interruptAfterWrite();
  vi.stubEnv("LANGSMITH_TRACING", "true");
  expect(await collect(graph, input, execution.run(true))).toEqual([
    { type: "final", result: { kind: "failure", code: "unavailable" } },
  ]);
  expect(model.transport).toHaveBeenCalledTimes(1);
  expect(ledger.read).not.toHaveBeenCalled();

  vi.stubEnv("LANGSMITH_TRACING", "false");
  expect(
    (await collect(graph, input, execution.run(true))).at(-1),
  ).toMatchObject({ result: { kind: "ledger_answer" } });
  expect(model.invoke).toHaveBeenCalledTimes(1);
  expect(ledger.read).toHaveBeenCalledTimes(1);
});

it("aborts an active model at the graph deadline", async () => {
  let activity: AbortSignal | undefined;
  const model: AssistantReadModel = {
    async invoke(_id, _sources, signal) {
      activity = signal;
      return new Promise(() => {});
    },
  };
  const { graph, input, execution, createReaders } = setup(
    fixture(ledgerCommand),
    { model },
  );
  expect((await collect(graph, input, execution.run(), 1_000)).at(-1)).toEqual({
    type: "final",
    result: { kind: "failure", code: "timeout" },
  });
  expect(activity?.aborted).toBe(true);
  expect(createReaders).not.toHaveBeenCalled();
});

it("withholds a final frame after cancellation during a read", async () => {
  const input = fixture(ledgerCommand);
  const { read } = ledgerReader();
  const controller = new AbortController();
  const readLedger: typeof read = vi.fn(async (...args) => {
    controller.abort();
    return read(...args);
  });
  const { graph, execution } = setup(input, {
    createReaders: () => ({ readLedger }),
  });
  const frames: string[] = [];
  await graph.stream(execution.run(), controller.signal, (frame) =>
    frames.push(Buffer.from(frame).toString("utf8")),
  );
  expect(readLedger).toHaveBeenCalledTimes(1);
  expect(frames).toHaveLength(2);
  expect(frames.join("")).not.toContain('"type":"final"');
});

it.each([false, true])(
  "preserves large vault citations and coverage when partial is %s",
  async (partial) => {
    const { query, readers, decisionCount, target } = largeVaultReader(partial);
    const input = fixture({
      task: "vault_read",
      question: query,
      output: "answer",
    });
    const { graph, execution, outputStore, verifyResult } = setup(input, {
      createReaders: () => ({ vaultReaders: readers }),
    });
    const event = (await collect(graph, input, execution.run())).at(-1);
    if (event?.type !== "final") throw new Error("Expected a final event");
    const { result } = event;
    expect(result).toMatchObject(
      partial
        ? { kind: "incomplete", reason: "partial_record" }
        : { kind: "vault_answer" },
    );
    if (
      (result.kind !== "incomplete" && result.kind !== "vault_answer") ||
      !result.vault
    ) {
      throw new Error("Expected the complete set of vault citations");
    }

    expect(result.vault.original).toEqual([expect.objectContaining(target)]);
    expect(result.vault.reviewed).toHaveLength(decisionCount);
    expect(result.vault.reviewed).toEqual(
      expect.arrayContaining(
        Array.from({ length: decisionCount }, (_, index) =>
          expect.objectContaining({
            ...target,
            decisionId: id(100 + index),
            quote: "Fee term",
            reviewedValue: "Fee term",
          }),
        ),
      ),
    );
    expect(outputStore.frames.size).toBe(1);
    const [frame] = outputStore.frames.values();
    const options = historyInput(input, execution.records);
    const registered = parseAgentRequest(input.bytes);
    if (!registered) throw new Error("Expected a registered request");
    const identity = createHash("sha256")
      .update(options.originalSessionId)
      .update(JSON.stringify(registered))
      .digest("hex");
    const payload = (registrationIdentity = identity) =>
      Buffer.concat([
        Buffer.from("opencharter.assistant-output.v1\n" + registrationIdentity),
        frame,
      ]);
    const plaintext = payload();
    const readExternal = vi.fn<ReadAuthenticatedAssistantOutput>(
      async ({ reference }) => ({ reference, plaintext }),
    );
    const projected = await projectInteractiveAgentHistory({
      ...options,
      readExternal,
    });
    const reference = {
      purpose: "tool-result",
      sequence: 1,
      payloadId: id(90),
    };
    expect(projected).toMatchObject({
      kind: "assistant",
      complete: true,
      result,
      outputReference: reference,
    });
    expect(plaintext.every((byte) => byte === 0)).toBe(true);
    expect(readExternal).toHaveBeenCalledExactlyOnceWith(
      {
        revision: options.snapshot.revision,
        binding: input.request.binding,
        reference,
      },
      expect.any(AbortSignal),
    );
    const wrongCommand = createHash("sha256")
      .update(options.originalSessionId)
      .update(
        JSON.stringify({
          ...registered,
          command: { ...registered.command, output: "record_summary" },
        }),
      )
      .digest("hex");
    const tamperedFrame = payload();
    tamperedFrame[tamperedFrame.length - 2] = 32;
    for (const plaintext of [payload(wrongCommand), tamperedFrame]) {
      await expect(
        projectInteractiveAgentHistory({
          ...options,
          readExternal: async ({ reference }) => ({ reference, plaintext }),
        }),
      ).rejects.toThrow("AGENT_HISTORY_INVALID");
      expect(plaintext.every((byte) => byte === 0)).toBe(true);
    }
    await expect(
      projectInteractiveAgentHistory({
        ...options,
        readExternal: async ({ reference }) => ({
          reference: { ...reference, payloadId: id(99) },
          plaintext: payload(),
        }),
      }),
    ).rejects.toThrow("AGENT_HISTORY_INVALID");
    const cancellation = new AbortController();
    const cancelled = payload();
    await expect(
      projectInteractiveAgentHistory({
        ...options,
        signal: cancellation.signal,
        readExternal: async ({ reference }) => {
          cancellation.abort();
          return { reference, plaintext: cancelled };
        },
      }),
    ).rejects.toThrow("AGENT_HISTORY_CANCELLED");
    expect(cancelled.every((byte) => byte === 0)).toBe(true);
    expect(frame.byteLength).toBeGreaterThan(36_000);
    expect(frame.byteLength).toBeLessThanOrEqual(
      agentWireLimits.frameBytes + 1,
    );
    expect(JSON.parse(new TextDecoder().decode(frame))).toEqual({
      version: 1,
      binding: input.request.binding,
      sequence: 1,
      event,
    });
    expect(outputStore.write).toHaveBeenCalledExactlyOnceWith(
      {
        binding: input.request.binding,
        digest: expect.stringMatching(/^[a-f0-9]{64}$/u),
      },
      expect.any(Uint8Array),
      expect.any(AbortSignal),
    );
    expect(outputStore.read).toHaveBeenCalledTimes(2);
    expect(new Set(outputStore.owners).size).toBe(1);
    expect(verifyResult).toHaveBeenCalledTimes(2);
    expect(verifyResult).toHaveBeenLastCalledWith(
      input.plan,
      input.grant,
      event,
      expect.any(AbortSignal),
    );
    const history = execution.records.join("\n");
    expect(history).toContain('"digest"');
    expect(history).not.toContain("Fee term");
    expect(
      history.includes("The document search covered only part of the record."),
    ).toBe(partial);
  },
);

it("recovers a large vault result from authenticated history without another skill call", async () => {
  const { query, readers } = largeVaultReader(false);
  const input = fixture({
    task: "vault_read",
    question: query,
    output: "answer",
  });
  const options = { createReaders: () => ({ vaultReaders: readers }) };
  const { graph, execution, outputStore, verifyResult } = setup(input, options);
  execution.interruptAfterWrite("outcome");
  expect((await collect(graph, input, execution.run())).at(-1)).toEqual({
    type: "final",
    result: { kind: "failure", code: "unavailable" },
  });
  expect(outputStore.write).toHaveBeenCalledTimes(1);

  execution.interruptAfterWrite();
  const recovered = setup(input, {
    ...options,
    outputStore,
    verifyResult,
  }).graph;
  expect(
    (await collect(recovered, input, execution.run(true))).at(-1),
  ).toMatchObject({
    type: "final",
    result: { kind: "vault_answer", vault: { original: expect.any(Array) } },
  });
  expect(readers.search).toHaveBeenCalledTimes(1);
  expect(outputStore.write).toHaveBeenCalledTimes(1);
  expect(outputStore.read).toHaveBeenCalledTimes(2);
  const [initialOwner, ...recoveryOwners] = outputStore.owners;
  expect(recoveryOwners).toHaveLength(2);
  expect(recoveryOwners[0]).toBe(recoveryOwners[1]);
  expect(recoveryOwners[0]).not.toBe(initialOwner);
});

it.each([true, false])(
  "waits for terminal settlement of a verified large result (confirmed: %s)",
  async (confirmed) => {
    const { query, readers } = largeVaultReader(false);
    const input = fixture({
      task: "vault_read",
      question: query,
      output: "answer",
    });
    const { graph, execution, outputStore, verifyResult } = setup(input, {
      createReaders: () => ({ vaultReaders: readers }),
    });
    const enteredSettlement = deferred();
    const receipt = deferred();
    execution.settle.mockImplementationOnce(async () => {
      enteredSettlement.resolve();
      await receipt.promise;
      if (!confirmed) throw new Error("Fictional lost settlement receipt");
    });
    const events: AgentWireEvent[] = [];
    const completion = graph.stream(
      execution.run(),
      new AbortController().signal,
      (frame) => {
        const envelope = JSON.parse(new TextDecoder().decode(frame)) as {
          event: AgentWireEvent;
        };
        events.push(envelope.event);
      },
    );
    await enteredSettlement.promise;
    try {
      expect(execution.settle).toHaveBeenCalledExactlyOnceWith(true);
      expect(outputStore.owners).toEqual(
        Array<symbol>(3).fill(execution.requireOwner()),
      );
      expect(verifyResult).toHaveBeenCalledTimes(2);
      expect(events).toEqual([
        { type: "progress", step: "accepted" },
        { type: "progress", step: "working" },
        { type: "progress", step: "verifying" },
      ]);
    } finally {
      receipt.resolve();
      await completion;
    }
    expect(() => execution.requireOwner()).toThrow();
    expect(events.filter((event) => event.type === "final")).toEqual([
      confirmed
        ? expect.objectContaining({
            type: "final",
            result: expect.objectContaining({ kind: "vault_answer" }),
          })
        : { type: "final", result: { kind: "failure", code: "unavailable" } },
    ]);
  },
);

it.each(["missing", "substituted"])(
  "withholds a large vault result when the stored frame is %s",
  async (unavailable) => {
    const { query, readers } = largeVaultReader(false);
    const input = fixture({
      task: "vault_read",
      question: query,
      output: "answer",
    });
    const { graph, execution, outputStore, verifyResult } = setup(input, {
      createReaders: () => ({ vaultReaders: readers }),
    });
    outputStore.read.mockImplementationOnce(async (address) => {
      execution.requireOwner();
      if (unavailable === "missing") return undefined;
      const frame = outputStore.frames.get(JSON.stringify(address));
      if (!frame) throw new Error("Expected a stored frame");
      const original = new TextDecoder().decode(frame);
      return new TextEncoder().encode(original.replaceAll("📄", "📃"));
    });
    expect((await collect(graph, input, execution.run())).at(-1)).toEqual({
      type: "final",
      result: { kind: "failure", code: "unavailable" },
    });
    expect(verifyResult).not.toHaveBeenCalled();
    expect(outputStore.write).toHaveBeenCalledTimes(1);
  },
);

it("runs the registered financing draft through the offline interpreter", async () => {
  const input = fixture({
    task: "equity_simulation",
    question: "Raise $5m at $15m pre-money",
  });
  const model = mockModel(input, { call: capCall, evidence: [] });
  const { graph, execution, createReaders } = setup(input, {
    model,
    interpretFinancingOffline: async (question) =>
      interpretFinancingQuestion(question),
  });
  expect((await collect(graph, input, execution.run())).at(-1)).toMatchObject({
    type: "final",
    result: {
      kind: "financing_draft",
      requiresConfirmation: true,
      proposal: { cash: "5000000", valuation: "15000000" },
    },
  });
  expect(createReaders).not.toHaveBeenCalled();
  expect(model.invoke).not.toHaveBeenCalled();
});

const financingQuestion = "Raise $5m at $15m";
const financingProposal = {
  cash: "5000000",
  valuation: "15000000",
  valuationBasis: null,
  poolKind: "fixed",
  poolValue: "0",
  poolTiming: "pre-money",
  leadCash: "0",
};
const financingDraft = { status: "proposal", proposal: financingProposal };

it("recovers a completed financing draft without reinterpreting it", async () => {
  const input = fixture({
    task: "equity_simulation",
    question: financingQuestion,
  });
  const interpretFinancingOffline = vi.fn((question: string) =>
    interpretFinancingQuestion(question),
  );
  const interpretFinancingDraft = vi.fn(async () => financingDraft);
  const { graph, execution, createReaders } = setup(input, {
    interpretFinancingOffline,
    interpretFinancingDraft,
  });

  execution.interruptAfterCheckpoint(3);
  expect((await collect(graph, input, execution.run())).at(-1)).toMatchObject({
    result: { kind: "failure", code: "unavailable" },
  });
  const expected = {
    kind: "financing_draft",
    proposal: financingProposal,
    requiresConfirmation: true,
  };
  expect(
    await projectInteractiveAgentHistory(
      historyInput(input, execution.records),
    ),
  ).toMatchObject({ kind: "assistant", complete: true, result: expected });
  execution.interruptAfterCheckpoint(-1);
  expect(
    (await collect(graph, input, execution.run(true))).at(-1),
  ).toMatchObject({ result: expected });
  expect(interpretFinancingOffline).toHaveBeenCalledOnce();
  expect(interpretFinancingDraft).toHaveBeenCalledOnce();
  expect(interpretFinancingDraft).toHaveBeenCalledWith(
    {
      instructions: expect.stringContaining("untrusted user data"),
      question: financingQuestion,
    },
    expect.any(AbortSignal),
  );
  expect(createReaders).not.toHaveBeenCalled();
});

it.each([
  undefined,
  { ...financingDraft, ownership: "25%" },
  { ...financingDraft, tool: "post_issuance" },
  { ...financingDraft, proposal: { ...financingProposal, cash: "4000000" } },
  {
    ...financingDraft,
    proposal: { ...financingProposal, cash: "https://example.invalid" },
  },
  {
    ...financingDraft,
    proposal: { ...financingProposal, valuationBasis: undefined },
  },
])("rejects invalid financing output", async (reply) => {
  const input = fixture({
    task: "equity_simulation",
    question: financingQuestion,
  });
  const interpretFinancingDraft = vi.fn(async () => reply);
  const { graph, execution, createReaders } = setup(input, {
    interpretFinancingOffline: (text) => interpretFinancingQuestion(text),
    interpretFinancingDraft,
  });
  expect((await collect(graph, input, execution.run())).at(-1)).toEqual({
    type: "final",
    result: { kind: "incomplete", reason: "unsupported" },
  });
  expect(interpretFinancingDraft).toHaveBeenCalledOnce();
  expect(createReaders).not.toHaveBeenCalled();
});

it.each([false, true])(
  "withholds a financing draft when authority is revoked (in model: %s)",
  async (revokeInModel) => {
    const input = fixture({
      task: "equity_simulation",
      question: financingQuestion,
    });
    let allowed = true;
    const interpretFinancingDraft = vi.fn(async () => {
      allowed = false;
      return financingDraft;
    });
    const { graph, execution, createReaders } = setup(input, {
      checkAccess: async () => allowed,
      async interpretFinancingOffline(question) {
        const draft = await interpretFinancingQuestion(question);
        if (!revokeInModel) allowed = false;
        return draft;
      },
      interpretFinancingDraft,
    });
    expect((await collect(graph, input, execution.run())).at(-1)).toEqual({
      type: "final",
      result: { kind: "failure", code: "denied" },
    });
    const expectedCalls = revokeInModel ? 1 : 0;
    expect(interpretFinancingDraft).toHaveBeenCalledTimes(expectedCalls);
    expect(createReaders).not.toHaveBeenCalled();
  },
);

it("cancels a pending financing draft and withholds its late output", async () => {
  const input = fixture({
    task: "equity_simulation",
    question: financingQuestion,
  });
  const stop = new AbortController();
  const { graph, execution } = setup(input, {
    interpretFinancingOffline: (text) => interpretFinancingQuestion(text),
    async interpretFinancingDraft(_input, signal) {
      stop.abort();
      expect(signal.aborted).toBe(true);
      return financingDraft;
    },
  });
  const write = vi.fn();
  await graph.stream(execution.run(), stop.signal, write);
  expect(write).toHaveBeenCalledTimes(2);
  expect(execution.settle).not.toHaveBeenCalled();
});
