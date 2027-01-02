// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { X509Certificate } from "node:crypto";
import { proposeCertificateChange } from "../activation/certificate-change-eligibility.ts";
import { certificateChangeCommitment } from "../activation/certificate-change-evidence.ts";
import {
  fixture,
  genesis,
  pairPolicy,
  sample,
  scope,
  service,
  supervisorEpoch,
} from "../activation/certificate-change-test-fixtures.ts";
import {
  encodeReport,
  policySha256,
  runtimeSha256,
} from "../activation/qualification-report-test-fixtures.ts";
import { readSealQualificationReport } from "../activation/qualification-report.ts";
import { checkStandardSealManifest } from "../activation/standard-seal-manifest.ts";
import { sealEnvelopePayload } from "../envelope-payloads.ts";
import { authority } from "../review-commitment.fixture.ts";
import {
  digestSigningEvent,
  SIGNING_EVENT_GENESIS,
  type SigningEvent,
} from "../signing-events.ts";
import { encodeStandardPdfFrame } from "../standard-pdf-frame.ts";
import { createPdfDrawingCancellation } from "./job-cancellation.ts";
import {
  encodeIssuedSealReservation,
  PDF_SEAL_PROFILE_V1,
} from "./seal-reservation.ts";
import { id, writer } from "./signing-mark-preview.fixture.ts";
import {
  assembleStandardSigningSet,
  hasAssembledStandardSigningSet,
  takeAssembledStandardSigningSet,
} from "./standard-signing-assembly.ts";
import { computeStandardSigningManifest } from "./standard-signing-manifest.ts";
import { digest, standardSetFixture } from "./standard-signing-set.fixture.ts";
import { stageStandardSigningSet } from "./standard-signing-set.ts";

type Input = Parameters<typeof assembleStandardSigningSet>[0];
type Adapters = Input["adapters"];
type Set = Awaited<ReturnType<typeof standardSetFixture>>;
type Lease = Parameters<Adapters["readManifest"]>[0];

const nativeMs = 1_900_000_000_000;
export const sendMs = nativeMs - 500;
export const issuedAtMs = nativeMs + 1_000;
export const nowMs = nativeMs + 5_000;
export const expiresAtMs = nativeMs + 45_000;
const administrator = authority(900);
const profile = PDF_SEAL_PROFILE_V1;

function journalFor(input: Set["fixture"]["input"]) {
  const { companyId, envelopeId, reviewRevisionId } = input.reviewInput.review;
  const sourceCommitment =
    input.history.signatures[0].signature.reviewCommitment;
  const actions = [
    {
      type: "send_authorized" as const,
      principalKind: "member" as const,
      principalId: administrator.membershipId,
      evidenceId: id(902),
    },
    ...input.history.signatures.flatMap(({ consent, signature }) =>
      [consent, signature].map(({ type, assignmentId, evidenceId }) => ({
        type,
        principalKind: "recipient" as const,
        principalId: assignmentId,
        evidenceId,
      })),
    ),
  ];
  let head = SIGNING_EVENT_GENESIS;
  const journal = actions.map((action, index) => {
    const event: SigningEvent = {
      version: 1,
      companyId,
      envelopeId,
      reviewRevisionId,
      sequence: index + 1,
      occurredAt: new Date(sendMs + index + 1).toISOString(),
      previousDigest: head,
      sourceCommitment,
      ...action,
    };
    const value = digestSigningEvent(event);
    assert(value);
    head = value;
    return { event, digest: value };
  });
  return {
    journal,
    checkpoint: { companyId, envelopeId, head, count: journal.length },
  };
}

/** The native export and assembly consume the same synthetic checked documents. */
export function assemblyDocuments() {
  return standardSetFixture(
    {
      companyId: scope.companyId,
      journalWithSend: true,
      expiresAt: new Date(expiresAtMs + 1_000).toISOString(),
    },
    (input) => journalFor(input).checkpoint.head,
  );
}

export function assemblyActivation(pem: string) {
  const leaf = new X509Certificate(pem);
  const certificates = [
    {
      der: Buffer.from(leaf.raw),
      window: [
        BigInt(leaf.validFromDate.getTime() / 1_000),
        BigInt(leaf.validToDate.getTime() / 1_000),
      ] as const,
    },
  ];
  const keySha256 = digest(
    leaf.publicKey.export({ format: "der", type: "spki" }),
  );
  function reportAt(time: number) {
    const bytes = encodeReport({ certificates, keySha256, time: BigInt(time) });
    const report = readSealQualificationReport(
      bytes,
      digest(bytes),
      runtimeSha256,
      policySha256,
    );
    assert(report);
    return report;
  }
  const retained = reportAt(nativeMs - 5_000);
  const fresh = reportAt(nativeMs + 4_000);
  const material = {
    bundleSha256: retained.ownerCandidate.bundleSha256,
    leafPinSha256: retained.ownerCandidate.leafPinSha256,
    certificateSetSha256: retained.ownerCandidate.certificateSetSha256,
    qualificationReportSha256:
      retained.ownerCandidate.qualificationReportSha256,
    sealProfile: retained.ownerCandidate.sealProfile,
    keyIdentitySha256: retained.keyIdentitySha256,
    runtimeSha256,
    policySha256,
    windows: retained.windows.map((window) => ({ ...window })),
  };
  const timing = {
    start: BigInt(nativeMs - 5_000) * 1_000_000n,
    now: BigInt(nowMs) * 1_000_000n,
    end: BigInt(expiresAtMs) * 1_000_000n,
  };
  const selected = fixture(
    { ...retained.ownerCandidate, operation: "setup", reason: "initial-setup" },
    genesis,
    { retained, fresh, material },
    timing,
  );
  const change = proposeCertificateChange(
    selected.record,
    selected.evidence,
    selected.staged,
  );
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
  const receipt = {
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
    supervisorEpoch,
  };
  const observedAtMs = (nowMs - 2).toString();
  return {
    retained,
    locked: { checkpoint: successor, receipt, binding, observedAtMs },
    independent: {
      ownerRecord: selected.record,
      facts: {
        checkpoint: successor,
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
        observedAtMs,
      },
    },
  };
}

type NativeObservation = {
  byteRange: readonly number[];
  coveredSha256: string;
  tokenSha256: string;
  fileSha256: string;
  cmsSha256: string;
  leafFingerprintSha256: string;
};
export type AssemblyEvidence = {
  leaf: string;
  first: string;
  second: string;
  observations: readonly NativeObservation[];
};
type Fault =
  | "incomplete"
  | "order"
  | "receipt"
  | "token"
  | "leaf"
  | "version"
  | "frame"
  | "artifact-version"
  | "candidate-artifact-accessor"
  | "candidate-frame-accessor"
  | "reopen-artifact-accessor"
  | "reopen-frame-accessor"
  | "key"
  | "inconsistent-records"
  | "committed-operation"
  | "committed-receipt"
  | "changed-input"
  | "cancelled-authentication"
  | "cancelled-before-authentication"
  | "cancelled-admission"
  | "revoked-reader"
  | "revoked-handoff"
  | "expired-handoff"
  | "stale"
  | "late"
  | "second-slot";

export type AssemblyCheck =
  | "documents"
  | "certificate"
  | "manifest"
  | "candidates"
  | "release"
  | "slot"
  | "layout"
  | "cms"
  | "result";

export async function runAssemblyFixture(
  evidence: AssemblyEvidence,
  faults: readonly Fault[],
  checking: (phase: AssemblyCheck) => void,
) {
  checking("documents");
  const set = await assemblyDocuments();
  const { fixture: drawings, runtime } = set;
  const { input, keyVersion } = drawings;
  const { reviewInput, storedReview, history } = input;
  const { checkpoint, journal } = journalFor(input);
  const reviewScope = {
    ...reviewInput.assignment.context,
    reviewCommitment: set.attempt.reviewCommitment,
  };
  const decision = {
    ...reviewScope,
    action: "approve_send",
    administrator,
    decidedAt: new Date(sendMs).toISOString().replace("Z", "001Z"),
    operationId: id(901),
    evidenceId: journal[0].event.evidenceId,
    eventSequence: 1,
    eventDigest: journal[0].digest,
  };
  const freeze = {
    scope: reviewScope,
    attemptId: set.attempt.attemptId,
    operationId: id(903),
    sendOperationId: decision.operationId,
    journalCount: checkpoint.count,
    journalHead: checkpoint.head,
    finalizationPurpose: "standard-document-seal",
    nonce: "ca".repeat(32),
    issuedAtMs,
    expiresAtMs,
    service: {
      deploymentId: scope.deploymentId,
      serviceId: id(905),
      serviceVersionId: id(906),
    },
  };
  checking("certificate");
  const selection = assemblyActivation(evidence.leaf);
  const { retained: qualification, locked, independent } = selection;
  const certificate = locked.checkpoint;
  assert(certificate.active);
  const certificateQualification = {
    scope,
    generation: certificate.generation,
    recordSha256: certificate.recordSha256,
    version: certificate.active.version,
    certificateSetSha256: qualification.ownerCandidate.certificateSetSha256,
    qualificationReportSha256:
      qualification.ownerCandidate.qualificationReportSha256,
  };
  const context = {
    mode: "standard",
    companyId: reviewScope.companyId,
    envelopeId: reviewScope.envelopeId,
    reviewRevisionId: reviewScope.reviewRevisionId,
  } as const;
  function candidateRow(
    lease: Lease,
    live: Lease["slots"][number],
    frameSha256: string,
  ) {
    const { documentSlot, documentId, documentVersionId } = live.pixels;
    return {
      companyId: context.companyId,
      envelopeId: context.envelopeId,
      reviewRevisionId: context.reviewRevisionId,
      attemptId: lease.attemptId,
      documentSlot,
      documentId,
      sourceVersionId: documentVersionId,
      resourceId: id(420 + documentSlot),
      ciphertextVersionId: id(430 + documentSlot),
      byteLength: live.usage.bytes,
      fileSha256: live.coverage.fileSha256,
      frameSha256,
    };
  }
  function protectCandidate(
    lease: Lease,
    live: Lease["slots"][number],
    bytes: Uint8Array,
  ) {
    const row = candidateRow(lease, live, "");
    const purpose = "seal-candidate";
    const protectedPdf = sealEnvelopePayload(
      input.envelopeKey,
      { ...context, resourceId: row.resourceId, purpose, keyVersion },
      bytes,
    );
    const stored = encodeStandardPdfFrame(protectedPdf, purpose, bytes.length);
    try {
      return {
        row: { ...row, frameSha256: stored.frameSha256 },
        frame: new Blob([stored.frame]),
      };
    } finally {
      stored.frame.fill(0);
    }
  }
  let alternate: ReturnType<typeof protectCandidate> | undefined;
  const candidates: ReturnType<typeof candidateRow>[] = [];
  const candidateFrames: Blob[] = [];
  const receipts: unknown[][] = [];
  const cmsHex = [evidence.first, evidence.second].map((cms) =>
    Buffer.from(cms, "base64").toString("hex"),
  );
  let manifestSha256 = "";
  checking("manifest");
  const initial = await stageStandardSigningSet(writer, set.options);
  assert(initial.success);
  const checked = await checkStandardSealManifest(
    initial,
    set.attempt,
    runtime,
    async (lease) => {
      for (const [index, slot] of lease.slots.entries()) {
        const used = await slot.transferPdf((source) => {
          const bytes = Uint8Array.from(
            { length: source.byteLength },
            (_, offset) => {
              const byte = source.byteAt(offset);
              assert(byte !== undefined);
              return byte;
            },
          );
          try {
            const { row, frame } = protectCandidate(lease, slot, bytes);
            candidateFrames.push(frame);
            candidates.push(row);
            if (index === 0 && faults.includes("inconsistent-records")) {
              alternate = protectCandidate(lease, slot, bytes);
              assert.notEqual(alternate.row.frameSha256, row.frameSha256);
            }
          } finally {
            bytes.fill(0);
          }
        });
        assert(used);
        const der = Buffer.from(cmsHex[index], "hex");
        try {
          const issued = await encodeIssuedSealReservation(profile, der);
          assert(issued);
          issued.token.fill(0);
          const row = candidates[index];
          const covered = slot.coverage.coveredSha256;
          const measured = evidence.observations[index];
          assert.equal(covered, measured.coveredSha256);
          assert.equal(issued.tokenSha256, measured.tokenSha256);
          receipts.push([
            row.documentSlot,
            row.documentId,
            row.sourceVersionId,
            row.resourceId,
            row.ciphertextVersionId,
            id(450 + index),
            id(460 + index),
            covered,
            issued.tokenSha256,
            digest(der),
          ]);
        } finally {
          der.fill(0);
        }
      }
      const measured = computeStandardSigningManifest(lease, records());
      assert(measured.success);
      manifestSha256 = measured.manifestSha256;
      return { records: records(), storedCommitment: manifestSha256 };
    },
  );
  assert(checked);
  const checkedManifest = checked;
  function records() {
    return {
      review: reviewInput,
      storedReview,
      checkpoint,
      journal,
      history,
      decision,
      freeze,
      grants: {
        reviewer: reviewInput.terms.reviewer,
        sender: administrator,
        governanceReviewer: null,
        governanceAuthor: null,
      },
      candidates,
      runtime,
      certificate,
      certificateQualification,
      qualification,
      nowMs: () => nowMs,
    };
  }
  const operation = {
    companyId: context.companyId,
    envelopeId: context.envelopeId,
    reviewRevisionId: context.reviewRevisionId,
    decisionId: id(471),
    operationId: id(472),
    attemptId: freeze.attemptId,
    manifestSha256,
    ownerId: id(473),
    operationAdmissionId: id(474),
    supervisorEpoch,
    serviceId: freeze.service.serviceId,
    serviceVersionId: freeze.service.serviceVersionId,
    certificateGeneration: certificate.generation,
    certificateVersion: certificate.active.version,
    leafFingerprintSha256: certificate.active.leafPinSha256,
    issuedAtMs,
    expiresAtMs,
  };

  async function run(fault?: Fault) {
    checking("candidates");
    let wall = nowMs;
    let committedReads = 0;
    let authorized = false;
    let accessorReads = 0;
    let protectedAccessorReads = 0;
    let protectedAccessorResponses = 0;
    let opened = 0;
    let layoutChecks = 0;
    let cmsChecks = 0;
    let admitted = 0;
    let operationReads = 0;
    let replacementClockReads = 0;
    let authenticationReaderAborted = false;
    let authenticationStagingRetired = false;
    let layoutReaderRetired = false;
    let layoutStagingRetired = false;
    const owner = createPdfDrawingCancellation();
    const caller = new AbortController();
    const operationOwner = new AbortController();
    const attempt = Object.freeze({
      ...set.attempt,
      owner: owner.signal,
      deadline: performance.now() + 15_000,
    });
    const result = await stageStandardSigningSet(writer, {
      ...set.options,
      attempt,
      current: () => ({ attempt, runtime }),
      open: async (selection) => ({
        ...(await set.options.open(selection)),
        attempt,
      }),
    });
    assert(result.success);
    const admissions = new WeakSet<object>();
    const reply = {
      decisionId: operation.decisionId,
      operationId: operation.operationId,
      attemptId: operation.attemptId,
      assemblyAuditId: id(475),
      phase: "authorize-assembly",
      slot: null,
      slots:
        fault === "order"
          ? receipts.slice().reverse()
          : fault === "incomplete"
            ? receipts.slice(0, 1)
            : receipts,
    };
    function observation(pdf: Parameters<Adapters["observeLayout"]>[0]) {
      const bytes = Uint8Array.from({ length: pdf.byteLength }, (_, offset) => {
        const byte = pdf.byteAt(offset);
        assert(byte !== undefined);
        return byte;
      });
      try {
        const fileSha256 = digest(bytes);
        const measured = evidence.observations.find(
          (row) => row.fileSha256 === fileSha256,
        );
        assert(measured);
        return measured;
      } finally {
        bytes.fill(0);
      }
    }
    function withProtectedAccessor<
      Output extends { artifact: object; frame: Blob },
    >(output: Output, key: "artifact" | "frame"): Output {
      protectedAccessorResponses++;
      return Object.defineProperty({ ...output }, key, {
        get() {
          protectedAccessorReads++;
          if (key === "artifact" || protectedAccessorReads === 1) {
            return output[key];
          }
          return new Blob([output.frame, new Uint8Array(1)]);
        },
      });
    }
    const adapters: Adapters = {
      seal: {
        policy: {
          runtimeSha256,
          policySha256,
          maximumSelectionAgeMs: 10,
          controlClock: service,
          issuerClock: pairPolicy,
        },
        readPrimary: async () => locked,
        readIndependent: async () => independent,
        async withAdmission(original, permit, binding, use) {
          if (permit || !admissions.delete(original)) return "blocked";
          const admission = {
            binding,
            admissionId: id(480 + admitted++),
            state: "open",
            issuedAtMs,
            expiresAtMs,
          };
          await use(admission, async (operate) => {
            const stale = fault === "stale" && binding.slot === 2;
            await operate({
              admission,
              permit: null,
              clocks: sample(
                service,
                BigInt(stale ? expiresAtMs : wall) * 1_000_000n,
              ),
            });
          });
          return "settled";
        },
      },
      async admission() {
        const admission = Object.freeze({});
        admissions.add(admission);
        return admission;
      },
      async readManifest() {
        const loaded = records();
        if (fault !== "inconsistent-records" || !authorized) return loaded;
        assert(alternate);
        const row = alternate.row;
        return {
          ...loaded,
          get candidates() {
            return accessorReads++ === 0
              ? candidates
              : [row, ...candidates.slice(1)];
          },
        };
      },
      async readProtectedCandidate(_operation, candidate) {
        const index = candidate.documentSlot - 1;
        const { row, frame } =
          alternate && candidate.frameSha256 === alternate.row.frameSha256
            ? alternate
            : { row: candidates[index], frame: candidateFrames[index] };
        const { resourceId, ciphertextVersionId, frameSha256 } = row;
        const output = {
          artifact: { resourceId, ciphertextVersionId, frameSha256 },
          frame,
        };
        if (fault === "candidate-artifact-accessor") {
          return withProtectedAccessor(output, "artifact");
        }
        if (fault === "candidate-frame-accessor") {
          return withProtectedAccessor(output, "frame");
        }
        return output;
      },
      async readOperation(signal) {
        operationReads++;
        if (fault === "changed-input") {
          await Promise.resolve();
          request.attempt = Object.freeze({ ...attempt });
          request.runtime = Object.freeze({ ...runtime });
          request.nowMs = () => {
            replacementClockReads++;
            return wall;
          };
        }
        if (fault === "cancelled-authentication") {
          await Promise.resolve();
          caller.abort();
          authenticationReaderAborted = signal?.aborted === true;
          authenticationStagingRetired = owner.signal.aborted;
        }
        return { operation, admissionSignal: operationOwner.signal };
      },
      async authorize() {
        checking("release");
        authorized = true;
        return reply;
      },
      async readCommittedRelease() {
        committedReads++;
        if (fault === "committed-operation" && committedReads === 2) {
          return {
            operation: { ...operation, operationAdmissionId: id(496) },
            reply,
          };
        }
        if (fault === "committed-receipt" && committedReads === 3) {
          const changed = [...receipts[1]];
          changed[5] = id(497);
          return {
            operation,
            reply: { ...reply, slots: [receipts[0], changed] },
          };
        }
        if (fault === "expired-handoff" && committedReads === 3) {
          wall = expiresAtMs - 1_000;
        }
        return { operation, reply };
      },
      async openSlot(_operation, _audit, slot) {
        checking("slot");
        opened++;
        if (slot === 2 && fault === "second-slot") {
          throw new Error("Synthetic second slot failed.");
        }
        const [
          ,
          documentId,
          sourceVersionId,
          candidateResourceId,
          candidateVersionId,
          receiptId,
          ,
          coveredSha256,
          tokenSha256,
          cmsSha256,
        ] = receipts[slot - 1];
        return {
          attemptId: operation.attemptId,
          decisionId: operation.decisionId,
          operationId: operation.operationId,
          assemblyAuditId: reply.assemblyAuditId,
          phase: "open-assembly",
          slot,
          manifestSha256,
          profile,
          leafFingerprintSha256:
            fault === "leaf" ? "e".repeat(64) : operation.leafFingerprintSha256,
          certificateVersion:
            fault === "version" ? "2" : operation.certificateVersion,
          documentId,
          sourceVersionId,
          candidateResourceId,
          candidateVersionId,
          coveredSha256,
          tokenSha256,
          cmsSha256,
          receiptId: fault === "receipt" ? receipts[1][5] : receiptId,
          cmsHex: fault === "token" ? cmsHex[1] : cmsHex[slot - 1],
        };
      },
      async reopenProtected(output) {
        if (fault === "reopen-artifact-accessor") {
          return withProtectedAccessor(output, "artifact");
        }
        if (fault === "reopen-frame-accessor") {
          return withProtectedAccessor(output, "frame");
        }
        if (fault === "late") wall = expiresAtMs;
        if (fault === "artifact-version") {
          return {
            ...output,
            artifact: { ...output.artifact, ciphertextVersionId: id(499) },
          };
        }
        if (fault === "frame") {
          const bytes = new Uint8Array(await output.frame.arrayBuffer());
          bytes[10] ^= 1;
          const frame = new Blob([bytes]);
          bytes.fill(0);
          return { ...output, frame };
        }
        return output;
      },
      async observeLayout(pdf, signal) {
        checking("layout");
        layoutChecks++;
        const { byteRange, coveredSha256, tokenSha256, fileSha256 } =
          observation(pdf);
        if (fault === "revoked-reader") {
          signal.addEventListener("abort", (event) => {
            event.stopImmediatePropagation();
          });
          operationOwner.abort();
          await Promise.resolve();
          layoutReaderRetired = pdf.byteAt(0) === undefined;
          layoutStagingRetired = owner.signal.aborted;
        }
        return { byteRange, coveredSha256, tokenSha256, fileSha256 };
      },
      async observeCms(pdf, leafPin) {
        checking("cms");
        cmsChecks++;
        const { coveredSha256, fileSha256, cmsSha256, leafFingerprintSha256 } =
          observation(pdf);
        assert.equal(leafFingerprintSha256, leafPin);
        return { coveredSha256, fileSha256, cmsSha256, leafFingerprintSha256 };
      },
    };
    const suppliedKey = Buffer.from(input.envelopeKey);
    if (fault === "key") suppliedKey[0] ^= 1;
    const request = {
      staged: result,
      attempt,
      runtime,
      checkedManifest,
      envelopeKey: suppliedKey,
      adapters,
      signal: caller.signal,
      nowMs: () => wall,
    };
    try {
      if (fault === "cancelled-before-authentication") caller.abort();
      if (fault === "cancelled-admission") operationOwner.abort();
      const handle = await assembleStandardSigningSet(request);
      if (fault === "revoked-handoff" || fault === "expired-handoff") {
        assert(handle);
        assert.equal(hasAssembledStandardSigningSet(handle), true);
        assert.equal(opened, 2);
        assert.equal(cmsChecks, 4);
        if (fault === "revoked-handoff") {
          operationOwner.abort();
        } else {
          // Keep the injected wall clock within the admission so the timer
          // must retire the handoff independently of the redemption check.
          await new Promise<void>((resolve) => setTimeout(resolve, 1_100));
          assert.equal(operationOwner.signal.aborted, false);
        }
        assert.equal(caller.signal.aborted, false);
        assert.equal(hasAssembledStandardSigningSet(handle), false);
        assert.equal(
          takeAssembledStandardSigningSet(handle, attempt, runtime),
          null,
        );
      } else if (fault && fault !== "changed-input") {
        assert.equal(handle, null, fault);
        if (fault === "incomplete" || fault === "order" || fault === "key") {
          assert.equal(opened, 0);
        }
        if (fault === "inconsistent-records") {
          assert(authorized);
          assert.equal(accessorReads, 0);
          assert.equal(opened, 0);
        }
        if (
          fault === "candidate-artifact-accessor" ||
          fault === "candidate-frame-accessor"
        ) {
          assert.equal(protectedAccessorResponses, 1);
          assert.equal(protectedAccessorReads, 0);
          assert.equal(opened, 0);
        }
        if (
          fault === "reopen-artifact-accessor" ||
          fault === "reopen-frame-accessor"
        ) {
          assert.equal(protectedAccessorResponses, 1);
          assert.equal(protectedAccessorReads, 0);
          assert.equal(opened, 1);
          assert.equal(cmsChecks, 1);
        }
        if (fault === "committed-operation") {
          assert.equal(committedReads, 2);
          assert.equal(opened, 1);
          assert.equal(cmsChecks, 2);
        }
        if (fault === "committed-receipt") {
          assert.equal(committedReads, 3);
          assert.equal(opened, 2);
          assert.equal(cmsChecks, 4);
        }
        if (fault === "cancelled-authentication") {
          assert.equal(authenticationReaderAborted, true);
          assert.equal(authenticationStagingRetired, true);
          assert.equal(admitted, 0);
        }
        if (fault === "cancelled-before-authentication") {
          assert.equal(operationReads, 0);
          assert.equal(owner.signal.aborted, true);
        }
        if (fault === "cancelled-admission") {
          assert.equal(operationReads, 1);
          assert.equal(admitted, 0);
          assert.equal(owner.signal.aborted, true);
        }
        if (fault === "revoked-reader") {
          assert.equal(layoutReaderRetired, true);
          assert.equal(layoutStagingRetired, true);
          assert.equal(caller.signal.aborted, false);
          assert.equal(cmsChecks, 0);
        }
        if (fault === "second-slot" || fault === "stale") {
          assert.equal(cmsChecks, 2);
        }
      } else {
        assert(handle);
        checking("result");
        const complete = takeAssembledStandardSigningSet(
          handle,
          attempt,
          runtime,
        );
        assert(complete && complete.slots.length === 2);
        if (fault === "changed-input") {
          assert.notEqual(request.attempt, attempt);
          assert.notEqual(request.runtime, runtime);
          assert.equal(replacementClockReads, 0);
        }
        assert.equal(complete.manifestSha256, manifestSha256);
        assert.equal(complete.attemptId, freeze.attemptId);
        assert.equal(layoutChecks, 4);
        assert.equal(cmsChecks, 4);
        assert.equal(
          takeAssembledStandardSigningSet(handle, attempt, runtime),
          null,
        );
        for (const [index, slot] of complete.slots.entries()) {
          assert.equal(slot.artifact.documentSlot, index + 1);
          assert.equal(slot.evidence.issuanceReceiptId, receipts[index][5]);
          assert.equal(
            slot.measured.fileSha256,
            evidence.observations[index].fileSha256,
          );
          assert.equal(
            slot.evidence.completion.artifactVersionId,
            slot.artifact.ciphertextVersionId,
          );
        }
      }
    } finally {
      suppliedKey.fill(0);
      owner.revoke();
      operationOwner.abort();
      caller.abort();
    }
  }
  try {
    await run();
    for (const fault of faults) await run(fault);
  } finally {
    set.owner.revoke();
    drawings.cancellation.revoke();
  }
}
