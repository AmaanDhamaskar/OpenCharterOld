import { types } from "node:util";

export type OcfJson =
  null | boolean | number | string | OcfJson[] | OcfJsonObject;
export type OcfJsonObject = { [key: string]: OcfJson };

export const OCF_VALIDATION_LIMITS = Object.freeze({
  depth: 40,
  nodes: 100_000,
  arrayLength: 10_000,
  objectKeys: 128,
  stringLength: 16_384,
  textLength: 4_194_304,
});

const forbiddenKeys = new Set([
  "__proto__",
  "prototype",
  "constructor",
  "$schema",
  "$id",
  "$ref",
  "$defs",
]);
const unpairedSurrogate = /[\ud800-\udfff]/u;
const { isRawJSON } = JSON as JSON & {
  isRawJSON(value: unknown): boolean;
};

type JsonIssue = "unsafe_input" | "input_limit";
type JsonUsage = { nodes: number; depth: number; textLength: number };

export function isForbiddenOcfKey(key: string): boolean {
  return forbiddenKeys.has(key);
}

export function isUnsafeOcfText(value: string): boolean {
  return value.includes("\0") || unpairedSurrogate.test(value);
}

/** Inspect only ordinary JSON values before allowing a schema to read them. */
export function inspectOcfJson(input: unknown): JsonIssue | undefined {
  const measured = measureOcfJson(input);
  return typeof measured === "string" ? measured : undefined;
}

/** Count the JSON values and UTF-16 text used by a safe value. */
export function measureOcfJson(input: unknown): JsonUsage | JsonIssue {
  const containers = new WeakSet<object>();
  const limits = OCF_VALIDATION_LIMITS;
  let nodes = 0;
  let textLength = 0;
  let maxDepth = 0;

  function inspectText(value: string) {
    textLength += value.length;
    if (value.length > limits.stringLength || textLength > limits.textLength)
      return "input_limit";
    if (isUnsafeOcfText(value)) return "unsafe_input";
  }

  function visit(value: unknown, depth: number): JsonIssue | undefined {
    if (++nodes > limits.nodes || depth > limits.depth) return "input_limit";
    maxDepth = Math.max(maxDepth, depth);
    if (value === null || typeof value === "boolean") return;
    if (typeof value === "string") return inspectText(value);
    if (typeof value === "number") {
      if (!Number.isSafeInteger(value) || Object.is(value, -0))
        return "unsafe_input";
      return;
    }
    if (
      typeof value !== "object" ||
      types.isProxy(value) ||
      types.isBoxedPrimitive(value) ||
      isRawJSON(value) ||
      containers.has(value)
    ) {
      return "unsafe_input";
    }
    containers.add(value);

    const array = Array.isArray(value);
    const prototype: unknown = Object.getPrototypeOf(value);
    if (
      array
        ? prototype !== Array.prototype
        : prototype !== Object.prototype && prototype !== null
    ) {
      return "unsafe_input";
    }
    if (array && value.length > limits.arrayLength) return "input_limit";
    const keys = Reflect.ownKeys(value);
    if (!array && keys.length > limits.objectKeys) return "input_limit";
    if (array && keys.length !== value.length + 1) return "unsafe_input";

    for (const [index, key] of keys.entries()) {
      if (array && index === value.length) {
        if (key !== "length") return "unsafe_input";
        continue;
      }
      if (
        typeof key !== "string" ||
        isForbiddenOcfKey(key) ||
        (array && key !== String(index))
      ) {
        return "unsafe_input";
      }
      if (!array) {
        const keyIssue = inspectText(key);
        if (keyIssue) return keyIssue;
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor?.enumerable || !("value" in descriptor))
        return "unsafe_input";
      const issue = visit(descriptor.value, depth + 1);
      if (issue) return issue;
    }
    containers.delete(value);
  }

  return visit(input, 0) ?? { nodes, depth: maxDepth, textLength };
}

export function isOcfJsonObject(value: OcfJson): value is OcfJsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
