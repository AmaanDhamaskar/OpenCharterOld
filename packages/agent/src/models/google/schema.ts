import { z } from "zod";

// The answer decoder allows 64 containers, including its outer array.
const maxResponseDepth = 63;

const annotations = {
  title: z.string().optional(),
  description: z.string().optional(),
};
const itemCount = z.number().int().nonnegative();
const properties = z.custom<Record<string, unknown>>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    Object.getPrototypeOf(value) === Object.prototype,
);
const schemaNode = z.union([
  z.strictObject({
    ...annotations,
    type: z.literal("object"),
    properties,
    additionalProperties: z.literal(false),
    required: z.array(z.string()).optional(),
  }),
  z.strictObject({
    ...annotations,
    type: z.literal("array"),
    items: z.unknown(),
    minItems: itemCount.optional(),
    maxItems: itemCount.optional(),
  }),
  z.strictObject({
    ...annotations,
    type: z.literal("string"),
    enum: z.array(z.string()).min(1).optional(),
  }),
  z.strictObject({
    ...annotations,
    type: z.enum(["number", "integer"]),
    enum: z.array(z.number()).min(1).optional(),
    minimum: z.number().optional(),
    maximum: z.number().optional(),
  }),
  z.strictObject({
    ...annotations,
    type: z.enum(["boolean", "null"]),
  }),
  z.strictObject({
    ...annotations,
    anyOf: z.array(z.unknown()).min(1),
  }),
]);

function ordered(minimum: number | undefined, maximum: number | undefined) {
  return minimum === undefined || maximum === undefined || minimum <= maximum;
}

function isSupportedNode(value: unknown, remainingDepth: number): boolean {
  const result = schemaNode.safeParse(value);
  if (!result.success) return false;

  const node = result.data;
  const supportsChild = (child: unknown) =>
    remainingDepth > 0 && isSupportedNode(child, remainingDepth - 1);

  if ("anyOf" in node) return node.anyOf.every(supportsChild);

  switch (node.type) {
    case "object": {
      const required = node.required ?? [];
      return (
        remainingDepth > 0 &&
        new Set(required).size === required.length &&
        required.every((key) => Object.hasOwn(node.properties, key)) &&
        Object.values(node.properties).every(supportsChild)
      );
    }
    case "array":
      return ordered(node.minItems, node.maxItems) && supportsChild(node.items);
    case "integer":
    case "number":
      return (
        ordered(node.minimum, node.maximum) &&
        (node.type === "number" ||
          (node.enum?.every(Number.isSafeInteger) ?? true))
      );
    default:
      return true;
  }
}

export function responseSchema(schema: z.ZodType) {
  const jsonSchema = z.toJSONSchema(schema, {
    io: "input",
    target: "draft-07",
    cycles: "throw",
    override: ({ jsonSchema }) => {
      // Gemini supports string and numeric enum values.
      const literal = jsonSchema.const;
      if (typeof literal === "string" || typeof literal === "number") {
        jsonSchema.enum = [literal];
        delete jsonSchema.const;
      }
    },
  });
  delete jsonSchema.$schema;
  if (
    jsonSchema.type !== "object" ||
    !isSupportedNode(jsonSchema, maxResponseDepth)
  ) {
    throw new Error("GOOGLE_CHAT_INVALID_SCHEMA");
  }
  return jsonSchema;
}
