import { createHash, timingSafeEqual } from "node:crypto";
import { OCF_JSON_MAX_BYTES } from "./json-bytes.ts";
import {
  inspectOcfJson,
  isOcfJsonObject,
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
type IdentityResult =
  | { ok: true; value: ProposalIdentity }
  | { ok: false; code: FailureCode; message: string };

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const revisionPattern = /^(?:0|[1-9][0-9]{0,18})$/;
const digestPattern = /^[0-9a-f]{64}$/;
const timestampPattern =
  /^([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2})(?:\.([0-9]{1,6}))?(?:Z|([+-])([0-9]{2}):([0-9]{2}))$/;
const maxRevision = 9223372036854775806n;
const microsPerSecond = 1_000_000n;

function failure(code: FailureCode): IdentityResult {
  return { ok: false, code, message: diagnostics[code] };
}

function matches(pattern: RegExp, value: unknown): value is string {
  return typeof value === "string" && pattern.test(value);
}

// PostgreSQL 17 compares JSONB keys by UTF-8 byte length, then by byte value.
function jsonbText(value: OcfJson): string {
  if (Array.isArray(value)) return `[${value.map(jsonbText).join(", ")}]`;
  if (isOcfJsonObject(value)) {
    const entries = Object.entries(value).map(([key, item]) => ({
      key,
      item,
      bytes: Buffer.from(key),
    }));
    entries.sort(
      (a, b) => a.bytes.length - b.bytes.length || a.bytes.compare(b.bytes),
    );
    return `{${entries
      .map(({ key, item }) => `${JSON.stringify(key)}: ${jsonbText(item)}`)
      .join(", ")}}`;
  }
  return JSON.stringify(value);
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
  const issue = inspectOcfJson(input);
  if (issue) return failure(issue);
  if (input === null || typeof input !== "object" || Array.isArray(input))
    return failure("unsafe_input");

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
    !Array.isArray(objects) ||
    objects.length === 0 ||
    !objects.every(isOcfJsonObject) ||
    !Array.isArray(evidence) ||
    !evidence.every(isOcfJsonObject) ||
    (intent === "post_native"
      ? importContext !== null
      : importContext === undefined || !isOcfJsonObject(importContext))
  ) {
    return failure("unsafe_input");
  }

  if (objects.length > 4096 || evidence.length > 8192)
    return failure("input_limit");
  const membershipEpoch = epochText(membershipUpdatedAt);
  const proposalEpoch = epochText(proposedAt);
  if (!membershipEpoch || !proposalEpoch) return failure("unsafe_input");

  const objectText = jsonbText(objects);
  const evidenceText = jsonbText(evidence);
  const importText = jsonbText(importContext);
  if (
    Buffer.byteLength(objectText) > OCF_JSON_MAX_BYTES ||
    Buffer.byteLength(evidenceText) > 2 * 1024 * 1024 ||
    Buffer.byteLength(importText) > 64 * 1024
  ) {
    return failure("input_limit");
  }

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
