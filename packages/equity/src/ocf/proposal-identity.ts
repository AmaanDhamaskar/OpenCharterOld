import { createHash, timingSafeEqual } from "node:crypto";
import { types } from "node:util";
import {
  inspectOcfJson,
  isOcfJsonObject,
  OCF_VALIDATION_LIMITS,
  type OcfJson,
  type OcfJsonObject,
} from "./json-input.ts";

export type ProposalIdentityInput = {
  companyId: string;
  requestId: string;
  submissionId: string;
  actorId: string;
  membershipId: string;
  membershipUpdatedAt: string;
  proposedAt: string;
  intent: "post_native" | "import_ocf";
  expectedRevision: string;
  objects: readonly OcfJsonObject[];
  evidence: readonly OcfJsonObject[];
  importContext: OcfJsonObject | null;
};

export type ProposalIdentity = {
  batchSha256: string;
  reviewSha256: string;
};

const diagnostics = {
  unsafe_input: "Equity proposal identity contains an unsupported value.",
  input_limit: "Equity proposal identity exceeds an input limit.",
  identity_mismatch: "Equity proposal identity did not match.",
} as const;

type FailureCode = keyof typeof diagnostics;
type IdentityFailure = { ok: false; code: FailureCode; message: string };
type IdentityResult = { ok: true; value: ProposalIdentity } | IdentityFailure;

// T47 bounds each stored JSONB section independently.
const maxObjects = 4096;
const maxEvidence = 8192;
const maxObjectBytes = 8 * 1024 * 1024;
const maxEvidenceBytes = 2 * 1024 * 1024;
const maxImportBytes = 64 * 1024;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const revisionPattern = /^(?:0|[1-9][0-9]{0,18})$/;
const digestPattern = /^[0-9a-f]{64}$/;
const timestampPattern =
  /^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2})(?:\.([0-9]{1,6}))?(?:Z|([+-])([0-9]{2}):([0-9]{2}))$/;
const maxRevision = 9223372036854775806n;
const microsPerSecond = 1_000_000n;

function failure(code: FailureCode): IdentityFailure {
  return { ok: false, code, message: diagnostics[code] };
}

function matches(pattern: RegExp, value: unknown): value is string {
  return typeof value === "string" && pattern.test(value);
}

/** Encode already inspected JSON as PostgreSQL JSONB text within a UTF-8 budget. */
export function jsonbText(
  value: OcfJson,
  byteBudget: number,
): string | undefined {
  const parts: string[] = [];
  let remaining = byteBudget;

  function write(fragment: string): boolean {
    remaining -= Buffer.byteLength(fragment, "utf8");
    if (remaining < 0) return false;
    parts.push(fragment);
    return true;
  }

  function visit(item: OcfJson): boolean {
    if (Array.isArray(item)) {
      return (
        write("[") &&
        item.every(
          (child, index) => (index === 0 || write(", ")) && visit(child),
        ) &&
        write("]")
      );
    }
    if (!isOcfJsonObject(item)) return write(JSON.stringify(item));

    // PostgreSQL 17 compares JSONB keys by UTF-8 byte length, then byte value.
    const entries = Object.entries(item).map(([key, child]) => ({
      key,
      child,
      bytes: Buffer.from(key),
    }));
    entries.sort(
      (a, b) => a.bytes.length - b.bytes.length || a.bytes.compare(b.bytes),
    );
    return (
      write("{") &&
      entries.every(
        ({ key, child }, index) =>
          (index === 0 || write(", ")) &&
          write(JSON.stringify(key)) &&
          write(": ") &&
          visit(child),
      ) &&
      write("}")
    );
  }

  if (visit(value)) return parts.join("");
}

function inspectEnvelope(
  input: ProposalIdentityInput,
): FailureCode | undefined {
  if (input === null || typeof input !== "object" || types.isProxy(input))
    return "unsafe_input";
  const prototype: unknown = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null)
    return "unsafe_input";

  const keys = Reflect.ownKeys(input);
  if (keys.length > OCF_VALIDATION_LIMITS.objectKeys) return "input_limit";
  const metadata: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (
      typeof key !== "string" ||
      !descriptor?.enumerable ||
      !("value" in descriptor)
    )
      return "unsafe_input";
    metadata[key] =
      key === "objects" || key === "evidence" || key === "importContext"
        ? null
        : descriptor.value;
  }
  return inspectOcfJson(metadata);
}

// An import can assemble objects from several files, each with its own OCF budget.
function serializeObjects(
  objects: readonly OcfJsonObject[],
): string | IdentityFailure {
  if (
    Object.getPrototypeOf(objects) !== Array.prototype ||
    Reflect.ownKeys(objects).length !== objects.length + 1
  )
    return failure("unsafe_input");

  const parts: string[] = [];
  // Reserve the UTF-8 bytes for the brackets and the PostgreSQL separators.
  let remaining = maxObjectBytes - 2 * objects.length;
  for (let index = 0; index < objects.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(objects, index);
    if (!descriptor?.enumerable || !("value" in descriptor))
      return failure("unsafe_input");
    const object: OcfJson = descriptor.value;
    const issue = inspectOcfJson(object);
    if (issue) return failure(issue);
    if (!isOcfJsonObject(object)) return failure("unsafe_input");

    const text = jsonbText(object, remaining);
    if (text === undefined) return failure("input_limit");
    parts.push(text);
    remaining -= Buffer.byteLength(text, "utf8");
  }
  return `[${parts.join(", ")}]`;
}

/** Apply the storage section limits before proposal metadata exists. */
export function serializeProposalContents(
  objects: readonly OcfJsonObject[],
  evidence: readonly OcfJsonObject[],
  importContext: OcfJsonObject | null,
) {
  if (types.isProxy(evidence) || !Array.isArray(evidence))
    return failure("unsafe_input");
  if (objects.length > maxObjects || evidence.length > maxEvidence)
    return failure("input_limit");

  const reviewIssue = inspectOcfJson(evidence) ?? inspectOcfJson(importContext);
  if (reviewIssue) return failure(reviewIssue);
  if (!evidence.every(isOcfJsonObject)) return failure("unsafe_input");
  const evidenceText = jsonbText(evidence, maxEvidenceBytes);
  const importText = jsonbText(importContext, maxImportBytes);
  if (evidenceText === undefined || importText === undefined)
    return failure("input_limit");
  const objectText = serializeObjects(objects);
  if (typeof objectText !== "string") return objectText;

  return { ok: true, objectText, evidenceText, importText } as const;
}

// Parse only the whole calendar second with Date. The fraction is never rounded.
function epochText(timestamp: unknown): string | undefined {
  if (typeof timestamp !== "string") return;
  const match = timestampPattern.exec(timestamp);
  if (!match) return;
  const [, calendar, fraction = "", sign, hours = "0", minutes = "0"] = match;
  if (calendar.startsWith("0000") || Number(hours) > 15 || Number(minutes) > 59)
    return;

  const wholeSecond = new Date(`${calendar}Z`);
  const milliseconds = wholeSecond.getTime();
  if (
    !Number.isFinite(milliseconds) ||
    wholeSecond.toISOString() !== `${calendar}.000Z`
  ) {
    return;
  }

  const offset = (Number(hours) * 60 + Number(minutes)) * 60;
  const seconds = BigInt(
    milliseconds / 1_000 + (sign === "-" ? offset : -offset),
  );
  const micros = seconds * microsPerSecond + BigInt(fraction.padEnd(6, "0"));
  const magnitude = micros < 0n ? -micros : micros;
  const fractionalDigits = String(magnitude % microsPerSecond).padStart(6, "0");
  return `${micros < 0n ? "-" : ""}${magnitude / microsPerSecond}.${fractionalDigits}`;
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Compute both PostgreSQL identities over a complete, previously validated proposal. */
export function computeProposalIdentity(
  input: ProposalIdentityInput,
): IdentityResult {
  const issue = inspectEnvelope(input);
  if (issue) return failure(issue);

  const {
    companyId,
    requestId,
    submissionId,
    actorId,
    membershipId,
    membershipUpdatedAt,
    proposedAt,
    intent,
    expectedRevision,
    objects,
    evidence,
    importContext,
  } = input;

  if (
    ![companyId, requestId, submissionId, actorId, membershipId].every((id) =>
      matches(uuidPattern, id),
    ) ||
    !matches(revisionPattern, expectedRevision) ||
    BigInt(expectedRevision) > maxRevision ||
    (intent !== "post_native" && intent !== "import_ocf") ||
    types.isProxy(objects) ||
    !Array.isArray(objects) ||
    objects.length === 0 ||
    types.isProxy(evidence) ||
    !Array.isArray(evidence) ||
    (intent === "post_native"
      ? importContext !== null
      : importContext === undefined ||
        types.isProxy(importContext) ||
        !isOcfJsonObject(importContext))
  ) {
    return failure("unsafe_input");
  }

  const membershipEpoch = epochText(membershipUpdatedAt);
  const proposalEpoch = epochText(proposedAt);
  if (!membershipEpoch || !proposalEpoch) return failure("unsafe_input");

  const contents = serializeProposalContents(objects, evidence, importContext);
  if (!contents.ok) return contents;
  const { objectText, evidenceText, importText } = contents;

  const batchPrefix = ["opencharter.equity.batch.v1", companyId, intent]
    .map((value) => JSON.stringify(value))
    .join(", ");
  const batchSha256 = sha256(
    `[${batchPrefix}, ${expectedRevision}, ${objectText}]`,
  );
  const reviewPrefix = [
    "opencharter.equity.review.v1",
    requestId,
    submissionId,
    actorId,
    membershipId,
  ]
    .map((value) => JSON.stringify(value))
    .join(", ");
  const reviewSha256 = sha256(
    `[${reviewPrefix}, ${membershipEpoch}, ${proposalEpoch}, "${batchSha256}", ${evidenceText}, ${importText}]`,
  );
  return { ok: true, value: { batchSha256, reviewSha256 } };
}

/** Verify both digests against the caller's independently trusted identities. */
export function verifyProposalIdentity(
  input: ProposalIdentityInput,
  expected: Readonly<ProposalIdentity>,
): IdentityResult {
  const issue = inspectOcfJson(expected);
  if (issue) return failure(issue);
  if (
    expected === null ||
    !matches(digestPattern, expected.batchSha256) ||
    !matches(digestPattern, expected.reviewSha256)
  ) {
    return failure("unsafe_input");
  }

  const computed = computeProposalIdentity(input);
  if (!computed.ok) return computed;
  const sameDigest = (actual: string, trusted: string) =>
    timingSafeEqual(Buffer.from(actual, "hex"), Buffer.from(trusted, "hex"));
  const batchMatches = sameDigest(
    computed.value.batchSha256,
    expected.batchSha256,
  );
  const reviewMatches = sameDigest(
    computed.value.reviewSha256,
    expected.reviewSha256,
  );
  return batchMatches && reviewMatches
    ? computed
    : failure("identity_mismatch");
}
