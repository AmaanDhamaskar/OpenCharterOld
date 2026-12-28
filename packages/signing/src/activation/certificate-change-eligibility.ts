// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from "node:crypto";
import {
  certificateChangeCommitment,
  changeEvidence,
  snapshotChangeEvidence,
  stagedRequalification,
  type CertificateChangeEvidence,
  type CertificateChangeReceipt,
  type CertificateCheckpoint,
} from "./certificate-change-evidence.ts";
import { checkControlClock, checkIssuerClocks } from "./clock-bounds.ts";
import type { OwnerDecision } from "./owner-decision.ts";
import { isVerifiedOwnerDecision } from "./owner-verification.ts";

type Candidate = NonNullable<CertificateChangeEvidence["candidate"]>;
type CandidateDecision = Extract<OwnerDecision, { leafPinSha256: string }>;
type Target = NonNullable<CertificateChangeEvidence["target"]>["certificate"];

function requireChange(condition: boolean): asserts condition {
  if (!condition) {
    throw new Error("Certificate change denied.");
  }
}

function sameScope(
  left: CertificateCheckpoint["scope"],
  right: CertificateCheckpoint["scope"],
) {
  return (
    left.deploymentId === right.deploymentId &&
    left.companyId === right.companyId &&
    left.purpose === right.purpose
  );
}

function coherentCheckpoint(state: CertificateCheckpoint) {
  const generation = BigInt(state.generation);
  const { active, lastDeactivation, lastRevocationGeneration } = state;
  const revocation = BigInt(lastRevocationGeneration ?? "0");
  if (generation === 0n) {
    return !active && !lastDeactivation && !lastRevocationGeneration;
  }
  if (
    revocation > generation ||
    (active && BigInt(active.version) > generation) ||
    (!active && !lastDeactivation)
  ) {
    return false;
  }
  if (!lastDeactivation) {
    return true;
  }
  const deactivation = BigInt(lastDeactivation.generation);
  return (
    BigInt(lastDeactivation.certificateVersion) < deactivation &&
    deactivation <= generation &&
    (!active || BigInt(active.version) > deactivation) &&
    (lastDeactivation.cause !== "revocation" || revocation >= deactivation)
  );
}

function checkpointHash(state: CertificateCheckpoint) {
  return certificateChangeCommitment("checkpoint", state);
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

function replay(
  decision: OwnerDecision,
  decisionSha256: string,
  tip: CertificateCheckpoint,
  receipt: CertificateChangeReceipt,
  independentReceiptSha256: string,
) {
  const { predecessor, successor } = receipt;
  requireChange(
    receipt.operationId === decision.operationId &&
      receipt.decisionSha256 === decisionSha256 &&
      receipt.transitionSha256 === successor.recordSha256 &&
      sameScope(predecessor.scope, decision) &&
      sameScope(successor.scope, decision) &&
      coherentCheckpoint(predecessor) &&
      coherentCheckpoint(successor) &&
      predecessor.generation === decision.expectedGeneration &&
      successor.generation === decision.nextGeneration &&
      BigInt(successor.generation) <= BigInt(tip.generation) &&
      (successor.generation !== tip.generation ||
        checkpointHash(successor) === checkpointHash(tip)) &&
      certificateChangeCommitment("receipt", receipt) ===
        independentReceiptSha256,
  );
  return freeze({ kind: "receipt" as const, receipt });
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
  const { active } = predecessor;
  requireChange(
    evidence.independentTargetSha256 ===
      certificateChangeCommitment("historical-target", {
        scope: evidence.scope,
        predecessorSha256,
        certificate,
      }) &&
      certificate.version === decision.targetVersion &&
      certificate.leafPinSha256 === decision.targetLeafPinSha256 &&
      certificate.status !== "revoked" &&
      (certificate.status === "active"
        ? active?.version === certificate.version &&
          active.leafPinSha256 === certificate.leafPinSha256 &&
          active.keyIdentitySha256 === certificate.keyIdentitySha256
        : active?.version !== certificate.version) &&
      (decision.operation === "revoke" || certificate.status === "active"),
  );
  return certificate;
}

function prepare(record: unknown, input: unknown) {
  requireChange(isVerifiedOwnerDecision(record));
  const { decision, canonicalText } = record;
  const decisionSha256 = createHash("sha256")
    .update(canonicalText, "ascii")
    .digest("hex");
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
    requireChange(journal.phase === "idle");
    return replay(
      decision,
      decisionSha256,
      predecessor,
      priorOperation.primaryReceipt,
      priorOperation.independentReceiptSha256,
    );
  }

  requireChange(
    journal.phase === "pending" &&
      predecessor.generation === decision.expectedGeneration &&
      liveTransition !== null &&
      sameScope(liveTransition.scope, decision) &&
      incident !== null &&
      sameScope(incident.scope, decision) &&
      incident.checkpointSha256 === predecessorSha256 &&
      incident.resolvedRevocationGeneration ===
        predecessor.lastRevocationGeneration &&
      (incident.latchedDecisionSha256 === null ||
        (decision.operation === "revoke" &&
          incident.latchedDecisionSha256 === decisionSha256)) &&
      clock !== null,
  );

  const window = {
    notBeforeMs: decision.notBeforeMs,
    notAfterMs: decision.notAfterMs,
  };
  const { active, lastDeactivation } = predecessor;
  let target: Target | null = null;
  let candidateBinding: ReturnType<typeof checkCandidate> | null = null;
  if ("leafPinSha256" in decision) {
    requireChange(evidence.candidate !== null && evidence.target === null);
    requireChange(
      decision.operation === "setup" ||
        (decision.operation === "replace"
          ? active?.version === decision.replacedVersion
          : active === null && lastDeactivation !== null),
    );
    candidateBinding = checkCandidate(decision, evidence.candidate);
    requireChange(
      candidateBinding.keyIdentitySha256 !== active?.keyIdentitySha256,
    );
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
  let current: ReturnType<typeof checkIssuerClocks> | null = null;
  if (candidateBinding !== null && evidence.candidate !== null) {
    requireChange(
      journal.reservation?.deploymentId === decision.deploymentId &&
        journal.reservation.keyIdentitySha256 ===
          candidateBinding.keyIdentitySha256 &&
        journal.reservation.bindingSha256 === bindingSha256,
    );
    current = checkIssuerClocks(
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
    target,
    candidate: evidence.candidate,
    current,
    window,
    clock,
  };
}

/** An internal comparison result. The issuer requires separate live authority. */
export function preflightCertificateChange(record: unknown, evidence: unknown) {
  try {
    const prepared = prepare(record, evidence);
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

  const { candidate, current, window, clock } = prepared;
  requireChange(current !== null);
  const result = stagedRequalification.parse(snapshotChangeEvidence(input));
  requireChange(
    result.bindingSha256 === prepared.bindingSha256 &&
      certificateChangeCommitment("material", result.material) ===
        certificateChangeCommitment("material", candidate.approved.material),
  );
  const qualified = checkIssuerClocks(
    clock.policy,
    result.clocks,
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
  const previous =
    decision.operation === "replace" ? predecessor.active : target;
  const revoked = decision.operation === "revoke";
  const historical = previous
    ? {
        ...previous,
        status: revoked ? ("revoked" as const) : ("retired" as const),
      }
    : null;
  const deactivate = target?.status === "active";
  const successorState = {
    scope: predecessor.scope,
    generation,
    active: selected ?? (deactivate ? null : predecessor.active),
    lastDeactivation: deactivate
      ? {
          generation,
          certificateVersion: target.version,
          cause: revoked ? ("revocation" as const) : ("retirement" as const),
        }
      : predecessor.lastDeactivation,
    lastRevocationGeneration: revoked
      ? generation
      : predecessor.lastRevocationGeneration,
  };
  const change = {
    operationId: decision.operationId,
    operation: decision.operation,
    bindingSha256: prepared.bindingSha256,
    requalificationSha256,
    predecessor,
    historical,
    selected,
  };
  const successor = {
    ...successorState,
    recordSha256: certificateChangeCommitment("history", {
      ...change,
      successor: successorState,
    }),
  };
  return freeze({ kind: "proposal" as const, ...change, successor });
}

/** Recompute preflight from fresh evidence and propose an inert locked change. */
export function proposeCertificateChange(
  record: unknown,
  evidence: unknown,
  stagedResult?: unknown,
) {
  try {
    const prepared = prepare(record, evidence);
    return prepared.kind === "receipt"
      ? prepared
      : propose(prepared, checkRequalification(prepared, stagedResult));
  } catch {
    return null;
  }
}
