import { END, interrupt, START, StateGraph } from "@langchain/langgraph";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { runWithAgentPrivacy } from "../privacy/runtime.ts";
import { getInterruptId, MAX_RECORD_BYTES, type RecordV1 } from "./format.ts";
import { type CheckpointJournal, JournalCheckpointSaver } from "./saver.ts";

const runId = "6ec430d5-738c-41f2-a32f-1da78b6e76bb";
const otherRun = "9d00c3be-a469-476e-a3f4-72be82a10621";
const taskId = "3aba622b-7924-5aec-8758-54d57d3c026e";
const nullTask = "00000000-0000-0000-0000-000000000000";
const path = "~__pregel_pull, approval";
const state = z.strictObject({
  topic: z.string(),
  summary: z.string().optional(),
  approved: z.boolean().optional(),
  details: z.record(z.string(), z.string()).optional(),
});
const shape = {
  channels: state.shape,
  nodes: ["approval", "summarize"],
  interrupt: z.strictObject({ action: z.literal("fictional draft") }),
  resume: z.boolean(),
};

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function memory() {
  const records: string[] = [];
  const flags: {
    authorized: boolean;
    failAt: number;
    beforeAppend(payload: string): Promise<void>;
  } = {
    authorized: true,
    failAt: -1,
    async beforeAppend() {},
  };
  const journal: CheckpointJournal = {
    async read() {
      if (!flags.authorized) throw new Error("revoked");
      return { revision: records.length, records: [...records] };
    },
    async append(revision, payload) {
      await flags.beforeAppend(payload);
      if (
        !flags.authorized ||
        revision === flags.failAt ||
        revision !== records.length
      ) {
        throw new Error("append refused");
      }
      records.push(payload);
    },
  };
  return {
    records,
    flags,
    journal,
    saver: () => new JournalCheckpointSaver(runId, journal, shape),
  };
}

function compile(
  saver: JournalCheckpointSaver,
  summarize = vi.fn(),
  approve = vi.fn(),
) {
  return new StateGraph(state)
    .addNode("approval", () => {
      approve();
      return {
        approved: interrupt<{ action: "fictional draft" }, boolean>({
          action: "fictional draft",
        }),
      };
    })
    .addNode("summarize", () => {
      summarize();
      return { summary: "Fictional summary" };
    })
    .addEdge(START, "approval")
    .addEdge(START, "summarize")
    .addEdge("approval", END)
    .addEdge("summarize", END)
    .compile({ checkpointer: saver });
}

function compileSiblingPauses(
  saver: JournalCheckpointSaver,
  approved: (decision: boolean) => void,
  siblingAnswer: (decision: boolean) => void,
  firstPauseStored: Promise<void>,
) {
  return new StateGraph(state)
    .addNode("approval", () => {
      const decision = interrupt<{ action: "fictional draft" }, boolean>({
        action: "fictional draft",
      });
      approved(decision);
      return { approved: decision };
    })
    .addNode("summarize", async () => {
      await firstPauseStored;
      siblingAnswer(
        interrupt<{ action: "fictional draft" }, boolean>({
          action: "fictional draft",
        }),
      );
      return { summary: "Fictional summary" };
    })
    .addEdge(START, "approval")
    .addEdge(START, "summarize")
    .addEdge("approval", END)
    .addEdge("summarize", END)
    .compile({ checkpointer: saver });
}

const input = { topic: "Fictional topic" };

function pauseId(tuple: Awaited<ReturnType<typeof pause>>) {
  const entry = tuple.pendingWrites?.find(
    ([, name]) => name === "__interrupt__",
  );
  return getInterruptId(entry?.[2]);
}

async function pause(store: ReturnType<typeof memory>) {
  const saver = store.saver();
  const config = saver.invocationConfig();
  const graph = compile(saver);
  await runWithAgentPrivacy(graph, "invoke", input, config);
  const tuple = await saver.getTuple(config);
  if (!tuple) throw new Error("Expected paused checkpoint");
  return tuple;
}

describe("journal checkpoint saver", () => {
  beforeEach(() => {
    for (const name of Object.keys(process.env)) {
      if (/^(LANGCHAIN_|LANGGRAPH_|LANGSMITH_|OTEL_)/i.test(name)) {
        vi.stubEnv(name, undefined);
      }
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("Unexpected request");
      }),
    );
  });

  afterEach(() => {
    try {
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("restores the current checkpoint and ordered pending writes in a fresh graph", async () => {
    const store = memory();
    const first = store.saver();
    const summary = vi.fn();
    const graph = compile(first, summary);
    await expect(
      runWithAgentPrivacy(graph, "invoke", input, {
        ...first.invocationConfig(),
        configurable: {
          ...first.invocationConfig().configurable,
          session: { sample: "fixture-only-session-marker" },
        },
        metadata: { purpose: "fixture-only-metadata-marker" },
      }),
    ).resolves.toMatchObject({
      __interrupt__: [{ value: { action: "fictional draft" } }],
    });
    const paused = await first.getTuple(first.invocationConfig());
    if (!paused) throw new Error("Expected paused checkpoint");
    expect(paused.pendingWrites?.map(([, channel]) => channel)).toEqual([
      "__interrupt__",
      "summary",
    ]);
    expect(store.records.join("")).not.toContain("fixture-only");

    const fresh = store.saver();
    const restarted = compile(fresh, summary);
    const latest = fresh.invocationConfig();
    await expect(
      runWithAgentPrivacy(restarted, "getState", latest),
    ).resolves.toMatchObject({
      next: ["approval"],
      values: { ...input, summary: "Fictional summary" },
    });
    await expect(
      fresh.resume(restarted, paused.checkpoint.id, pauseId(paused), true),
    ).resolves.toMatchObject({
      ...input,
      summary: "Fictional summary",
      approved: true,
    });
    expect(summary).toHaveBeenCalledTimes(1);

    const history = [];
    for await (const entry of fresh.list(latest)) history.push(entry);
    expect(history.map((entry) => entry.metadata?.step)).toEqual([1, 0, -1]);
    expect(history.map((entry) => entry.parentConfig)).toEqual([
      history[1].config,
      history[2].config,
      undefined,
    ]);
    const count = store.records.length;
    await expect(
      fresh.resume(restarted, paused.checkpoint.id, pauseId(paused), true),
    ).rejects.toThrow("AGENT_CHECKPOINT_INVALID");
    expect(store.records).toHaveLength(count);
  });

  it("awaits the decision append before any node can run", async () => {
    const store = memory();
    const tuple = await pause(store);
    const count = store.records.length;
    const started = deferred();
    const release = deferred();
    store.flags.failAt = count;
    store.flags.beforeAppend = async () => {
      started.resolve();
      await release.promise;
    };
    const approve = vi.fn();
    const saver = store.saver();
    const graph = compile(saver, vi.fn(), approve);
    const rejected = expect(
      saver.resume(graph, tuple.checkpoint.id, pauseId(tuple), true),
    ).rejects.toThrow("AGENT_CHECKPOINT_UNAVAILABLE");
    await started.promise;
    expect(approve).not.toHaveBeenCalled();
    release.resolve();
    await rejected;
    expect(approve).not.toHaveBeenCalled();
    expect(store.records).toHaveLength(count);
  });

  it.each([
    ["task output", 1, 1],
    ["child checkpoint", 2, 0],
  ] as const)("recovers from a failed %s append", async (_, offset, calls) => {
    const store = memory();
    const tuple = await pause(store);
    const checkpointId = tuple.checkpoint.id;
    const interruptId = pauseId(tuple);
    const count = store.records.length;
    store.flags.failAt = count + offset;
    const failed = store.saver();
    const approve = vi.fn();
    const first = compile(failed, vi.fn(), approve);
    await expect(
      failed.resume(first, checkpointId, interruptId, true),
    ).rejects.toThrow("AGENT_CHECKPOINT_UNAVAILABLE");
    expect(approve).toHaveBeenCalledTimes(1);
    expect(store.records).toHaveLength(count + offset);

    store.flags.failAt = -1;
    approve.mockClear();
    const conflicting = store.saver();
    const denied = compile(conflicting, vi.fn(), approve);
    await expect(
      conflicting.resume(denied, checkpointId, interruptId, false),
    ).rejects.toThrow("AGENT_CHECKPOINT_INVALID");
    expect(approve).not.toHaveBeenCalled();
    expect(store.records).toHaveLength(count + offset);

    const fresh = store.saver();
    const saved = await fresh.getTuple(tuple.config);
    const selectedTask = tuple.pendingWrites?.find(
      ([, channel]) => channel === "__interrupt__",
    )?.[0];
    expect(JSON.parse(store.records[count])).toMatchObject({
      kind: "decision",
      checkpointId,
      interruptId,
      taskId: selectedTask,
      path,
      decision: true,
    });
    const outputResume = [selectedTask, "__resume__", [true]];
    if (offset === 1) {
      expect(saved?.pendingWrites).not.toContainEqual(outputResume);
    } else {
      expect(saved?.pendingWrites).toContainEqual(outputResume);
    }
    const retry = compile(fresh, vi.fn(), approve);
    await expect(
      fresh.resume(retry, checkpointId, interruptId, true),
    ).resolves.toMatchObject({ approved: true });
    expect(approve).toHaveBeenCalledTimes(calls);
  });

  it("delivers a recovered decision only to the task whose pause was saved", async () => {
    const store = memory();
    const firstPauseStored = deferred();
    store.flags.beforeAppend = async (payload) => {
      const record: RecordV1 = JSON.parse(payload);
      if (record.kind !== "writes" || record.writes[0][0] !== "__interrupt__")
        return;
      if (record.path !== path) throw new Error("sibling append refused");
      firstPauseStored.resolve();
    };
    const approved = vi.fn();
    const siblingAnswer = vi.fn();
    const first = store.saver();
    const initial = compileSiblingPauses(
      first,
      approved,
      siblingAnswer,
      firstPauseStored.promise,
    );
    await expect(
      runWithAgentPrivacy(initial, "invoke", input, first.invocationConfig()),
    ).rejects.toThrow("AGENT_CHECKPOINT_UNAVAILABLE");
    expect(approved).not.toHaveBeenCalled();
    expect(siblingAnswer).not.toHaveBeenCalled();

    const fresh = store.saver();
    const tuple = await fresh.getTuple(fresh.invocationConfig());
    if (!tuple) throw new Error("Expected paused checkpoint");
    expect(tuple.pendingWrites?.map(([, channel]) => channel)).toEqual([
      "__interrupt__",
    ]);
    const checkpointId = tuple.checkpoint.id;
    const interruptId = pauseId(tuple);
    store.flags.beforeAppend = async () => {};
    const graph = compileSiblingPauses(
      fresh,
      approved,
      siblingAnswer,
      firstPauseStored.promise,
    );
    await expect(
      fresh.resume(graph, checkpointId, interruptId, true),
    ).resolves.toMatchObject({
      __interrupt__: [{ id: expect.any(String) }],
    });
    expect(approved.mock.calls).toEqual([[true]]);
    expect(siblingAnswer).not.toHaveBeenCalled();

    const recovered = await fresh.getTuple(tuple.config);
    const siblingPause = recovered?.pendingWrites?.find(
      ([, channel, value]) =>
        channel === "__interrupt__" && getInterruptId(value) !== interruptId,
    );
    if (!siblingPause) throw new Error("Expected sibling pause");
    const count = store.records.length;
    approved.mockClear();
    await expect(
      fresh.resume(graph, checkpointId, getInterruptId(siblingPause[2]), true),
    ).rejects.toThrow("AGENT_CHECKPOINT_INVALID");
    expect(approved).not.toHaveBeenCalled();
    expect(siblingAnswer).not.toHaveBeenCalled();
    expect(store.records).toHaveLength(count);
  });

  it("rejects revoked reads, writes and resume dispatch", async () => {
    const store = memory();
    const tuple = await pause(store);
    store.flags.authorized = false;
    await expect(store.saver().getTuple(tuple.config)).rejects.toThrow(
      "AGENT_CHECKPOINT_UNAVAILABLE",
    );
    const revoked = store.saver();
    await expect(
      revoked.putWrites(tuple.config, [["approved", true]], taskId, path),
    ).rejects.toThrow("AGENT_CHECKPOINT_UNAVAILABLE");
    const saver = store.saver();
    const approve = vi.fn();
    const graph = compile(saver, vi.fn(), approve);
    await expect(
      saver.resume(graph, tuple.checkpoint.id, pauseId(tuple), true),
    ).rejects.toThrow("AGENT_CHECKPOINT_UNAVAILABLE");
    expect(approve).not.toHaveBeenCalled();
  });

  it("rejects a wrong interrupt and a runtime decision write", async () => {
    const store = memory();
    const tuple = await pause(store);
    const count = store.records.length;
    const saver = store.saver();
    const approve = vi.fn();
    const graph = compile(saver, vi.fn(), approve);
    await expect(
      saver.resume(graph, tuple.checkpoint.id, "0".repeat(32), true),
    ).rejects.toThrow("AGENT_CHECKPOINT_INVALID");
    const pausedTask = tuple.pendingWrites?.find(
      ([, channel]) => channel === "__interrupt__",
    )?.[0];
    if (!pausedTask) throw new Error("Expected paused task");
    await expect(
      store.saver().putWrites(tuple.config, [["__resume__", true]], nullTask),
    ).rejects.toThrow("AGENT_CHECKPOINT_INVALID");
    await expect(
      store.saver().putWrites(
        tuple.config,
        [
          ["__resume__", [true]],
          ["approved", true],
        ],
        pausedTask,
        path,
      ),
    ).rejects.toThrow("AGENT_CHECKPOINT_INVALID");
    expect(approve).not.toHaveBeenCalled();
    expect(store.records).toHaveLength(count);
  });

  it.each([
    "output without a decision",
    "output without consuming the decision",
    "child without a decision",
    "child before the decision is consumed",
  ])("rejects replay of %s", async (transition) => {
    const store = memory();
    const tuple = await pause(store);
    const count = store.records.length;
    const saver = store.saver();
    const graph = compile(saver);
    await saver.resume(graph, tuple.checkpoint.id, pauseId(tuple), true);
    const records: RecordV1[] = store.records
      .slice(count)
      .map((payload) => JSON.parse(payload));
    const decision = records.find((record) => record.kind === "decision");
    const output = records.find((record) => record.kind === "writes");
    const child = records.find((record) => record.kind === "checkpoint");
    if (!decision || output?.kind !== "writes" || !child)
      throw new Error("Expected complete resume history");
    const forged = transition.startsWith("child")
      ? child
      : {
          ...output,
          writes: output.writes.filter(([channel]) => channel !== "__resume__"),
        };
    store.records.length = count;
    const replay = transition.includes("without a decision")
      ? [forged]
      : [decision, forged];
    for (const record of replay) {
      store.records.push(
        JSON.stringify({ ...record, position: store.records.length }),
      );
    }
    const fresh = store.saver();
    const approve = vi.fn();
    const restored = compile(fresh, vi.fn(), approve);
    await expect(
      runWithAgentPrivacy(restored, "getState", fresh.invocationConfig()),
    ).rejects.toThrow("AGENT_CHECKPOINT_INVALID");
    expect(approve).not.toHaveBeenCalled();
  });

  it.each([
    ["task", { taskId }],
    ["path", { path: "~__pregel_pull, summarize" }],
    ["interrupt", { interruptId: "0".repeat(32) }],
  ] as const)("rejects a decision bound to the wrong %s", async (_, change) => {
    const store = memory();
    const tuple = await pause(store);
    const count = store.records.length;
    const saver = store.saver();
    const graph = compile(saver);
    await saver.resume(graph, tuple.checkpoint.id, pauseId(tuple), true);
    const decision: RecordV1 = JSON.parse(store.records[count]);
    expect(decision.kind).toBe("decision");
    store.records.length = count;
    store.records.push(JSON.stringify({ ...decision, ...change }));
    const fresh = store.saver();
    await expect(fresh.getTuple(tuple.config)).rejects.toThrow(
      "AGENT_CHECKPOINT_INVALID",
    );
  });

  it("rejects unrelated addresses, unsupported operations and conflicting writes", async () => {
    const store = memory();
    const tuple = await pause(store);
    const saver = store.saver();
    await expect(
      saver.getTuple({ configurable: { thread_id: otherRun } }),
    ).rejects.toThrow("AGENT_CHECKPOINT_INVALID");
    await expect(
      saver.getTuple({
        configurable: { thread_id: runId, checkpoint_ns: "unrelated" },
      }),
    ).rejects.toThrow("AGENT_CHECKPOINT_INVALID");
    await expect(saver.deleteThread()).rejects.toThrow(
      "AGENT_CHECKPOINT_UNSUPPORTED",
    );
    await expect(saver.getDeltaChannelHistory()).rejects.toThrow(
      "AGENT_CHECKPOINT_UNSUPPORTED",
    );
    const write: Parameters<typeof saver.putWrites>[1] = [["approved", true]];
    await saver.putWrites(tuple.config, write, taskId, path);
    const count = store.records.length;
    await store.saver().putWrites(tuple.config, write, taskId, path);
    await expect(
      saver.putWrites(tuple.config, [["approved", false]], taskId, path),
    ).rejects.toThrow("AGENT_CHECKPOINT_INVALID");
    const fresh = store.saver();
    await expect(
      fresh.putWrites(
        tuple.config,
        [
          ["approved", true],
          ["summary", "extra"],
        ],
        taskId,
        path,
      ),
    ).rejects.toThrow("AGENT_CHECKPOINT_INVALID");
    expect(store.records).toHaveLength(count);
  });

  it("rejects divergent completion batches on append and replay", async () => {
    const store = memory();
    const tuple = await pause(store);
    const pausedTask = tuple.pendingWrites?.find(
      ([, channel]) => channel === "__interrupt__",
    );
    if (!pausedTask) throw new Error("Expected paused task");
    const [selectedTask, , pauseValue] = pausedTask;

    // Leave a durable decision but no completion from the compiled graph.
    store.flags.failAt = store.records.length + 1;
    const first = store.saver();
    const graph = compile(first);
    await expect(
      first.resume(graph, tuple.checkpoint.id, pauseId(tuple), true),
    ).rejects.toThrow("AGENT_CHECKPOINT_UNAVAILABLE");
    store.flags.failAt = -1;

    type Writes = Parameters<JournalCheckpointSaver["putWrites"]>[1];
    const completion: Writes = [
      ["__resume__", [true]],
      ["approved", true],
      ["details", { status: "Fictional details" }],
    ];
    await store.saver().putWrites(tuple.config, completion, selectedTask, path);
    const count = store.records.length;
    const record: RecordV1 = JSON.parse(store.records[count - 1]);
    expect(record.kind).toBe("writes");

    await store.saver().putWrites(tuple.config, completion, selectedTask, path);
    expect(store.records).toHaveLength(count);
    const restored = await store.saver().getTuple(tuple.config);
    expect(
      restored?.pendingWrites?.filter(([task]) => task === selectedTask),
    ).toEqual([
      [selectedTask, "__resume__", [true]],
      [selectedTask, "__interrupt__", pauseValue],
      [selectedTask, "approved", true],
      [selectedTask, "details", { status: "Fictional details" }],
    ]);

    const [resume, approval, details] = completion;
    const conflicts: [string, Writes, string?][] = [
      [
        "moved resume and changed output",
        [["approved", false], resume, details],
      ],
      ["moved resume", [approval, resume, details]],
      ["changed output", [resume, ["approved", false], details]],
      ["changed decision", [["__resume__", [false]], approval, details]],
      ["reordered outputs", [resume, details, approval]],
      ["partial batch", [resume, approval]],
      ["extra output", [...completion, ["summary", "Fictional extra output"]]],
      ["different path", completion, "~__pregel_pull, summarize"],
      ["mixed no-writes marker", [...completion, ["__no_writes__", null]]],
    ];
    for (const [label, writes, retryPath = path] of conflicts) {
      await expect(
        store.saver().putWrites(tuple.config, writes, selectedTask, retryPath),
        label,
      ).rejects.toThrow("AGENT_CHECKPOINT_INVALID");
      expect(store.records).toHaveLength(count);

      store.records.push(
        JSON.stringify({ ...record, path: retryPath, writes, position: count }),
      );
      await expect(store.saver().getTuple(tuple.config), label).rejects.toThrow(
        "AGENT_CHECKPOINT_INVALID",
      );
      store.records.pop();
    }
  });

  it.each([
    [
      "version",
      (payload: string) => payload.replace('"version":1', '"version":2'),
    ],
    [
      "duplicate member",
      (payload: string) =>
        payload.replace('"version":1', '"version":2,"version":1'),
    ],
    ["wrong run", (payload: string) => payload.replace(runId, otherRun)],
    [
      "unknown property",
      (payload: string) =>
        payload.replace('{"version"', '{"extra":1,"version"'),
    ],
    [
      "broken order",
      (payload: string) => payload.replace('"position":0', '"position":2'),
    ],
    [
      "missing parent",
      (payload: string) =>
        payload.replace(
          '"parent":null',
          '"parent":"1ef00000-0000-6000-8000-000000000000"',
        ),
    ],
    ["oversize record", () => " ".repeat(MAX_RECORD_BYTES + 1)],
    [
      "excess object members",
      (payload: string) => {
        const details = Object.fromEntries(
          Array.from({ length: 129 }, (_, index) => [`field${index}`, "value"]),
        );
        return payload.replace(
          '"topic":"Fictional topic"',
          `"topic":"Fictional topic","details":${JSON.stringify(details)}`,
        );
      },
    ],
    [
      "constructor",
      (payload: string) =>
        payload.replace(
          '"Fictional topic"',
          '{"lc":2,"type":"constructor","id":["Fixture"]}',
        ),
    ],
  ])("rejects replay with %s", async (_case, corrupt) => {
    const store = memory();
    await pause(store);
    store.records[0] = corrupt(store.records[0]);
    const fresh = store.saver();
    await expect(fresh.getTuple(fresh.invocationConfig())).rejects.toThrow(
      "AGENT_CHECKPOINT_INVALID",
    );
  });

  it("rejects unsupported instances and accessor state without running getters", async () => {
    const store = memory();
    const tuple = await pause(store);
    const getter = vi.fn();
    const accessor: unknown = Object.defineProperty({}, "topic", {
      get: getter,
      enumerable: true,
    });
    for (const value of [accessor, new Date(0)]) {
      const saver = store.saver();
      await expect(
        saver.putWrites(tuple.config, [["topic", value]], taskId, path),
      ).rejects.toThrow("AGENT_CHECKPOINT_INVALID");
    }
    expect(getter).not.toHaveBeenCalled();
  });
});
