import { Ajv } from "ajv";
import type { OcfJson } from "./json-input.ts";
import { isEmail } from "./schema-email.ts";
import { isDate, isDateTime } from "./schema-formats.ts";
import { ocfSchemas } from "./schema-inventory.ts";

export const OCF_SCHEMA_BASE =
  "https://schema.opencaptablecoalition.com/v/1.2.1/";

const ajv = new Ajv({
  strict: true,
  // OCF puts required properties and object types on other allOf branches.
  strictRequired: false,
  strictTypes: false,
  ownProperties: true,
  allErrors: false,
  coerceTypes: false,
  useDefaults: false,
  removeAdditional: false,
  logger: false,
});

function uniqueItems(enabled: boolean, items: OcfJson[]): boolean {
  if (!enabled) return true;

  const keys = new Set<string>();
  for (const item of items) {
    const key = JSON.stringify(item, (_key, value: OcfJson) => {
      // JSON Schema compares object properties independently of their order.
      if (value === null || typeof value !== "object" || Array.isArray(value))
        return value;
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, value[key]]),
      );
    });
    if (keys.has(key)) return false;
    keys.add(key);
  }
  return true;
}

// AJV's optimized uniqueItems uses ordinary object properties as an index.
ajv.removeKeyword("uniqueItems");
ajv.addKeyword({
  keyword: "uniqueItems",
  type: "array",
  schemaType: "boolean",
  validate: uniqueItems,
  errors: false,
});

ajv.addFormat("date", isDate);
ajv.addFormat("date-time", isDateTime);
ajv.addFormat("email", isEmail);
ajv.addKeyword("x-ocf-version-dispatcher");
ajv.addKeyword("x-ocf-stability");
for (const schema of ocfSchemas) ajv.addSchema(schema);

export function getOcfSchema(id: string) {
  const validate = ajv.getSchema(id);
  if (!validate || "$async" in validate)
    throw new Error("Missing synchronous pinned OCF schema");
  return validate;
}
