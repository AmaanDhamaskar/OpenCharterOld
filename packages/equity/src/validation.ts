import { inspectOcfJson, isOcfJsonObject } from "./ocf/json-input.ts";
import type { OcfJson, OcfJsonObject } from "./ocf/json-input.ts";
import {
  fileSchemaPaths,
  objectSchemaPaths,
} from "./ocf/schema-entrypoints.ts";
import { getOcfSchema, OCF_SCHEMA_BASE } from "./ocf/schema-registry.ts";

export { OCF_VALIDATION_LIMITS } from "./ocf/json-input.ts";
export { validateVestingConditionTemplate } from "./vesting-conditions.ts";
export { validateVestingStatementTemplate } from "./vesting-statements.ts";
export type { OcfJson, OcfJsonObject } from "./ocf/json-input.ts";

export type OcfFileType = keyof typeof fileSchemaPaths;
export type OcfObjectType = keyof typeof objectSchemaPaths;
export type OcfObject = OcfJsonObject & { object_type: OcfObjectType };
export type OcfFile = OcfJsonObject & { file_type: OcfFileType };

export const OCF_FILE_TYPES: readonly OcfFileType[] = Object.freeze(
  Object.keys(fileSchemaPaths) as OcfFileType[],
);

const messages = {
  unsafe_input: "OCF input must contain safe JSON values.",
  input_limit: "OCF input exceeds validation limits.",
  unknown_object_type: "OCF object type is missing or unsupported.",
  unknown_file_type: "OCF file type is unsupported.",
  file_type_mismatch: "OCF file type differs from the expected file type.",
  invalid_schema: "OCF input does not match the required schema.",
} as const;

type OcfValidationError = {
  ok: false;
  code: keyof typeof messages;
  message: string;
};
export type OcfValidationResult<T> =
  { ok: true; value: T } | OcfValidationError;

function reject(code: OcfValidationError["code"]): OcfValidationError {
  return { ok: false, code, message: messages[code] };
}

function hasSchemaPath<T extends object>(
  paths: T,
  type: unknown,
): type is keyof T {
  return typeof type === "string" && Object.hasOwn(paths, type);
}

export function validateOcfObject(
  input: unknown,
): OcfValidationResult<OcfObject> {
  const issue = inspectOcfJson(input);
  if (issue) return reject(issue);
  const value = input as OcfJson;
  if (
    !isOcfJsonObject(value) ||
    !Object.hasOwn(value, "object_type") ||
    !hasSchemaPath(objectSchemaPaths, value.object_type)
  ) {
    return reject("unknown_object_type");
  }
  const validate = getOcfSchema(
    OCF_SCHEMA_BASE + objectSchemaPaths[value.object_type],
  );
  if (!validate(value)) return reject("invalid_schema");
  return { ok: true, value: value as OcfObject };
}

export function validateOcfFile(
  fileType: OcfFileType,
  input: unknown,
): OcfValidationResult<OcfFile> {
  if (!hasSchemaPath(fileSchemaPaths, fileType))
    return reject("unknown_file_type");
  const issue = inspectOcfJson(input);
  if (issue) return reject(issue);
  const value = input as OcfJson;
  if (
    !isOcfJsonObject(value) ||
    !Object.hasOwn(value, "file_type") ||
    value.file_type !== fileType
  ) {
    return reject("file_type_mismatch");
  }
  const validate = getOcfSchema(OCF_SCHEMA_BASE + fileSchemaPaths[fileType]);
  if (!validate(value)) return reject("invalid_schema");
  return { ok: true, value: value as OcfFile };
}
