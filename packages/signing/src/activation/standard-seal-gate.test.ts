// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { expect, it, vi } from "vitest";
import { proposeCertificateChange } from "./certificate-change-eligibility.ts";
import {
  certificateChangeCommitment,
  type CertificateChangeReceipt,
} from "./certificate-change-evidence.ts";
import {
  alternateQualification,
  end,
  fixture,
  genesis,
  now,
  paired,
  pairPolicy,
  qualification,
  replace,
  sample,
  scope,
  service,
  setup,
  start,
  supervisorEpoch,
} from "./certificate-change-test-fixtures.ts";
import type { StandardSealManifest } from "./standard-seal-evidence.ts";
import { runStandardSealPhase } from "./standard-seal-gate.ts";

const { manifests } = vi.hoisted(() => ({
  manifests: new WeakMap<object, StandardSealManifest>(),
}));
vi.mock("./standard-seal-manifest.ts", async (original) => ({
  ...(await original<typeof import("./standard-seal-manifest.ts")>()),
  readCheckedStandardSealManifest: (handle: object) =>
    manifests.get(handle) ?? null,
}));

const uid = (n: number) =>
  `10000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const milliseconds = (value: bigint) => Number(value / 1_000_000n);
const observedAtMs = (milliseconds(now) - 2).toString();
const manifestSha256 = "4".repeat(64);
type Adapters = Parameters<typeof runStandardSealPhase>[4];
type Binding = Parameters<Adapters["withAdmission"]>[2];
type Action = Binding["phase"];

function recordedActivation(replacement: boolean) {
  const initial = fixture(setup, genesis);
  const first = proposeCertificateChange(
    initial.record,
    initial.evidence,
    initial.staged,
  );
  assert(first?.kind === "proposal");
  const report = replacement ? alternateQualification : qualification;
  const selected = replacement
    ? fixture(
        { ...replace, ...report.retained.ownerCandidate },
        first.successor,
        report,
      )
    : initial;
  const change = replacement
    ? proposeCertificateChange(
        selected.record,
        selected.evidence,
        selected.staged,
      )
    : first;
  assert(change?.kind === "proposal");
  const {
    operationId,
    decisionSha256,
    bindingSha256,
    requalificationSha256,
    predecessor,
    successor,
    historical,
  } = change;
  const receipt: CertificateChangeReceipt = {
    operationId,
    decisionSha256,
    bindingSha256,
    requalificationSha256,
    predecessor,
    successor,
    historical,
    transitionSha256: successor.recordSha256,
  };
  const staged = selected.evidence.candidate?.staged;
  const transition = selected.evidence.liveTransition;
  assert(staged && transition && successor.active);
  const key = {
    scope,
    version: successor.active.version,
    leafPinSha256: successor.active.leafPinSha256,
    keyIdentitySha256: successor.active.keyIdentitySha256,
    bundleVersion: staged.bundleVersion,
    secretVersion: staged.secretVersion,
  };
  const binding = {
    ...key,
    operationId,
    recordSha256: successor.recordSha256,
    transitionAttemptId: transition.attemptId,
    supervisorEpoch: transition.supervisorEpoch,
  };
  return {
    report: report.retained,
    locked: { checkpoint: successor, receipt, binding, observedAtMs },
    independent: {
      ownerRecord: selected.record,
      facts: {
        checkpoint: successor,
        binding: structuredClone(binding),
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
        observedAtMs,
      },
    },
  };
}

function scenario(action: Action = "issue-slot", replacement = false) {
  const { locked, independent, report } = recordedActivation(replacement);
  const attemptId = uid(20);
  const handle = Object.freeze({});
  const original = Object.freeze({});
  const originalPermit =
    action === "commit-publication" ? Object.freeze({}) : null;
  const request = {
    scope,
    purpose: "standard-document-seal",
    manifestSha256,
    attemptId,
    operationId: uid(21),
    supervisorEpoch,
    phase: action,
    slot: action === "issue-slot" ? 2 : null,
    transactionId: action === "commit-publication" ? uid(22) : null,
  };
  manifests.set(handle, {
    manifestSha256,
    certificate: locked.checkpoint,
    qualification: report,
    slots: [1, 2],
    freeze: {
      scope: {
        companyId: scope.companyId,
        envelopeId: uid(23),
        reviewRevisionId: uid(24),
        reviewRevisionNumber: 1,
        reviewCommitment: "7".repeat(64),
        purpose: "signing",
        mode: "standard",
      },
      attemptId,
      operationId: uid(25),
      sendOperationId: uid(26),
      finalizationPurpose: "standard-document-seal",
      journalCount: 5,
      journalHead: "8".repeat(64),
      nonce: "9".repeat(64),
      issuedAtMs: milliseconds(start),
      expiresAtMs: milliseconds(end),
      service: {
        deploymentId: scope.deploymentId,
        serviceId: uid(27),
        serviceVersionId: uid(28),
      },
    },
  });
  const state = {
    closed: false,
    closeBeforeDispatch: false,
    closeAfterDispatch: false,
    unresolved: false,
    consumed: false,
    replayDispatch: false,
    newEpoch: false,
    wrongPermitTransaction: false,
    expiredPermit: false,
    clockNs: now,
  };
  const operate = vi.fn();
  const adapters: Adapters = {
    policy: {
      runtimeSha256: report.runtimeSha256,
      policySha256: report.policySha256,
      maximumSelectionAgeMs: 10,
      controlClock: service,
      issuerClock: pairPolicy,
    },
    readPrimary: async () => locked,
    readIndependent: async () => independent,
    async withAdmission(handle, permit, expected, run) {
      if (
        handle !== original ||
        permit !== originalPermit ||
        state.closed ||
        state.unresolved
      ) {
        return "blocked";
      }
      const lifetime = {
        issuedAtMs: milliseconds(start),
        expiresAtMs: milliseconds(end),
      };
      const admissionId = uid(29);
      const admission = {
        binding: expected,
        admissionId,
        state: "open",
        ...lifetime,
      };
      await run(admission, async (use) => {
        if (state.closeBeforeDispatch) state.closed = true;
        if (state.closed || state.consumed) return;
        state.consumed = true;
        const permit = originalPermit && {
          binding: state.wrongPermitTransaction
            ? { ...expected, transactionId: uid(31) }
            : expected,
          permitId: uid(30),
          admissionId,
          issuedAtMs: milliseconds(now) - 1,
          expiresAtMs: milliseconds(now) + (state.expiredPermit ? 0 : 1),
        };
        const current = state.newEpoch
          ? { ...admission, binding: { ...expected, supervisorEpoch: uid(32) } }
          : admission;
        const clocks =
          action === "issue-slot"
            ? paired(state.clockNs)
            : sample(service, state.clockNs);
        await use({ admission: current, permit, clocks });
        if (state.replayDispatch) {
          await use({ admission: current, permit, clocks });
        }
        if (state.closeAfterDispatch) state.closed = true;
      });
      return state.closed || state.unresolved ? "blocked" : "settled";
    },
  };
  const run = (
    changes: Partial<typeof request> = {},
    admitted: object = original,
    permit: object | null = originalPermit,
    checked = handle,
  ) =>
    runStandardSealPhase(
      checked,
      { ...request, ...changes },
      admitted,
      permit,
      adapters,
      operate,
    );
  return { run, operate, locked, independent, state };
}

it.each([false, true])(
  "accepts an exact recorded T151 selection (replacement %s)",
  async (replacement) => {
    const cases = scenario("issue-slot", replacement);
    expect(await cases.run()).toBe(true);
    expect(cases.operate).toHaveBeenCalledTimes(1);
    expect(await cases.run()).toBeNull();
  },
);

it("rejects a crossed request or lost original authority", async () => {
  const cases = scenario();
  for (const changes of [
    { scope: { ...scope, companyId: uid(42) } },
    { scope: { ...scope, deploymentId: uid(42) } },
    { purpose: "secure-send" },
    { manifestSha256: "5".repeat(64) },
    { attemptId: uid(42) },
    { slot: 3 },
  ]) {
    expect(await cases.run(changes)).toBeNull();
  }
  expect(await cases.run({}, {})).toBeNull();
  expect(await cases.run({}, undefined, undefined, {})).toBeNull();
  cases.state.newEpoch = true;
  expect(await cases.run()).toBeNull();
  expect(cases.operate).not.toHaveBeenCalled();
});

it.each([
  "proposal",
  "generation",
  "history",
  "leaf",
  "binding",
  "custody",
  "revocation",
  "transition",
  "settlement",
  "incident",
  "stale",
  "expiry",
  "clock",
])("denies %s evidence before issuer dispatch", async (failure) => {
  const cases = scenario();
  const {
    locked,
    independent: { facts },
    state,
  } = cases;
  switch (failure) {
    case "proposal":
      Object.assign(locked.receipt, { kind: "proposal" });
      break;
    case "generation":
      locked.checkpoint = { ...locked.checkpoint, generation: "2" };
      break;
    case "history":
      facts.receiptSha256 = "5".repeat(64);
      break;
    case "leaf":
      locked.binding.leafPinSha256 = "5".repeat(64);
      break;
    case "binding":
      locked.binding.secretVersion = uid(45);
      break;
    case "custody":
      facts.custody.bundleVersion = uid(45);
      break;
    case "revocation":
      facts.revocation.status = "revoked";
      break;
    case "transition":
      facts.journal = "commit-armed";
      break;
    case "settlement":
      facts.settlement = "unknown";
      break;
    case "incident":
      facts.incident = "latched";
      break;
    case "stale":
      locked.observedAtMs = (milliseconds(now) - 10).toString();
      break;
    case "expiry":
      state.clockNs = end;
      break;
    case "clock":
      state.clockNs = start - 1n;
      break;
  }
  expect(await cases.run()).toBeNull();
  expect(cases.operate).not.toHaveBeenCalled();
});

it("checks the original commit permit and closure before dispatch", async () => {
  const cases = scenario("commit-publication");
  expect(await cases.run({}, undefined, null)).toBeNull();
  expect(await cases.run({}, undefined, {})).toBeNull();
  cases.state.closeBeforeDispatch = true;
  expect(await cases.run()).toBeNull();
  expect(cases.operate).not.toHaveBeenCalled();
  for (const failure of ["wrongPermitTransaction", "expiredPermit"] as const) {
    const denied = scenario("commit-publication");
    denied.state[failure] = true;
    expect(await denied.run()).toBeNull();
    expect(denied.operate).not.toHaveBeenCalled();
  }
  const admitted = scenario("commit-publication");
  expect(await admitted.run()).toBe(true);
  expect(admitted.operate).toHaveBeenCalledTimes(1);
});

it("holds an uncertain dispatched commit and suppresses its handoff", async () => {
  const cases = scenario("commit-publication");
  cases.state.closeAfterDispatch = true;
  cases.operate.mockImplementationOnce(() => {
    cases.state.unresolved = true;
  });
  expect(await cases.run()).toBeNull();
  expect(cases.operate).toHaveBeenCalledTimes(1);
  cases.state.closed = false;
  expect(await cases.run()).toBeNull();
  expect(cases.operate).toHaveBeenCalledTimes(1);
});

it("allows one operation per dispatch callback", async () => {
  const cases = scenario("release-assembly");
  cases.state.replayDispatch = true;
  expect(await cases.run()).toBeNull();
  expect(cases.operate).toHaveBeenCalledTimes(1);
});
