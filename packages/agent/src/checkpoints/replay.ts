import { Buffer } from "node:buffer";
import { isDeepStrictEqual } from "node:util";
import {
  getInterruptId,
  type graphFormat,
  invalid,
  MAX_HISTORY_BYTES,
  MAX_RECORD_BYTES,
  MAX_RECORDS,
  type RecordV1,
} from "./format.ts";

type Decision = Extract<RecordV1, { kind: "decision" }>;
type WriteBatch = Extract<RecordV1, { kind: "writes" }>["writes"];
type TaskWrites = {
  path: string;
  pause?: WriteBatch;
  completion?: WriteBatch;
};
export type Snapshot = {
  item: Extract<RecordV1, { kind: "checkpoint" }>;
  tasks: Map<string, TaskWrites>;
  decision?: Decision;
};
type History = Map<string, Snapshot>;

export function interrupts(snapshot: Snapshot) {
  return [...snapshot.tasks.entries()].filter(([, task]) => task.pause);
}

export function accept(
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
      (current && interrupts(current).some(([, task]) => !task.completion))
    ) {
      invalid();
    }
    history.set(item.checkpoint.id, { item, tasks: new Map() });
    return true;
  }
  const snapshot = history.get(item.checkpointId);
  if (!snapshot) invalid();
  const task = snapshot.tasks.get(item.taskId);
  const pause = task?.pause;
  const answer = snapshot.decision;
  if (item.kind === "decision") {
    if (
      snapshot !== current ||
      interrupts(snapshot).length !== 1 ||
      !pause ||
      task?.path !== item.path ||
      getInterruptId(pause[0][1]) !== item.interruptId
    ) {
      invalid();
    }
    if (answer) {
      if (!isDeepStrictEqual(answer, { ...item, position: answer.position })) {
        invalid();
      }
      return false;
    }
    snapshot.decision = item;
    return true;
  }

  if (task && task.path !== item.path) invalid();
  const isPause = item.writes[0][0] === "__interrupt__";
  const previous = isPause ? pause : task?.completion;
  if (previous) {
    // Match the entire ordered batch before projecting writes for LangGraph.
    if (!isDeepStrictEqual(previous, item.writes)) invalid();
    return false;
  }
  if (snapshot !== current) invalid();

  if (isPause) {
    if (task?.completion) invalid();
    snapshot.tasks.set(item.taskId, { path: item.path, pause: item.writes });
  } else {
    const resumed = item.writes.find(([channel]) => channel === "__resume__");
    if (pause || resumed) {
      if (
        !pause ||
        !resumed ||
        !answer ||
        answer.taskId !== item.taskId ||
        !isDeepStrictEqual(resumed[1], [answer.decision])
      ) {
        invalid();
      }
    }
    snapshot.tasks.set(item.taskId, {
      path: item.path,
      pause,
      completion: item.writes,
    });
  }
  return true;
}

export function replayCheckpoints(
  format: ReturnType<typeof graphFormat>,
  runId: string,
  revision: number,
  records: readonly string[],
) {
  if (
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Array.isArray(records) ||
    records.length > MAX_RECORDS ||
    records.length > revision
  ) {
    invalid();
  }
  const items: RecordV1[] = [];
  const history: History = new Map();
  let current: Snapshot | undefined;
  let bytes = 0;
  for (const [position, payload] of records.entries()) {
    if (typeof payload !== "string" || payload.length > MAX_RECORD_BYTES)
      invalid();
    const size = Buffer.byteLength(payload);
    bytes += size;
    if (size > MAX_RECORD_BYTES || bytes > MAX_HISTORY_BYTES) invalid();
    const item = format.decode(payload);
    if (
      item.thread !== runId ||
      item.position !== position ||
      !accept(history, current, item)
    ) {
      invalid();
    }
    items.push(item);
    if (item.kind === "checkpoint") current = history.get(item.checkpoint.id);
  }
  return { revision, history, current, count: records.length, bytes, items };
}

