// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  certificateChangeCommitment,
  type CertificateChangeEvidence,
  type CertificateCheckpoint,
  type StagedRequalification,
} from "./certificate-change-evidence.ts";
import {
  preflightCertificateChange,
  proposeCertificateChange,
} from "./certificate-change-eligibility.ts";
import type {
  IssuerClockPolicy,
  SigningClockPolicy,
  SigningClockSample,
} from "./clock-bounds.ts";
import { createOwnerDecision, type OwnerDecision } from "./owner-decision.ts";
import { createOwnerDecisionVerifier } from "./owner-verification.ts";

const scope = {
  deploymentId: "10000000-0000-0000-0000-000000000001",
  companyId: "20000000-0000-0000-0000-000000000002",
  purpose: "document-seal",
} as const;
const operationId = "30000000-0000-4000-8000-000000000003";
const attemptId = "40000000-0000-0000-0000-000000000004";
const supervisorEpoch = "50000000-0000-0000-0000-000000000005";
const startSeconds = 1_800_000_000n;
const second = 1_000_000_000n;
const start = startSeconds * second;
const end = start + 60n * second;
const now = start + 10n * second;
const pin = "a".repeat(64);
const previousPin = "9".repeat(64);
const previousKey = "8".repeat(64);
type CandidateEvidence = NonNullable<CertificateChangeEvidence["candidate"]>;
type Material = CandidateEvidence["approved"]["material"];
const material: Material = {
  leafPinSha256: pin,
  bundleSha256: "b".repeat(64),
  certificateSetSha256: "c".repeat(64),
  qualificationReportSha256: "d".repeat(64),
  keyIdentitySha256: "e".repeat(64),
  runtimeSha256: "f".repeat(64),
  policySha256: "1".repeat(64),
  sealProfile: "pdf-seal-v1",
  revocationStatus: "clear",
  windows: [
    { notBeforeSeconds: startSeconds, notAfterSeconds: startSeconds + 100n },
    {
      notBeforeSeconds: startSeconds - 1n,
      notAfterSeconds: startSeconds + 150n,
    },
  ],
};
const activationFields = {
  leafPinSha256: pin,
  bundleSha256: material.bundleSha256,
  certificateSetSha256: material.certificateSetSha256,
  qualificationReportSha256: material.qualificationReportSha256,
  sealProfile: material.sealProfile,
  candidateExpiresAtMs: "1800000100000",
};
const genesis: CertificateCheckpoint = {
  scope,
  generation: "0",
  recordSha256: "2".repeat(64),
  active: null,
  lastDeactivation: null,
  lastRevocationGeneration: null,
};
const first: CertificateCheckpoint = {
  ...genesis,
  generation: "1",
  recordSha256: "3".repeat(64),
  active: {
    version: "1",
    leafPinSha256: previousPin,
    keyIdentitySha256: previousKey,
    status: "active",
  },
};
const service: SigningClockPolicy = {
  clockId: "service",
  continuityId: "service-boot",
  referenceId: "reference",
  maxReferenceAgeNs: second,
  maxUncertaintyNs: 10n,
  maxCounterSkewNs: 0n,
  maxDriftPpb: 0n,
};
const issuer: SigningClockPolicy = {
  ...service,
  clockId: "issuer",
  continuityId: "issuer-boot",
};
const pairPolicy: IssuerClockPolicy = {
  service,
  issuer,
  observerId: "observer",
  observerContinuityId: "observer-boot",
  maxObservationAgeNs: 100n,
  observerMaxDriftPpb: 0n,
  relation: "service-then-issuer",
};

function sample(policy: SigningClockPolicy, utcNs: bigint): SigningClockSample {
  const qualified = {
    clockId: policy.clockId,
    continuityId: policy.continuityId,
    utcNs: utcNs - 100n,
    elapsedNs: 100n,
    elapsedErrorNs: 0n,
    monotonicNs: 100n,
    captureErrorNs: 0n,
  };
  return {
    referenceId: "reference",
    referenceObservedAtNs: 90n,
    referenceErrorNs: 0n,
    qualified,
    current: { ...qualified, utcNs, elapsedNs: 200n, monotonicNs: 200n },
  };
}

function paired(utcNs: bigint) {
  return {
    observerId: "observer",
    observerContinuityId: "observer-boot",
    serviceCapture: { earliestElapsedNs: 10n, latestElapsedNs: 10n },
    issuerCapture: { earliestElapsedNs: 20n, latestElapsedNs: 20n },
    comparisonCapture: { earliestElapsedNs: 30n, latestElapsedNs: 30n },
    service: sample(service, utcNs),
    issuer: sample(issuer, utcNs + 10n),
  };
}

function requireFixture<T>(result: T | null | undefined): T {
  if (result == null) {
    throw new Error("Fixture was denied.");
  }
  return result;
}

function verified(
  fields: Record<string, string>,
  state: CertificateCheckpoint,
) {
  try {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const ownerPublicKeySpkiDer = publicKey.export({
      format: "der",
      type: "spki",
    });
    const ownerKeySha256 = createHash("sha256")
      .update(ownerPublicKeySpkiDer)
      .digest("hex");
    const identity = {
      ...scope,
      ownerId: "fixture_owner",
      approvalProfile: "ed25519-software-v1",
    };
    const verifier = requireFixture(
      createOwnerDecisionVerifier({ ...identity, ownerPublicKeySpkiDer }),
    );
    const record = createOwnerDecision({
      ...identity,
      domain: "opencharter:document-seal:owner-decision",
      formatVersion: "1",
      ownerKeySha256,
      operationId,
      expectedGeneration: state.generation,
      nextGeneration: (BigInt(state.generation) + 1n).toString(),
      decidedAtMs: "1800000001000",
      notBeforeMs: "1800000000000",
      notAfterMs: "1800000060000",
      ...fields,
    });
    const bytes = Buffer.from(record.canonicalText, "ascii");
    return requireFixture(verifier(bytes, sign(null, bytes, privateKey)));
  } catch {
    throw new Error("Synthetic owner fixture failed.");
  }
}

function historicalTarget(
  decision: OwnerDecision,
  predecessor: CertificateCheckpoint,
  predecessorSha256: string,
): CertificateChangeEvidence["target"] {
  if (!("targetVersion" in decision)) {
    return null;
  }
  const certificate =
    predecessor.active?.version === decision.targetVersion
      ? predecessor.active
      : {
          version: decision.targetVersion,
          leafPinSha256: previousPin,
          keyIdentitySha256: previousKey,
          status: "retired" as const,
        };
  return {
    scope,
    certificate,
    independentTargetSha256: certificateChangeCommitment("historical-target", {
      scope,
      predecessorSha256,
      certificate,
    }),
  };
}

function fixture(
  fields: Record<string, string>,
  predecessor: CertificateCheckpoint,
  qualifiedMaterial = material,
) {
  const record = verified(fields, predecessor);
  const decisionSha256 = createHash("sha256")
    .update(record.canonicalText)
    .digest("hex");
  const checkpointSha256 = certificateChangeCommitment(
    "checkpoint",
    predecessor,
  );
  const liveTransition = { scope, attemptId, supervisorEpoch };
  const selecting = "leafPinSha256" in record.decision;
  const bundleVersion = "60000000-0000-0000-0000-000000000006";
  const secretVersion = "70000000-0000-0000-0000-000000000007";
  const boundCandidate = selecting
    ? {
        materialSha256: certificateChangeCommitment(
          "material",
          qualifiedMaterial,
        ),
        keyIdentitySha256: qualifiedMaterial.keyIdentitySha256,
        bundleVersion,
        secretVersion,
      }
    : null;
  const bindingSha256 = certificateChangeCommitment("transition-binding", {
    ...liveTransition,
    operationId: record.decision.operationId,
    decisionSha256,
    predecessorSha256: checkpointSha256,
    nextGeneration: record.decision.nextGeneration,
    candidate: boundCandidate,
  });
  const evidence: CertificateChangeEvidence = {
    primary: structuredClone(predecessor),
    checkpoint: structuredClone(predecessor),
    journal: {
      phase: "pending",
      bindingSha256,
      reservation: boundCandidate
        ? {
            deploymentId: scope.deploymentId,
            keyIdentitySha256: qualifiedMaterial.keyIdentitySha256,
            bindingSha256,
          }
        : null,
    },
    priorOperation: { state: "absent" },
    liveTransition,
    incident: {
      scope,
      checkpointSha256,
      resolvedRevocationGeneration: predecessor.lastRevocationGeneration,
      latchedDecisionSha256: null,
    },
    target: historicalTarget(record.decision, predecessor, checkpointSha256),
    candidate: selecting
      ? {
          approved: {
            scope,
            material: structuredClone(qualifiedMaterial),
            qualifiedAtMs: 1_800_000_000_000n,
          },
          staged: {
            scope,
            material: structuredClone(qualifiedMaterial),
            bundleVersion,
            secretVersion,
          },
          policy: {
            runtimeSha256: qualifiedMaterial.runtimeSha256,
            policySha256: qualifiedMaterial.policySha256,
            maxQualificationAgeNs: second,
          },
          registration: {
            deploymentId: scope.deploymentId,
            keyIdentitySha256: qualifiedMaterial.keyIdentitySha256,
            primary: "unassigned",
            independent: "unassigned",
          },
        }
      : null,
    clock: selecting
      ? { policy: pairPolicy, evidence: paired(now) }
      : { policy: service, evidence: sample(service, now) },
  };
  const staged: StagedRequalification | undefined = selecting
    ? {
        bindingSha256,
        material: structuredClone(qualifiedMaterial),
        outcome: "qualified",
        clocks: paired(now - 1_000n),
      }
    : undefined;
  return { record, evidence, staged, decisionSha256, checkpointSha256 };
}

const setup = {
  ...activationFields,
  operation: "setup",
  reason: "initial-setup",
};
const replace = {
  ...activationFields,
  operation: "replace",
  reason: "planned-rotation",
  replacedVersion: "1",
};
const reactivate = {
  ...activationFields,
  operation: "reactivate",
  reason: "resume-issuance",
};
const target = { targetVersion: "1", targetLeafPinSha256: previousPin };
const retire = { ...target, operation: "retire", reason: "service-closure" };
const revoke = {
  ...target,
  operation: "revoke",
  reason: "suspected-compromise",
};

function proposal({ record, evidence, staged }: ReturnType<typeof fixture>) {
  const result = proposeCertificateChange(record, evidence, staged);
  if (result?.kind !== "proposal") {
    throw new Error("Expected an inert proposal.");
  }
  return result;
}

function denied(result: unknown) {
  expect(result === null).toBe(true);
}

function preflightAllowed({ record, evidence }: ReturnType<typeof fixture>) {
  expect(preflightCertificateChange(record, evidence)?.kind).toBe("preflight");
}

function preflightDenied({ record, evidence }: ReturnType<typeof fixture>) {
  denied(preflightCertificateChange(record, evidence));
}

describe("scoped certificate changes", () => {
  it("requires staged requalification after setup preflight", () => {
    const input = fixture(setup, genesis);
    const before = structuredClone(input.evidence);
    const checked = preflightCertificateChange(input.record, input.evidence);
    expect(checked?.kind).toBe("preflight");
    denied(proposeCertificateChange(input.record, input.evidence));
    const change = proposal(input);
    expect(change.predecessor.generation).toBe("0");
    expect(change.successor.generation).toBe("1");
    expect(change.successor.active?.version).toBe("1");
    expect(change.successor.active?.leafPinSha256).toBe(pin);
    expect(change.historical).toBeNull();
    expect(input.evidence).toEqual(before);
    expect(Object.isFrozen(change.successor.active)).toBe(true);
    expect(Object.keys(change).sort()).toEqual([
      "bindingSha256",
      "historical",
      "kind",
      "operation",
      "operationId",
      "predecessor",
      "requalificationSha256",
      "selected",
      "successor",
    ]);
    denied(preflightCertificateChange({ ...input.record }, input.evidence));
  });

  it("replaces the active selection and retains retirement", () => {
    const change = proposal(fixture(replace, first));
    expect(change.successor.active?.version).toBe("2");
    expect(change.historical).toEqual({ ...first.active, status: "retired" });
    preflightDenied(fixture(replace, change.successor));
  });

  it("retires the active target and permits later reactivation", () => {
    const retired = proposal(fixture(retire, first));
    expect(retired.successor.active).toBeNull();
    expect(retired.historical?.status).toBe("retired");
    const selected = proposal(fixture(reactivate, retired.successor));
    expect(selected.successor.active?.version).toBe("3");
    expect(selected.successor.lastDeactivation).toEqual({
      generation: "2",
      certificateVersion: "1",
      cause: "retirement",
    });
    preflightDenied(fixture(reactivate, first));
  });

  it("requires the matching incident evidence after revocation", () => {
    const latched = fixture(revoke, first);
    const incident = requireFixture(latched.evidence.incident);
    incident.latchedDecisionSha256 = "0".repeat(64);
    preflightDenied(latched);
    incident.latchedDecisionSha256 = latched.decisionSha256;
    const revoked = proposal(latched);
    expect(revoked.successor.active).toBeNull();
    expect(revoked.historical?.status).toBe("revoked");
    expect(revoked.successor.lastDeactivation?.cause).toBe("revocation");
    const resume = fixture(reactivate, revoked.successor);
    const resolution = requireFixture(resume.evidence.incident);
    resolution.resolvedRevocationGeneration = null;
    preflightDenied(resume);
    resolution.resolvedRevocationGeneration = "2";
    expect(proposal(resume).successor.active?.version).toBe("3");
  });

  it("revokes an inactive target while retaining selection", () => {
    const replaced = proposal(fixture(replace, first));
    const input = fixture(revoke, replaced.successor);
    const revoked = proposal(input);
    expect(revoked.successor.generation).toBe("3");
    expect(revoked.successor.active).toEqual(replaced.successor.active);
    expect(revoked.historical).toEqual({ ...first.active, status: "revoked" });
    const targetEvidence = requireFixture(input.evidence.target);
    const { certificate } = targetEvidence;
    certificate.status = "revoked";
    preflightDenied(input);
    targetEvidence.independentTargetSha256 = certificateChangeCommitment(
      "historical-target",
      { scope, predecessorSha256: input.checkpointSha256, certificate },
    );
    preflightDenied(input);
    certificate.status = "retired";
    certificate.leafPinSha256 = pin;
    targetEvidence.independentTargetSha256 = certificateChangeCommitment(
      "historical-target",
      { scope, predecessorSha256: input.checkpointSha256, certificate },
    );
    preflightDenied(input);
    preflightDenied(fixture(retire, replaced.successor));
  });
});

describe("certificate change evidence", () => {
  it("returns the authenticated receipt for a historical replay", () => {
    const pending = fixture(setup, genesis);
    const committed = proposal(pending);
    const retired = proposal(
      fixture(
        {
          ...retire,
          targetLeafPinSha256: pin,
          operationId: "30000000-0000-4000-8000-000000000009",
        },
        committed.successor,
      ),
    );
    const receipt = {
      operationId,
      decisionSha256: pending.decisionSha256,
      transitionSha256: committed.successor.recordSha256,
      predecessor: committed.predecessor,
      successor: committed.successor,
    };
    const evidence = {
      ...pending.evidence,
      primary: retired.successor,
      checkpoint: retired.successor,
      journal: { phase: "idle" },
      candidate: null,
      clock: null,
      liveTransition: null,
      incident: null,
      priorOperation: {
        state: "committed",
        primaryReceipt: receipt,
        independentReceiptSha256: certificateChangeCommitment(
          "receipt",
          receipt,
        ),
      },
    };
    expect(proposeCertificateChange(pending.record, evidence)).toEqual({
      kind: "receipt",
      receipt,
    });
    const conflict = verified(
      { ...setup, bundleSha256: "0".repeat(64) },
      genesis,
    );
    denied(preflightCertificateChange(conflict, evidence));
    evidence.priorOperation.independentReceiptSha256 = "0".repeat(64);
    denied(preflightCertificateChange(pending.record, evidence));
  });

  it("denies a retry when the independent commit is still armed", () => {
    const input = fixture(setup, genesis);
    const record = proposal(input);
    const restored = {
      ...input.evidence,
      journal: {
        phase: "commit-armed",
        bindingSha256: record.bindingSha256,
      },
    };
    denied(preflightCertificateChange(input.record, restored));
    denied(proposeCertificateChange(input.record, restored, input.staged));
    input.evidence.checkpoint = record.successor;
    preflightDenied(input);
  });

  it("rejects stale, crossed and uncertain checkpoint evidence", () => {
    const stale = fixture(
      { ...replace, expectedGeneration: "2", nextGeneration: "3" },
      first,
    );
    preflightDenied(stale);
    const crossed = fixture(setup, genesis);
    crossed.evidence.primary.scope.companyId =
      "80000000-0000-0000-0000-000000000008";
    preflightDenied(crossed);
    const uncertain = fixture(setup, genesis);
    denied(
      preflightCertificateChange(uncertain.record, {
        ...uncertain.evidence,
        checkpoint: null,
      }),
    );
  });

  it("rejects permanent keys, missing reservations and changed custody", () => {
    const input = fixture(setup, genesis);
    const candidate = requireFixture(input.evidence.candidate);
    candidate.registration.primary = "assigned";
    preflightDenied(input);
    candidate.registration.primary = "unassigned";
    candidate.registration.independent = "assigned";
    preflightDenied(input);
    candidate.registration.independent = "unassigned";
    candidate.staged.secretVersion = supervisorEpoch;
    preflightDenied(input);
    candidate.staged.secretVersion = "70000000-0000-0000-0000-000000000007";
    const journal = input.evidence.journal;
    if (journal.phase !== "pending") {
      throw new Error("Expected pending fixture.");
    }
    const reservation = requireFixture(journal.reservation);
    reservation.keyIdentitySha256 = "0".repeat(64);
    preflightDenied(input);
    journal.reservation = null;
    preflightDenied(input);
  });

  it("matches the material before and after requalification", () => {
    const commitmentFields = [
      "bundleSha256",
      "leafPinSha256",
      "keyIdentitySha256",
      "certificateSetSha256",
      "qualificationReportSha256",
      "runtimeSha256",
      "policySha256",
    ] as const;
    for (const key of commitmentFields) {
      const input = fixture(setup, genesis);
      const candidate = requireFixture(input.evidence.candidate);
      const staged = requireFixture(input.staged);
      candidate.staged.material[key] = "0".repeat(64);
      preflightDenied(input);
      candidate.staged.material[key] = material[key];
      staged.material[key] = "0".repeat(64);
      denied(proposeCertificateChange(input.record, input.evidence, staged));
    }
    const input = fixture(setup, genesis);
    const staged = requireFixture(input.staged);
    expect(
      proposeCertificateChange(input.record, input.evidence, {
        ...staged,
        material: { ...staged.material, revocationStatus: "revoked" },
      }) === null,
    ).toBe(true);
    staged.bindingSha256 = "0".repeat(64);
    denied(proposeCertificateChange(input.record, input.evidence, staged));
  });

  it("enforces decision and certificate windows and result age", () => {
    const input = fixture(setup, genesis);
    const clock = requireFixture(input.evidence.clock);
    clock.evidence = paired(start);
    preflightAllowed(input);
    clock.evidence = paired(start - 1n);
    preflightDenied(input);
    clock.evidence = paired(end - 21n);
    preflightAllowed(input);
    clock.evidence = paired(end - 20n);
    preflightDenied(input);
    clock.evidence = paired(now);
    const staged = requireFixture(input.staged);
    staged.clocks = paired(now - second);
    denied(proposeCertificateChange(input.record, input.evidence, staged));

    const shortPath = structuredClone(material);
    shortPath.windows[1].notAfterSeconds = startSeconds + 10n;
    const shortChain = fixture(setup, genesis, shortPath);
    const shortClock = requireFixture(shortChain.evidence.clock);
    shortClock.evidence = paired(now - 21n);
    preflightAllowed(shortChain);
    shortClock.evidence = paired(now - 20n);
    preflightDenied(shortChain);

    const retiring = fixture(retire, first);
    requireFixture(retiring.evidence.clock).evidence = sample(service, end);
    preflightDenied(retiring);
  });

  it("rejects executable evidence fields without reading them", () => {
    const input = fixture(setup, genesis);
    let touched = false;
    const evidence = {
      ...input.evidence,
      get candidate() {
        touched = true;
        throw new Error("synthetic credential marker");
      },
    };
    denied(preflightCertificateChange(input.record, evidence));
    expect(touched).toBe(false);
  });
});
