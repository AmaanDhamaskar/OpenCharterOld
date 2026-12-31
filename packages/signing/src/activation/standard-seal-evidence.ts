// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { reviewUuidSchema } from "../review-commitment-projections.ts";
import { proposeCertificateChange } from "./certificate-change-eligibility.ts";
import {
  certificateChangeCommitment,
  certificateChangeReceipt,
  certificateCheckpoint,
  snapshotChangeEvidence,
} from "./certificate-change-evidence.ts";
import { checkpointHash, sameScope } from "./certificate-change-history.ts";
import { isVerifiedOwnerDecision } from "./owner-verification.ts";
import {
  sealDigest,
  type readCheckedStandardSealManifest,
} from "./standard-seal-manifest.ts";

export const certificateScope = certificateCheckpoint.shape.scope;
const version = certificateCheckpoint.shape.active.unwrap().shape.version;
const observedAtMs = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,14})(?![\s\S])/u)
  .refine((value) => Number(value) <= 253_402_300_799_999);
const keyIdentity = {
  scope: certificateScope,
  version,
  leafPinSha256: sealDigest,
  keyIdentitySha256: sealDigest,
};
const custodyVersions = {
  bundleVersion: reviewUuidSchema,
  secretVersion: reviewUuidSchema,
};
const binding = z.strictObject({
  ...keyIdentity,
  ...custodyVersions,
  operationId: reviewUuidSchema,
  recordSha256: sealDigest,
  transitionAttemptId: reviewUuidSchema,
  supervisorEpoch: reviewUuidSchema,
});
const primary = z.strictObject({
  checkpoint: certificateCheckpoint,
  receipt: certificateChangeReceipt,
  binding,
  observedAtMs,
});
const independent = z.strictObject({
  checkpoint: certificateCheckpoint,
  receiptSha256: sealDigest,
  binding,
  journal: z.literal("idle"),
  incident: z.literal("clear"),
  settlement: z.literal("reconciled"),
  custody: z.strictObject({
    ...keyIdentity,
    ...custodyVersions,
    measuredBundleSha256: sealDigest,
    certificateSetSha256: sealDigest,
  }),
  revocation: z.strictObject({
    scope: certificateScope,
    certificateSetSha256: sealDigest,
    status: z.literal("clear"),
  }),
  observedAtMs,
});

export type StandardSealManifest = NonNullable<
  ReturnType<typeof readCheckedStandardSealManifest>
>;

export type IndependentSealSelection = Readonly<{
  facts: unknown;
  ownerRecord: unknown;
  ancestry?: unknown;
}>;

export function checkSealSelection(
  manifest: StandardSealManifest,
  primaryInput: unknown,
  independentInput: IndependentSealSelection,
  policy: Readonly<{ runtimeSha256: string; policySha256: string }>,
) {
  const verified = independentInput.ownerRecord;
  if (
    !isVerifiedOwnerDecision(verified) ||
    !("leafPinSha256" in verified.decision)
  ) {
    return null;
  }
  const { decision } = verified;
  const locked = primary.parse(snapshotChangeEvidence(primaryInput));
  const reconciled = independent.parse(
    snapshotChangeEvidence(independentInput.facts),
  );
  const { certificate, qualification } = manifest;
  const { receipt } = locked;
  const selected = receipt.successor.active;
  const { scope, active } = certificate;
  const {
    ownerCandidate,
    keyIdentitySha256,
    runtimeSha256,
    policySha256,
    windows,
  } = qualification;
  const { bundleVersion, secretVersion, transitionAttemptId, supervisorEpoch } =
    reconciled.binding;
  const { candidateExpiresAtMs, ...candidateFacts } = ownerCandidate;
  if (
    !active ||
    checkpointHash(locked.checkpoint) !== checkpointHash(certificate) ||
    checkpointHash(reconciled.checkpoint) !== checkpointHash(certificate) ||
    !sameScope(scope, decision) ||
    !sameScope(scope, reconciled.revocation.scope) ||
    reconciled.revocation.certificateSetSha256 !==
      ownerCandidate.certificateSetSha256 ||
    active.version !== receipt.successor.generation ||
    !selected ||
    selected.keyIdentitySha256 !== keyIdentitySha256 ||
    selected.leafPinSha256 !== active.leafPinSha256 ||
    active.keyIdentitySha256 !== keyIdentitySha256 ||
    active.leafPinSha256 !== ownerCandidate.leafPinSha256 ||
    decision.leafPinSha256 !== ownerCandidate.leafPinSha256 ||
    decision.bundleSha256 !== ownerCandidate.bundleSha256 ||
    decision.certificateSetSha256 !== ownerCandidate.certificateSetSha256 ||
    decision.qualificationReportSha256 !==
      ownerCandidate.qualificationReportSha256 ||
    decision.sealProfile !== ownerCandidate.sealProfile ||
    decision.candidateExpiresAtMs !== candidateExpiresAtMs ||
    runtimeSha256 !== policy.runtimeSha256 ||
    policySha256 !== policy.policySha256
  ) {
    return null;
  }
  const identity = {
    scope,
    version: active.version,
    leafPinSha256: active.leafPinSha256,
    keyIdentitySha256,
  };
  const expected = {
    ...identity,
    bundleVersion,
    secretVersion,
    transitionAttemptId,
    supervisorEpoch,
    operationId: receipt.operationId,
    recordSha256: receipt.successor.recordSha256,
  };
  const bindingSha256 = certificateChangeCommitment(
    "permanent-key-binding",
    expected,
  );
  const materialSha256 = certificateChangeCommitment("material", {
    ...candidateFacts,
    keyIdentitySha256,
    runtimeSha256,
    policySha256,
    windows,
  });
  const expectedCustody = {
    ...identity,
    bundleVersion,
    secretVersion,
    measuredBundleSha256: ownerCandidate.bundleSha256,
    certificateSetSha256: ownerCandidate.certificateSetSha256,
  };
  const predecessorSha256 = checkpointHash(receipt.predecessor);
  const transitionSha256 = certificateChangeCommitment("transition-binding", {
    scope,
    attemptId: transitionAttemptId,
    supervisorEpoch,
    operationId: receipt.operationId,
    decisionSha256: receipt.decisionSha256,
    predecessorSha256,
    nextGeneration: active.version,
    candidate: {
      materialSha256,
      keyIdentitySha256,
      bundleVersion,
      secretVersion,
    },
  });
  if (
    bindingSha256 !==
      certificateChangeCommitment("permanent-key-binding", locked.binding) ||
    bindingSha256 !==
      certificateChangeCommitment(
        "permanent-key-binding",
        reconciled.binding,
      ) ||
    certificateChangeCommitment("custody", expectedCustody) !==
      certificateChangeCommitment("custody", reconciled.custody) ||
    receipt.bindingSha256 !== transitionSha256
  ) {
    return null;
  }
  const recorded = proposeCertificateChange(
    verified,
    {
      primary: locked.checkpoint,
      checkpoint: reconciled.checkpoint,
      journal: { phase: "idle" },
      priorOperation: {
        state: "committed",
        primaryReceipt: receipt,
        independentReceiptSha256: reconciled.receiptSha256,
        checkpointSha256: checkpointHash(reconciled.checkpoint),
      },
      liveTransition: null,
      incident: null,
      target: null,
      candidate: null,
      clock: null,
    },
    undefined,
    independentInput.ancestry,
  );
  return recorded?.kind === "receipt"
    ? ([Number(locked.observedAtMs), Number(reconciled.observedAtMs)] as const)
    : null;
}
