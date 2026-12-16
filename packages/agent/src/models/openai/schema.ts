/// <reference lib="es2024.string" />

import { z } from "zod";

const maxSchemaDepth = 10;
const maxProperties = 5_000;
const maxEnumValues = 1_000;
const maxStringUnits = 120_000;
const largeEnumThreshold = 250;
const maxLargeEnumStringUnits = 15_000;
const maxSchemaBytes = 256 * 1024;
// The transport caps the whole body at 4 MiB. Allow space for the completion envelope.
const maxRequiredContentBytes = 4 * 1024 * 1024 - 1024;
// A finite JavaScript number's compact JSON spelling fits in 32 bytes.
const numericContentBytes = 32;

const numericKeywords = [
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
];
const literalKeywords = ["enum", "const"];
const typeKeywords = {
  object: ["properties", "required", "additionalProperties"],
  array: ["items", "minItems", "maxItems"],
  string: literalKeywords,
  number: [...literalKeywords, ...numericKeywords],
  integer: [...literalKeywords, ...numericKeywords],
  boolean: literalKeywords,
  null: literalKeywords,
};

type SchemaType = keyof typeof typeKeywords;
type SchemaNode = Record<string, unknown>;
type Literal = string | number | boolean | null;

function invalid(): never {
  throw new Error("OPENAI_CHAT_INVALID_SCHEMA");
}

function isRecord(value: unknown): value is SchemaNode {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isType(value: unknown): value is SchemaType {
  return typeof value === "string" && Object.hasOwn(typeKeywords, value);
}

function assertKeys(node: SchemaNode, allowed: readonly string[]) {
  for (const [key, value] of Object.entries(node)) {
    if (key === "title" || key === "description") {
      if (typeof value !== "string" || !value.isWellFormed()) invalid();
    } else if (!allowed.includes(key)) {
      invalid();
    }
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isLiteral(
  value: unknown,
  type: SchemaType,
  nullable: boolean,
): value is Literal {
  if (value === null) return nullable || type === "null";
  if (type === "integer") return Number.isSafeInteger(value);
  if (type === "number") return isFiniteNumber(value);
  return (type === "string" || type === "boolean") && typeof value === type;
}

function bound(node: SchemaNode, keyword: string): number | undefined {
  if (!Object.hasOwn(node, keyword)) return undefined;
  const value = node[keyword];
  if (!isFiniteNumber(value)) invalid();
  return value;
}

function nextNumber(value: number) {
  if (value === 0) return Number.MIN_VALUE;
  // Adjacent IEEE 754 doubles have adjacent bit patterns within each sign.
  const bits = new DataView(new ArrayBuffer(8));
  bits.setFloat64(0, value);
  bits.setBigUint64(0, bits.getBigUint64(0) + (value > 0 ? 1n : -1n));
  return bits.getFloat64(0);
}

function checkNumbers(node: SchemaNode, type: SchemaType) {
  const minimum = bound(node, "minimum");
  const maximum = bound(node, "maximum");
  const exclusiveMin = bound(node, "exclusiveMinimum");
  const exclusiveMax = bound(node, "exclusiveMaximum");
  const multipleOf = bound(node, "multipleOf");
  if (
    (minimum !== undefined && exclusiveMin !== undefined) ||
    (maximum !== undefined && exclusiveMax !== undefined) ||
    (multipleOf !== undefined &&
      (multipleOf <= 0 ||
        minimum !== undefined ||
        maximum !== undefined ||
        exclusiveMin !== undefined ||
        exclusiveMax !== undefined))
  ) {
    invalid();
  }
  const lower = exclusiveMin ?? minimum ?? -Infinity;
  const upper = exclusiveMax ?? maximum ?? Infinity;
  if (type === "integer") {
    const first =
      exclusiveMin === undefined ? Math.ceil(lower) : Math.floor(lower) + 1;
    const last =
      exclusiveMax === undefined ? Math.floor(upper) : Math.ceil(upper) - 1;
    if (
      Math.max(first, Number.MIN_SAFE_INTEGER) >
      Math.min(last, Number.MAX_SAFE_INTEGER)
    ) {
      invalid();
    }
  } else {
    const first =
      exclusiveMin === undefined
        ? (minimum ?? -Number.MAX_VALUE)
        : nextNumber(exclusiveMin);
    if (!Number.isFinite(first) || first > upper || first === exclusiveMax) {
      invalid();
    }
  }
}

function checkArrayBounds(node: SchemaNode) {
  const min = bound(node, "minItems") ?? 0;
  const max = bound(node, "maxItems") ?? Number.MAX_SAFE_INTEGER;
  if (
    !Number.isSafeInteger(min) ||
    !Number.isSafeInteger(max) ||
    min < 0 ||
    min > max
  ) {
    invalid();
  }
  return min;
}

// The completion carries the result JSON inside a string. Count the escaped
// content without the outer string's quotes, which belong to the envelope.
function stringContentBytes(value: string) {
  return Buffer.byteLength(JSON.stringify(JSON.stringify(value))) - 2;
}

function literalContentBytes(value: Literal) {
  if (typeof value === "string") return stringContentBytes(value);
  return JSON.stringify(value).length;
}

function checkSchema(schema: unknown) {
  let properties = 0;
  let enumValues = 0;
  let stringUnits = 0;

  function countString(value: string) {
    if (!value.isWellFormed()) invalid();
    stringUnits += value.length;
    if (stringUnits > maxStringUnits) invalid();
  }

  function checkLiterals(
    node: SchemaNode,
    type: SchemaType,
    nullable: boolean,
  ) {
    const hasConst = Object.hasOwn(node, "const");
    const hasEnum = Object.hasOwn(node, "enum");
    if (!hasConst && !hasEnum) return;
    if (numericKeywords.some((key) => Object.hasOwn(node, key))) invalid();

    if (hasConst) {
      if (hasEnum || nullable || !isLiteral(node.const, type, false)) invalid();
      if (typeof node.const === "string") countString(node.const);
      return literalContentBytes(node.const);
    }

    const values: unknown = node.enum;
    if (!Array.isArray(values) || values.length === 0) invalid();
    enumValues += values.length;
    if (enumValues > maxEnumValues) invalid();

    const seen = new Set<Literal>();
    let units = 0;
    let minBytes = Infinity;
    for (const value of values) {
      if (!isLiteral(value, type, nullable) || seen.has(value)) invalid();
      seen.add(value);
      if (typeof value === "string") {
        units += value.length;
        countString(value);
      }
      minBytes = Math.min(minBytes, literalContentBytes(value));
    }
    if (
      (nullable && (!seen.has(null) || seen.size === 1)) ||
      (values.length > largeEnumThreshold && units > maxLargeEnumStringUnits)
    ) {
      invalid();
    }
    return minBytes;
  }

  function visit(value: unknown, depth: number): number {
    // Each result container needs a schema level, and anyOf can only add levels.
    // With the outer array in validateOutput, the decoder sees at most 11 of 64.
    if (depth > maxSchemaDepth || !isRecord(value)) invalid();
    if (depth === 1 && value.type !== "object") invalid();

    if (Object.hasOwn(value, "anyOf")) {
      const branches: unknown = value.anyOf;
      assertKeys(value, ["anyOf"]);
      if (!Array.isArray(branches) || branches.length < 2) invalid();
      let minBytes = Infinity;
      for (const branch of branches) {
        minBytes = Math.min(minBytes, visit(branch, depth + 1));
      }
      return minBytes;
    }

    let type = value.type;
    const nullable = Array.isArray(type);
    if (Array.isArray(type)) {
      if (type.length !== 2 || !type.includes("null")) invalid();
      type = type[0] === "null" ? type[1] : type[0];
      if (type === "null") invalid();
    }
    if (!isType(type)) invalid();
    assertKeys(value, ["type", ...typeKeywords[type]]);

    let minBytes: number;
    if (type === "object") {
      const fields = value.properties;
      const required: unknown = value.required;
      if (
        value.additionalProperties !== false ||
        !isRecord(fields) ||
        !Array.isArray(required)
      ) {
        invalid();
      }
      const entries = Object.entries(fields);
      properties += entries.length;
      if (
        properties > maxProperties ||
        required.length !== entries.length ||
        new Set(required).size !== entries.length ||
        required.some(
          (key) =>
            typeof key !== "string" ||
            key === "__proto__" ||
            !Object.hasOwn(fields, key),
        )
      ) {
        invalid();
      }
      minBytes = 2 + Math.max(0, entries.length - 1);
      for (const [key, child] of entries) {
        countString(key);
        minBytes += stringContentBytes(key) + 1 + visit(child, depth + 1);
      }
    } else if (type === "array") {
      const minItems = checkArrayBounds(value);
      const itemBytes = visit(value.items, depth + 1);
      minBytes = 2 + minItems * itemBytes + Math.max(0, minItems - 1);
    } else {
      const literalBytes = checkLiterals(value, type, nullable);
      if (type === "number" || type === "integer") {
        checkNumbers(value, type);
        minBytes = literalBytes ?? numericContentBytes;
      } else {
        // The shortest plain string (escaped quotes), boolean and null each take 4 bytes.
        minBytes = literalBytes ?? 4;
      }
    }
    return nullable ? Math.min(minBytes, 4) : minBytes;
  }

  if (visit(schema, 1) > maxRequiredContentBytes) invalid();
}

export function responseSchema(schema: z.ZodType) {
  let beforeSerialization: unknown;
  const wire = z.toJSONSchema(schema, {
    io: "input",
    target: "draft-07",
    cycles: "throw",
    override: ({ zodSchema, jsonSchema }) => {
      if (
        jsonSchema.type === "object" &&
        isRecord(jsonSchema.properties) &&
        Object.keys(jsonSchema.properties).length === 0 &&
        !Object.hasOwn(jsonSchema, "required")
      ) {
        jsonSchema.required = [];
      }
      if (Object.is(zodSchema, schema)) beforeSerialization = jsonSchema;
    },
  });
  // Zod JSON-round-trips the result, which can turn non-finite literals into
  // null or omit undefined values. Check the node before and after that step.
  checkSchema(beforeSerialization);
  delete wire.$schema;
  checkSchema(wire);
  if (Buffer.byteLength(JSON.stringify(wire)) > maxSchemaBytes) invalid();
  return wire;
}
