// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { readLiveGrantRoster } from "../grant-roster-projections.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import {
  isRecord,
  readData,
  reviewAuthoritySchema,
  reviewUuidSchema,
  snapshot,
} from "../review-commitment-projections.ts";
import { certificateCheckpoint } from "./certificate-change-evidence.ts";
import {
  grantSealAuthorities,
  grantSealRosterObservation,
  readCheckedGrantSealManifest,
  sealDigest,
  sealReviewScope,
  sealTimeMs,
} from "./standard-seal-manifest.ts";

export const grantSealProfile = z.enum([
  "posted-equity-grant",
  "pending-equity-grant",
]);
export const grantSealApproval = z.strictObject({
  action: z.literal("approve-standard-seal"),
  operationId: reviewUuidSchema,
  evidenceId: reviewUuidSchema,
  sessionId: reviewUuidSchema,
  administrator: reviewAuthoritySchema,
  scope: sealReviewScope,
  attemptId: reviewUuidSchema,
  freezeOperationId: reviewUuidSchema,
  deploymentId: reviewUuidSchema,
  serviceId: reviewUuidSchema,
  serviceVersionId: reviewUuidSchema,
  manifestSha256: sealDigest,
  profile: grantSealProfile,
  originSha256: sealDigest,
  instrumentBindingSha256: sealDigest,
  partyBindingSha256: sealDigest,
  generation: certificateCheckpoint.shape.generation,
  certificateVersion: certificateCheckpoint.shape.active.unwrap().shape.version,
  leafPinSha256: sealDigest,
  slots: z.array(z.int().min(1).max(pdfProcessingLimits.documents)),
  nonce: sealDigest.refine((value) => /[1-9a-f]/u.test(value)),
  decidedAtMs: sealTimeMs,
  expiresAtMs: sealTimeMs,
});
const authority = z.strictObject({
  decision: grantSealApproval,
  liveAuthorities: grantSealAuthorities,
  liveSession: z.strictObject({
    sessionId: reviewUuidSchema,
    companyId: reviewUuidSchema,
    administrator: reviewAuthoritySchema,
    role: z.literal("admin"),
    issuedAtMs: sealTimeMs,
    expiresAtMs: sealTimeMs,
  }),
});

type GrantManifest = NonNullable<
  ReturnType<typeof readCheckedGrantSealManifest>
>;

/** Compare the authenticated dispatch records with the retained T283/T284 facts. */
export function checkGrantSealAuthority(
  manifest: GrantManifest,
  operation: Readonly<{ operationId: string; sealOperationId: string }>,
  evidence: unknown,
) {
  if (!isRecord(evidence)) return null;
  const { decision, liveAuthorities, liveSession } = authority.parse(
    snapshot(readData(evidence, "authority"), 0, {
      remainingVisits: 128,
      maxRecordLength: Object.keys(grantSealApproval.shape).length,
    }),
  );
  const { freeze, grant, certificate } = manifest;
  const { active } = certificate;
  if (
    !active ||
    decision.operationId !== operation.sealOperationId ||
    decision.operationId === freeze.sendOperationId ||
    decision.operationId === freeze.operationId ||
    decision.operationId === operation.operationId ||
    decision.nonce === freeze.nonce ||
    decision.attemptId !== freeze.attemptId ||
    decision.freezeOperationId !== freeze.operationId ||
    decision.deploymentId !== freeze.service.deploymentId ||
    decision.serviceId !== freeze.service.serviceId ||
    decision.serviceVersionId !== freeze.service.serviceVersionId ||
    JSON.stringify(decision.scope) !== JSON.stringify(freeze.scope) ||
    decision.manifestSha256 !== manifest.manifestSha256 ||
    decision.profile !== grant.profile ||
    decision.originSha256 !== grant.originSha256 ||
    decision.instrumentBindingSha256 !== grant.instrumentBindingSha256 ||
    decision.partyBindingSha256 !== grant.partyBindingSha256 ||
    decision.generation !== certificate.generation ||
    decision.certificateVersion !== active.version ||
    decision.leafPinSha256 !== active.leafPinSha256 ||
    JSON.stringify(decision.slots) !== JSON.stringify(manifest.slots) ||
    decision.decidedAtMs < freeze.issuedAtMs ||
    decision.decidedAtMs >= decision.expiresAtMs ||
    decision.expiresAtMs > freeze.expiresAtMs ||
    liveSession.companyId !== freeze.scope.companyId ||
    liveSession.sessionId !== decision.sessionId ||
    JSON.stringify(decision.administrator) !==
      JSON.stringify(liveSession.administrator) ||
    liveSession.issuedAtMs > decision.decidedAtMs ||
    decision.decidedAtMs >= liveSession.expiresAtMs ||
    JSON.stringify(liveAuthorities) !== JSON.stringify(grant.authorities)
  ) {
    return null;
  }
  const roster = grantSealRosterObservation(
    readLiveGrantRoster(readData(evidence, "roster")),
  );
  return roster.sha256 === grant.rosterSha256 &&
    roster.observedAtMs >= decision.decidedAtMs
    ? {
        approval: decision,
        notBeforeMs: Math.max(roster.notBeforeMs, grant.rosterCheckedAtMs),
        notAfterMs: Math.min(decision.expiresAtMs, liveSession.expiresAtMs),
        observedAtMs: roster.observedAtMs,
      }
    : null;
}
