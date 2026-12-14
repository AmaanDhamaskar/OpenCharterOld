import { Buffer } from "node:buffer";
import { types } from "node:util";
import { z } from "zod";
import {
  inspectOcfJson,
  isOcfJsonObject,
  measureOcfJson,
  OCF_VALIDATION_LIMITS as jsonLimits,
  type OcfJson,
  type OcfJsonObject,
} from "./json-input.ts";
import {
  OCF_PACKAGE_LIMITS as packageLimits,
  type OcfPackageFileInput,
} from "./package-input.ts";
import { encodeOcfPackage } from "./package-output.ts";
import { jsonbText } from "./proposal-identity.ts";

type Source = "native" | "external";
type LedgerPosition = Readonly<{
  company_id: string;
  id: string;
  ledger_revision: string;
  position: number;
  source: Source;
}>;
type LedgerRow = LedgerPosition &
  Readonly<{
    ocf_id: string;
    object_type: string;
    payload: unknown;
  }>;
type LedgerSnapshot = Readonly<{
  companyId: string;
  revision: string;
  objects: readonly LedgerRow[];
}>;
type PostingProposal = Readonly<{
  companyId: string;
  expectedRevision: string;
  intent: "post_native" | "import_ocf";
  source: Source;
  objects: readonly unknown[];
  importContext: unknown;
}>;
type ExportDates = Readonly<{ as_of: string; generated_at: string }>;

const messages = {
  snapshot_mismatch: "The Equity proposal does not match the ledger snapshot.",
  invalid_posting:
    "The Equity posting has invalid objects, source or import context.",
  issuer_count:
    "The Equity ledger requires exactly one issuer in its initial revision.",
  unsafe_input: "The Equity ledger requires safe JSON values.",
  collection_limit: "The Equity ledger exceeds the OCF collection limits.",
  reader_limit: "The Equity ledger exceeds the ledger reader limits.",
  export_limit: "The Equity ledger exceeds the OCF export limits.",
  invalid_export:
    "The Equity ledger could not be exported as a valid OCF package.",
} as const;
type Code = keyof typeof messages;
type Result =
  | { ok: false; code: Code; message: string }
  | {
      ok: true;
      value: Readonly<{
        objects: readonly OcfJsonObject[];
        revision: string;
        readerBytes: number;
      }>;
    };

// T23 and T25 use the same row limit, page size and decoded byte budget.
const rowLimit = 5000;
const pageSize = 250;
const byteLimit = 16 * 1024 * 1024;
const futureRowId = "00000000-0000-0000-0000-000000000000";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const utcSecond = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u;
const placeholderDigest = "0".repeat(64);
const importSchema = z.strictObject({
  ocf_version: z.literal("1.2.1"),
  issuer_id: z.string(),
  package_sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  as_of: z.string(),
  generated_at: z.string(),
  comments: z.array(z.string()).optional(),
});

function fail(code: Code): Result {
  return { ok: false, code, message: messages[code] };
}

function isOrdinaryArray<T>(values: readonly T[]): boolean {
  return (
    !types.isProxy(values) &&
    Array.isArray(values) &&
    Object.getPrototypeOf(values) === Array.prototype
  );
}

/** Byte count of the T25 projection used by T23, for inspected payloads. */
export function equityLedgerRowBytes(
  row: LedgerPosition,
  payload: OcfJsonObject,
  budget: number,
): number | undefined {
  const projection = JSON.stringify({
    company_id: row.company_id,
    id: row.id,
    ledger_revision: row.ledger_revision,
    position: row.position,
    source: row.source,
    object_type: payload.object_type,
    ocf_id: payload.id,
    payload: null,
  });
  // The outer row is compact JSON. Its payload uses PostgreSQL JSONB spacing.
  const framing = Buffer.byteLength(projection) - "null".length;
  const encoded = jsonbText(payload, budget - framing);
  if (encoded !== undefined) return framing + Buffer.byteLength(encoded);
}

function fitsRetainedComments(
  files: readonly OcfPackageFileInput[],
  issuerId: string,
  dates: ExportDates,
): boolean {
  // T53 supplies the real comments at export. A whole-second UTC timestamp
  // takes no more context bytes than any valid timestamp in the original import.
  const context = jsonbText(
    {
      ocf_version: "1.2.1",
      issuer_id: issuerId,
      package_sha256: placeholderDigest,
      ...dates,
      comments: [],
    },
    packageLimits.contextJsonbBytes,
  );
  if (context === undefined) return true; // No retained comments could fit with this issuer ID.

  const slack = packageLimits.contextJsonbBytes - Buffer.byteLength(context);
  const addedBytes = Buffer.byteLength(',"comments":[]') + slack;
  // n empty strings add 4n - 2 bytes to the empty JSONB array for n >= 1.
  const addedNodes =
    1 + Math.min(jsonLimits.arrayLength, Math.floor((slack + 2) / 4));
  const manifest = files[0];
  const usage = measureOcfJson(
    JSON.parse(Buffer.from(manifest.bytes).toString("utf8")),
  );
  return (
    typeof usage !== "string" &&
    usage.nodes + addedNodes <= jsonLimits.nodes &&
    usage.textLength + "comments".length + slack <= jsonLimits.textLength &&
    manifest.bytes.byteLength + addedBytes <= packageLimits.fileBytes &&
    files.reduce((total, { bytes }) => total + bytes.byteLength, addedBytes) <=
      packageLimits.packageBytes
  );
}

/** Check one authorized T66 snapshot and one exact, previously bound proposal. */
export function checkEquityPostingCapacity(
  snapshot: LedgerSnapshot,
  proposal: PostingProposal,
  exportDates: ExportDates,
): Result {
  if (
    snapshot.companyId !== proposal.companyId ||
    !uuid.test(snapshot.companyId) ||
    snapshot.revision !== proposal.expectedRevision ||
    !isOrdinaryArray(snapshot.objects)
  ) {
    return fail("snapshot_mismatch");
  }
  if (
    !isOrdinaryArray(proposal.objects) ||
    proposal.objects.length === 0 ||
    (proposal.intent === "post_native"
      ? proposal.source !== "native" || proposal.importContext !== null
      : proposal.intent !== "import_ocf" ||
        proposal.source !== "external" ||
        snapshot.revision !== "0")
  ) {
    return fail("invalid_posting");
  }

  const rows = snapshot.objects.length + proposal.objects.length;
  if (rows > rowLimit) return fail("reader_limit");
  if (proposal.objects.length > packageLimits.objects)
    return fail("collection_limit");
  if (Reflect.ownKeys(proposal.objects).length !== proposal.objects.length + 1)
    return fail("unsafe_input");

  const objects: unknown[] = [];
  let revision = 0;
  let position = 0;
  let source: Source | undefined;
  for (let index = 0; index < snapshot.objects.length; index++) {
    const row = Object.getOwnPropertyDescriptor(snapshot.objects, index)
      ?.value as LedgerRow | undefined;
    if (
      !row ||
      types.isProxy(row) ||
      row.company_id !== snapshot.companyId ||
      !uuid.test(row.id) ||
      (row.source !== "native" && row.source !== "external")
    )
      return fail("snapshot_mismatch");
    if (row.ledger_revision === String(revision + 1)) {
      revision++;
      position = 0;
      source = row.source;
    }
    if (
      row.ledger_revision !== String(revision) ||
      row.position !== ++position ||
      row.source !== source ||
      (row.source === "external" && revision !== 1)
    ) {
      return fail("snapshot_mismatch");
    }
    objects.push(row.payload);
  }
  if (snapshot.revision !== String(revision)) return fail("snapshot_mismatch");
  const nextRevision = String(revision + 1);
  for (let index = 0; index < proposal.objects.length; index++) {
    const item = Object.getOwnPropertyDescriptor(proposal.objects, index);
    if (!item?.enumerable || !("value" in item)) return fail("unsafe_input");
    objects.push(item.value);
  }
  // The original T15 guard applies to the whole ordered input, not per posting.
  const issue = inspectOcfJson(objects);
  if (issue) return fail(issue === "input_limit" ? "collection_limit" : issue);

  const payloads: OcfJsonObject[] = [];
  let issuerId: string | undefined;
  let readerBytes = 2 * rows + 2 * Math.ceil(rows / pageSize);
  for (const [index, item] of (objects as OcfJson[]).entries()) {
    const stored = snapshot.objects[index];
    if (
      !isOcfJsonObject(item) ||
      typeof item.id !== "string" ||
      typeof item.object_type !== "string"
    ) {
      return fail("invalid_posting");
    }
    if (
      stored &&
      (stored.ocf_id !== item.id || stored.object_type !== item.object_type)
    ) {
      return fail("snapshot_mismatch");
    }
    const row = stored ?? {
      company_id: snapshot.companyId,
      id: futureRowId,
      ledger_revision: nextRevision,
      position: index - snapshot.objects.length + 1,
      source: proposal.source,
    };
    if (item.object_type === "ISSUER") {
      if (issuerId !== undefined || row.ledger_revision !== "1")
        return fail("issuer_count");
      issuerId = item.id;
    }
    const bytes = equityLedgerRowBytes(row, item, byteLimit - readerBytes);
    if (bytes === undefined) return fail("reader_limit");
    readerBytes += bytes;
    payloads.push(item);
  }
  if (issuerId === undefined) return fail("issuer_count");

  const followsImport = snapshot.objects[0]?.source === "external";
  const nativeDates = {
    as_of: exportDates.as_of,
    generated_at: exportDates.generated_at,
  };
  let metadata: ExportDates & { comments?: readonly string[] } = nativeDates;
  if (proposal.intent === "import_ocf") {
    const issue = inspectOcfJson(proposal.importContext);
    if (issue) return fail(issue === "input_limit" ? "export_limit" : issue);
    const context = importSchema.safeParse(proposal.importContext);
    if (!context.success || context.data.issuer_id !== issuerId)
      return fail("invalid_posting");
    const { as_of, generated_at, comments } = context.data;
    metadata = {
      as_of,
      generated_at,
      ...(comments === undefined ? {} : { comments }),
    };
  } else if (followsImport && !utcSecond.test(nativeDates.generated_at)) {
    return fail("invalid_export");
  }
  const exported = encodeOcfPackage(payloads, metadata);
  if (!exported.ok)
    return fail(
      exported.code === "input_limit" ? "export_limit" : "invalid_export",
    );
  if (
    followsImport &&
    !fitsRetainedComments(exported.value, issuerId, nativeDates)
  )
    return fail("export_limit");

  return {
    ok: true,
    value: {
      objects: Object.freeze(payloads),
      revision: nextRevision,
      readerBytes,
    },
  };
}
