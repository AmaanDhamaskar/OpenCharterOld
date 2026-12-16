import { Buffer } from "node:buffer";
import { isDeepStrictEqual } from "node:util";
import type { RunnableConfig } from "@langchain/core/runnables";
import {
  BaseCheckpointSaver,
  type Checkpoint,
  type CheckpointMetadata,
  type CheckpointTuple,
} from "@langchain/langgraph";
import { runWithAgentPrivacy } from "../privacy/runtime.ts";
import {
  checkpointIdSchema,
  getInterruptId,
  type GraphData,
  graphFormat,
  invalid,
  MAX_HISTORY_BYTES,
  MAX_RECORD_BYTES,
  MAX_RECORDS,
  NULL_TASK,
  type RecordV1,
  runIdSchema,
  unsupported,
} from "./format.ts";

export interface CheckpointJournal {
  read(): Promise<{ revision: number; records: readonly string[] }>;
  append(expectedRevision: number, payload: string): Promise<void>;
}

type Snapshot = {
  item: Extract<RecordV1, { kind: "checkpoint" }>;
  writes: Map<string, StoredWrite>;
};
type StoredWrite = {
  path: string;
  index: number;
  value: NonNullable<CheckpointTuple["pendingWrites"]>[number];
};
type History = Map<string, Snapshot>;
type PutWrites = Parameters<BaseCheckpointSaver["putWrites"]>;
type ListOptions = Parameters<BaseCheckpointSaver["list"]>[1];
type InvocationConfig = RunnableConfig & { durability: "sync" };
type ResumeGraph<Output> = {
  checkpointer?: BaseCheckpointSaver | boolean;
  config?: RunnableConfig;
  invoke(input: null, options: InvocationConfig): Promise<Output>;
};
type AppendOptions = {
  check?: (item: RecordV1, current: Snapshot | undefined) => void;
  repeatOnly?: boolean;
};

// Pinned WRITES_IDX_MAP slots for the supported control channels.
const resumeIndex = -4;
const interruptIndex = -3;
const decisionKey = `${NULL_TASK}:${resumeIndex}`;

function interrupts(snapshot: Snapshot) {
  return [...snapshot.writes.values()].filter(
    ({ index }) => index === interruptIndex,
  );
}

function compareAscii(left: string, right: string) {
  return left < right ? -1 : Number(left > right);
}

function accept(
  history: History,
  current: Snapshot | undefined,
  item: RecordV1,
) {
  if (item.kind === "checkpoint") {
    const previous = history.get(item.checkpoint.id);
    if (previous) {
      if (
        !isDeepStrictEqual(previous.item, {
          ...item,
          position: previous.item.position,
        })
      ) {
        invalid();
      }
      return false;
    }
    if (
      item.parent !== (current?.item.checkpoint.id ?? null) ||
      item.metadata.step !== (current?.item.metadata.step ?? -2) + 1 ||
      item.metadata.source !== (current ? "loop" : "input") ||
      (current &&
        interrupts(current).some(
          ({ value: [task] }) => !current.writes.has(`${task}:${resumeIndex}`),
        ))
    ) {
      invalid();
    }
    history.set(item.checkpoint.id, { item, writes: new Map() });
    return true;
  }
  const snapshot = history.get(item.checkpointId);
  if (!snapshot) invalid();
  const taskWrites = [...snapshot.writes.values()].filter(
    ({ value }) => value[0] === item.taskId,
  );
  if (taskWrites.some((write) => write.path !== item.path)) invalid();
  const acknowledged = taskWrites.filter((write) => write.index >= 0).length;
  const incoming = item.writes.filter(
    ([channel]) => channel !== "__interrupt__" && channel !== "__resume__",
  ).length;
  if (acknowledged > 0 && incoming > 0 && acknowledged !== incoming) invalid();

  const answer = snapshot.writes.get(decisionKey);
  const pause = snapshot.writes.get(`${item.taskId}:${interruptIndex}`);
  const resumed = item.writes.find(([channel]) => channel === "__resume__");
  if (item.taskId === NULL_TASK) {
    if (!answer && interrupts(snapshot).length !== 1) invalid();
  } else if (item.writes[0][0] === "__interrupt__") {
    if (!pause && (acknowledged > 0 || answer)) invalid();
  } else if (pause || resumed) {
    if (
      !pause ||
      !resumed ||
      !answer ||
      !isDeepStrictEqual(resumed[1], [answer.value[2]]) ||
      !item.writes.some(
        ([channel]) => channel !== "__resume__" && channel !== "__no_writes__",
      )
    ) {
      invalid();
    }
  }

  let changed = false;
  for (const [offset, [channel, value]] of item.writes.entries()) {
    const index =
      channel === "__resume__"
        ? resumeIndex
        : channel === "__interrupt__"
          ? interruptIndex
          : offset;
    const id = `${item.taskId}:${index}`;
    const entry: StoredWrite = {
      index,
      path: item.path,
      value: [item.taskId, channel, value],
    };
    const previous = snapshot.writes.get(id);
    if (previous) {
      if (!isDeepStrictEqual(previous, entry)) invalid();
      continue;
    }
    if (snapshot !== current) invalid();
    snapshot.writes.set(id, entry);
    changed = true;
  }
  return changed;
}

export class JournalCheckpointSaver extends BaseCheckpointSaver {
  readonly #runId: string;
  readonly #journal: CheckpointJournal;
  readonly #format: ReturnType<typeof graphFormat>;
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

  invocationConfig(): InvocationConfig {
    return { ...this.#config(), durability: "sync" };
  }

  async resume<Output>(
    graph: ResumeGraph<Output>,
    checkpointId: string,
    interruptId: string,
    decision: unknown,
  ): Promise<Output> {
    if (graph.checkpointer !== this) invalid();
    await this.#append(
      this.#writeRecord(
        checkpointId,
        [["__resume__", decision]],
        NULL_TASK,
        "",
      ),
      {
        check: (_item, current) => {
          if (!current || current.item.checkpoint.id !== checkpointId) {
            invalid();
          }
          const pauses = interrupts(current);
          if (
            pauses.length !== 1 ||
            getInterruptId(pauses[0].value[2]) !== interruptId
          ) {
            invalid();
          }
        },
      },
    );
    // At the current head, null input resumes using the durable pending writes.
    // Supplying a Command would let its in-memory value override the journal.
    return runWithAgentPrivacy(graph, "invoke", null, {
      ...this.#config(checkpointId),
      durability: "sync",
    });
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
    if (
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      !Array.isArray(records) ||
      records.length > MAX_RECORDS ||
      records.length > revision
    ) {
      invalid();
    }
    const history: History = new Map();
    let current: Snapshot | undefined;
    let bytes = 0;
    for (const [position, payload] of records.entries()) {
      if (typeof payload !== "string" || payload.length > MAX_RECORD_BYTES)
        invalid();
      const size = Buffer.byteLength(payload);
      bytes += size;
      if (size > MAX_RECORD_BYTES || bytes > MAX_HISTORY_BYTES) invalid();
      const item = this.#format.decode(payload);
      if (
        item.thread !== this.#runId ||
        item.position !== position ||
        !accept(history, current, item)
      ) {
        invalid();
      }
      if (item.kind === "checkpoint") current = history.get(item.checkpoint.id);
    }
    return { revision, history, current, count: records.length, bytes };
  }

  #append(
    input: unknown,
    { check, repeatOnly }: AppendOptions = {},
  ): Promise<RecordV1> {
    let item: RecordV1;
    try {
      item = this.#format.validate(input);
    } catch (error) {
      this.#failed = true;
      throw error;
    }
    // LangGraph can schedule pending writes and the next put concurrently.
    const operation = this.#queue.then(async () => {
      if (this.#failed) throw new Error("AGENT_CHECKPOINT_UNAVAILABLE");
      try {
        const { revision, history, current, count, bytes } = await this.#read();
        check?.(item, current);
        if (!accept(history, current, item)) return;
        if (repeatOnly) invalid();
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
      } catch (error) {
        this.#failed = true;
        throw error;
      }
    });
    this.#queue = operation.catch(() => {});
    return operation.then(() => item);
  }

  #tuple({ item, writes }: Snapshot): CheckpointTuple {
    const pendingWrites = [...writes.values()]
      .sort(
        (a, b) =>
          compareAscii(a.path, b.path) ||
          compareAscii(a.value[0], b.value[0]) ||
          a.index - b.index,
      )
      .map(({ value }) => value);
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
    return current && this.#tuple(current);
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
      {
        version: 1,
        position: 0,
        kind: "checkpoint",
        thread: this.#runId,
        namespace: "",
        parent,
        checkpoint,
        metadata,
      },
      {
        check: (item) => {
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
    await this.#append(
      this.#writeRecord(this.#address(config), writes, taskId, path),
      { repeatOnly: taskId === NULL_TASK },
    );
  }

  #writeRecord(
    checkpointId: string | undefined,
    writes: PutWrites[1],
    taskId: string,
    path: string,
  ) {
    return {
      version: 1,
      position: 0,
      kind: "writes",
      thread: this.#runId,
      namespace: "",
      checkpointId,
      taskId,
      path,
      writes,
    };
  }

  async deleteThread(): Promise<void> {
    unsupported();
  }

  async getDeltaChannelHistory(): Promise<never> {
    return unsupported();
  }
}
