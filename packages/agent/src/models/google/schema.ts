import { z } from "zod";

const supportedKeywords = new Set([
  "type",
  "title",
  "description",
  "enum",
  "items",
  "minItems",
  "maxItems",
  "minimum",
  "maximum",
  "anyOf",
  "properties",
  "additionalProperties",
  "required",
]);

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
      if (
        Object.keys(jsonSchema).some((key) => !supportedKeywords.has(key)) ||
        Array.isArray(jsonSchema.items) ||
        (!jsonSchema.type && !jsonSchema.anyOf && !jsonSchema.enum) ||
        (jsonSchema.type === "object" &&
          jsonSchema.additionalProperties !== false) ||
        jsonSchema.enum?.some(
          (value) => typeof value !== "string" && typeof value !== "number",
        )
      ) {
        throw new Error("GOOGLE_CHAT_INVALID_SCHEMA");
      }
    },
  });
  if (jsonSchema.type !== "object") {
    throw new Error("GOOGLE_CHAT_INVALID_SCHEMA");
  }
  delete jsonSchema.$schema;
  return jsonSchema;
}
