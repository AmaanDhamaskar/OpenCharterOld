import { Buffer } from "node:buffer";
import { isDeepStrictEqual, types } from "node:util";
import type { Checkpoint, CheckpointMetadata } from "@langchain/langgraph";
import { z } from "zod";

export const MAX_RECORDS = 128;
export const MAX_RECORD_BYTES = 64 * 1024;
export const MAX_HISTORY_BYTES = 2 * 1024 * 1024;

export function invalid(): never {
  throw new Error("AGENT_CHECKPOINT_INVALID");
}

export function unsupported(): never {
  throw new Error("AGENT_CHECKPOINT_UNSUPPORTED");
}

const unsafeKeys = new Set([
  ...Object.getOwnPropertyNames(Object.prototype),
  "prototype",
  "lc",
  "lc_graph_name",
  "lg_name",
]);

// Inspect descriptors before reading values or passing them to a JSON encoder.
function plain(value: unknown, budget = { nodes: 4096 }, depth = 0): unknown {
  if (--budget.nodes < 0 || depth > 16) invalid();
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value))
    return value === 0 ? 0 : value;
  if (typeof value === "string" && value.length <= 8192) return value;
  if (typeof value !== "object" || types.isProxy(value)) invalid();

  const proto = Object.getPrototypeOf(value);
  const array = Array.isArray(value);
  const plainPrototype = proto === Object.prototype || proto === null;
  if (array ? proto !== Array.prototype : !plainPrototype) invalid();
  const keys = Reflect.ownKeys(value);
  const members = array ? value.length : keys.length;
  if (members > 128 || (array && keys.length !== members + 1)) invalid();
  const result: Record<string, unknown> = {};
  for (const [index, key] of keys.entries()) {
    if (array && key === "length") continue;
    if (
      typeof key !== "string" ||
      key.length > 128 ||
      unsafeKeys.has(key) ||
      (array && key !== String(index))
    ) {
      invalid();
    }
    const entry = Object.getOwnPropertyDescriptor(value, key);
    if (!entry?.enumerable || !Object.hasOwn(entry, "value")) invalid();
    if (key === "type" && entry.value === "constructor") invalid();
    result[key] = plain(entry.value, budget, depth + 1);
  }
  return array ? Object.values(result) : result;
}

const name = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
export const runIdSchema = z.uuid();
// The pinned runtime passes step -1 as the first UUID's clock sequence.
const initialId = z
  .string()
  .regex(/^[a-f0-9]{8}-[a-f0-9]{4}-6[a-f0-9]{3}-ffff-[a-f0-9]{12}$/);
export const checkpointIdSchema = z.union([z.uuidv6(), initialId]);
const interruptId = z.string().regex(/^[a-f0-9]{32}$/);
const interruptWrite = z.tuple([
  z.strictObject({ id: interruptId, value: z.unknown() }),
]);
const taskId = z.uuid({ version: "v5" });
const path = z.string().max(80);
const scalar = z.union([z.string(), z.number(), z.boolean()]);
const number = z.int().positive();
const versions = z.record(z.string(), number);
const metadata = z.strictObject({
  source: z.enum(["input", "loop"]),
  step: z.int().min(-1),
  parents: z.strictObject({}),
});
const checkpoint = z.strictObject({
  v: z.literal(4),
  id: checkpointIdSchema,
  ts: z.iso.datetime({ precision: 3 }),
  channel_values: z.record(z.string(), z.unknown()),
  channel_versions: versions,
  versions_seen: z.record(z.string(), versions),
});
const envelope = {
  version: z.literal(1),
  position: z.int().nonnegative(),
  thread: runIdSchema,
  namespace: z.literal(""),
};
const write = z.tuple([z.string(), z.unknown()]);
const record = z.discriminatedUnion("kind", [
  z.strictObject({
    ...envelope,
    kind: z.literal("checkpoint"),
    parent: checkpointIdSchema.nullable(),
    checkpoint,
    metadata,
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal("writes"),
    checkpointId: checkpointIdSchema,
    taskId,
    path,
    writes: z.array(write).min(1).max(32),
  }),
  z.strictObject({
    ...envelope,
    kind: z.literal("decision"),
    checkpointId: checkpointIdSchema,
    taskId,
    path,
    interruptId,
    decision: scalar,
  }),
]);

export type RecordV1 = z.infer<typeof record>;

export function checkpointRecord(
  thread: string,
  parent: string | null,
  checkpoint: Checkpoint,
  metadata: CheckpointMetadata,
) {
  return {
    version: 1,
    position: 0,
    kind: "checkpoint",
    thread,
    namespace: "",
    parent,
    checkpoint,
    metadata,
  };
}

export type GraphData = {
  channels: Readonly<Record<string, z.ZodType>>;
  nodes: readonly string[];
  interrupt: z.ZodType;
  resume: z.ZodType;
};

function parsed<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) invalid();
  return result.data;
}

export function getInterruptId(value: unknown): string {
  return parsed(interruptWrite, value)[0].id;
}

function validateValue<Value>(
  schema: z.ZodType<Value>,
  value: unknown,
): asserts value is Value {
  if (!isDeepStrictEqual(parsed(schema, value), value)) invalid();
}

export function graphFormat(data: GraphData) {
  const channels = new Map(Object.entries(data.channels));
  const nodes = new Set(data.nodes);
  const paths = new Set(
    ["__start__", ...nodes].map((node) => `~__pregel_pull, ${node}`),
  );
  const { interrupt, resume } = data;
  for (const key of [...channels.keys(), ...nodes]) {
    if (!name.safeParse(key).success || unsafeKeys.has(key)) invalid();
  }
  const isChannel = (key: string) =>
    channels.has(key) ||
    key === "__start__" ||
    (key.startsWith("branch:to:") && nodes.has(key.slice(10)));

  function validateChannel(key: string, value: unknown) {
    const schema = channels.get(key);
    if (schema) {
      validateValue(schema, value);
    } else if (key === "__start__") {
      const input = parsed(z.record(z.string(), z.unknown()), value);
      for (const [name, field] of Object.entries(input)) {
        const schema = channels.get(name);
        if (!schema) invalid();
        validateValue(schema, field);
      }
    } else if (
      !isChannel(key) ||
      !(
        value === null ||
        value === "__start__" ||
        (typeof value === "string" && nodes.has(value))
      )
    ) {
      invalid();
    }
  }

  function validate(value: unknown, replay = false): RecordV1 {
    const item = parsed(record, plain(value));
    if (item.kind === "checkpoint") {
      if (
        initialId.safeParse(item.checkpoint.id).success !==
        (item.metadata.step === -1)
      ) {
        invalid();
      }
      const { channel_values, channel_versions, versions_seen } =
        item.checkpoint;
      // Pregel snapshots its internal task topic even when no sends exist.
      if (Object.hasOwn(channel_values, "__pregel_tasks")) {
        const tasks = channel_values.__pregel_tasks;
        if (replay || !Array.isArray(tasks) || tasks.length !== 0) invalid();
        delete channel_values.__pregel_tasks;
      }
      for (const [key, val] of Object.entries(channel_values)) {
        validateChannel(key, val);
        if (!Object.hasOwn(channel_versions, key)) invalid();
      }
      for (const key of Object.keys(channel_versions)) {
        if (!isChannel(key)) invalid();
      }
      for (const [node, seen] of Object.entries(versions_seen)) {
        if (
          !nodes.has(node) &&
          !["__input__", "__start__", "__interrupt__"].includes(node)
        ) {
          invalid();
        }
        for (const [key, version] of Object.entries(seen)) {
          if (
            !Object.hasOwn(channel_versions, key) ||
            version > channel_versions[key]
          ) {
            invalid();
          }
        }
      }
    } else if (!paths.has(item.path)) {
      invalid();
    } else if (item.kind === "decision") {
      validateValue(resume, item.decision);
    } else {
      let resumed = false;
      for (const [key, val] of item.writes) {
        if (key === "__interrupt__") {
          if (item.writes.length !== 1) invalid();
          const [event] = parsed(interruptWrite, val);
          validateValue(interrupt, event.value);
        } else if (key === "__resume__") {
          if (resumed || item.writes.length === 1) invalid();
          resumed = true;
          const [answer] = parsed(z.tuple([scalar]), val);
          validateValue(resume, answer);
        } else if (key === "__no_writes__") {
          if (val !== null || item.writes.length !== 1) invalid();
        } else {
          validateChannel(key, val);
        }
      }
    }
    return item;
  }

  return {
    validate,
    snapshotInput<Input extends Record<string, unknown>>(
      value: unknown,
      schema: z.ZodType<Input>,
      thread: string,
    ): Input {
      if (
        value === null ||
        typeof value !== "object" ||
        types.isProxy(value) ||
        Object.getPrototypeOf(value) !== Object.prototype
      ) {
        invalid();
      }
      // Model the pinned root StateGraph's step -1 on an empty journal.
      // The generated ID and timestamp have the same encoded widths as these.
      const item = validate(
        checkpointRecord(
          thread,
          null,
          {
            v: 4,
            id: "00000000-0000-6000-ffff-000000000000",
            ts: "2000-01-01T00:00:00.000Z",
            channel_values: { __start__: value, __pregel_tasks: [] },
            channel_versions: { __start__: 1 },
            versions_seen: { __input__: {} },
          },
          { source: "input", step: -1, parents: {} },
        ),
      );
      if (
        item.kind !== "checkpoint" ||
        Buffer.byteLength(JSON.stringify(item)) > MAX_RECORD_BYTES
      ) {
        invalid();
      }
      const snapshot = item.checkpoint.channel_values.__start__;
      validateValue(schema, snapshot);
      return snapshot;
    },
    decode(payload: string): RecordV1 {
      let value: unknown;
      try {
        value = JSON.parse(payload);
      } catch {
        invalid();
      }
      const item = validate(value, true);
      // The encoder emits compact JSON. Reserializing also detects duplicate keys.
      if (JSON.stringify(value) !== payload) invalid();
      return item;
    },
  };
}
