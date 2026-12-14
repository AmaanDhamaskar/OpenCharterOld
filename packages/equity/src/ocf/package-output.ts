import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { types } from "node:util";
import { validateOcfObject, type OcfObjectType } from "../validation.ts";
import {
  inspectOcfJson,
  isOcfJsonObject,
  measureOcfJson,
  OCF_VALIDATION_LIMITS as jsonLimits,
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

type Item = Readonly<{
  json: string;
  bytes: number;
  nodes: number;
  textLength: number;
}>;
type FileReference = { filepath: string; md5: string };
type References = Partial<Record<Collection, FileReference[]>>;

function writeCollection(
  collection: Collection,
  items: Item[],
  files: OcfPackageFileInput[],
): { ok: true; value: FileReference[] } | Failure {
  const references: FileReference[] = [];
  const fileType = OCF_COLLECTION_TYPES[collection];
  const prefix = `{"file_type":${JSON.stringify(fileType)},"items":[`;
  const suffix = "]}";
  const basename = collection.replace(/_files$/, "").replaceAll("_", "-");
  for (let start = 0; start < items.length;) {
    if (files.length >= limits.files - 1) return reject("input_limit");
    // The file contributes an object, the file type value and the items array.
    let nodes = 3;
    let textLength = "file_type".length + fileType.length + "items".length;
    let byteLength = prefix.length + suffix.length;
    let end = start;
    for (; end < items.length && end - start < jsonLimits.arrayLength; end++) {
      const item = items[end];
      const itemBytes = item.bytes + (end === start ? 0 : 1);
      if (
        nodes + item.nodes > jsonLimits.nodes ||
        textLength + item.textLength > jsonLimits.textLength ||
        byteLength + itemBytes > limits.fileBytes
      ) {
        break;
      }
      nodes += item.nodes;
      textLength += item.textLength;
      byteLength += itemBytes;
    }
    if (end === start) return reject("input_limit");
    const content = items
      .slice(start, end)
      .map(({ json }) => json)
      .join(",");
    const bytes = Buffer.from(`${prefix}${content}${suffix}`);
    const name = `${basename}-${references.length + 1}.json`;
    let md5: string;
    try {
      md5 = createHash("md5").update(bytes).digest("hex");
    } catch {
      return reject("checksum_unavailable");
    }
    files.push({ name, bytes });
    references.push({ filepath: name, md5 });
    start = end;
  }
  return { ok: true, value: references };
}

function useCompactNames(files: OcfPackageFileInput[], references: References) {
  let index = 0;
  for (const list of Object.values(references)) {
    for (const reference of list) {
      // Case-insensitive ASCII names use one character for the first 36 files.
      const name = index.toString(36);
      files[index] = { name, bytes: files[index].bytes };
      reference.filepath = name;
      index++;
    }
  }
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
    const bytes = Buffer.byteLength(json);
    // Compact object bytes are a lower bound on T12's PostgreSQL JSONB size.
    objectBytes += bytes;
    if (objectBytes > limits.batchJsonbBytes) return reject("input_limit");
    if (type === "ISSUER") {
      if (issuer) return reject("issuer_count");
      issuer = value;
      continue;
    }
    const collection = Object.hasOwn(standaloneCollections, type)
      ? standaloneCollections[type as StandaloneObject]
      : "transactions_files";
    const usage = measureOcfJson(value);
    if (typeof usage === "string") return reject(usage);
    // Each object sits inside the file object and its items array.
    if (usage.depth + 2 > jsonLimits.depth) return reject("input_limit");
    const { nodes, textLength } = usage;
    (grouped[collection] ??= []).push({ json, bytes, nodes, textLength });
  }
  if (!issuer) return reject("issuer_count");

  const files: OcfPackageFileInput[] = [];
  const references: References = {};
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
  const manifest = {
    ...fields,
    ...references,
    file_type: "OCF_MANIFEST_FILE",
    ocf_version: "1.2.1",
    issuer,
  };
  let bytes = Buffer.from(orderedJson(manifest));
  const dataBytes = files.reduce((total, file) => total + file.bytes.length, 0);
  if (
    files.length > 0 &&
    (bytes.length > limits.fileBytes ||
      dataBytes + bytes.length > limits.packageBytes ||
      inspectOcfJson(manifest) === "input_limit")
  ) {
    useCompactNames(files, references);
    bytes = Buffer.from(orderedJson(manifest));
  }
  files.unshift({ name: "ocf-manifest.json", bytes });
  const decoded = decodeOcfPackage(files);
  return decoded.ok ? { ok: true, value: files } : decoded;
}
