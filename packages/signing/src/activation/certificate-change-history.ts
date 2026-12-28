// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  certificateChangeCommitment,
  type CertificateChangeEvidence,
  type CertificateChangeReceipt,
  type CertificateCheckpoint,
} from "./certificate-change-evidence.ts";
import type { OwnerDecision } from "./owner-decision.ts";

type Selection = NonNullable<CertificateCheckpoint["active"]>;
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

export function coherentCheckpoint(state: CertificateCheckpoint) {
  const generation = BigInt(state.generation);
  const { active, lastDeactivation, lastRevocationGeneration } = state;
  const selected = BigInt(active?.version ?? "0");
  const revocation = BigInt(lastRevocationGeneration ?? "0");
  if (generation === 0n) {
    return !active && !lastDeactivation && !lastRevocationGeneration;
  }
  if (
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
  selected: Pick<Selection, "leafPinSha256" | "keyIdentitySha256">,
) {
  const { active, lastDeactivation } = predecessor;
  return (
    selected.leafPinSha256 !== active?.leafPinSha256 &&
    selected.keyIdentitySha256 !== active?.keyIdentitySha256 &&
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
  const { active, lastDeactivation, lastRevocationGeneration } = predecessor;
  if (
    target.version !== decision.targetVersion ||
    target.leafPinSha256 !== decision.targetLeafPinSha256 ||
    target.version === lastRevocationGeneration ||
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
    target.leafPinSha256 !== active?.leafPinSha256 &&
    target.keyIdentitySha256 !== active?.keyIdentitySha256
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
    lastRevocationGeneration: revoked
      ? generation
      : predecessor.lastRevocationGeneration,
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

function followsCheckpoint(
  earlier: CertificateCheckpoint,
  tip: CertificateCheckpoint,
) {
  if (earlier.generation === tip.generation) {
    return checkpointHash(earlier) === checkpointHash(tip);
  }
  const earlierGeneration = BigInt(earlier.generation);
  const tipRevocation = BigInt(tip.lastRevocationGeneration ?? "0");
  const tipDeactivation = BigInt(tip.lastDeactivation?.generation ?? "0");
  const previous = earlier.lastDeactivation;
  const latest = tip.lastDeactivation;
  if (
    earlierGeneration > BigInt(tip.generation) ||
    (tipRevocation <= earlierGeneration &&
      earlier.lastRevocationGeneration !== tip.lastRevocationGeneration) ||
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
