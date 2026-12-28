// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, it } from "vitest";
import type { CertificateCheckpoint } from "./certificate-change-evidence.ts";
import { coherentCheckpoint } from "./certificate-change-history.ts";
import { hasReachableCertificateHistory } from "./certificate-change-reachability.ts";

type Deactivation = {
  generation: number;
  version: number;
  cause: "retirement" | "revocation";
};
type Revocation = { generation: number; version: number };
type Markers = {
  active: number;
  deactivation: Deactivation | null;
  revocation: Revocation | null;
};
type Trace = Markers & { retired: number[] };

function certificate(version: number) {
  const identity = version.toString(16);
  return {
    version: String(version),
    keyIdentitySha256: identity.padStart(64, "0"),
    leafPinSha256: identity.padStart(64, "1"),
  };
}

function checkpoint(
  generation: number,
  markers: Markers,
): CertificateCheckpoint {
  const { active, deactivation, revocation } = markers;
  return {
    scope: {
      deploymentId: "10000000-0000-0000-0000-000000000001",
      companyId: "20000000-0000-0000-0000-000000000002",
      purpose: "document-seal",
    },
    recordSha256: "0".repeat(64),
    generation: String(generation),
    active: active ? { ...certificate(active), status: "active" } : null,
    lastDeactivation: deactivation
      ? {
          generation: String(deactivation.generation),
          certificateVersion: String(deactivation.version),
          cause: deactivation.cause,
        }
      : null,
    lastRevocation: revocation
      ? {
          generation: String(revocation.generation),
          certificate: certificate(revocation.version),
        }
      : null,
  };
}

function advance(generation: number, trace: Trace): Trace[] {
  const { active, retired } = trace;
  const outcomes: Trace[] = [
    {
      ...trace,
      active: generation,
      retired: active ? [...retired, active] : retired,
    },
  ];
  if (active) {
    const deactivation = { generation, version: active };
    outcomes.push(
      {
        ...trace,
        active: 0,
        deactivation: { ...deactivation, cause: "retirement" },
        retired: [...retired, active],
      },
      {
        ...trace,
        active: 0,
        deactivation: { ...deactivation, cause: "revocation" },
        revocation: { generation, version: active },
      },
    );
  }
  for (const version of retired) {
    outcomes.push({
      ...trace,
      revocation: { generation, version },
      retired: retired.filter((candidate) => candidate !== version),
    });
  }
  return outcomes;
}

function markerKey({ active, deactivation, revocation }: Markers) {
  return JSON.stringify([active, deactivation, revocation]);
}

function observedTargets(traces: Trace[]) {
  const observed = new Map<string, Set<number>>();
  for (const trace of traces) {
    const key = markerKey(trace);
    const retired = observed.get(key) ?? new Set<number>();
    for (const target of trace.retired) {
      retired.add(target);
    }
    observed.set(key, retired);
  }
  return observed;
}

function allMarkers(tip: number) {
  const deactivations: (Deactivation | null)[] = [null];
  const revocations: (Revocation | null)[] = [null];
  for (let generation = 1; generation <= tip; generation++) {
    for (let version = 1; version <= tip; version++) {
      deactivations.push(
        { generation, version, cause: "retirement" },
        { generation, version, cause: "revocation" },
      );
      revocations.push({ generation, version });
    }
  }
  const selections = Array.from({ length: tip + 1 }, (_, version) => version);
  return selections.flatMap((active) =>
    deactivations.flatMap((deactivation) =>
      revocations.map((revocation) => ({ active, deactivation, revocation })),
    ),
  );
}

it("matches bounded T64 traces and retired targets", () => {
  let traces: Trace[] = [
    { active: 0, deactivation: null, revocation: null, retired: [] },
  ];
  const maxGeneration = 8;
  for (let generation = 0; generation <= maxGeneration; generation++) {
    const observed = observedTargets(traces);
    const mismatches: string[] = [];
    for (const markers of allMarkers(generation)) {
      const key = markerKey(markers);
      const targets = observed.get(key);
      const state = checkpoint(generation, markers);
      const reachable = coherentCheckpoint(state);
      if (reachable !== (targets !== undefined)) {
        mismatches.push(key);
      }
      if (reachable) {
        for (let version = 1; version <= generation; version++) {
          if (
            hasReachableCertificateHistory(state, String(version)) !==
            (targets?.has(version) ?? false)
          ) {
            mismatches.push(`${key} retired ${version}`);
          }
        }
      }
    }
    expect(mismatches).toEqual([]);
    if (generation < maxGeneration) {
      traces = traces.flatMap((trace) => advance(generation + 1, trace));
    }
  }
});
