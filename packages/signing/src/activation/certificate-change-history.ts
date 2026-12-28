// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  certificateChangeCommitment,
  type CertificateChangeEvidence,
  type CertificateChangeReceipt,
  type CertificateCheckpoint,
} from "./certificate-change-evidence.ts";
import { hasReachableCertificateHistory } from "./certificate-change-reachability.ts";
import type { OwnerDecision } from "./owner-decision.ts";

type Selection = NonNullable<CertificateCheckpoint["active"]>;
type CertificateIdentity = Pick<
  Selection,
  "leafPinSha256" | "keyIdentitySha256"
>;
type TargetDecision = Extract<OwnerDecision, { targetVersion: string }>;
export type Target = NonNullable<
  CertificateChangeEvidence["target"]
>["certificate"];

export function sameScope(
  left: CertificateCheckpoint["scope"],
  right: CertificateCheckpoint["scope"],
) {
  return (
    left.deploymentId === right.deploymentId &&
    left.companyId === right.companyId &&
    left.purpose === right.purpose
  );
}

export function checkpointHash(state: CertificateCheckpoint) {
  return certificateChangeCommitment("checkpoint", state);
}

function sharesIdentity(
  certificate: CertificateIdentity,
  other: CertificateIdentity | null,
) {
  return (
    other !== null &&
    (certificate.leafPinSha256 === other.leafPinSha256 ||
      certificate.keyIdentitySha256 === other.keyIdentitySha256)
  );
}

export function coherentCheckpoint(state: CertificateCheckpoint) {
  const revoked = state.lastRevocation?.certificate;
  return (
    (!revoked || !sharesIdentity(revoked, state.active)) &&
    hasReachableCertificateHistory(state)
  );
}

export function selectionAllowed(
  decision: Extract<OwnerDecision, { leafPinSha256: string }>,
  predecessor: CertificateCheckpoint,
  selected: CertificateIdentity,
) {
  const { active, lastDeactivation, lastRevocation } = predecessor;
  return (
    !sharesIdentity(selected, active) &&
    !sharesIdentity(selected, lastRevocation?.certificate ?? null) &&
    (decision.operation === "setup"
      ? predecessor.generation === "0"
      : decision.operation === "replace"
        ? active?.version === decision.replacedVersion
        : active === null && lastDeactivation !== null)
  );
}

export function targetAllowed(
  decision: TargetDecision,
  predecessor: CertificateCheckpoint,
  target: Target,
) {
  const { active, lastDeactivation, lastRevocation } = predecessor;
  const revokedCertificate = lastRevocation?.certificate ?? null;
  if (
    target.version !== decision.targetVersion ||
    target.leafPinSha256 !== decision.targetLeafPinSha256 ||
    target.version === lastRevocation?.generation ||
    target.version === revokedCertificate?.version ||
    sharesIdentity(target, revokedCertificate) ||
    (lastDeactivation?.cause === "revocation" &&
      lastDeactivation.certificateVersion === target.version)
  ) {
    return false;
  }
  if (target.status === "active") {
    return (
      active?.version === target.version &&
      active.leafPinSha256 === target.leafPinSha256 &&
      active.keyIdentitySha256 === target.keyIdentitySha256
    );
  }
  return (
    decision.operation === "revoke" &&
    target.status === "retired" &&
    !sharesIdentity(target, active) &&
    hasReachableCertificateHistory(predecessor, target.version)
  );
}

export function certificateTransition(
  decision: OwnerDecision,
  decisionSha256: string,
  predecessor: CertificateCheckpoint,
  target: Target | null,
  selected: Selection | null,
  bindingSha256: string,
  requalificationSha256: string | null,
) {
  const generation = decision.nextGeneration;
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
    lastRevocation:
      revoked && target
        ? {
            generation,
            certificate: {
              version: target.version,
              leafPinSha256: target.leafPinSha256,
              keyIdentitySha256: target.keyIdentitySha256,
            },
          }
        : predecessor.lastRevocation,
  };
  const change = {
    operationId: decision.operationId,
    operation: decision.operation,
    decisionSha256,
    bindingSha256,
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
  return { ...change, successor };
}

export function matchesReceipt(
  decision: OwnerDecision,
  decisionSha256: string,
  receipt: CertificateChangeReceipt,
) {
  const { predecessor, successor, historical, requalificationSha256 } = receipt;
  if (
    receipt.operationId !== decision.operationId ||
    receipt.decisionSha256 !== decisionSha256 ||
    receipt.transitionSha256 !== successor.recordSha256 ||
    !sameScope(predecessor.scope, decision) ||
    !sameScope(successor.scope, decision) ||
    !coherentCheckpoint(predecessor) ||
    !coherentCheckpoint(successor) ||
    predecessor.generation !== decision.expectedGeneration ||
    successor.generation !== decision.nextGeneration
  ) {
    return false;
  }

  let target: Target | null = null;
  let selected: Selection | null = null;
  if ("leafPinSha256" in decision) {
    selected = successor.active;
    if (
      !selected ||
      selected.version !== decision.nextGeneration ||
      selected.leafPinSha256 !== decision.leafPinSha256 ||
      requalificationSha256 === null ||
      !selectionAllowed(decision, predecessor, selected)
    ) {
      return false;
    }
  } else {
    if (!historical || requalificationSha256 !== null) {
      return false;
    }
    const activeTarget = predecessor.active?.version === historical.version;
    target = { ...historical, status: activeTarget ? "active" : "retired" };
    if (!targetAllowed(decision, predecessor, target)) {
      return false;
    }
  }

  const expected = certificateTransition(
    decision,
    decisionSha256,
    predecessor,
    target,
    selected,
    receipt.bindingSha256,
    requalificationSha256,
  );
  return (
    checkpointHash(expected.successor) === checkpointHash(successor) &&
    expected.historical?.version === historical?.version &&
    expected.historical?.leafPinSha256 === historical?.leafPinSha256 &&
    expected.historical?.keyIdentitySha256 === historical?.keyIdentitySha256 &&
    expected.historical?.status === historical?.status
  );
}
