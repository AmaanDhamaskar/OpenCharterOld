import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { types } from "node:util";
import { validateOcfObject, type OcfObjectType } from "../validation.ts";
import {
  inspectOcfJson,
  isOcfJsonObject,
  type OcfJson,
  type OcfJsonObject,
} from "./json-input.ts";
import {
  decodeOcfPackage,
  OCF_COLLECTION_TYPES,
  OCF_PACKAGE_LIMITS as limits,
  type OcfPackageFileInput,
  type OcfPackageResult,
} from "./package-input.ts";

type Collection = keyof typeof OCF_COLLECTION_TYPES;
type StandaloneObject = Exclude<
  OcfObjectType,
  "ISSUER" | `TX_${string}` | `CE_${string}`
>;

const standaloneCollections = {
  DOCUMENT: "documents_files",
  FINANCING: "financings_files",
  STAKEHOLDER: "stakeholders_files",
  STOCK_CLASS: "stock_classes_files",
  STOCK_LEGEND_TEMPLATE: "stock_legend_templates_files",
  STOCK_PLAN: "stock_plans_files",
  VALUATION: "valuations_files",
  VESTING_TERMS: "vesting_terms_files",
} as const satisfies Record<StandaloneObject, Collection>;

type ExportMetadata = Readonly<{
  as_of: string;
  generated_at: string;
  comments?: readonly string[];
}>;

const messages = {
  invalid_collection: "OCF export requires a dense list of objects.",
  invalid_metadata: "OCF export requires valid manifest metadata.",
  issuer_count: "OCF export requires exactly one issuer.",
  unsafe_input: "OCF export requires safe JSON values.",
  input_limit: "OCF export exceeds an input limit.",
  checksum_unavailable: "OCF export checksum generation is unavailable.",
} as const;

type Failure = { ok: false; code: keyof typeof messages; message: string };
type Result =
  | { ok: true; value: readonly OcfPackageFileInput[] }
  | Failure
  | Extract<OcfPackageResult, { ok: false }>;

function reject(code: Failure["code"]): Failure {
  return { ok: false, code, message: messages[code] };
}

function orderedJson(value: OcfJson): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(orderedJson).join(",")}]`;
  const members = Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${orderedJson(value[key])}`);
  return `{${members.join(",")}}`;
}

type Item = Readonly<{ value: OcfJsonObject; json: string }>;

function writeCollection(
  collection: Collection,
  items: Item[],
  files: OcfPackageFileInput[],
): { ok: true; value: OcfJsonObject[] } | Failure {
  const references: OcfJsonObject[] = [];
  const pending = items.length === 0 ? [] : [items];
  const fileType = OCF_COLLECTION_TYPES[collection];
  const basename = collection.replace(/_files$/, "").replaceAll("_", "-");
  while (pending.length > 0) {
    const group = pending.pop()!;
    const issue = inspectOcfJson({
      file_type: fileType,
      items: group.map(({ value }) => value),
    });
    if (issue === "unsafe_input") return reject(issue);
    const bytes = issue
      ? undefined
      : Buffer.from(
          `{"file_type":${JSON.stringify(fileType)},"items":[${group.map(({ json }) => json).join(",")}]}`,
        );
    if (!bytes || bytes.length > limits.fileBytes) {
      if (group.length === 1) return reject("input_limit");
      const midpoint = Math.floor(group.length / 2);
      pending.push(group.slice(midpoint), group.slice(0, midpoint));
      continue;
    }
    if (files.length >= limits.files - 1) return reject("input_limit");
    const name = `${basename}-${references.length + 1}.json`;
    let md5: string;
    try {
      md5 = createHash("md5").update(bytes).digest("hex");
    } catch {
      return reject("checksum_unavailable");
    }
    files.push({ name, bytes });
    references.push({ filepath: name, md5 });
  }
  return { ok: true, value: references };
}

/** Encode the objects of one already authorized company revision. */
export function encodeOcfPackage(
  objects: readonly unknown[],
  metadata: ExportMetadata,
): Result {
  if (types.isProxy(objects) || !Array.isArray(objects))
    return reject("invalid_collection");
  if (objects.length > limits.objects) return reject("input_limit");

  const metadataIssue = inspectOcfJson(metadata);
  if (metadataIssue) return reject(metadataIssue);
  const fields = metadata as unknown as OcfJson;
  if (
    !isOcfJsonObject(fields) ||
    typeof fields.as_of !== "string" ||
    typeof fields.generated_at !== "string" ||
    Object.keys(fields).some(
      (key) => key !== "as_of" && key !== "generated_at" && key !== "comments",
    )
  ) {
    return reject("invalid_metadata");
  }

  let issuer: OcfJsonObject | undefined;
  let objectBytes = 0;
  const grouped: Partial<Record<Collection, Item[]>> = {};
  for (let index = 0; index < objects.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(objects, index);
    if (!descriptor || !Object.hasOwn(descriptor, "value"))
      return reject("invalid_collection");
    const validated = validateOcfObject(descriptor.value);
    if (!validated.ok) return validated;
    const value = validated.value;
    const type = value.object_type;
    const json = orderedJson(value);
    // Compact object bytes are a lower bound on T12's PostgreSQL JSONB size.
    objectBytes += Buffer.byteLength(json);
    if (objectBytes > limits.batchJsonbBytes) return reject("input_limit");
    if (type === "ISSUER") {
      if (issuer) return reject("issuer_count");
      issuer = value;
      continue;
    }
    const collection = Object.hasOwn(standaloneCollections, type)
      ? standaloneCollections[type as StandaloneObject]
      : "transactions_files";
    (grouped[collection] ??= []).push({ value, json });
  }
  if (!issuer) return reject("issuer_count");

  const files: OcfPackageFileInput[] = [];
  const references: OcfJsonObject = {};
  for (const collection of Object.keys(OCF_COLLECTION_TYPES) as Collection[]) {
    const items = grouped[collection] ?? [];
    if (
      items.length === 0 &&
      (collection === "documents_files" || collection === "financings_files")
    ) {
      continue;
    }
    const written = writeCollection(collection, items, files);
    if (!written.ok) return written;
    references[collection] = written.value;
  }
  files.unshift({
    name: "ocf-manifest.json",
    bytes: Buffer.from(
      orderedJson({
        ...fields,
        ...references,
        file_type: "OCF_MANIFEST_FILE",
        ocf_version: "1.2.1",
        issuer,
      }),
    ),
  });
  const decoded = decodeOcfPackage(files);
  return decoded.ok ? { ok: true, value: files } : decoded;
}
