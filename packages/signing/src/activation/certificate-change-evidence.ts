// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from "node:crypto";
import { types } from "node:util";
import { z } from "zod";
import {
  isCheckedSealQualificationReport,
  type CheckedSealQualificationReport,
} from "./qualification-report.ts";

const maxGeneration = 9_223_372_036_854_775_807n;
const maxUtcSeconds = 253_402_300_799n;
const maxTimeMs = 253_402_300_799_999n;
const maxAgeNs = 86_400_000_000_000n;

const sha256 = z.string().regex(/^[0-9a-f]{64}(?![\s\S])/u);
const uuid = z
  .string()
  .length(36)
  .regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u)
  .refine((value) => value !== "00000000-0000-0000-0000-000000000000");
const generation = z
  .string()
  .max(19)
  .regex(/^(?:0|[1-9][0-9]{0,18})(?![\s\S])/u)
  .refine((value) => BigInt(value) <= maxGeneration);
const version = generation.refine((value) => value !== "0");
const scope = z.strictObject({
  deploymentId: uuid,
  companyId: uuid,
  purpose: z.literal("document-seal"),
});
const certificateFields = {
  version,
  leafPinSha256: sha256,
  keyIdentitySha256: sha256,
};
const activeCertificate = z.strictObject({
  ...certificateFields,
  status: z.literal("active"),
});
const historicalCertificate = z.strictObject({
  ...certificateFields,
  status: z.enum(["active", "retired", "revoked"]),
});
export const certificateCheckpoint = z.strictObject({
  scope,
  generation,
  recordSha256: sha256,
  active: activeCertificate.nullable(),
  lastDeactivation: z
    .strictObject({
      generation: version,
      certificateVersion: version,
      cause: z.enum(["retirement", "revocation"]),
    })
    .nullable(),
  lastRevocation: z
    .strictObject({
      generation: version,
      certificate: z.strictObject(certificateFields),
    })
    .nullable(),
});
export const certificateChangeReceipt = z.strictObject({
  operationId: uuid,
  decisionSha256: sha256,
  transitionSha256: sha256,
  bindingSha256: sha256,
  requalificationSha256: sha256.nullable(),
  historical: historicalCertificate.nullable(),
  predecessor: certificateCheckpoint,
  successor: certificateCheckpoint,
});
const checkedReport = z.custom<CheckedSealQualificationReport>(
  isCheckedSealQualificationReport,
);
const candidateMaterial = z.strictObject({
  leafPinSha256: sha256,
  keyIdentitySha256: sha256,
  bundleSha256: sha256,
  certificateSetSha256: sha256,
  qualificationReportSha256: sha256,
  runtimeSha256: sha256,
  policySha256: sha256,
  sealProfile: z.literal("pdf-seal-v1"),
  windows: z
    .array(
      z.strictObject({
        notBeforeSeconds: z.bigint().min(-62_167_219_200n).max(maxUtcSeconds),
        notAfterSeconds: z.bigint().min(0n).max(maxUtcSeconds),
      }),
    )
    .min(1)
    .max(8),
});
const candidate = z.strictObject({
  approved: z.strictObject({
    scope,
    material: candidateMaterial,
    qualifiedAtMs: z.bigint().min(0n).max(maxTimeMs),
    report: checkedReport,
  }),
  staged: z.strictObject({
    scope,
    material: candidateMaterial,
    bundleVersion: uuid,
    secretVersion: uuid,
    measuredBundleSha256: sha256,
  }),
  revocation: z.strictObject({
    scope,
    certificateSetSha256: sha256,
    status: z.literal("clear"),
  }),
  policy: z.strictObject({
    runtimeSha256: sha256,
    policySha256: sha256,
    maxQualificationAgeNs: z.bigint().min(1n).max(maxAgeNs),
  }),
  registration: z.strictObject({
    deploymentId: uuid,
    keyIdentitySha256: sha256,
    primary: z.enum(["unassigned", "assigned", "unknown"]),
    independent: z.enum(["unassigned", "assigned", "unknown"]),
  }),
});
const clock = z.strictObject({ policy: z.unknown(), evidence: z.unknown() });

export const changeEvidence = z.strictObject({
  primary: certificateCheckpoint,
  checkpoint: certificateCheckpoint,
  journal: z.discriminatedUnion("phase", [
    z.strictObject({ phase: z.literal("idle") }),
    z.strictObject({
      phase: z.literal("pending"),
      bindingSha256: sha256,
      reservation: z
        .strictObject({
          deploymentId: uuid,
          keyIdentitySha256: sha256,
          bindingSha256: sha256,
        })
        .nullable(),
    }),
  ]),
  priorOperation: z.discriminatedUnion("state", [
    z.strictObject({ state: z.literal("absent") }),
    z.strictObject({
      state: z.literal("committed"),
      primaryReceipt: certificateChangeReceipt,
      independentReceiptSha256: sha256,
      checkpointSha256: sha256,
    }),
  ]),
  liveTransition: z
    .strictObject({ scope, attemptId: uuid, supervisorEpoch: uuid })
    .nullable(),
  incident: z
    .strictObject({
      scope,
      checkpointSha256: sha256,
      resolvedRevocationGeneration: version.nullable(),
      latchedDecisionSha256: sha256.nullable(),
    })
    .nullable(),
  target: z
    .strictObject({
      scope,
      certificate: historicalCertificate,
      independentTargetSha256: sha256,
    })
    .nullable(),
  candidate: candidate.nullable(),
  clock: clock.nullable(),
});

export const stagedRequalification = z.strictObject({
  bindingSha256: sha256,
  material: candidateMaterial,
  outcome: z.literal("qualified"),
  report: checkedReport,
  clocks: z.unknown(),
});

export type CertificateCheckpoint = z.infer<typeof certificateCheckpoint>;
export type CertificateChangeReceipt = z.infer<typeof certificateChangeReceipt>;
export type CertificateChangeEvidence = z.infer<typeof changeEvidence>;
export type StagedRequalification = z.infer<typeof stagedRequalification>;

function deny(): never {
  throw new TypeError();
}

/** Copy the bounded plain-data projection before reading any evidence fields. */
export function snapshotChangeEvidence(input: unknown): unknown {
  let remaining = 1024;

  function copy(value: unknown, depth: number): unknown {
    if (--remaining < 0 || depth > 12) {
      deny();
    }
    if (typeof value === "string" && value.length <= 64) {
      return value;
    }
    if (
      typeof value === "bigint" ||
      value === null ||
      isCheckedSealQualificationReport(value)
    ) {
      return value;
    }
    if (typeof value !== "object" || types.isProxy(value)) {
      deny();
    }
    if (Array.isArray(value)) {
      if (
        value.length > 8 ||
        Reflect.ownKeys(value).length !== value.length + 1
      ) {
        deny();
      }
      return Array.from({ length: value.length }, (_, index) =>
        read(value, String(index), depth),
      );
    }
    const keys = Reflect.ownKeys(value);
    const prototype: unknown = Object.getPrototypeOf(value);
    if (
      (prototype !== Object.prototype && prototype !== null) ||
      keys.length > 32
    ) {
      deny();
    }
    return Object.fromEntries(
      keys.map((key) => {
        if (typeof key !== "string" || key.length > 32) {
          deny();
        }
        return [key, read(value, key, depth)];
      }),
    );
  }

  function read(value: object, key: string, depth: number): unknown {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
      deny();
    }
    return copy(descriptor.value, depth + 1);
  }

  return copy(input, 0);
}

/** Commit to bounded, schema-validated evidence, with sorted keys and decimal integers. */
export function certificateChangeCommitment(domain: string, value: unknown) {
  const encoded = JSON.stringify(value, (_, member: unknown) => {
    if (typeof member === "bigint") {
      return member.toString();
    }
    if (
      member !== null &&
      typeof member === "object" &&
      !Array.isArray(member)
    ) {
      const record = member as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(record)
          .sort()
          .map((key) => [key, record[key]]),
      );
    }
    return member;
  });
  return createHash("sha256")
    .update(`opencharter:document-seal:${domain}:v1\0`, "ascii")
    .update(encoded, "ascii")
    .digest("hex");
}

/** Hash the exact canonical ASCII bytes of the owner approval. */
export function ownerDecisionDigest(canonicalText: string) {
  return createHash("sha256").update(canonicalText, "ascii").digest("hex");
}
