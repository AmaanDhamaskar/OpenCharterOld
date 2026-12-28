// SPDX-License-Identifier: AGPL-3.0-or-later

import { isAscii } from "node:buffer";
import { types } from "node:util";
import { z } from "zod";
import { snapshotBytes } from "./bytes.ts";

const domain = "opencharter:document-seal:owner-decision";
const failure = "Invalid owner certificate decision.";
const maxDecisionBytes = 1280;
const maxGeneration = 9_223_372_036_854_775_807n;
const maxTimeMs = 253_402_300_799_999n;
const maxWindowMs = 86_400_000n;

const uuid = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u)
  .refine((value) => value !== "00000000-0000-0000-0000-000000000000");
const operationId = z
  .string()
  .length(36)
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
  );
const sha256 = z.string().length(64).regex(/^[0-9a-f]{64}$/u);
const natural = z.string().regex(/^(?:0|[1-9][0-9]{0,18})$/u);
const common = {
  domain: z.literal(domain),
  formatVersion: z.literal("1"),
  purpose: z.literal("document-seal"),
  deploymentId: uuid,
  companyId: uuid,
  ownerId: z.string().regex(/^[a-z_][a-z0-9_-]{0,31}$/u),
  ownerKeySha256: sha256,
  approvalProfile: z.enum(["ed25519-software-v1", "ed25519-hardware-v1"]),
  operationId,
  decidedAtMs: natural,
  notBeforeMs: natural,
  notAfterMs: natural,
  expectedGeneration: natural,
  nextGeneration: natural,
};
const candidate = {
  leafPinSha256: sha256,
  candidateExpiresAtMs: natural,
  sealProfile: z.literal("pdf-seal-v1"),
  bundleSha256: sha256,
  certificateSetSha256: sha256,
  qualificationReportSha256: sha256,
};
const target = {
  targetVersion: natural,
  targetLeafPinSha256: sha256,
};
const decisionSchema = z.discriminatedUnion("operation", [
  z.strictObject({
    ...common,
    ...candidate,
    operation: z.literal("setup"),
    reason: z.literal("initial-setup"),
  }),
  z.strictObject({
    ...common,
    ...candidate,
    operation: z.literal("reactivate"),
    reason: z.literal("resume-issuance"),
  }),
  z.strictObject({
    ...common,
    ...candidate,
    replacedVersion: natural,
    operation: z.literal("replace"),
    reason: z.enum(["planned-rotation", "expiry", "policy-change"]),
  }),
  z.strictObject({
    ...common,
    ...target,
    operation: z.literal("retire"),
    reason: z.enum(["service-closure", "expiry", "policy-change"]),
  }),
  z.strictObject({
    ...common,
    ...target,
    operation: z.literal("revoke"),
    reason: z.enum(["suspected-compromise", "policy-change"]),
  }),
]);

export type OwnerDecision = Readonly<z.infer<typeof decisionSchema>>;

type EncodedOwnerDecision = Readonly<{
  decision: OwnerDecision;
  canonicalText: string;
}>;

function snapshotRecord(input: unknown): Record<string, string> {
  if (input === null || typeof input !== "object" || types.isProxy(input)) {
    throw new TypeError();
  }
  const prototype: unknown = Object.getPrototypeOf(input);
  if (prototype !== null && prototype !== Object.prototype) {
    throw new TypeError();
  }
  const keys = Reflect.ownKeys(input);
  const maxFields =
    Object.keys(common).length + Object.keys(candidate).length + 3;
  if (keys.length > maxFields) {
    throw new RangeError();
  }
  const snapshot: Record<string, string> = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    const value: unknown = descriptor?.value;
    if (
      typeof key !== "string" ||
      key.length > 32 ||
      !descriptor?.enumerable ||
      typeof value !== "string" ||
      value.length > 64
    ) {
      throw new TypeError();
    }
    snapshot[key] = value;
  }
  return snapshot;
}

function validate(input: unknown): EncodedOwnerDecision {
  const snapshot = snapshotRecord(input);
  const decision = decisionSchema.parse(snapshot);
  const predecessor = BigInt(decision.expectedGeneration);
  const successor = BigInt(decision.nextGeneration);
  const decidedAt = BigInt(decision.decidedAtMs);
  const notBefore = BigInt(decision.notBeforeMs);
  const notAfter = BigInt(decision.notAfterMs);

  if (
    successor > maxGeneration ||
    successor !== predecessor + 1n ||
    (decision.operation === "setup") !== (predecessor === 0n) ||
    decidedAt < notBefore ||
    decidedAt >= notAfter ||
    notAfter > maxTimeMs ||
    notAfter - notBefore > maxWindowMs
  ) {
    throw new RangeError();
  }

  if ("candidateExpiresAtMs" in decision) {
    const expiry = BigInt(decision.candidateExpiresAtMs);
    if (expiry < notAfter || expiry > maxTimeMs || expiry % 1000n !== 0n) {
      throw new RangeError();
    }
  }
  if (decision.operation === "replace") {
    const replaced = BigInt(decision.replacedVersion);
    if (replaced === 0n || replaced > predecessor) {
      throw new RangeError();
    }
  }
  if ("targetVersion" in decision) {
    const targetVersion = BigInt(decision.targetVersion);
    if (targetVersion === 0n || targetVersion > predecessor) {
      throw new RangeError();
    }
  }

  const fields = Object.keys(decision).sort();
  if (fields.length !== Object.keys(snapshot).length) {
    throw new TypeError();
  }
  const canonicalText = JSON.stringify(
    Object.fromEntries(fields.map((field) => [field, snapshot[field]])),
  );
  if (canonicalText.length > maxDecisionBytes) {
    throw new RangeError();
  }
  return Object.freeze({ decision: Object.freeze(decision), canonicalText });
}

/** Snapshot local data for confirmation and later encoding as exact ASCII bytes. */
export function createOwnerDecision(input: unknown): EncodedOwnerDecision {
  try {
    return validate(input);
  } catch {
    throw new Error(failure);
  }
}

/** Snapshot a received byte view and accept only the one canonical encoding. */
export function readOwnerDecision(input: unknown): EncodedOwnerDecision {
  try {
    const bytes = snapshotBytes(input, maxDecisionBytes);
    if (!isAscii(bytes)) {
      throw new TypeError();
    }
    const received = bytes.toString("ascii");
    const record = validate(JSON.parse(received));
    if (record.canonicalText !== received) {
      throw new TypeError();
    }
    return record;
  } catch {
    throw new Error(failure);
  }
}
