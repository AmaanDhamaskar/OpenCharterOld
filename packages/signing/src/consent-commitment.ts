// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash, timingSafeEqual } from "node:crypto";
import { types } from "node:util";
import { z } from "zod";
import { fixedByteViewSchema } from "./byte-views.ts";

const directorCount = 2;
const maxSourceCount = 8;
const digestBytes = 32;
const domain = "opencharter.governance.consent-revision";
const encodingVersion = "1";

const idSchema = z
  .string()
  .length(36)
  .pipe(z.guid())
  .refine((id) => id === id.toLowerCase());
const utcVersion =
  /^(?!0000)(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(?:Z|\+00:00)$/u;
const appointmentVersionSchema = z
  .string()
  .min(20)
  .max(32)
  .regex(utcVersion)
  .pipe(z.iso.datetime({ offset: true }))
  .transform((value) =>
    value.replace(
      utcVersion,
      (_, seconds: string, fraction: string | undefined) =>
        seconds + "." + (fraction ?? "").padEnd(6, "0") + "Z",
    ),
  );

const directorSchema = z.strictObject({
  appointmentId: idSchema,
  appointmentUpdatedAt: appointmentVersionSchema,
  personId: idSchema,
});
const sourceIdentity = {
  documentId: idSchema,
  documentVersionId: idSchema,
};
const standardSourceSchema = z.strictObject({
  ...sourceIdentity,
  sourceMode: z.literal("standard"),
});
const sealedSourceSchema = z.strictObject({
  ...sourceIdentity,
  sourceMode: z.literal("sealed"),
  sealedUploadId: idSchema,
  sealedArtifactVersionId: idSchema,
  sealedContentBinding: z.string().length(2 * digestBytes),
});
const commitmentSchema = z.strictObject({
  companyId: idSchema,
  approvalId: idSchema,
  subjectId: idSchema,
  approvalRevisionId: idSchema,
  approvalRevisionNumber: z.int().min(1).max(2_147_483_647),
  sourceMode: z.enum(["standard", "sealed"]),
  sourceCount: z.int().min(1).max(maxSourceCount),
  requiredDirectors: z.array(directorSchema).length(directorCount),
  sources: z
    .array(
      z.discriminatedUnion("sourceMode", [
        standardSourceSchema,
        sealedSourceSchema,
      ]),
    )
    .min(1)
    .max(maxSourceCount),
});

type ConsentInput = z.infer<typeof commitmentSchema>;
type VerificationResult =
  | { success: true }
  | { success: false; code: "invalid_input" | "commitment_mismatch" };
type CommitmentResult =
  | { success: true; commitment: Uint8Array }
  | { success: false; code: "invalid_input" };

const commitmentKeys = Object.keys(commitmentSchema.shape);
const directorKeys = Object.keys(directorSchema.shape);
const standardSourceKeys = Object.keys(standardSourceSchema.shape);
const sealedSourceKeys = Object.keys(sealedSourceSchema.shape);

function ownData(record: object, key: string): unknown {
  const property = Object.getOwnPropertyDescriptor(record, key);
  return property?.enumerable && Object.hasOwn(property, "value")
    ? property.value
    : undefined;
}

function snapshotRecord(
  value: unknown,
  keys: readonly string[],
  structuredKeys: readonly string[] = [],
) {
  if (value === null || typeof value !== "object" || types.isProxy(value)) {
    return undefined;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    Array.isArray(value) ||
    Reflect.ownKeys(value).length !== keys.length
  ) {
    return undefined;
  }
  const snapshot: Record<string, unknown> = {};
  for (const key of keys) {
    const data = ownData(value, key);
    if (
      typeof data !== "string" &&
      typeof data !== "number" &&
      !structuredKeys.includes(key)
    ) {
      return undefined;
    }
    snapshot[key] = data;
  }
  return snapshot;
}

function snapshotArray(
  value: unknown,
  maxLength: number,
  snapshotItem: (item: unknown) => unknown,
) {
  if (
    types.isProxy(value) ||
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    value.length > maxLength ||
    Reflect.ownKeys(value).length !== value.length + 1
  ) {
    return undefined;
  }
  return Array.from({ length: value.length }, (_, index) =>
    snapshotItem(ownData(value, String(index))),
  );
}

function snapshotDigest(value: unknown): Buffer | undefined {
  try {
    const parsed = fixedByteViewSchema.safeParse(value);
    if (
      !parsed.success ||
      parsed.data.byteLength !== digestBytes ||
      types.isSharedArrayBuffer(parsed.data.buffer)
    ) {
      return undefined;
    }
    return Buffer.from(parsed.data);
  } catch {
    // The native byte-view check throws on detached or out-of-bounds views.
    return undefined;
  }
}

function snapshotSource(value: unknown) {
  const standard = snapshotRecord(value, standardSourceKeys);
  if (standard) {
    return standard;
  }
  const sealed = snapshotRecord(value, sealedSourceKeys, [
    "sealedContentBinding",
  ]);
  if (sealed?.sourceMode !== "sealed") {
    return undefined;
  }
  const binding = snapshotDigest(sealed.sealedContentBinding);
  return { ...sealed, sealedContentBinding: binding?.toString("hex") };
}

function hasDuplicates<T>(items: readonly T[], key: (item: T) => string) {
  return new Set(items.map(key)).size !== items.length;
}

function readInput(input: unknown): ConsentInput | undefined {
  const snapshot = snapshotRecord(input, commitmentKeys, [
    "requiredDirectors",
    "sources",
  ]);
  if (!snapshot) {
    return undefined;
  }
  const parsed = commitmentSchema.safeParse({
    ...snapshot,
    requiredDirectors: snapshotArray(
      snapshot.requiredDirectors,
      directorCount,
      (item) => snapshotRecord(item, directorKeys),
    ),
    sources: snapshotArray(snapshot.sources, maxSourceCount, snapshotSource),
  });
  if (!parsed.success) {
    return undefined;
  }

  const {
    approvalId,
    subjectId,
    approvalRevisionId,
    requiredDirectors,
    sources,
    sourceCount,
    sourceMode,
  } = parsed.data;
  if (
    new Set([approvalId, subjectId, approvalRevisionId]).size !== 3 ||
    hasDuplicates(requiredDirectors, ({ appointmentId }) => appointmentId) ||
    hasDuplicates(requiredDirectors, ({ personId }) => personId) ||
    sources.length !== sourceCount ||
    sources.some((source) => source.sourceMode !== sourceMode) ||
    hasDuplicates(sources, ({ documentId }) => documentId) ||
    hasDuplicates(sources, ({ documentVersionId }) => documentVersionId)
  ) {
    return undefined;
  }

  const sealedSources = sources.filter(
    (source) => source.sourceMode === "sealed",
  );
  if (
    sealedSources.some(
      (source) =>
        new Set([
          source.documentId,
          source.documentVersionId,
          source.sealedUploadId,
          source.sealedArtifactVersionId,
        ]).size !== 4,
    ) ||
    hasDuplicates(sealedSources, ({ sealedUploadId }) => sealedUploadId) ||
    hasDuplicates(sealedSources, (source) => source.sealedArtifactVersionId) ||
    hasDuplicates(sealedSources, (source) => source.sealedContentBinding)
  ) {
    return undefined;
  }
  return parsed.data;
}

function compareId(left: string, right: string): number {
  return left < right ? -1 : Number(left > right);
}

// The field order, ASCII alphabet and LF separators define the v1 encoding.
function hashCommitment(input: ConsentInput): Buffer {
  const { requiredDirectors: directors, sources } = input;
  directors.sort((a, b) => compareId(a.appointmentId, b.appointmentId));
  sources.sort((a, b) => compareId(a.documentId, b.documentId));
  const lines = [
    domain,
    encodingVersion,
    input.companyId,
    input.approvalId,
    input.subjectId,
    input.approvalRevisionId,
    String(input.approvalRevisionNumber),
    input.sourceMode,
    String(input.sourceCount),
  ];
  for (const director of directors) {
    lines.push(
      director.appointmentId,
      director.appointmentUpdatedAt,
      director.personId,
    );
  }
  for (const source of sources) {
    lines.push(source.documentId, source.documentVersionId);
    if (source.sourceMode === "sealed") {
      lines.push(
        source.sealedUploadId,
        source.sealedArtifactVersionId,
        source.sealedContentBinding,
      );
    }
  }
  const canonical = lines.join("\n") + "\n";
  return createHash("sha256").update(canonical, "ascii").digest();
}

/** Compute a private commitment for the exact independently resolved requirements. */
export function computeConsentCommitment(input: unknown): CommitmentResult {
  const data = readInput(input);
  if (!data) {
    return { success: false, code: "invalid_input" };
  }
  return { success: true, commitment: hashCommitment(data) };
}

/** Compare with the commitment from the exact locked pending T52 revision. */
export function verifyConsentCommitment(
  input: unknown,
  expected: unknown,
): VerificationResult {
  const trustedCommitment = snapshotDigest(expected);
  const data = readInput(input);
  if (!trustedCommitment || !data) {
    return { success: false, code: "invalid_input" };
  }
  if (!timingSafeEqual(hashCommitment(data), trustedCommitment)) {
    return { success: false, code: "commitment_mismatch" };
  }
  return { success: true };
}
