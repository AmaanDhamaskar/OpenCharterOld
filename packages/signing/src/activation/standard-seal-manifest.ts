// SPDX-License-Identifier: AGPL-3.0-or-later

import { types } from "node:util";
import { z } from "zod";
import { verifyStandardSigningManifest } from "../pdf/standard-signing-manifest.ts";
import { readStagedStandardSigningSet } from "../pdf/standard-signing-set.ts";
import {
  readData,
  reviewScopeSchema,
  reviewUuidSchema,
  snapshot,
} from "../review-commitment-projections.ts";
import { certificateCheckpoint } from "./certificate-change-evidence.ts";
import { isCheckedSealQualificationReport } from "./qualification-report.ts";

export const sealDigest = z.string().regex(/^[0-9a-f]{64}(?![\s\S])/u);
export const sealTimeMs = z.int().nonnegative().max(253_402_300_799_999);
const freezeSchema = z.strictObject({
  scope: reviewScopeSchema.extend({
    reviewCommitment: sealDigest,
    mode: z.literal("standard"),
    purpose: z.literal("signing"),
  }),
  attemptId: reviewUuidSchema,
  operationId: reviewUuidSchema,
  sendOperationId: reviewUuidSchema,
  journalCount: z.int(),
  journalHead: sealDigest,
  finalizationPurpose: z.literal("standard-document-seal"),
  nonce: sealDigest,
  issuedAtMs: sealTimeMs,
  expiresAtMs: sealTimeMs,
  service: z.strictObject({
    deploymentId: reviewUuidSchema,
    serviceId: reviewUuidSchema,
    serviceVersionId: reviewUuidSchema,
  }),
});

type Records = Parameters<typeof verifyStandardSigningManifest>[1];
type Lease = Parameters<Parameters<typeof readStagedStandardSigningSet>[3]>[0];
type Load = (lease: Lease) => Promise<{
  records: Records;
  storedCommitment: unknown;
}>;
type FrozenManifest = NonNullable<ReturnType<typeof read>>;
declare const manifestBrand: unique symbol;
export type CheckedStandardSealManifest = { readonly [manifestBrand]: true };
const checked = new WeakMap<CheckedStandardSealManifest, FrozenManifest>();

function read(
  lease: Lease,
  records: Records,
  runtime: object,
  storedCommitment: unknown,
) {
  if (types.isProxy(records)) return null;
  const freeze = freezeSchema.parse(snapshot(readData(records, "freeze")));
  const certificate = certificateCheckpoint.parse(
    snapshot(readData(records, "certificate")),
  );
  const qualification = readData(records, "qualification");
  if (!certificate.active || !isCheckedSealQualificationReport(qualification)) {
    return null;
  }
  const nowMs = readData(records, "nowMs");
  if (readData(records, "runtime") !== runtime || typeof nowMs !== "function") {
    return null;
  }
  const result = verifyStandardSigningManifest(
    lease,
    {
      review: readData(records, "review"),
      storedReview: readData(records, "storedReview"),
      checkpoint: readData(records, "checkpoint"),
      journal: readData(records, "journal"),
      history: readData(records, "history"),
      decision: readData(records, "decision"),
      grants: readData(records, "grants"),
      freeze,
      candidates: readData(records, "candidates"),
      certificate,
      certificateQualification: readData(records, "certificateQualification"),
      qualification,
      runtime,
      nowMs: () => sealTimeMs.parse(nowMs()),
    },
    storedCommitment,
  );
  return result.success
    ? {
        freeze,
        certificate,
        qualification,
        slots: lease.slots.map(({ pixels }) => pixels.documentSlot),
        manifestSha256: result.manifestSha256,
      }
    : null;
}

/** Verify independently retained T251 inputs inside the original T223 consume. */
export async function checkStandardSealManifest(
  staged: object,
  attempt: object,
  runtime: object,
  load: Load,
): Promise<CheckedStandardSealManifest | null> {
  try {
    let manifest: FrozenManifest | null = null;
    const completed = await readStagedStandardSigningSet(
      staged,
      attempt,
      runtime,
      async (lease) => {
        const { records, storedCommitment } = await load(lease);
        manifest = read(lease, records, runtime, storedCommitment);
      },
    );
    if (completed && manifest) {
      const handle = Object.freeze({}) as CheckedStandardSealManifest;
      checked.set(handle, manifest);
      return handle;
    }
  } catch {
    // Do not disclose manifest, artifact or adapter diagnostics.
  }
  return null;
}

export function readCheckedStandardSealManifest(handle: unknown) {
  const manifest = checked.get(handle as CheckedStandardSealManifest);
  if (!manifest) return null;
  const { qualification, ...facts } = manifest;
  return { ...structuredClone(facts), qualification };
}
