// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from "node:crypto";
import { types } from "node:util";
import { z } from "zod";
import { readLiveGrantRoster } from "../grant-roster-projections.ts";
import { createPayloadCipher } from "../payload-cipher.ts";
import {
  verifyGrantSigningAssemblyManifest,
  verifyStandardSigningManifest,
} from "../pdf/standard-signing-manifest.ts";
import {
  readLiveGrantSigningSet,
  readStagedGrantSigningSet,
  readStagedStandardSigningSet,
} from "../pdf/standard-signing-set.ts";
import {
  isRecord,
  readData,
  reviewAuthoritySchema,
  reviewScopeSchema,
  reviewUuidSchema,
  snapshot,
} from "../review-commitment-projections.ts";
import {
  grantReviewOriginTuple,
  parseGrantReviewOrigin,
} from "../review-grant-link.ts";
import { maxSigningMailboxBytes } from "../signing-mailbox.ts";
import { certificateCheckpoint } from "./certificate-change-evidence.ts";
import { isCheckedSealQualificationReport } from "./qualification-report.ts";

export const sealDigest = z.string().regex(/^[0-9a-f]{64}(?![\s\S])/u);
export const sealTimeMs = z.int().nonnegative().max(253_402_300_799_999);
export const sealReviewScope = reviewScopeSchema.extend({
  reviewCommitment: sealDigest,
  mode: z.literal("standard"),
  purpose: z.literal("signing"),
});
const freezeSchema = z.strictObject({
  scope: sealReviewScope,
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

function readManifestRecords(records: Records, runtime: object) {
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
  return {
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
  };
}

function read(
  lease: Lease,
  records: Records,
  runtime: object,
  storedCommitment: unknown,
) {
  const input = readManifestRecords(records, runtime);
  if (!input) return null;
  const result = verifyStandardSigningManifest(lease, input, storedCommitment);
  const { freeze, certificate, qualification } = input;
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

export const grantSealAuthorities = z.strictObject({
  reviewer: reviewAuthoritySchema,
  sender: reviewAuthoritySchema,
  sourceReviewer: reviewAuthoritySchema,
});

type GrantRecords = Parameters<typeof verifyGrantSigningAssemblyManifest>[1];
type RosterEvidence = ReturnType<GrantRecords["readCurrentRoster"]>;
type GrantLease = Parameters<
  Parameters<typeof readStagedGrantSigningSet>[3]
>[0];
type GrantLoad = (lease: GrantLease) => Promise<{
  records: GrantRecords;
  storedCommitment: unknown;
}>;
type FrozenGrantManifest = NonNullable<ReturnType<typeof readGrant>>;
declare const grantManifestBrand: unique symbol;
export type CheckedGrantSealManifest = {
  readonly [grantManifestBrand]: true;
};
const checkedGrants = new WeakMap<
  CheckedGrantSealManifest,
  FrozenGrantManifest
>();

const { envelopeSchema: grantContactEnvelope } = createPayloadCipher(
  "opencharter:grant-contact",
  1,
  maxSigningMailboxBytes,
);

/** Keep only a commitment to the exact roster validated by T276. */
export function grantSealRosterObservation(
  roster: ReturnType<typeof readLiveGrantRoster>,
) {
  const { asOf, parties, sources, postedRecipient } = roster;
  for (const { contact } of parties) {
    const { wrappedContact } = contact;
    if (!isRecord(wrappedContact)) throw new TypeError();
    // Check the T275 envelope before JSON can enumerate an opaque byte view.
    grantContactEnvelope.parse(wrappedContact);
  }
  const data = JSON.stringify(
    [
      "opencharter.signing.grant-seal-roster",
      1,
      parties
        .slice()
        .sort((a, b) =>
          a.requirement.assignmentId.localeCompare(b.requirement.assignmentId),
        ),
      sources.slice().sort((a, b) => a.kind.localeCompare(b.kind)),
      postedRecipient,
    ],
    (_, value: unknown) => {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return value;
      }
      const record = value as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(record)
          .sort()
          .map((key) => [key, record[key]]),
      );
    },
  );
  const observedAtMs = sealTimeMs.parse(Date.parse(asOf));
  // Roster timestamps preserve microseconds. Round up for the dispatch start.
  const notBeforeMs = observedAtMs + Number(asOf.slice(-4, -1) !== "000");
  return {
    sha256: createHash("sha256").update(data, "utf8").digest("hex"),
    observedAtMs,
    notBeforeMs,
  };
}

function readGrant(
  lease: GrantLease,
  records: GrantRecords,
  runtime: object,
  storedCommitment: unknown,
) {
  const live = readLiveGrantSigningSet(lease);
  const input = readManifestRecords(records, runtime);
  if (!live || !input) return null;

  const grants = grantSealAuthorities.parse(snapshot(input.grants));
  const readCurrentRoster = readData(records, "readCurrentRoster");
  const envelopeKey = readData(records, "envelopeKey");
  if (
    typeof readCurrentRoster !== "function" ||
    !(envelopeKey instanceof Uint8Array)
  ) {
    return null;
  }
  let checkedRoster: ReturnType<typeof grantSealRosterObservation> | undefined;
  const result = verifyGrantSigningAssemblyManifest(
    lease,
    {
      ...input,
      grants,
      selectedOrigin: readData(records, "selectedOrigin"),
      submissions: readData(records, "submissions"),
      envelopeKey,
      readCurrentRoster() {
        const current: unknown = readCurrentRoster();
        if (!isRecord(current)) throw new TypeError();
        const roster = readLiveGrantRoster(readData(current, "input"));
        checkedRoster = grantSealRosterObservation(roster);
        const keys = readData(current, "keys") as RosterEvidence["keys"];
        return { input: roster, keys };
      },
    },
    storedCommitment,
    input.nowMs,
    envelopeKey,
  );
  if (!result || !checkedRoster) return null;
  const { freeze, certificate, qualification } = input;
  const origin = parseGrantReviewOrigin(live.attempt.selectedOrigin);
  const originSha256 = createHash("sha256")
    .update(
      JSON.stringify([
        "opencharter.signing.grant-seal-origin",
        1,
        grantReviewOriginTuple(origin),
        origin.binding.sources.instrument.documentId,
        origin.binding.sources.instrument.documentVersionId,
        origin.binding.sources.corporateConsent.documentId,
        origin.binding.sources.corporateConsent.documentVersionId,
      ]),
      "utf8",
    )
    .digest("hex");
  return {
    freeze,
    certificate,
    qualification,
    slots: lease.slots.map(({ pixels }) => pixels.documentSlot),
    manifestSha256: result.manifestSha256,
    sendEvidenceId: result.sendEvidenceId,
    grant: {
      profile: origin.kind,
      instrument: origin.binding.sources.instrument,
      originSha256,
      instrumentBindingSha256: live.grantBinding,
      partyBindingSha256: live.partyBinding,
      rosterSha256: checkedRoster.sha256,
      rosterCheckedAtMs: checkedRoster.notBeforeMs,
      authorities: grants,
    },
  };
}

/** Verify the retained T284 commitment in the original, one-use T283 lease. */
export async function checkGrantSealManifest(
  staged: object,
  attempt: object,
  runtime: object,
  load: GrantLoad,
): Promise<CheckedGrantSealManifest | null> {
  try {
    let manifest: FrozenGrantManifest | null = null;
    const completed = await readStagedGrantSigningSet(
      staged,
      attempt,
      runtime,
      async (lease) => {
        const { records, storedCommitment } = await load(lease);
        manifest = readGrant(lease, records, runtime, storedCommitment);
      },
    );
    if (completed && manifest) {
      const handle = Object.freeze({}) as CheckedGrantSealManifest;
      checkedGrants.set(handle, manifest);
      return handle;
    }
  } catch {
    // Keep adapter and grant evidence diagnostics private.
  }
  return null;
}

export function readCheckedGrantSealManifest(handle: unknown) {
  const manifest = checkedGrants.get(handle as CheckedGrantSealManifest);
  if (!manifest) return null;
  const { qualification, ...facts } = manifest;
  return { ...structuredClone(facts), qualification };
}
