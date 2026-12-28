// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  certificateChangeCommitment,
  type CertificateChangeEvidence,
  type CertificateChangeReceipt,
  type CertificateCheckpoint,
} from "./certificate-change-evidence.ts";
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

function coherentRevocation(state: CertificateCheckpoint) {
  const { active, lastDeactivation, lastRevocation } = state;
  if (lastRevocation === null) {
    return true;
  }
  const { generation, certificate } = lastRevocation;
  const target = BigInt(certificate.version);
  const revokedAt = BigInt(generation);
  if (
    target >= revokedAt ||
    certificate.version === active?.version ||
    certificate.version === lastDeactivation?.generation ||
    sharesIdentity(certificate, active) ||
    (active !== null &&
      revokedAt > BigInt(active.version) &&
      target >= BigInt(active.version))
  ) {
    return false;
  }
  if (lastDeactivation === null) {
    return target < revokedAt - 1n;
  }

  const deactivatedAt = BigInt(lastDeactivation.generation);
  const deactivated = BigInt(lastDeactivation.certificateVersion);
  if (target > deactivated && target <= deactivatedAt) {
    return false;
  }
  if (revokedAt === deactivatedAt) {
    return lastDeactivation.cause === "revocation" && target === deactivated;
  }
  if (revokedAt > deactivatedAt) {
    return (
      target < revokedAt - 1n &&
      (active !== null || target <= deactivated) &&
      (target !== deactivated || lastDeactivation.cause === "retirement")
    );
  }
  // The deactivated certificate remained selected from its version through deactivation.
  if (revokedAt < deactivated) {
    return true;
  }
  return target < deactivated && target < revokedAt - 1n;
}

export function coherentCheckpoint(state: CertificateCheckpoint) {
  const generation = BigInt(state.generation);
  const { active, lastDeactivation, lastRevocation } = state;
  const selected = BigInt(active?.version ?? "0");
  const revocation = BigInt(lastRevocation?.generation ?? "0");
  if (generation === 0n) {
    return !active && !lastDeactivation && !lastRevocation;
  }
  if (
    !coherentRevocation(state) ||
    selected > generation ||
    revocation > generation ||
    revocation === 1n ||
    (selected !== 0n && selected === revocation)
  ) {
    return false;
  }
  const deactivation = BigInt(lastDeactivation?.generation ?? "0");
  const latestSelectionChange = selected || deactivation;
  // Only inactive-target revocation can advance history without changing selection.
  if (
    latestSelectionChange === 0n ||
    (latestSelectionChange < generation && revocation !== generation)
  ) {
    return false;
  }
  if (!lastDeactivation) {
    const earlierRevocation = revocation > 0n && revocation < selected;
    const available = selected - 1n - (earlierRevocation ? 2n : 0n);
    return revocation !== 2n && generation - selected <= available;
  }

  const deactivated = BigInt(lastDeactivation.certificateVersion);
  const revoked = lastDeactivation.cause === "revocation";
  const earlierRevocation = revocation > 0n && revocation < deactivated;
  // A revocation uses one generation and consumes one eligible historic target.
  const earlierTargets = deactivated - 1n - (earlierRevocation ? 2n : 0n);
  const revocationsBeforeDeactivation = deactivation - deactivated - 1n;
  if (
    deactivated >= deactivation ||
    deactivation > generation ||
    (active !== null && selected <= deactivation) ||
    revocation === deactivated ||
    (revoked ? revocation < deactivation : revocation === deactivation) ||
    (revocationsBeforeDeactivation > 0n && revocation < deactivation - 1n) ||
    revocationsBeforeDeactivation > earlierTargets
  ) {
    return false;
  }
  const afterDeactivation =
    earlierTargets - revocationsBeforeDeactivation + (revoked ? 0n : 1n);
  if (!active) {
    return generation - deactivation <= afterDeactivation;
  }

  const revokedBeforeSelection =
    revocation > deactivation && revocation < selected;
  // Without a surviving target, reactivation and replacement must precede revocation.
  if (
    revokedBeforeSelection &&
    afterDeactivation === 0n &&
    revocation - deactivation < 3n
  ) {
    return false;
  }
  const available =
    afterDeactivation +
    selected -
    deactivation -
    1n -
    (revokedBeforeSelection ? 2n : 0n);
  return generation - selected <= available;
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
  const latestVersion = active?.version ?? lastDeactivation?.certificateVersion;
  return (
    decision.operation === "revoke" &&
    target.status === "retired" &&
    latestVersion !== undefined &&
    BigInt(target.version) <= BigInt(latestVersion) &&
    target.version !== active?.version &&
    target.version !== lastDeactivation?.generation &&
    !sharesIdentity(target, active)
  );
}

export function certificateTransition(
  decision: OwnerDecision,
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

function sameRevocation(
  earlier: CertificateCheckpoint["lastRevocation"],
  latest: CertificateCheckpoint["lastRevocation"],
) {
  return (
    earlier?.generation === latest?.generation &&
    earlier?.certificate.version === latest?.certificate.version &&
    earlier?.certificate.leafPinSha256 === latest?.certificate.leafPinSha256 &&
    earlier?.certificate.keyIdentitySha256 ===
      latest?.certificate.keyIdentitySha256
  );
}

function followsCheckpoint(
  earlier: CertificateCheckpoint,
  tip: CertificateCheckpoint,
) {
  if (earlier.generation === tip.generation) {
    return checkpointHash(earlier) === checkpointHash(tip);
  }
  const earlierGeneration = BigInt(earlier.generation);
  const tipRevocation = BigInt(tip.lastRevocation?.generation ?? "0");
  const tipDeactivation = BigInt(tip.lastDeactivation?.generation ?? "0");
  const previous = earlier.lastDeactivation;
  const latest = tip.lastDeactivation;
  const priorRevoked = earlier.lastRevocation?.certificate;
  const latestRevoked = tip.lastRevocation?.certificate ?? null;
  if (
    earlierGeneration > BigInt(tip.generation) ||
    (tipRevocation <= earlierGeneration &&
      !sameRevocation(earlier.lastRevocation, tip.lastRevocation)) ||
    (tipRevocation > earlierGeneration &&
      priorRevoked !== undefined &&
      (priorRevoked.version === latestRevoked?.version ||
        sharesIdentity(priorRevoked, latestRevoked))) ||
    (tipDeactivation <= earlierGeneration &&
      (previous?.generation !== latest?.generation ||
        previous?.certificateVersion !== latest?.certificateVersion ||
        previous?.cause !== latest?.cause))
  ) {
    return false;
  }
  if (tip.active && BigInt(tip.active.version) <= earlierGeneration) {
    return (
      tip.active.version === earlier.active?.version &&
      tip.active.leafPinSha256 === earlier.active.leafPinSha256 &&
      tip.active.keyIdentitySha256 === earlier.active.keyIdentitySha256
    );
  }
  return (
    !tip.lastDeactivation ||
    tipDeactivation <= earlierGeneration ||
    BigInt(tip.lastDeactivation.certificateVersion) > earlierGeneration ||
    tip.lastDeactivation.certificateVersion === earlier.active?.version
  );
}

export function matchesReceipt(
  decision: OwnerDecision,
  decisionSha256: string,
  tip: CertificateCheckpoint,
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
    successor.generation !== decision.nextGeneration ||
    !followsCheckpoint(successor, tip)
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
