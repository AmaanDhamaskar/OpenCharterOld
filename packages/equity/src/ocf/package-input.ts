import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { types } from "node:util";
import {
  validateOcfFile,
  validateOcfObject,
  type OcfFile,
  type OcfFileType,
  type OcfObject,
} from "../validation.ts";
import { decodeOcfJsonBytes, OCF_JSON_MAX_BYTES } from "./json-bytes.ts";
import {
  isOcfJsonObject,
  type OcfJson,
  type OcfJsonObject,
} from "./json-input.ts";

export const OCF_COLLECTION_TYPES = Object.freeze({
  stock_plans_files: "OCF_STOCK_PLANS_FILE",
  stock_legend_templates_files: "OCF_STOCK_LEGEND_TEMPLATES_FILE",
  stock_classes_files: "OCF_STOCK_CLASSES_FILE",
  vesting_terms_files: "OCF_VESTING_TERMS_FILE",
  valuations_files: "OCF_VALUATIONS_FILE",
  transactions_files: "OCF_TRANSACTIONS_FILE",
  stakeholders_files: "OCF_STAKEHOLDERS_FILE",
  financings_files: "OCF_FINANCINGS_FILE",
  documents_files: "OCF_DOCUMENTS_FILE",
} as const satisfies Record<string, OcfFileType>);

type Collection = keyof typeof OCF_COLLECTION_TYPES;
type OptionalCollection = "financings_files" | "documents_files";
type DataFileType = (typeof OCF_COLLECTION_TYPES)[Collection];
type FileReference = OcfJsonObject & { filepath: string; md5: string };
type PackageObject = OcfObject & { id: string };

export type OcfPackageManifest = OcfFile &
  Record<Exclude<Collection, OptionalCollection>, FileReference[]> &
  Partial<Record<OptionalCollection, FileReference[]>> & {
    file_type: "OCF_MANIFEST_FILE";
    ocf_version: "1.2.1";
    issuer: PackageObject & { object_type: "ISSUER" };
    as_of: string;
    generated_at: string;
    comments?: string[];
  };

export type OcfPackageFileInput = Readonly<{ name: string; bytes: Uint8Array }>;

export type OcfPackage = Readonly<{
  manifestName: string;
  manifest: OcfPackageManifest;
  files: readonly Readonly<{
    name: string;
    value: OcfFile & { file_type: DataFileType; items: PackageObject[] };
  }>[];
  objects: readonly PackageObject[];
  importContext: Readonly<{
    ocf_version: "1.2.1";
    issuer_id: string;
    package_sha256: string;
    as_of: string;
    generated_at: string;
    comments?: string[];
  }>;
}>;

export const OCF_PACKAGE_LIMITS = Object.freeze({
  files: 64,
  nameLength: 128,
  fileBytes: OCF_JSON_MAX_BYTES,
  packageBytes: 16 * 1024 * 1024,
  objects: 4096,
  batchJsonbBytes: 8 * 1024 * 1024,
  contextJsonbBytes: 64 * 1024,
});

const messages = {
  invalid_collection:
    "OCF package must contain a dense list of named byte views.",
  invalid_name: "OCF package requires flat, portable file names.",
  duplicate_name: "OCF package contains ambiguous file names.",
  input_limit: "OCF package exceeds an input limit.",
  manifest_count: "OCF package requires exactly one manifest.",
  duplicate_reference: "OCF manifest refers to a file more than once.",
  missing_file: "OCF manifest refers to a missing file.",
  unexpected_file: "OCF package contains a file absent from the manifest.",
  checksum_mismatch: "OCF file does not match its manifest checksum.",
  checksum_unavailable: "OCF file checksum verification is unavailable.",
  duplicate_id: "OCF package contains a duplicate object ID.",
  issuer_mismatch: "OCF transaction issuer does not match the manifest issuer.",
} as const;

type PackageFailure = {
  ok: false;
  code: keyof typeof messages;
  message: string;
};
export type OcfPackageResult =
  | { ok: true; value: OcfPackage }
  | PackageFailure
  | Extract<ReturnType<typeof decodeOcfJsonBytes>, { ok: false }>
  | Extract<ReturnType<typeof validateOcfFile>, { ok: false }>;

function reject(code: PackageFailure["code"]): PackageFailure {
  return { ok: false, code, message: messages[code] };
}

function isPortableName(name: string): boolean {
  return (
    name.length <= OCF_PACKAGE_LIMITS.nameLength &&
    /^[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9][A-Za-z0-9_-]*)*$/.test(name) &&
    !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name)
  );
}

const typedArrayPrototype: object = Object.getPrototypeOf(Uint8Array.prototype);

function ownData(input: object, key: PropertyKey): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(input, key);
  if (descriptor && Object.hasOwn(descriptor, "value")) return descriptor.value;
}

function snapshotFiles(
  input: readonly OcfPackageFileInput[],
): { ok: true; files: Map<string, Uint8Array> } | PackageFailure {
  if (types.isProxy(input) || !Array.isArray(input))
    return reject("invalid_collection");
  if (input.length > OCF_PACKAGE_LIMITS.files) return reject("input_limit");

  const files = new Map<string, Uint8Array>();
  const names = new Set<string>();
  let totalBytes = 0;
  for (let index = 0; index < input.length; index++) {
    const entry = ownData(input, index);
    if (!entry || typeof entry !== "object" || types.isProxy(entry))
      return reject("invalid_collection");
    const name = ownData(entry, "name");
    const bytes = ownData(entry, "bytes");
    if (typeof name !== "string" || !types.isUint8Array(bytes))
      return reject("invalid_collection");
    if (!isPortableName(name)) return reject("invalid_name");

    const foldedName = name.toLowerCase();
    if (names.has(foldedName)) return reject("duplicate_name");
    names.add(foldedName);

    const buffer: unknown = Reflect.get(typedArrayPrototype, "buffer", bytes);
    if (types.isSharedArrayBuffer(buffer)) return reject("invalid_collection");
    const length = Reflect.get(
      typedArrayPrototype,
      "byteLength",
      bytes,
    ) as number;
    totalBytes += length;
    if (
      length > OCF_PACKAGE_LIMITS.fileBytes ||
      totalBytes > OCF_PACKAGE_LIMITS.packageBytes
    ) {
      return reject("input_limit");
    }

    const snapshot = new Uint8Array(length);
    try {
      // The native copy reads the view's exact range without calling its properties.
      snapshot.set(bytes);
    } catch {
      return reject("invalid_collection");
    }
    files.set(name, snapshot);
  }
  return { ok: true, files };
}

function checkChecksum(
  bytes: Uint8Array,
  expected: string,
): PackageFailure | undefined {
  let digest: string;
  try {
    digest = createHash("md5").update(bytes).digest("hex");
  } catch {
    return reject("checksum_unavailable");
  }
  if (digest !== expected.toLowerCase()) return reject("checksum_mismatch");
}

function packageDigest(files: Map<string, Uint8Array>): string {
  const hash = createHash("sha256").update(
    "opencharter.ocf.package.v1\0",
    "ascii",
  );
  // Lexical order and length framing make the digest independent of input order.
  const length = Buffer.alloc(4);
  for (const name of [...files.keys()].sort()) {
    const bytes = files.get(name)!;
    hash.update(name, "ascii").update("\0", "ascii");
    length.writeUInt32BE(bytes.byteLength);
    hash.update(length).update(bytes);
  }
  return hash.digest("hex");
}

function freezeJson(value: OcfJson): void {
  if (value === null || typeof value !== "object") return;
  for (const child of Object.values(value)) freezeJson(child);
  Object.freeze(value);
}

// JSONB's text output adds one space after every member colon and entry comma.
// Key ordering does not affect size. T54 and T05 already restricted numeric values
// to safe integers, so both renderers use the same decimal spelling and escaping.
function jsonbTextBytes(value: OcfJson): number {
  if (value === null || typeof value !== "object")
    return Buffer.byteLength(JSON.stringify(value));
  if (Array.isArray(value))
    return value.reduce<number>(
      (size, item) => size + jsonbTextBytes(item),
      2 + 2 * Math.max(0, value.length - 1),
    );
  const entries = Object.entries(value);
  return entries.reduce(
    (size, [key, item]) =>
      size + jsonbTextBytes(key) + 2 + jsonbTextBytes(item),
    2 + 2 * Math.max(0, entries.length - 1),
  );
}

/** Validate and decode a complete OCF v1.2.1 file set without resolving external data. */
export function decodeOcfPackage(
  input: readonly OcfPackageFileInput[],
): OcfPackageResult {
  const snapshot = snapshotFiles(input);
  if (!snapshot.ok) return snapshot;
  const decoded = new Map<string, OcfJson>();
  let manifestName: string | undefined;
  for (const [name, bytes] of snapshot.files) {
    const result = decodeOcfJsonBytes(bytes);
    if (!result.ok) return result;
    if (
      isOcfJsonObject(result.value) &&
      result.value.file_type === "OCF_MANIFEST_FILE"
    ) {
      if (manifestName !== undefined) return reject("manifest_count");
      manifestName = name;
    }
    decoded.set(name, result.value);
  }
  if (manifestName === undefined) return reject("manifest_count");

  const manifestResult = validateOcfFile(
    "OCF_MANIFEST_FILE",
    decoded.get(manifestName),
  );
  if (!manifestResult.ok) return manifestResult;
  const manifest = manifestResult.value as OcfPackageManifest;
  const issuerResult = validateOcfObject(manifest.issuer);
  if (!issuerResult.ok) return issuerResult;

  const objects: PackageObject[] = [manifest.issuer];
  const objectIds = new Set([manifest.issuer.id]);
  const seenFiles = new Set([manifestName]);
  const files: OcfPackage["files"][number][] = [];
  for (const collection of Object.keys(OCF_COLLECTION_TYPES) as Collection[]) {
    for (const { filepath, md5 } of manifest[collection] ?? []) {
      if (!isPortableName(filepath)) return reject("invalid_name");
      if (seenFiles.has(filepath)) return reject("duplicate_reference");
      const bytes = snapshot.files.get(filepath);
      if (!bytes) return reject("missing_file");
      seenFiles.add(filepath);

      const checksumError = checkChecksum(bytes, md5);
      if (checksumError) return checksumError;
      const result = validateOcfFile(
        OCF_COLLECTION_TYPES[collection],
        decoded.get(filepath),
      );
      if (!result.ok) return result;

      const value = result.value as OcfPackage["files"][number]["value"];
      if (objects.length + value.items.length > OCF_PACKAGE_LIMITS.objects)
        return reject("input_limit");
      for (const object of value.items) {
        const validated = validateOcfObject(object);
        if (!validated.ok) return validated;
        if (
          object.object_type === "TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT" &&
          object.issuer_id !== manifest.issuer.id
        ) {
          return reject("issuer_mismatch");
        }
        if (objectIds.has(object.id)) return reject("duplicate_id");
        objectIds.add(object.id);
        objects.push(object);
      }
      freezeJson(value);
      files.push(Object.freeze({ name: filepath, value }));
    }
  }
  if (seenFiles.size !== snapshot.files.size) return reject("unexpected_file");
  if (jsonbTextBytes(objects) > OCF_PACKAGE_LIMITS.batchJsonbBytes)
    return reject("input_limit");

  const importContext = {
    ocf_version: manifest.ocf_version,
    issuer_id: manifest.issuer.id,
    package_sha256: packageDigest(snapshot.files),
    as_of: manifest.as_of,
    generated_at: manifest.generated_at,
    ...(manifest.comments === undefined ? {} : { comments: manifest.comments }),
  };
  if (jsonbTextBytes(importContext) > OCF_PACKAGE_LIMITS.contextJsonbBytes)
    return reject("input_limit");

  freezeJson(manifest);
  return {
    ok: true,
    value: Object.freeze({
      manifestName,
      manifest,
      files: Object.freeze(files),
      objects: Object.freeze(objects),
      importContext: Object.freeze(importContext),
    }),
  };
}
