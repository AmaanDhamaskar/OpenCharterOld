import Ajv from "ajv";
import { isDate, isDateTime, isEmail } from "./schema-formats.ts";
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
