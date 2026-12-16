import {
  Command,
  END,
  interrupt,
  START,
  StateGraph,
} from "@langchain/langgraph";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { runWithAgentPrivacy } from "../privacy/runtime";
import { MAX_RECORD_BYTES, NULL_TASK } from "./format.ts";
import { type CheckpointJournal, JournalCheckpointSaver } from "./saver.ts";

const runId = "6ec430d5-738c-41f2-a32f-1da78b6e76bb";
const otherRun = "9d00c3be-a469-476e-a3f4-72be82a10621";
const taskId = "3aba622b-7924-5aec-8758-54d57d3c026e";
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

function memory() {
  const records: string[] = [];
  const flags = { authorized: true, failAt: -1 };
  const journal: CheckpointJournal = {
    async read() {
      if (!flags.authorized) throw new Error("revoked");
      return { revision: records.length, records: [...records] };
    },
    async append(revision, payload) {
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

function compile(saver: JournalCheckpointSaver, summarize = vi.fn()) {
  return new StateGraph(state)
    .addNode("approval", () => ({
      approved: interrupt<{ action: "fictional draft" }, boolean>({
        action: "fictional draft",
      }),
    }))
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

const input = { topic: "Fictional topic" };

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
    expect(paused?.pendingWrites?.map(([, channel]) => channel)).toEqual([
      "__interrupt__",
      "summary",
    ]);
    expect(store.records.join("")).not.toContain("fixture-only");

    const fresh = store.saver();
    const restarted = compile(fresh, summary);
    const latest = fresh.invocationConfig();
    const config = fresh.invocationConfig(paused?.checkpoint.id);
    await expect(
      runWithAgentPrivacy(restarted, "getState", latest),
    ).resolves.toMatchObject({
      next: ["approval"],
      values: { ...input, summary: "Fictional summary" },
    });
    await expect(
      runWithAgentPrivacy(
        restarted,
        "invoke",
        new Command({ resume: true }),
        config,
      ),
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
      runWithAgentPrivacy(
        restarted,
        "invoke",
        new Command({ resume: true }),
        config,
      ),
    ).rejects.toThrow("AGENT_CHECKPOINT_INVALID");
    expect(store.records).toHaveLength(count);
  });

  it("rejects revoked reads and writes and recovers after a partial resume append", async () => {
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

    store.flags.authorized = true;
    const failed = store.saver();
    const count = store.records.length;
    store.flags.failAt = count + 1;
    await expect(
      runWithAgentPrivacy(
        compile(failed),
        "invoke",
        new Command({ resume: true }),
        failed.invocationConfig(tuple.checkpoint.id),
      ),
    ).rejects.toThrow("AGENT_CHECKPOINT_UNAVAILABLE");
    expect(store.records).toHaveLength(count + 1);

    store.flags.failAt = -1;
    const fresh = store.saver();
    const saved = await fresh.getTuple(tuple.config);
    const answer = [NULL_TASK, "__resume__", true];
    expect(saved?.pendingWrites).toContainEqual(answer);
    await expect(
      runWithAgentPrivacy(
        compile(fresh),
        "invoke",
        new Command({ resume: true }),
        fresh.invocationConfig(tuple.checkpoint.id),
      ),
    ).resolves.toMatchObject({ approved: true });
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
