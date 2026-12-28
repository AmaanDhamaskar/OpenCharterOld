// SPDX-License-Identifier: AGPL-3.0-or-later

import type { CertificateCheckpoint } from "./certificate-change-evidence.ts";

/** Decide whether the checkpoint markers can occur in one T64 history. */
export function hasReachableCertificateHistory(
  state: CertificateCheckpoint,
  requiredRetired?: string,
) {
  const generation = BigInt(state.generation);
  const selected = BigInt(state.active?.version ?? "0");
  const deactivatedAt = BigInt(state.lastDeactivation?.generation ?? "0");
  const deactivated = BigInt(state.lastDeactivation?.certificateVersion ?? "0");
  const revokedAt = BigInt(state.lastRevocation?.generation ?? "0");
  const revoked = BigInt(state.lastRevocation?.certificate.version ?? "0");
  const retained = BigInt(requiredRetired ?? "0");

  if (generation === 0n) {
    return !selected && !deactivatedAt && !revokedAt && !retained;
  }
  if (
    selected > generation ||
    deactivatedAt > generation ||
    revokedAt > generation ||
    retained > generation ||
    (selected === 0n && deactivatedAt === 0n) ||
    (retained !== 0n && retained === revoked) ||
    (deactivatedAt !== 0n &&
      (deactivated >= deactivatedAt ||
        (selected !== 0n && selected <= deactivatedAt) ||
        revoked === deactivatedAt ||
        retained === deactivatedAt)) ||
    (revokedAt !== 0n && revoked >= revokedAt)
  ) {
    return false;
  }

  function canSelect(version: bigint) {
    return (
      (deactivatedAt === 0n ||
        version <= deactivated ||
        (selected !== 0n && version > deactivatedAt)) &&
      (selected === 0n || version <= selected)
    );
  }

  // Selection at every unconstrained generation maximizes the supply of retired
  // targets. A fixed selection or inactivity forces every gap to spend that supply.
  // Keep the named revocation and requested retired target out of the supply.
  const end = generation + 1n;
  const events = Array.from(
    new Set([
      selected,
      deactivated,
      deactivatedAt,
      revoked,
      revokedAt,
      retained,
      end,
    ]),
  )
    .filter((version) => version !== 0n)
    .sort((left, right) => (left === right ? 0 : left < right ? -1 : 1));
  let previous = 0n;
  let active = 0n;
  let available = 0n;

  function newlyRetired() {
    return active !== 0n && active !== revoked && active !== retained ? 1n : 0n;
  }

  for (const event of events) {
    const gap = event - previous - 1n;
    if (gap > 0n) {
      if (canSelect(previous + 1n)) {
        available += gap - 1n + newlyRetired();
        active = event - 1n;
      } else {
        if (event - 1n >= revokedAt || available < gap) {
          return false;
        }
        available -= gap;
      }
    }
    if (event === end) {
      break;
    }

    if (event === deactivatedAt) {
      if (active !== deactivated) {
        return false;
      }
      if (state.lastDeactivation?.cause === "revocation") {
        if (
          event > revokedAt ||
          (event === revokedAt) !== (active === revoked) ||
          active === retained
        ) {
          return false;
        }
      } else {
        if (event === revokedAt) {
          return false;
        }
        available += newlyRetired();
      }
      active = 0n;
    } else if (event === revokedAt) {
      if (event === selected || event === deactivated || event === retained) {
        return false;
      }
      if (active === revoked) {
        if (revokedAt >= deactivatedAt || !canSelect(event)) {
          return false;
        }
        active = 0n;
      }
    } else {
      if (!canSelect(event)) {
        return false;
      }
      available += newlyRetired();
      active = event;
    }
    previous = event;
  }

  return active === selected && (retained === 0n || active !== retained);
}
