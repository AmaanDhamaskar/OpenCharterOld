// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { proposeCertificateChange } from "../activation/certificate-change-eligibility.ts";
import { certificateChangeCommitment } from "../activation/certificate-change-evidence.ts";
import {
  fixture,
  genesis,
  makeQualification,
  pairPolicy,
  sample,
  second,
  service,
  supervisorEpoch,
} from "../activation/certificate-change-test-fixtures.ts";
import {
  policySha256,
  runtimeSha256,
} from "../activation/qualification-report-test-fixtures.ts";
import { runStandardSealPhase } from "../activation/standard-seal-gate.ts";
import { requireFixture } from "./isolated-session.ts";
import type { StandardFreezeReply } from "./isolated-standard-freeze.ts";

type SealAdapters = Parameters<typeof runStandardSealPhase>[4];
type Window = {
  id: string;
  issuedAtMs: number;
  expiresAtMs: number;
};
type Permit = Window & { transactionId: string };

export function isolatedStandardSupervisor(
  freeze: StandardFreezeReply["freeze"],
) {
  const scope = {
    companyId: freeze.scope.companyId,
    deploymentId: freeze.service.deploymentId,
    purpose: "document-seal",
  } as const;
  const now = BigInt(Math.floor(freeze.issuedAtMs / 1_000) - 1) * second;
  const start = now - 10n * second;
  const end = BigInt(freeze.expiresAtMs) * 1_000_000n;
  const reports = makeQualification({ start, now }, true);
  const { retained: qualification, material } = reports;
  const selected = fixture(
    {
      ...qualification.ownerCandidate,
      operation: "setup",
      reason: "initial-setup",
    },
    { ...genesis, scope },
    reports,
    { start, end, now },
  );
  const change = proposeCertificateChange(
    selected.record,
    selected.evidence,
    selected.staged,
  );
  requireFixture(change?.kind === "proposal" && change.successor.active);
  const { successor: certificate, historical, ...transition } = change;
  const active = certificate.active;
  const staged = selected.evidence.candidate?.staged;
  const live = selected.evidence.liveTransition;
  requireFixture(active && staged && live);
  const receipt = {
    operationId: transition.operationId,
    decisionSha256: transition.decisionSha256,
    bindingSha256: transition.bindingSha256,
    requalificationSha256: transition.requalificationSha256,
    predecessor: transition.predecessor,
    successor: certificate,
    historical,
    transitionSha256: certificate.recordSha256,
  };
  const key = {
    scope,
    version: active.version,
    leafPinSha256: active.leafPinSha256,
    keyIdentitySha256: active.keyIdentitySha256,
    bundleVersion: staged.bundleVersion,
    secretVersion: staged.secretVersion,
  };
  const binding = {
    ...key,
    operationId: receipt.operationId,
    recordSha256: certificate.recordSha256,
    transitionAttemptId: live.attemptId,
    supervisorEpoch,
  };
  const observedAt = () => (Date.now() - 2).toString();
  const tickets = new WeakMap<
    object,
    {
      window: Window;
      permit: Readonly<Permit> | null;
      close: () => Promise<void>;
      isOpen: () => boolean;
      track: (dispatch: Promise<void>) => void;
    }
  >();
  function admit(window: Window, permit: Permit | null = null) {
    const admission = Object.freeze({});
    let open = true;
    let inFlight: Promise<void> | undefined;
    const close = async () => {
      if (inFlight) await inFlight.catch(() => {});
      open = false;
    };
    if (permit) Object.freeze(permit);
    tickets.set(admission, {
      window: Object.freeze({ ...window }),
      permit,
      close,
      isOpen: () => open,
      track: (dispatch) => {
        inFlight = dispatch;
      },
    });
    return { admission, permit, close };
  }
  const seal: SealAdapters = {
    policy: {
      runtimeSha256,
      policySha256,
      maximumSelectionAgeMs: 10_000,
      controlClock: service,
      issuerClock: pairPolicy,
    },
    async readPrimary() {
      return {
        checkpoint: certificate,
        receipt,
        binding,
        observedAtMs: observedAt(),
      };
    },
    async readIndependent() {
      return {
        ownerRecord: selected.record,
        facts: {
          checkpoint: certificate,
          binding,
          receiptSha256: certificateChangeCommitment("receipt", receipt),
          journal: "idle",
          incident: "clear",
          settlement: "reconciled",
          custody: {
            ...key,
            measuredBundleSha256: staged.material.bundleSha256,
            certificateSetSha256: staged.material.certificateSetSha256,
          },
          revocation: {
            scope,
            status: "clear",
            certificateSetSha256: staged.material.certificateSetSha256,
          },
          observedAtMs: observedAt(),
        },
      };
    },
    async withAdmission(original, permit, expected, use) {
      const ticket = tickets.get(original);
      if (!ticket || ticket.permit !== permit) return "blocked";
      tickets.delete(original);
      const { window, isOpen, track } = ticket;
      const admission = {
        binding: expected,
        admissionId: window.id,
        state: "open",
        issuedAtMs: window.issuedAtMs,
        expiresAtMs: window.expiresAtMs,
      };
      let settled = false;
      try {
        await use(admission, async (dispatch) => {
          if (!isOpen()) return;
          const current = ticket.permit;
          if (current && current.transactionId !== expected.transactionId)
            return;
          const result = dispatch({
            admission,
            permit: current && {
              binding: expected,
              admissionId: window.id,
              permitId: current.id,
              issuedAtMs: current.issuedAtMs,
              expiresAtMs: current.expiresAtMs,
            },
            clocks: sample(service, BigInt(Date.now()) * 1_000_000n),
          });
          track(result);
          await result;
          settled = true;
        });
      } finally {
        await ticket.close();
      }
      return settled ? "settled" : "blocked";
    },
  };
  const certificateQualification = {
    scope,
    generation: certificate.generation,
    recordSha256: certificate.recordSha256,
    version: active.version,
    certificateSetSha256: material.certificateSetSha256,
    qualificationReportSha256: material.qualificationReportSha256,
  };
  return {
    scope,
    certificate,
    qualification,
    certificateQualification,
    certificateFacts: [
      certificate.generation,
      active.version,
      active.leafPinSha256,
      active.keyIdentitySha256,
      certificate.recordSha256,
      material.certificateSetSha256,
      material.qualificationReportSha256,
      runtimeSha256,
      policySha256,
      supervisorEpoch,
    ],
    seal,
    admit,
    newAdmission(expiresAtMs: number) {
      return admit({
        id: randomUUID(),
        issuedAtMs: Math.max(freeze.issuedAtMs, Date.now() - 2),
        expiresAtMs,
      }).admission;
    },
  };
}
