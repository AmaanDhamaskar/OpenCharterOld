import { v5 } from "@langchain/core/utils/uuid";
import { isDeepStrictEqual } from "node:util";
import {
  type GraphData,
  graphFormat,
  invalid,
  MAX_RECORDS,
} from "../checkpoints/format.ts";
import { replayCheckpoints } from "../checkpoints/replay.ts";

export type InteractiveHistorySnapshot = Readonly<{
  revision: number;
  checkpoints: readonly Readonly<{ sequence: number; payload: string }>[];
}>;

type Phase = Readonly<{ node: string; output: readonly string[] }>;
type Stage = {
  checkpointId: string;
  taskId: string;
  pause: unknown;
  decision: string | number | boolean | undefined;
  completion: Record<string, unknown> | undefined;
};

function branch(node: string) {
  return "branch:to:" + node;
}

export function readGraphLineage(
  snapshot: InteractiveHistorySnapshot,
  runId: string,
  data: GraphData,
  verifyInput: (saved: unknown) => Record<string, unknown>,
  phases: readonly Phase[],
) {
  const { revision, checkpoints } = snapshot;
  // The full T60 prefix includes other purposes interleaved with T66 records.
  if (
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    revision > 256 ||
    !Array.isArray(checkpoints) ||
    checkpoints.length > MAX_RECORDS
  ) {
    invalid();
  }
  let sequence = 0;
  const payloads = checkpoints.map((entry) => {
    if (
      !Number.isSafeInteger(entry.sequence) ||
      entry.sequence <= sequence ||
      entry.sequence > revision
    ) {
      invalid();
    }
    sequence = entry.sequence;
    return entry.payload;
  });
  const { history, items } = replayCheckpoints(
    graphFormat(data),
    runId,
    revision,
    payloads,
  );

  let expected: Record<string, unknown> = {};
  let complete = false;
  const stages: Stage[] = [];
  for (const [index, snapshot] of [...history.values()].entries()) {
    const { item, tasks, decision } = snapshot;
    const { checkpoint } = item;
    if (index === 0) {
      const saved = checkpoint.channel_values.__start__;
      expected = { __start__: verifyInput(saved) };
    }
    if (!isDeepStrictEqual(checkpoint.channel_values, expected)) invalid();

    const phase = phases[index];
    if (!phase) {
      if (
        index !== phases.length ||
        index + 1 !== history.size ||
        tasks.size ||
        decision
      ) {
        invalid();
      }
      complete = true;
      break;
    }

    // Pinned root StateGraph PULL scheduling. Use the available trigger and
    // the checkpoint's seen versions independently of all supplied writes.
    const trigger = index === 0 ? "__start__" : branch(phase.node);
    const version = checkpoint.channel_versions[trigger];
    if (
      !version ||
      version <= (checkpoint.versions_seen[phase.node]?.[trigger] ?? 0)
    ) {
      invalid();
    }
    const name = JSON.stringify([
      phase.node,
      String(item.metadata.step + 1),
      phase.node,
      "__pregel_pull",
      [trigger],
    ]);
    const taskId = v5(
      name,
      Buffer.from(checkpoint.id.replaceAll("-", ""), "hex"),
    );
    const task = tasks.get(taskId);
    const path = "~__pregel_pull, " + phase.node;
    if (task ? tasks.size !== 1 || task.path !== path : tasks.size !== 0) {
      invalid();
    }
    if (task?.pause && phase.node !== "approval") invalid();

    const next = phases[index + 1];
    const writes = task?.completion?.filter(([key]) => key !== "__resume__");
    const completion = writes && Object.fromEntries(writes);
    if (writes && completion) {
      const keys = next ? [...phase.output, branch(next.node)] : phase.output;
      const output = Object.fromEntries(
        Object.entries(completion).filter(([key]) =>
          phase.output.includes(key),
        ),
      );
      if (
        (index === 0 && !isDeepStrictEqual(output, expected.__start__)) ||
        writes.length !== keys.length ||
        Object.keys(completion).length !== keys.length ||
        !keys.every((key) => Object.hasOwn(completion, key)) ||
        (next && completion[branch(next.node)] !== null) ||
        (phase.node === "approval" && !task?.pause)
      ) {
        invalid();
      }
      const carry = { ...expected };
      delete carry[trigger];
      expected = { ...carry, ...completion };
    } else if (index + 1 < history.size) {
      invalid();
    }

    stages.push({
      checkpointId: checkpoint.id,
      taskId,
      pause: task?.pause?.[0][1],
      decision: decision?.decision,
      completion,
    });
  }

  return {
    complete,
    stages,
    writeSequence(channel: string) {
      const item = items.find(
        (entry) =>
          entry.kind === "writes" &&
          entry.writes.some(([key]) => key === channel),
      );
      return item && checkpoints[item.position].sequence;
    },
  };
}
