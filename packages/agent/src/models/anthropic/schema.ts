import { z } from "zod";

type JsonSchemaNode = z.core.JSONSchema._JSONSchema;
type Schema = z.core.JSONSchema.JSONSchema;
type ScalarType = "string" | "number" | "boolean" | "null";

const scalarKeywords = ["type", "const", "enum"];
const schemaKeywords = {
  object: ["type", "properties", "required", "additionalProperties"],
  array: ["type", "items", "minItems"],
  string: scalarKeywords,
  number: scalarKeywords,
  integer: scalarKeywords,
  boolean: scalarKeywords,
  null: scalarKeywords,
  literal: ["const", "enum"],
  union: ["anyOf"],
};

// The scanner in transport/json.ts accepts 64 containers. validateOutput wraps
// the answer in an array, leaving room for 63 object or array levels.
const maxAnswerDepth = 63;
const maxUnionNodes = 16;

function invalidSchema(): never {
  throw new Error("ANTHROPIC_CHAT_INVALID_SCHEMA");
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isSize(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isSafeInteger(value) && value >= 0;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function scalarType(value: unknown): ScalarType | undefined {
  if (value === null) return "null";
  if (isFiniteNumber(value)) return "number";
  if (typeof value === "boolean") return "boolean";
  if (isString(value)) return "string";
}

// Valid constraints omitted from the wire remain in the original Zod schema.
const numericConstraints = {
  minimum: isFiniteNumber,
  maximum: isFiniteNumber,
  exclusiveMinimum: isFiniteNumber,
  exclusiveMaximum: isFiniteNumber,
  multipleOf: (value: unknown) => isFiniteNumber(value) && value > 0,
};
const localConstraints: Partial<
  Record<string, Record<string, (value: unknown) => boolean>>
> = {
  array: { maxItems: isSize },
  string: {
    minLength: isSize,
    maxLength: isSize,
    pattern: isString,
    format: isString,
  },
  number: numericConstraints,
  integer: numericConstraints,
};

function normalizeScalar(node: Schema, kind: string): void {
  const { const: constant, enum: choices } = node;
  if (constant === undefined && choices === undefined) {
    if (kind === "literal") invalidSchema();
    return;
  }
  if (constant !== undefined && choices !== undefined) invalidSchema();
  const values = constant === undefined ? choices : [constant];
  if (!Array.isArray(values) || !values.length) invalidSchema();

  const groups = new Map<ScalarType, typeof values>();
  for (const value of values) {
    const type = scalarType(value);
    if (!type) invalidSchema();
    if (kind !== "literal") {
      const matches =
        kind === "integer"
          ? typeof value === "number" && Number.isInteger(value)
          : kind === type;
      if (!matches) invalidSchema();
      continue;
    }
    const group = groups.get(type) ?? [];
    group.push(value);
    groups.set(type, group);
  }

  if (kind === "literal") {
    if (groups.size === 1) {
      node.type = groups.keys().next().value;
    } else {
      delete node.enum;
      node.anyOf = Array.from(groups, ([type, values]) => ({
        type,
        enum: values,
      }));
    }
  }
}

function normalizeNode(
  node: JsonSchemaNode | JsonSchemaNode[] | undefined,
  depth: number,
): void {
  if (!node || typeof node !== "object" || Array.isArray(node)) {
    invalidSchema();
  }
  if (node.oneOf !== undefined && node.anyOf === undefined) {
    node.anyOf = node.oneOf;
    delete node.oneOf;
  }
  // Zod can compact nullable primitives and unions into a list of types.
  if (Array.isArray(node.type) && node.anyOf === undefined) {
    node.anyOf = node.type.map((type) => ({ type }));
    delete node.type;
  }

  const kind = node.type ?? (node.anyOf === undefined ? "literal" : "union");
  if (typeof kind !== "string" || !Object.hasOwn(schemaKeywords, kind)) {
    invalidSchema();
  }
  for (const [key, validate] of Object.entries(localConstraints[kind] ?? {})) {
    if (!Object.hasOwn(node, key)) continue;
    if (!validate(node[key])) invalidSchema();
    delete node[key];
  }
  if (
    (node.description !== undefined && !isString(node.description)) ||
    (node.title !== undefined && !isString(node.title)) ||
    Object.keys(node).some(
      (key) =>
        key !== "description" &&
        key !== "title" &&
        !schemaKeywords[kind].includes(key),
    )
  ) {
    invalidSchema();
  }

  if (kind === "union") {
    if (!Array.isArray(node.anyOf) || !node.anyOf.length) invalidSchema();
    for (const branch of node.anyOf) normalizeNode(branch, depth);
  } else if (kind === "array") {
    if (depth >= maxAnswerDepth) invalidSchema();
    if (node.minItems !== undefined) {
      if (!isSize(node.minItems)) invalidSchema();
      if (node.minItems > 1) delete node.minItems;
    }
    normalizeNode(node.items, depth + 1);
  } else if (kind === "object") {
    const { properties = {}, required = [] } = node;
    if (
      depth >= maxAnswerDepth ||
      node.additionalProperties !== false ||
      !properties ||
      typeof properties !== "object" ||
      Array.isArray(properties) ||
      !Array.isArray(required)
    ) {
      invalidSchema();
    }
    const entries = Object.entries(properties);
    const requiredKeys = new Set(required);
    if (
      entries.length !== required.length ||
      entries.length !== requiredKeys.size ||
      entries.some(([key]) => !requiredKeys.has(key))
    ) {
      invalidSchema();
    }
    node.properties = properties;
    node.required = required;
    for (const [, child] of entries) normalizeNode(child, depth + 1);
  } else {
    normalizeScalar(node, kind);
  }
}

function enforceUnionLimit(root: Schema): void {
  let unions = 0;

  function visit(node: JsonSchemaNode | JsonSchemaNode[] | undefined): void {
    if (!node || typeof node !== "object" || Array.isArray(node)) {
      invalidSchema();
    }
    if (node.anyOf !== undefined) {
      unions++;
      if (unions > maxUnionNodes) invalidSchema();
      for (const branch of node.anyOf) visit(branch);
    } else if (node.type === "array") {
      visit(node.items);
    } else if (node.type === "object") {
      for (const child of Object.values(node.properties ?? {})) visit(child);
    }
  }

  visit(root);
}

export function responseSchema(schema: z.ZodType) {
  const jsonSchema = z.toJSONSchema(schema, {
    io: "input",
    target: "draft-2020-12",
    cycles: "throw",
    override({ jsonSchema }) {
      // Zod serializes the schema after the override. Reject non-JSON values
      // here so a non-finite number in a mixed enum cannot turn into null.
      const { const: constant, enum: choices } = jsonSchema;
      if (
        (constant !== undefined && !scalarType(constant)) ||
        (Array.isArray(choices) && choices.some((value) => !scalarType(value)))
      ) {
        invalidSchema();
      }
    },
  });
  if (jsonSchema.type !== "object") invalidSchema();

  delete jsonSchema.$schema;
  normalizeNode(jsonSchema, 0);
  // Count the final wire tree after mixed literals and type arrays become unions.
  enforceUnionLimit(jsonSchema);
  return jsonSchema;
}
