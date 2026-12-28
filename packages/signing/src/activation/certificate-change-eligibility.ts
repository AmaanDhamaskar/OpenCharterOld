// SPDX-License-Identifier: AGPL-3.0-or-later

import { matchesReceiptAncestry } from "./certificate-change-ancestry.ts";
import {
  certificateChangeCommitment,
  changeEvidence,
  ownerDecisionDigest,
  snapshotChangeEvidence,
  stagedRequalification,
  type CertificateChangeEvidence,
  type CertificateCheckpoint,
} from "./certificate-change-evidence.ts";
import {
  certificateTransition,
  checkpointHash,
  coherentCheckpoint,
  matchesReceipt,
  sameScope,
  selectionAllowed,
  targetAllowed,
  type Target,
} from "./certificate-change-history.ts";
import {
  checkControlClock,
  checkIssuerClockSequence,
  checkIssuerClocks,
} from "./clock-bounds.ts";
import type { OwnerDecision } from "./owner-decision.ts";
import { isVerifiedOwnerDecision } from "./owner-verification.ts";

type Candidate = NonNullable<CertificateChangeEvidence["candidate"]>;
type CandidateDecision = Extract<OwnerDecision, { leafPinSha256: string }>;

function requireChange(condition: boolean): asserts condition {
  if (!condition) {
    throw new Error("Certificate change denied.");
  }
}

function freeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === "object") {
    for (const entry of Object.values(value)) {
      freeze(entry);
    }
    Object.freeze(value);
  }
  return value;
}

function checkCandidate(decision: CandidateDecision, evidence: Candidate) {
  const { approved, staged, policy, registration } = evidence;
  const { material } = approved;
  const materialSha256 = certificateChangeCommitment("material", material);
  requireChange(
    sameScope(approved.scope, decision) &&
      sameScope(staged.scope, decision) &&
      materialSha256 ===
        certificateChangeCommitment("material", staged.material) &&
      decision.bundleSha256 === material.bundleSha256 &&
      decision.leafPinSha256 === material.leafPinSha256 &&
      decision.certificateSetSha256 === material.certificateSetSha256 &&
      decision.qualificationReportSha256 ===
        material.qualificationReportSha256 &&
      decision.sealProfile === material.sealProfile &&
      material.runtimeSha256 === policy.runtimeSha256 &&
      material.policySha256 === policy.policySha256 &&
      BigInt(decision.candidateExpiresAtMs) ===
        material.windows[0].notAfterSeconds * 1000n &&
      approved.qualifiedAtMs <= BigInt(decision.decidedAtMs) &&
      material.windows.every(
        ({ notBeforeSeconds, notAfterSeconds }) =>
          notBeforeSeconds * 1000n <= approved.qualifiedAtMs &&
          approved.qualifiedAtMs < notAfterSeconds * 1000n,
      ) &&
      registration.deploymentId === decision.deploymentId &&
      registration.keyIdentitySha256 === material.keyIdentitySha256 &&
      registration.primary === "unassigned" &&
      registration.independent === "unassigned",
  );
  return {
    materialSha256,
    keyIdentitySha256: material.keyIdentitySha256,
    bundleVersion: staged.bundleVersion,
    secretVersion: staged.secretVersion,
  };
}

function checkTarget(
  decision: Extract<OwnerDecision, { targetVersion: string }>,
  predecessor: CertificateCheckpoint,
  predecessorSha256: string,
  evidence: CertificateChangeEvidence["target"],
): Target {
  requireChange(evidence !== null && sameScope(evidence.scope, decision));
  const { certificate } = evidence;
  const targetSha256 = certificateChangeCommitment("historical-target", {
    scope: evidence.scope,
    predecessorSha256,
    certificate,
  });
  requireChange(
    evidence.independentTargetSha256 === targetSha256 &&
      targetAllowed(decision, predecessor, certificate),
  );
  return certificate;
}

function prepare(record: unknown, input: unknown, receiptAncestry: unknown) {
  requireChange(isVerifiedOwnerDecision(record));
  const { decision, canonicalText } = record;
  const decisionSha256 = ownerDecisionDigest(canonicalText);
  const evidence = changeEvidence.parse(snapshotChangeEvidence(input));
  const {
    primary: predecessor,
    checkpoint,
    journal,
    priorOperation,
    liveTransition,
    incident,
    clock,
  } = evidence;
  const predecessorSha256 = checkpointHash(predecessor);
  requireChange(
    sameScope(predecessor.scope, decision) &&
      coherentCheckpoint(predecessor) &&
      predecessorSha256 === checkpointHash(checkpoint),
  );

  if (priorOperation.state === "committed") {
    const { primaryReceipt } = priorOperation;
    requireChange(
      journal.phase === "idle" &&
        priorOperation.checkpointSha256 === predecessorSha256 &&
        certificateChangeCommitment("receipt", primaryReceipt) ===
          priorOperation.independentReceiptSha256 &&
        matchesReceipt(decision, decisionSha256, primaryReceipt) &&
        matchesReceiptAncestry(
          receiptAncestry,
          primaryReceipt.successor,
          predecessor,
        ),
    );
    return freeze({ kind: "receipt" as const, receipt: primaryReceipt });
  }

  requireChange(
    receiptAncestry === undefined &&
      journal.phase === "pending" &&
      predecessor.generation === decision.expectedGeneration &&
      liveTransition !== null &&
      sameScope(liveTransition.scope, decision) &&
      incident !== null &&
      sameScope(incident.scope, decision) &&
      incident.checkpointSha256 === predecessorSha256 &&
      incident.resolvedRevocationGeneration ===
        (predecessor.lastRevocation?.generation ?? null) &&
      (incident.latchedDecisionSha256 === null ||
        (decision.operation === "revoke" &&
          incident.latchedDecisionSha256 === decisionSha256)) &&
      clock !== null,
  );

  const window = {
    notBeforeMs: decision.notBeforeMs,
    notAfterMs: decision.notAfterMs,
  };
  let target: Target | null = null;
  let candidateBinding: ReturnType<typeof checkCandidate> | null = null;
  if ("leafPinSha256" in decision) {
    requireChange(evidence.candidate !== null && evidence.target === null);
    requireChange(
      selectionAllowed(
        decision,
        predecessor,
        evidence.candidate.approved.material,
      ),
    );
    candidateBinding = checkCandidate(decision, evidence.candidate);
  } else {
    requireChange(evidence.candidate === null);
    target = checkTarget(
      decision,
      predecessor,
      predecessorSha256,
      evidence.target,
    );
  }

  const bindingSha256 = certificateChangeCommitment("transition-binding", {
    ...liveTransition,
    operationId: decision.operationId,
    decisionSha256,
    predecessorSha256,
    nextGeneration: decision.nextGeneration,
    candidate: candidateBinding,
  });
  requireChange(journal.bindingSha256 === bindingSha256);
  if (candidateBinding !== null && evidence.candidate !== null) {
    requireChange(
      journal.reservation?.deploymentId === decision.deploymentId &&
        journal.reservation.keyIdentitySha256 ===
          candidateBinding.keyIdentitySha256 &&
        journal.reservation.bindingSha256 === bindingSha256,
    );
    checkIssuerClocks(
      clock.policy,
      clock.evidence,
      window,
      evidence.candidate.approved.material.windows,
    );
  } else {
    requireChange(journal.reservation === null);
    checkControlClock(clock.policy, clock.evidence, window);
  }

  return {
    kind: "prepared" as const,
    bindingSha256,
    predecessor,
    decision,
    decisionSha256,
    target,
    candidate: evidence.candidate,
    window,
    clock,
  };
}

/** An internal comparison result. The issuer requires separate live authority. */
export function preflightCertificateChange(
  record: unknown,
  evidence: unknown,
  receiptAncestry?: unknown,
) {
  try {
    const prepared = prepare(record, evidence, receiptAncestry);
    return prepared.kind === "receipt"
      ? prepared
      : freeze({
          kind: "preflight" as const,
          bindingSha256: prepared.bindingSha256,
        });
  } catch {
    return null;
  }
}

function checkRequalification(
  prepared: Extract<ReturnType<typeof prepare>, { kind: "prepared" }>,
  input: unknown,
) {
  if (prepared.candidate === null) {
    requireChange(input === undefined);
    return null;
  }

  const { candidate, window, clock } = prepared;
  const result = stagedRequalification.parse(snapshotChangeEvidence(input));
  requireChange(
    result.bindingSha256 === prepared.bindingSha256 &&
      certificateChangeCommitment("material", result.material) ===
        certificateChangeCommitment("material", candidate.approved.material),
  );
  const { earlier: qualified, later: current } = checkIssuerClockSequence(
    clock.policy,
    result.clocks,
    clock.evidence,
    window,
    result.material.windows,
  );
  for (const actual of [qualified.service, qualified.issuer]) {
    for (const fresh of [current.service, current.issuer]) {
      requireChange(
        actual.latestUtcNs <= fresh.earliestUtcNs &&
          fresh.latestUtcNs - actual.earliestUtcNs <
            candidate.policy.maxQualificationAgeNs,
      );
    }
  }
  return certificateChangeCommitment("staged-qualification", result);
}

function propose(
  prepared: Extract<ReturnType<typeof prepare>, { kind: "prepared" }>,
  requalificationSha256: string | null,
) {
  const { decision, predecessor, target, candidate } = prepared;
  const generation = decision.nextGeneration;
  const selected = candidate
    ? {
        version: generation,
        leafPinSha256: candidate.approved.material.leafPinSha256,
        keyIdentitySha256: candidate.approved.material.keyIdentitySha256,
        status: "active" as const,
      }
    : null;
  const transition = certificateTransition(
    decision,
    prepared.decisionSha256,
    predecessor,
    target,
    selected,
    prepared.bindingSha256,
    requalificationSha256,
  );
  requireChange(coherentCheckpoint(transition.successor));
  return freeze({ kind: "proposal" as const, ...transition });
}

/** Recompute preflight from fresh evidence and propose an inert locked change. */
export function proposeCertificateChange(
  record: unknown,
  evidence: unknown,
  stagedResult?: unknown,
  receiptAncestry?: unknown,
) {
  try {
    const prepared = prepare(record, evidence, receiptAncestry);
    return prepared.kind === "receipt"
      ? prepared
      : propose(prepared, checkRequalification(prepared, stagedResult));
  } catch {
    return null;
  }
}
