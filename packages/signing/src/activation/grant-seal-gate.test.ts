// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { expect, it, vi } from "vitest";
import { grantSetFixture } from "../pdf/grant-signing-set.fixture.ts";
import { createPdfDrawingCancellation } from "../pdf/job-cancellation.ts";
import { id, writer } from "../pdf/signing-mark-preview.fixture.ts";
import { computeGrantSigningManifest } from "../pdf/standard-signing-manifest.ts";
import {
  readStagedGrantSigningSet,
  stageGrantSigningSet,
} from "../pdf/standard-signing-set.ts";
import { authority } from "../review-commitment.fixture.ts";
import { kinds } from "../review-grant-link.fixture.ts";
import { maxSigningMailboxBytes } from "../signing-mailbox.ts";
import { advanceReceiptAncestry } from "./certificate-change-ancestry.ts";
import { proposeCertificateChange } from "./certificate-change-eligibility.ts";
import {
  certificateChangeCommitment,
  type CertificateChangeReceipt,
} from "./certificate-change-evidence.ts";
import {
  first,
  fixture,
  makeQualification,
  paired,
  pairPolicy,
  replace,
  revoke,
  sample,
  service,
  supervisorEpoch,
} from "./certificate-change-test-fixtures.ts";
import { checkIssuerClocks } from "./clock-bounds.ts";
import { checkGrantSealAuthority } from "./grant-seal-authority.ts";
import { checkSealSelection } from "./standard-seal-evidence.ts";
import { runGrantSealPhase } from "./standard-seal-gate.ts";
import {
  checkGrantSealManifest,
  checkStandardSealManifest,
  readCheckedGrantSealManifest,
  readCheckedStandardSealManifest,
} from "./standard-seal-manifest.ts";

const sendTime = Date.UTC(2027, 0, 1, 10);
const issuedAtMs = sendTime + 1_000;
const expiresAtMs = sendTime + 60_000;
const dispatchAtMs = sendTime + 2_000;
const asOf = new Date(dispatchAtMs - 1).toISOString();
const observedAtMs = (dispatchAtMs - 2).toString();
const ns = (ms: number) => BigInt(ms) * 1_000_000n;
const sender = authority(900);
const administrator = authority(950);
type Adapters = Parameters<typeof runGrantSealPhase>[4];
type Binding = Parameters<Adapters["withAdmission"]>[2];

async function expectDeniedBeforeRosterSerialization(
  run: () => Promise<unknown>,
) {
  const stringify = vi.spyOn(JSON, "stringify");
  try {
    expect(await run()).toBeNull();
    expect(
      stringify.mock.calls.some(
        ([input]) =>
          Array.isArray(input) &&
          input[0] === "opencharter.signing.grant-seal-roster",
      ),
    ).toBe(false);
  } finally {
    stringify.mockRestore();
  }
}

function recordedChange(input: ReturnType<typeof fixture>) {
  const result = proposeCertificateChange(
    input.record,
    input.evidence,
    input.staged,
  );
  assert(result?.kind === "proposal");
  const {
    operationId,
    decisionSha256,
    bindingSha256,
    requalificationSha256,
    predecessor,
    successor,
    historical,
  } = result;
  const receipt: CertificateChangeReceipt = {
    operationId,
    decisionSha256,
    bindingSha256,
    requalificationSha256,
    transitionSha256: successor.recordSha256,
    predecessor,
    successor,
    historical,
  };
  return receipt;
}

function certificateSelection(companyId: string) {
  const scope = {
    ...first.scope,
    companyId,
  };
  const timing = {
    start: ns(sendTime - 20_000),
    now: ns(sendTime - 10_000),
    end: ns(sendTime + 40_000),
  };
  const reports = makeQualification(timing, true);
  const setup = fixture(
    { ...replace, ...reports.retained.ownerCandidate },
    { ...first, scope },
    reports,
    timing,
  );
  const receipt = recordedChange(setup);
  const revoking = fixture(revoke, receipt.successor, reports, timing);
  const revoked = recordedChange(revoking);
  const ancestry = advanceReceiptAncestry(receipt.successor, [
    { decision: revoking.record.decision, receipt: revoked },
  ]);
  const staged = setup.evidence.candidate?.staged;
  const transition = setup.evidence.liveTransition;
  const active = receipt.successor.active;
  assert(ancestry && active && staged && transition);
  assert.deepEqual(revoked.successor.active, active);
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
    recordSha256: receipt.successor.recordSha256,
    transitionAttemptId: transition.attemptId,
    supervisorEpoch: transition.supervisorEpoch,
  };
  const qualification = reports.retained;
  const checkpoint = revoked.successor;
  const locked = { checkpoint, receipt, binding, observedAtMs };
  const independent = {
    ownerRecord: setup.record,
    ancestry,
    facts: {
      checkpoint,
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
  };
  const certificateQualification = {
    scope,
    generation: checkpoint.generation,
    recordSha256: checkpoint.recordSha256,
    version: active.version,
    certificateSetSha256: qualification.ownerCandidate.certificateSetSha256,
    qualificationReportSha256:
      qualification.ownerCandidate.qualificationReportSha256,
  };
  return {
    checkpoint,
    qualification,
    certificateQualification,
    locked,
    independent,
  };
}

it.each(kinds)(
  "requires real T283 custody and current authenticated authority for %s",
  async (profile) => {
    const run = await grantSetFixture(
      profile,
      false,
      undefined,
      sender.membershipId,
    );
    const { attempt, journal, options, roster } = run;
    const { reviewInput, storedReview, history, checkpoint, submissions } =
      run.records;
    const selectedOrigin = journal.selectedOrigin;
    const sourceScope = {
      ...reviewInput.assignment.context,
      reviewCommitment: attempt.reviewCommitment,
    };
    const send = journal.rows[0];
    const decision = {
      ...sourceScope,
      action: "approve_send",
      administrator: sender,
      decidedAt: "2027-01-01T10:00:00.000001Z",
      operationId: id(901),
      evidenceId: send.event.evidenceId,
      eventSequence: send.event.sequence,
      eventDigest: send.digest,
    };
    const selection = certificateSelection(attempt.companyId);
    const certificate = selection.checkpoint;
    const { qualification, certificateQualification, locked, independent } =
      selection;
    const freeze = {
      scope: sourceScope,
      attemptId: attempt.attemptId,
      operationId: id(903),
      sendOperationId: decision.operationId,
      journalCount: checkpoint.count,
      journalHead: checkpoint.head,
      finalizationPurpose: "standard-document-seal",
      nonce: "ca".repeat(32),
      issuedAtMs,
      expiresAtMs,
      service: {
        deploymentId: certificate.scope.deploymentId,
        serviceId: id(905),
        serviceVersionId: id(906),
      },
    };
    const liveAuthorities = {
      reviewer: reviewInput.terms.reviewer,
      sender,
      sourceReviewer: selectedOrigin.binding.sourceReviewer,
    };
    const common = {
      review: reviewInput,
      storedReview,
      checkpoint,
      journal: journal.rows,
      history,
      submissions,
      selectedOrigin,
      envelopeKey: run.records.envelopeKey,
      freeze,
      decision,
      certificate,
      certificateQualification,
      qualification,
      grants: liveAuthorities,
      readCurrentRoster: () => ({
        input: { ...roster.live, asOf: "2027-01-01T10:00:01.001123Z" },
        keys: roster.keys,
      }),
      nowMs: () => issuedAtMs + 1,
    };
    type Records = Parameters<typeof computeGrantSigningManifest>[1];
    const owners: ReturnType<typeof createPdfDrawingCancellation>[] = [];
    const stage = async () => {
      const owner = createPdfDrawingCancellation();
      owners.push(owner);
      const attempt = Object.freeze({
        ...run.attempt,
        deadline: performance.now() + 15_000,
        owner: owner.signal,
      });
      const runtime = Object.freeze({});
      const staged = await stageGrantSigningSet(writer, {
        ...options,
        attempt,
        runtime,
        current: () => ({ attempt, runtime }),
        async open(request) {
          return { ...(await options.open(request)), attempt };
        },
      });
      assert(staged.success);
      return { staged, attempt, runtime, owner };
    };
    try {
      const initial = await stage();
      let retained: { records: Records; storedCommitment: string } | undefined;
      assert(
        await readStagedGrantSigningSet(
          initial.staged,
          initial.attempt,
          initial.runtime,
          (lease) => {
            const records = {
              ...common,
              runtime: initial.runtime,
              candidates: lease.slots.map(({ coverage, pixels, usage }) => ({
                companyId: attempt.companyId,
                envelopeId: attempt.envelopeId,
                reviewRevisionId: attempt.reviewRevisionId,
                attemptId: attempt.attemptId,
                documentSlot: pixels.documentSlot,
                documentId: pixels.documentId,
                sourceVersionId: pixels.documentVersionId,
                resourceId: id(420 + pixels.documentSlot),
                ciphertextVersionId: id(430 + pixels.documentSlot),
                byteLength: usage.bytes,
                fileSha256: coverage.fileSha256,
                frameSha256: coverage.coveredSha256,
              })),
            };
            const manifest = computeGrantSigningManifest(lease, records);
            assert(manifest.success);
            retained = { records, storedCommitment: manifest.manifestSha256 };
          },
        ),
      );
      const load = (runtime: object) => async () => {
        assert(retained);
        return { ...retained, records: { ...retained.records, runtime } };
      };
      const currentRoster = common.readCurrentRoster().input;
      const wrappedContact = currentRoster.parties[0].contact.wrappedContact;
      const malformedRosters = [
        new Uint8Array(maxSigningMailboxBytes + 1),
        {
          ...wrappedContact,
          ciphertext: Buffer.alloc(maxSigningMailboxBytes + 1).toString(
            "base64url",
          ),
        },
      ].map((wrappedContact) => ({
        ...currentRoster,
        parties: currentRoster.parties.map((party, index) =>
          index === 0
            ? { ...party, contact: { ...party.contact, wrappedContact } }
            : party,
        ),
      }));
      for (const input of malformedRosters) {
        const malformed = await stage();
        const loaded = await load(malformed.runtime)();
        await expectDeniedBeforeRosterSerialization(() =>
          checkGrantSealManifest(
            malformed.staged,
            malformed.attempt,
            malformed.runtime,
            async () => ({
              ...loaded,
              records: {
                ...loaded.records,
                readCurrentRoster: () => ({ input, keys: roster.keys }),
              },
            }),
          ),
        );
      }

      const live = await stage();
      const inputs = [live.attempt, live.runtime, load(live.runtime)] as const;
      const args = [live.staged, ...inputs] as const;
      expect(await checkStandardSealManifest(...args)).toBeNull();
      expect(
        await checkGrantSealManifest({ ...live.staged }, ...inputs),
      ).toBeNull();
      const checked = await checkGrantSealManifest(...args);
      const manifest = readCheckedGrantSealManifest(checked);
      assert(checked && manifest && certificate.active);
      expect(await checkGrantSealManifest(...args)).toBeNull();
      expect(readCheckedGrantSealManifest({ ...checked })).toBeNull();

      const approval = {
        action: "approve-standard-seal",
        operationId: id(951),
        evidenceId: id(952),
        sessionId: id(953),
        administrator,
        scope: sourceScope,
        attemptId: attempt.attemptId,
        freezeOperationId: freeze.operationId,
        ...freeze.service,
        manifestSha256: manifest.manifestSha256,
        profile,
        originSha256: manifest.grant.originSha256,
        instrumentBindingSha256: manifest.grant.instrumentBindingSha256,
        partyBindingSha256: manifest.grant.partyBindingSha256,
        generation: certificate.generation,
        certificateVersion: certificate.active.version,
        leafPinSha256: certificate.active.leafPinSha256,
        slots: [1, 2],
        nonce: "db".repeat(32),
        decidedAtMs: issuedAtMs + 200,
        expiresAtMs,
      };
      const proof = {
        authority: {
          decision: approval,
          liveAuthorities,
          liveSession: {
            sessionId: approval.sessionId,
            companyId: attempt.companyId,
            administrator,
            role: "admin",
            issuedAtMs,
            expiresAtMs,
          },
        },
        roster: { ...roster.live, asOf },
      };
      const state = {
        proof: proof as unknown,
        cancel: false,
        lost: false,
        settlement: "pending",
        wrongPermit: false,
      };
      const operation = vi.fn();
      let originalPermit = Object.freeze({});
      const consumedPermits = new Set<object>();
      const admissions = new Map<
        object,
        { phase: Binding["phase"]; slot: number | null }
      >();
      const permitIssued = vi.fn();
      const adapters: Adapters = {
        policy: {
          runtimeSha256: qualification.runtimeSha256,
          policySha256: qualification.policySha256,
          maximumSelectionAgeMs: 10,
          controlClock: service,
          issuerClock: pairPolicy,
        },
        readPrimary: async () => locked,
        readIndependent: async () => independent,
        async withAdmission(original, permit, binding, run) {
          const admitted = admissions.get(original);
          const commit = admitted?.phase === "commit-publication";
          if (
            admitted?.phase !== binding.phase ||
            admitted.slot !== binding.slot ||
            permit !== (commit ? originalPermit : null) ||
            (permit !== null && consumedPermits.has(permit)) ||
            (admitted.phase === "handoff-publication" &&
              state.settlement !== "confirmed")
          ) {
            return "blocked";
          }
          const admission = {
            binding,
            admissionId: id(954),
            state: "open",
            issuedAtMs,
            expiresAtMs,
          };
          await run(admission, async (use) => {
            const currentPermit = commit
              ? {
                  binding: state.wrongPermit
                    ? { ...binding, transactionId: id(998) }
                    : binding,
                  permitId: id(955),
                  admissionId: admission.admissionId,
                  issuedAtMs: dispatchAtMs - 1,
                  expiresAtMs: dispatchAtMs + 1,
                }
              : null;
            if (currentPermit) permitIssued();
            if (state.cancel || !admissions.delete(original)) return;
            if (permit) consumedPermits.add(permit);
            const clocks =
              binding.phase === "issue-slot"
                ? paired(ns(dispatchAtMs))
                : sample(service, ns(dispatchAtMs));
            await use({
              admission,
              permit: currentPermit,
              clocks,
              grantAuthority: state.proof,
            });
            if (commit) {
              state.settlement = state.lost ? "uncertain" : "confirmed";
            }
          });
          return state.settlement === "uncertain" ? "blocked" : "settled";
        },
      };
      const request = {
        scope: certificate.scope,
        purpose: "standard-document-seal",
        attemptId: attempt.attemptId,
        manifestSha256: manifest.manifestSha256,
        profile,
        sealOperationId: approval.operationId,
        operationId: id(956),
        supervisorEpoch,
      };
      const phase = (
        action: Binding["phase"] = "issue-slot",
        changes: Readonly<Record<string, unknown>> = {},
        handle: unknown = checked,
      ) => {
        const original = Object.freeze({});
        const slot = action === "issue-slot" ? 2 : null;
        admissions.set(original, { phase: action, slot });
        const commit = action === "commit-publication";
        return runGrantSealPhase(
          handle,
          {
            ...request,
            phase: action,
            slot,
            transactionId: commit ? id(957) : null,
            ...changes,
          },
          original,
          commit ? originalPermit : null,
          adapters,
          operation,
        );
      };
      expect(readCheckedStandardSealManifest(checked)).toBeNull();
      expect(await phase("issue-slot", {}, manifest.manifestSha256)).toBeNull();
      expect(await phase("issue-slot", {}, { ...checked })).toBeNull();
      const otherProfile =
        profile === "posted-equity-grant"
          ? "pending-equity-grant"
          : "posted-equity-grant";
      expect(await phase("issue-slot", { profile: otherProfile })).toBeNull();
      expect(await phase("issue-slot", { slot: 3 })).toBeNull();
      expect(await phase("issue-slot", { slot: 1 })).toBeNull();
      locked.checkpoint = locked.receipt.successor;
      expect(await phase()).toBeNull();
      locked.checkpoint = certificate;
      for (const changes of [
        { ...proof, authority: { ...proof.authority, decision } },
        {
          ...proof,
          authority: {
            ...proof.authority,
            decision: { ...approval, slots: [2, 1] },
          },
        },
        {
          ...proof,
          authority: {
            ...proof.authority,
            decision: {
              ...approval,
              instrumentBindingSha256: "aa".repeat(32),
            },
          },
        },
        {
          ...proof,
          authority: {
            ...proof.authority,
            liveSession: {
              ...proof.authority.liveSession,
              expiresAtMs: dispatchAtMs,
            },
          },
        },
        {
          ...proof,
          roster: { ...roster.withReplacementHolderContact(id(958)), asOf },
        },
      ]) {
        state.proof = changes;
        expect(await phase()).toBeNull();
      }
      for (const roster of malformedRosters) {
        state.proof = { ...proof, roster: { ...roster, asOf } };
        await expectDeniedBeforeRosterSerialization(() => phase());
      }
      expect(operation).not.toHaveBeenCalled();
      state.proof = proof;
      expect(
        checkSealSelection(manifest, locked, independent, adapters.policy),
        "current certificate and ancestry",
      ).toEqual([Number(observedAtMs), Number(observedAtMs)]);
      expect(
        checkGrantSealAuthority(manifest, request, proof),
        "current grant seal authority",
      ).not.toBeNull();
      expect(() =>
        checkIssuerClocks(
          pairPolicy,
          paired(ns(dispatchAtMs)),
          {
            notBeforeMs: (dispatchAtMs - 1).toString(),
            notAfterMs: (dispatchAtMs + 8).toString(),
          },
          qualification.windows,
        ),
      ).not.toThrow();
      expect(await phase()).toBe(true);
      expect(operation).toHaveBeenLastCalledWith(
        expect.objectContaining({
          profile,
          phase: "issue-slot",
          slot: 2,
          generation: "3",
          certificateVersion: "2",
        }),
      );

      state.wrongPermit = true;
      expect(await phase("commit-publication")).toBeNull();
      state.wrongPermit = false;
      originalPermit = Object.freeze({});
      permitIssued.mockClear();
      state.cancel = true;
      expect(await phase("commit-publication")).toBeNull();
      expect(permitIssued).toHaveBeenCalledTimes(1);
      expect(operation).toHaveBeenCalledTimes(1);
      state.cancel = false;
      state.lost = true;
      expect(await phase("commit-publication")).toBeNull();
      expect(operation).toHaveBeenCalledTimes(2);
      expect(await phase("commit-publication")).toBeNull();
      expect(await phase("handoff-publication")).toBeNull();
      expect(operation).toHaveBeenCalledTimes(2);
      state.settlement = "confirmed";
      expect(await phase("handoff-publication")).toBe(true);

      const substituted = await stage();
      const substitutedRecords = await load(substituted.runtime)();
      expect(
        await checkGrantSealManifest(
          substituted.staged,
          substituted.attempt,
          substituted.runtime,
          async () => ({
            ...substitutedRecords,
            records: {
              ...substitutedRecords.records,
              submissions: run.replace(false),
            },
          }),
        ),
      ).toBeNull();
      const retired = await stage();
      expect(
        await checkGrantSealManifest(
          retired.staged,
          retired.attempt,
          retired.runtime,
          async () => {
            retired.owner.revoke();
            return load(retired.runtime)();
          },
        ),
      ).toBeNull();
    } finally {
      for (const owner of owners) owner.revoke();
      run.dispose();
    }
  },
  30_000,
);
