// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import {
  certificateChangeCommitment,
  type CertificateChangeEvidence,
  type CertificateCheckpoint,
  type StagedRequalification,
} from "./certificate-change-evidence.ts";
import type {
  IssuerClockPolicy,
  SigningClockPolicy,
  SigningClockSample,
} from "./clock-bounds.ts";
import { createOwnerDecision, type OwnerDecision } from "./owner-decision.ts";
import { createOwnerDecisionVerifier } from "./owner-verification.ts";
import { readSealQualificationReport } from "./qualification-report.ts";
import {
  encodeReport,
  generateCertificates,
  policySha256,
  runtimeSha256,
  sha256,
} from "./qualification-report-test-fixtures.ts";

export const scope = {
  deploymentId: "10000000-0000-0000-0000-000000000001",
  companyId: "20000000-0000-0000-0000-000000000002",
  purpose: "document-seal",
} as const;
let operationSequence = 0;
const attemptId = "40000000-0000-0000-0000-000000000004";
export const supervisorEpoch = "50000000-0000-0000-0000-000000000005";
const startSeconds = 1_700_000_000n;
export const second = 1_000_000_000n;
export const start = startSeconds * second;
export const end = start + 60n * second;
export const now = start + 10n * second;
export const previousPin = "9".repeat(64);
export const previousKey = "8".repeat(64);
type CandidateEvidence = NonNullable<CertificateChangeEvidence["candidate"]>;
type Material = CandidateEvidence["approved"]["material"];

export function makeQualification(
  timing = { start, now },
  selfSignedOnly = false,
) {
  const { leaf, intermediate, root, selfSigned, keySha256 } =
    generateCertificates();

  function checkedAt(
    time: bigint,
    changes: Partial<Parameters<typeof encodeReport>[0]> = {},
  ) {
    const bytes = encodeReport({
      certificates: selfSignedOnly ? [selfSigned] : [leaf, intermediate, root],
      keySha256,
      time,
      ...changes,
    });
    return requireFixture(
      readSealQualificationReport(
        bytes,
        sha256(bytes),
        runtimeSha256,
        policySha256,
      ),
    );
  }

  const retained = checkedAt(timing.start / 1_000_000n);
  const fresh = checkedAt((timing.now / second - 1n) * 1_000n);
  const { ownerCandidate } = retained;
  const material: Material = {
    bundleSha256: ownerCandidate.bundleSha256,
    leafPinSha256: ownerCandidate.leafPinSha256,
    certificateSetSha256: ownerCandidate.certificateSetSha256,
    qualificationReportSha256: ownerCandidate.qualificationReportSha256,
    sealProfile: ownerCandidate.sealProfile,
    keyIdentitySha256: retained.keyIdentitySha256,
    runtimeSha256,
    policySha256,
    windows: retained.windows.map((window) => ({ ...window })),
  };

  return { retained, fresh, material, checkedAt, selfSigned };
}

export const qualification = makeQualification();
export const alternateQualification = makeQualification();
export const { material } = qualification;
export const pin = material.leafPinSha256;
const activationFields = qualification.retained.ownerCandidate;
export const genesis: CertificateCheckpoint = {
  scope,
  generation: "0",
  recordSha256: "2".repeat(64),
  active: null,
  lastDeactivation: null,
  lastRevocation: null,
};
export const first: CertificateCheckpoint = {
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
export const service: SigningClockPolicy = {
  clockId: "service",
  continuityId: "service-boot",
  referenceId: "reference",
  maxReferenceAgeNs: second,
  maxUncertaintyNs: 10n,
  maxCounterSkewNs: 0n,
  maxDriftPpb: 0n,
};
export const issuer: SigningClockPolicy = {
  ...service,
  clockId: "issuer",
  continuityId: "issuer-boot",
};
export const pairPolicy: IssuerClockPolicy = {
  service,
  issuer,
  observerId: "observer",
  observerContinuityId: "observer-boot",
  maxObservationAgeNs: 100n,
  observerMaxDriftPpb: 0n,
  relation: "service-then-issuer",
};

export function sample(
  policy: SigningClockPolicy,
  utcNs: bigint,
  progress = 0n,
): SigningClockSample {
  const qualified = {
    clockId: policy.clockId,
    continuityId: policy.continuityId,
    utcNs: utcNs - 100n,
    elapsedNs: 100n + progress,
    elapsedErrorNs: 0n,
    monotonicNs: 100n + progress,
    captureErrorNs: 0n,
  };
  return {
    referenceId: "reference",
    referenceObservedAtNs: 90n + progress,
    referenceErrorNs: 0n,
    qualified,
    current: {
      ...qualified,
      utcNs,
      elapsedNs: 200n + progress,
      monotonicNs: 200n + progress,
    },
  };
}

export function paired(
  utcNs: bigint,
  observerProgress = 1_000n,
  serviceProgress = observerProgress,
  issuerProgress = observerProgress,
) {
  function capture(offset: bigint) {
    const elapsed = observerProgress + offset;
    return { earliestElapsedNs: elapsed, latestElapsedNs: elapsed };
  }
  return {
    observerId: "observer",
    observerContinuityId: "observer-boot",
    serviceCapture: capture(10n),
    issuerCapture: capture(20n),
    comparisonCapture: capture(30n),
    service: sample(service, utcNs, serviceProgress),
    issuer: sample(issuer, utcNs + 10n, issuerProgress),
  };
}

export function requireFixture<T>(result: T | null | undefined): T {
  if (result == null) {
    throw new Error("Fixture was denied.");
  }
  return result;
}

function createSyntheticOwner(ownerScope: CertificateCheckpoint["scope"]) {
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
      ...ownerScope,
      ownerId: "fixture_owner",
      approvalProfile: "ed25519-software-v1",
    };
    const verifier = requireFixture(
      createOwnerDecisionVerifier({ ...identity, ownerPublicKeySpkiDer }),
    );
    return { identity, privateKey, ownerKeySha256, verifier };
  } catch {
    throw new Error("Synthetic owner fixture failed.");
  }
}

const owner = createSyntheticOwner(scope);

export function verified(
  fields: Record<string, string>,
  state: CertificateCheckpoint,
  timing = { start, end },
) {
  try {
    const signer =
      state.scope.deploymentId === scope.deploymentId &&
      state.scope.companyId === scope.companyId
        ? owner
        : createSyntheticOwner(state.scope);
    const { identity, privateKey, ownerKeySha256, verifier } = signer;
    const suffix = (++operationSequence).toString(16).padStart(12, "0");
    const record = createOwnerDecision({
      ...identity,
      domain: "opencharter:document-seal:owner-decision",
      formatVersion: "1",
      ownerKeySha256,
      operationId: `30000000-0000-4000-8000-${suffix}`,
      expectedGeneration: state.generation,
      nextGeneration: (BigInt(state.generation) + 1n).toString(),
      decidedAtMs: ((timing.start + second) / 1_000_000n).toString(),
      notBeforeMs: (timing.start / 1_000_000n).toString(),
      notAfterMs: (timing.end / 1_000_000n).toString(),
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
  const { scope } = predecessor;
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

export function fixture(
  fields: Record<string, string>,
  predecessor: CertificateCheckpoint,
  reports: Pick<
    typeof qualification,
    "material" | "retained" | "fresh"
  > = qualification,
  timing = { start, end, now },
) {
  const { scope } = predecessor;
  const qualifiedMaterial = reports.material;
  const record = verified(fields, predecessor, timing);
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
      resolvedRevocationGeneration:
        predecessor.lastRevocation?.generation ?? null,
      latchedDecisionSha256: null,
    },
    target: historicalTarget(record.decision, predecessor, checkpointSha256),
    candidate: selecting
      ? {
          approved: {
            scope,
            material: structuredClone(qualifiedMaterial),
            qualifiedAtMs: reports.retained.qualifiedAtMs,
            report: reports.retained,
          },
          staged: {
            scope,
            material: structuredClone(qualifiedMaterial),
            bundleVersion,
            secretVersion,
            measuredBundleSha256: qualifiedMaterial.bundleSha256,
          },
          revocation: {
            scope,
            certificateSetSha256: qualifiedMaterial.certificateSetSha256,
            status: "clear",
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
      ? { policy: pairPolicy, evidence: paired(timing.now) }
      : { policy: service, evidence: sample(service, timing.now) },
  };
  const staged: StagedRequalification | undefined = selecting
    ? {
        bindingSha256,
        material: structuredClone(qualifiedMaterial),
        outcome: "qualified",
        report: reports.fresh,
        clocks: paired(timing.now - 1_000n, 0n),
      }
    : undefined;
  return { record, evidence, staged, decisionSha256, checkpointSha256 };
}

export const setup = {
  ...activationFields,
  operation: "setup",
  reason: "initial-setup",
};
export const replace = {
  ...activationFields,
  operation: "replace",
  reason: "planned-rotation",
  replacedVersion: "1",
};
export const reactivate = {
  ...activationFields,
  operation: "reactivate",
  reason: "resume-issuance",
};
const target = { targetVersion: "1", targetLeafPinSha256: previousPin };
export const retire = {
  ...target,
  operation: "retire",
  reason: "service-closure",
};
export const revoke = {
  ...target,
  operation: "revoke",
  reason: "suspected-compromise",
};
