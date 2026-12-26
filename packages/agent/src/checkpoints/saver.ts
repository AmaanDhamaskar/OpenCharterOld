import { AsyncLocalStorage } from "node:async_hooks";
import { Buffer } from "node:buffer";
import type { RunnableConfig } from "@langchain/core/runnables";
import {
  BaseCheckpointSaver,
  type Checkpoint,
  type CheckpointMetadata,
  type CheckpointTuple,
  type StateSnapshot,
} from "@langchain/langgraph";
import type { z } from "zod";
import { runWithAgentPrivacy } from "../privacy/runtime.ts";
import {
  checkpointIdSchema,
  checkpointRecord,
  type GraphData,
  graphFormat,
  invalid,
  MAX_HISTORY_BYTES,
  MAX_RECORD_BYTES,
  MAX_RECORDS,
  type RecordV1,
  runIdSchema,
  unsupported,
} from "./format.ts";
import {
  accept,
  interrupts,
  replayCheckpoints,
  type Snapshot,
} from "./replay.ts";

export interface CheckpointJournal {
  read(): Promise<{ revision: number; records: readonly string[] }>;
  append(expectedRevision: number, payload: string): Promise<void>;
}

type PutWrites = Parameters<BaseCheckpointSaver["putWrites"]>;
type ListOptions = Parameters<BaseCheckpointSaver["list"]>[1];
type InvocationConfig = RunnableConfig & { durability: "sync" };
type ResumeGraph<Output> = {
  checkpointer?: BaseCheckpointSaver | boolean;
  config?: RunnableConfig;
  invoke(input: null, options: InvocationConfig): Promise<Output>;
};

export type CheckpointGraph<Input, Output> = Omit<
  ResumeGraph<Output>,
  "invoke"
> & {
  getState(config: InvocationConfig): Promise<StateSnapshot>;
  invoke(input: Input | null, options: InvocationConfig): Promise<Output>;
};

function compareAscii(left: string, right: string) {
  return left < right ? -1 : Number(left > right);
}

export class JournalCheckpointSaver extends BaseCheckpointSaver {
  readonly #runId: string;
  readonly #journal: CheckpointJournal;
  readonly #format: ReturnType<typeof graphFormat>;
  readonly #resuming = new AsyncLocalStorage<string>();
  #queue = Promise.resolve();
  #failed = false;

  constructor(runId: string, journal: CheckpointJournal, data: GraphData) {
    super({
      async dumpsTyped() {
        return unsupported();
      },
      async loadsTyped() {
        return unsupported();
      },
    });
    if (!runIdSchema.safeParse(runId).success) invalid();
    this.#runId = runId;
    this.#journal = journal;
    this.#format = graphFormat(data);
  }

  static snapshotInput<Input extends Record<string, unknown>>(
    input: unknown,
    schema: z.ZodType<Input>,
    data: GraphData,
    runId: string,
  ): Input {
    return graphFormat(data).snapshotInput(input, schema, runId);
  }

  invocationConfig(): InvocationConfig {
    return { ...this.#config(), durability: "sync" };
  }

  async recover<Output>(
    graph: ResumeGraph<Output>,
    checkpointId: string,
    signal: AbortSignal,
  ): Promise<Output> {
    if (graph.checkpointer !== this) invalid();
    const { current } = await this.#read();
    if (
      !current ||
      current.item.checkpoint.id !== checkpointId ||
      interrupts(current).length > 0
    ) {
      invalid();
    }
    return runWithAgentPrivacy(graph, "invoke", null, {
      ...this.#config(checkpointId),
      durability: "sync",
      signal,
    });
  }

  async resume<Output>(
    graph: ResumeGraph<Output>,
    checkpointId: string,
    interruptId: string,
    decision: unknown,
    signal?: AbortSignal,
  ): Promise<Output> {
    if (graph.checkpointer !== this) invalid();
    await this.#commit((current) => {
      if (!current || current.item.checkpoint.id !== checkpointId) invalid();
      const pauses = interrupts(current);
      if (pauses.length !== 1) invalid();
      const [[taskId, { path }]] = pauses;
      return this.#format.validate({
        version: 1,
        position: 0,
        kind: "decision",
        thread: this.#runId,
        namespace: "",
        checkpointId,
        taskId,
        path,
        interruptId,
        decision,
      });
    });
    // Null input replays the durable head. getTuple supplies the decision to
    // the paused task during this invocation.
    return this.#resuming.run(checkpointId, () =>
      runWithAgentPrivacy(graph, "invoke", null, {
        ...this.#config(checkpointId),
        durability: "sync",
        signal,
      }),
    );
  }

  #config(checkpointId?: string): RunnableConfig {
    return {
      configurable: {
        thread_id: this.#runId,
        checkpoint_ns: "",
        ...(checkpointId ? { checkpoint_id: checkpointId } : {}),
      },
    };
  }

  #address(config: RunnableConfig): string | undefined {
    const settings = config.configurable;
    if (
      settings?.thread_id !== this.#runId ||
      (settings.checkpoint_ns !== undefined && settings.checkpoint_ns !== "") ||
      settings.thread_ts !== undefined
    ) {
      invalid();
    }
    const id: unknown = settings.checkpoint_id;
    if (id === undefined) return undefined;
    const parsed = checkpointIdSchema.safeParse(id);
    return parsed.success ? parsed.data : invalid();
  }

  async #read() {
    const { revision, records } = await this.#journal.read().catch(() => {
      throw new Error("AGENT_CHECKPOINT_UNAVAILABLE");
    });
    return replayCheckpoints(this.#format, this.#runId, revision, records);
  }

  #append(input: unknown, check?: (item: RecordV1) => void): Promise<RecordV1> {
    let item: RecordV1;
    try {
      item = this.#format.validate(input);
      check?.(item);
    } catch (error) {
      this.#failed = true;
      throw error;
    }
    return this.#commit(() => item);
  }

  #commit(prepare: (current: Snapshot | undefined) => RecordV1) {
    // LangGraph can schedule pending writes and the next put concurrently.
    const operation = this.#queue.then(async () => {
      if (this.#failed) throw new Error("AGENT_CHECKPOINT_UNAVAILABLE");
      try {
        const { revision, history, current, count, bytes } = await this.#read();
        const item = prepare(current);
        if (!accept(history, current, item)) return item;
        const payload = JSON.stringify({ ...item, position: count });
        const size = Buffer.byteLength(payload);
        if (
          count >= MAX_RECORDS ||
          size > MAX_RECORD_BYTES ||
          bytes + size > MAX_HISTORY_BYTES
        ) {
          invalid();
        }
        if (this.#failed) throw new Error("AGENT_CHECKPOINT_UNAVAILABLE");
        await this.#journal.append(revision, payload).catch(() => {
          throw new Error("AGENT_CHECKPOINT_UNAVAILABLE");
        });
        return item;
      } catch (error) {
        this.#failed = true;
        throw error;
      }
    });
    this.#queue = operation.then(
      () => {},
      () => {},
    );
    return operation;
  }

  #tuple(
    { item, tasks, decision }: Snapshot,
    resuming = false,
  ): CheckpointTuple {
    const orderedTasks = [...tasks.entries()].sort(
      ([leftId, left], [rightId, right]) =>
        compareAscii(left.path, right.path) || compareAscii(leftId, rightId),
    );
    const pendingWrites: NonNullable<CheckpointTuple["pendingWrites"]> = [];
    for (const [taskId, { pause, completion }] of orderedTasks) {
      // The pinned saver sorts resume (-4) and interrupt (-3) before outputs.
      const resumed = completion?.find(([channel]) => channel === "__resume__");
      if (resumed) {
        pendingWrites.push([taskId, ...resumed]);
      } else if (resuming && decision?.taskId === taskId) {
        // Scratchpad input stays separate until the task saves its full batch.
        pendingWrites.push([taskId, "__resume__", [decision.decision]]);
      }
      if (pause) pendingWrites.push([taskId, ...pause[0]]);
      for (const [channel, value] of completion ?? []) {
        if (channel !== "__resume__") {
          pendingWrites.push([taskId, channel, value]);
        }
      }
    }
    return {
      config: this.#config(item.checkpoint.id),
      checkpoint: item.checkpoint,
      metadata: item.metadata,
      parentConfig:
        item.parent === null ? undefined : this.#config(item.parent),
      pendingWrites,
    };
  }

  async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    const id = this.#address(config);
    const { current } = await this.#read();
    if (id !== undefined && id !== current?.item.checkpoint.id) invalid();
    return (
      current &&
      this.#tuple(
        current,
        this.#resuming.getStore() === current.item.checkpoint.id,
      )
    );
  }

  async *list(
    config: RunnableConfig,
    options?: ListOptions,
  ): AsyncGenerator<CheckpointTuple> {
    if (
      this.#address(config) !== undefined ||
      options?.before !== undefined ||
      options?.filter !== undefined
    ) {
      unsupported();
    }
    const limit = options?.limit ?? MAX_RECORDS;
    if (!Number.isSafeInteger(limit) || limit < 0 || limit > MAX_RECORDS)
      invalid();
    const { history } = await this.#read();
    for (const snapshot of [...history.values()].reverse().slice(0, limit)) {
      yield this.#tuple(snapshot);
    }
  }

  async put(
    config: RunnableConfig,
    checkpoint: Checkpoint,
    metadata: CheckpointMetadata,
    newVersions: Parameters<BaseCheckpointSaver["put"]>[3],
  ): Promise<RunnableConfig> {
    const parent = this.#address(config) ?? null;
    const item = await this.#append(
      checkpointRecord(this.#runId, parent, checkpoint, metadata),
      (item) => {
        if (
          item.kind !== "checkpoint" ||
          Object.entries(newVersions).some(
            ([key, version]) =>
              !Object.hasOwn(item.checkpoint.channel_versions, key) ||
              item.checkpoint.channel_versions[key] !== version,
          )
        ) {
          invalid();
        }
      },
    );
    return item.kind === "checkpoint"
      ? this.#config(item.checkpoint.id)
      : invalid();
  }

  async putWrites(
    config: PutWrites[0],
    writes: PutWrites[1],
    taskId: string,
    path = "",
  ) {
    await this.#append({
      version: 1,
      position: 0,
      kind: "writes",
      thread: this.#runId,
      namespace: "",
      checkpointId: this.#address(config),
      taskId,
      path,
      writes,
    });
  }

  async deleteThread(): Promise<void> {
    unsupported();
  }

  async getDeltaChannelHistory(): Promise<never> {
    return unsupported();
  }
}
