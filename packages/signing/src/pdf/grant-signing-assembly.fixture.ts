// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import {
  pairPolicy,
  sample,
  scope,
  service,
  supervisorEpoch,
} from "../activation/certificate-change-test-fixtures.ts";
import {
  policySha256,
  runtimeSha256,
} from "../activation/qualification-report-test-fixtures.ts";
import {
  checkGrantSealManifest,
  readCheckedGrantSealManifest,
} from "../activation/standard-seal-manifest.ts";
import { sealEnvelopePayload } from "../envelope-payloads.ts";
import { authority } from "../review-commitment.fixture.ts";
import type { Kind } from "../review-grant-link.fixture.ts";
import { encodeStandardPdfFrame } from "../standard-pdf-frame.ts";
import { grantSigningDocuments } from "./grant-signing-documents.fixture.ts";
import { createPdfDrawingCancellation } from "./job-cancellation.ts";
import {
  encodeIssuedSealReservation,
  PDF_SEAL_PROFILE_V1,
} from "./seal-reservation.ts";
import { id, writer } from "./signing-mark-preview.fixture.ts";
import {
  assemblyActivation,
  expiresAtMs,
  issuedAtMs,
  nowMs,
  sendMs,
  type AssemblyCheck,
  type AssemblyEvidence,
} from "./standard-signing-assembly.fixture.ts";
import {
  assembleGrantSigningSet,
  takeAssembledGrantSigningSet,
} from "./standard-signing-assembly.ts";
import { computeGrantSigningManifest } from "./standard-signing-manifest.ts";
import { digest } from "./standard-signing-set.fixture.ts";
import { stageGrantSigningSet } from "./standard-signing-set.ts";

type Input = Parameters<typeof assembleGrantSigningSet>[0];
type Adapters = Input["adapters"];
type Lease = Parameters<Adapters["readManifest"]>[0];
type Candidate = Parameters<Adapters["readProtectedCandidate"]>[1];
type Observer = Parameters<Adapters["observeLayout"]>[0];

const sender = authority(900);
const administrator = authority(950);
const pdfProfile = PDF_SEAL_PROFILE_V1;

export function grantAssemblyDocuments(profile: Kind) {
  return grantSigningDocuments(profile, false, undefined, sender.membershipId, {
    companyId: scope.companyId,
    sendAtMs: sendMs,
    expiresAt: new Date(expiresAtMs + 1_000).toISOString(),
  });
}

export type GrantAssemblyFault =
  | "origin"
  | "incomplete"
  | "instrument"
  | "certificate"
  | "receipt"
  | "party-authority"
  | "reused-send-evidence"
  | "committed-approval"
  | "committed-receipt"
  | "stale-approval"
  | "stale-session"
  | "changed-session"
  | "cancelled-approval"
  | "key"
  | "revoked-handoff"
  | "expired-handoff";

export async function runGrantAssemblyFixture(
  profile: Kind,
  evidence: AssemblyEvidence,
  faults: readonly GrantAssemblyFault[],
  checking: (phase: AssemblyCheck) => void,
) {
  checking("documents");
  const documents = await grantAssemblyDocuments(profile);
  const { journal, records, roster, runtime, options } = documents;
  const { envelopeKey, reviewInput, checkpoint } = records;
  const { keyVersion } = documents.standard.fixture;
  const selectedOrigin = journal.selectedOrigin;
  const reviewScope = {
    ...reviewInput.assignment.context,
    reviewCommitment: documents.attempt.reviewCommitment,
  };
  const source = selectedOrigin.binding.sources.instrument;
  const send = journal.rows[0];
  const decision = {
    ...reviewScope,
    action: "approve_send",
    administrator: sender,
    decidedAt: new Date(sendMs).toISOString().replace("Z", "001Z"),
    operationId: id(901),
    evidenceId: send.event.evidenceId,
    eventSequence: send.event.sequence,
    eventDigest: send.digest,
  };
  const freeze = {
    scope: reviewScope,
    attemptId: documents.attempt.attemptId,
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
  const active = certificate.active;
  const certificateQualification = {
    scope,
    generation: certificate.generation,
    recordSha256: certificate.recordSha256,
    version: active.version,
    certificateSetSha256: qualification.ownerCandidate.certificateSetSha256,
    qualificationReportSha256:
      qualification.ownerCandidate.qualificationReportSha256,
  };
  const grants = {
    reviewer: reviewInput.terms.reviewer,
    sender,
    sourceReviewer: selectedOrigin.binding.sourceReviewer,
  };
  const candidates: Candidate[] = [];
  const frames: Blob[] = [];
  const receipts: unknown[][] = [];
  const cmsHex = [evidence.first, evidence.second].map((cms) =>
    Buffer.from(cms, "base64").toString("hex"),
  );
  const liveRoster = { ...roster.live, asOf: new Date(nowMs).toISOString() };
  const retained = (observedAtMs = nowMs) => ({
    review: reviewInput,
    storedReview: records.storedReview,
    checkpoint,
    journal: journal.rows,
    history: records.history,
    decision,
    grants,
    freeze,
    candidates,
    certificate,
    certificateQualification,
    qualification,
    runtime,
    nowMs: () => observedAtMs,
    selectedOrigin,
    submissions: records.submissions,
    envelopeKey,
    readCurrentRoster: () => ({
      input: { ...liveRoster, asOf: new Date(observedAtMs).toISOString() },
      keys: roster.keys,
    }),
  });
  const otherProfile =
    profile === "posted-equity-grant"
      ? "pending-equity-grant"
      : "posted-equity-grant";
  async function stage(owner: ReturnType<typeof createPdfDrawingCancellation>) {
    const attempt = Object.freeze({
      ...documents.attempt,
      deadline: performance.now() + 15_000,
      owner: owner.signal,
    });
    const staged = await stageGrantSigningSet(writer, {
      ...options,
      attempt,
      current: () => ({ attempt, runtime }),
      open: async (request) => ({ ...(await options.open(request)), attempt }),
    });
    assert(staged.success);
    return { staged, attempt };
  }

  async function persistCandidate(slot: Lease["slots"][number]) {
    const { documentSlot, documentId, documentVersionId } = slot.pixels;
    const resourceId = id(420 + documentSlot);
    const purpose = "seal-candidate";
    assert(
      await slot.transferPdf((pdf) => {
        const bytes = readPdf(pdf);
        try {
          const encrypted = sealEnvelopePayload(
            envelopeKey,
            {
              companyId: reviewScope.companyId,
              envelopeId: reviewScope.envelopeId,
              reviewRevisionId: reviewScope.reviewRevisionId,
              mode: "standard",
              resourceId,
              purpose,
              keyVersion,
            },
            bytes,
          );
          const { frame, frameSha256 } = encodeStandardPdfFrame(
            encrypted,
            purpose,
            bytes.length,
          );
          try {
            frames.push(new Blob([frame]));
            candidates.push({
              companyId: reviewScope.companyId,
              envelopeId: reviewScope.envelopeId,
              reviewRevisionId: reviewScope.reviewRevisionId,
              attemptId: freeze.attemptId,
              documentSlot,
              documentId,
              sourceVersionId: documentVersionId,
              resourceId,
              ciphertextVersionId: id(430 + documentSlot),
              frameSha256,
              fileSha256: slot.coverage.fileSha256,
              byteLength: bytes.length,
            });
          } finally {
            frame.fill(0);
          }
        } finally {
          bytes.fill(0);
        }
      }),
    );
    const candidate = candidates.at(-1);
    assert(candidate);
    const index = documentSlot - 1;
    const der = Buffer.from(cmsHex[index], "hex");
    try {
      const issued = await encodeIssuedSealReservation(pdfProfile, der);
      assert(issued);
      issued.token.fill(0);
      const measured = evidence.observations[index];
      assert.equal(issued.tokenSha256, measured.tokenSha256);
      assert.equal(slot.coverage.coveredSha256, measured.coveredSha256);
      receipts.push([
        documentSlot,
        documentId,
        documentVersionId,
        resourceId,
        candidate.ciphertextVersionId,
        id(450 + index),
        id(460 + index),
        measured.coveredSha256,
        measured.tokenSha256,
        digest(der),
      ]);
    } finally {
      der.fill(0);
    }
  }

  const initialOwner = createPdfDrawingCancellation();
  try {
    checking("manifest");
    const initial = await stage(initialOwner);
    const handle = await checkGrantSealManifest(
      initial.staged,
      initial.attempt,
      runtime,
      async (lease) => {
        for (const slot of lease.slots) await persistCandidate(slot);
        const records = retained(nowMs - 1);
        const computed = computeGrantSigningManifest(lease, records);
        assert(computed.success);
        return { records, storedCommitment: computed.manifestSha256 };
      },
    );
    const manifest = readCheckedGrantSealManifest(handle);
    assert(handle && manifest);
    const checkedManifest = handle;
    const { manifestSha256, grant } = manifest;
    const approval = {
      action: "approve-standard-seal",
      operationId: id(951),
      evidenceId: id(952),
      sessionId: id(953),
      administrator,
      scope: reviewScope,
      attemptId: freeze.attemptId,
      freezeOperationId: freeze.operationId,
      ...freeze.service,
      manifestSha256,
      profile,
      originSha256: grant.originSha256,
      instrumentBindingSha256: grant.instrumentBindingSha256,
      partyBindingSha256: grant.partyBindingSha256,
      generation: certificate.generation,
      certificateVersion: active.version,
      leafPinSha256: active.leafPinSha256,
      slots: [1, 2],
      nonce: "db".repeat(32),
      decidedAtMs: issuedAtMs + 200,
      expiresAtMs,
    } as const;

    async function run(fault?: GrantAssemblyFault) {
      const owner = createPdfDrawingCancellation();
      const caller = new AbortController();
      const approvalOwner = new AbortController();
      const admissions = new WeakSet<object>();
      const { staged, attempt } = await stage(owner);
      const sealApproval = {
        ...approval,
        evidenceId:
          fault === "reused-send-evidence"
            ? decision.evidenceId
            : approval.evidenceId,
        expiresAtMs: fault === "stale-approval" ? nowMs : expiresAtMs,
      };
      const operation = {
        companyId: reviewScope.companyId,
        envelopeId: reviewScope.envelopeId,
        reviewRevisionId: reviewScope.reviewRevisionId,
        decisionId: sealApproval.evidenceId,
        operationId: id(472),
        sendOperationId: decision.operationId,
        attemptId: freeze.attemptId,
        manifestSha256,
        ownerId: id(473),
        operationAdmissionId: id(474),
        supervisorEpoch,
        serviceId: freeze.service.serviceId,
        serviceVersionId: freeze.service.serviceVersionId,
        certificateGeneration: certificate.generation,
        certificateVersion: active.version,
        leafFingerprintSha256: active.leafPinSha256,
        issuedAtMs: sealApproval.decidedAtMs + 1,
        expiresAtMs: sealApproval.expiresAtMs,
        sealApproval,
      };
      const exchange = {
        operationId: operation.operationId,
        attemptId: operation.attemptId,
        decisionId: operation.decisionId,
        assemblyAuditId: id(475),
      };
      let opened = 0;
      let layoutChecks = 0;
      let cmsChecks = 0;
      let admitted = 0;
      let authorized = 0;
      let committedReads = 0;
      // The local operation is current when the dispatch clock reaches approval expiry.
      let now = fault === "stale-approval" ? nowMs - 1_000 : nowMs;
      const reply = {
        ...exchange,
        operation,
        phase: "authorize-assembly",
        slot: null,
        slots: fault === "incomplete" ? receipts.slice(0, 1) : receipts,
      };
      function observation(pdf: Observer) {
        const bytes = readPdf(pdf);
        try {
          const hash = digest(bytes);
          const found = evidence.observations.find(
            (measurement) => measurement.fileSha256 === hash,
          );
          assert(found);
          return found;
        } finally {
          bytes.fill(0);
        }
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
              const releasing = binding.phase === "release-assembly";
              const sessionId =
                releasing && fault === "changed-session"
                  ? id(999)
                  : approval.sessionId;
              if (releasing && fault === "cancelled-approval") {
                approvalOwner.abort();
                return;
              }
              const current =
                releasing && fault === "party-authority"
                  ? roster.withReplacementHolderContact(id(998))
                  : roster.live;
              await operate({
                admission,
                permit: null,
                clocks: sample(service, BigInt(nowMs) * 1_000_000n),
                grantAuthority: {
                  authority: {
                    decision: {
                      ...sealApproval,
                      sessionId,
                      instrumentBindingSha256:
                        fault === "instrument"
                          ? "be".repeat(32)
                          : grant.instrumentBindingSha256,
                    },
                    liveAuthorities: grants,
                    liveSession: {
                      sessionId,
                      companyId: reviewScope.companyId,
                      administrator,
                      role: "admin",
                      issuedAtMs,
                      expiresAtMs:
                        fault === "stale-session" ? nowMs : expiresAtMs,
                    },
                  },
                  roster: {
                    ...current,
                    asOf: new Date(nowMs - 1).toISOString(),
                  },
                },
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
          return retained(now);
        },
        async readOperation() {
          return { operation, admissionSignal: approvalOwner.signal };
        },
        async authorize() {
          checking("release");
          authorized++;
          return {
            ...reply,
            operation:
              fault === "origin"
                ? {
                    ...operation,
                    sealApproval: { ...sealApproval, profile: otherProfile },
                  }
                : operation,
          };
        },
        async readCommittedRelease() {
          committedReads++;
          if (fault === "committed-approval" && committedReads === 2) {
            return {
              operation,
              reply: {
                ...reply,
                operation: {
                  ...operation,
                  sealApproval: { ...sealApproval, sessionId: id(997) },
                },
              },
            };
          }
          if (fault === "committed-receipt" && committedReads === 3) {
            const first = [...receipts[0]];
            first[5] = id(996);
            return {
              operation,
              reply: { ...reply, slots: [first, ...receipts.slice(1)] },
            };
          }
          return { operation, reply };
        },
        async readProtectedCandidate(_operation, candidate) {
          checking("candidates");
          const { resourceId, ciphertextVersionId, frameSha256 } = candidate;
          return {
            artifact: { resourceId, ciphertextVersionId, frameSha256 },
            frame: frames[candidate.documentSlot - 1],
          };
        },
        async openSlot(_operation, _audit, slot) {
          checking("slot");
          const index = slot - 1;
          const candidate = candidates[index];
          const measured = evidence.observations[index];
          opened++;
          return {
            ...exchange,
            operation,
            issuerOperationId:
              fault === "receipt" && index === 1
                ? receipts[0][6]
                : receipts[index][6],
            phase: "open-assembly",
            slot,
            manifestSha256,
            profile: pdfProfile,
            leafFingerprintSha256: active.leafPinSha256,
            certificateVersion:
              fault === "certificate" && index === 1 ? "9" : active.version,
            documentId: candidate.documentId,
            sourceVersionId: candidate.sourceVersionId,
            candidateResourceId: candidate.resourceId,
            candidateVersionId: candidate.ciphertextVersionId,
            coveredSha256: measured.coveredSha256,
            receiptId: receipts[index][5],
            tokenSha256: measured.tokenSha256,
            cmsSha256: measured.cmsSha256,
            cmsHex: cmsHex[index],
          };
        },
        async reopenProtected(output) {
          return output;
        },
        async observeLayout(pdf) {
          checking("layout");
          layoutChecks++;
          const { byteRange, coveredSha256, tokenSha256, fileSha256 } =
            observation(pdf);
          return { byteRange, coveredSha256, tokenSha256, fileSha256 };
        },
        async observeCms(pdf, pin) {
          checking("cms");
          cmsChecks++;
          const {
            coveredSha256,
            fileSha256,
            cmsSha256,
            leafFingerprintSha256,
          } = observation(pdf);
          assert.equal(pin, leafFingerprintSha256);
          return {
            coveredSha256,
            fileSha256,
            cmsSha256,
            leafFingerprintSha256,
          };
        },
      };
      const suppliedKey = Buffer.from(envelopeKey);
      if (fault === "key") suppliedKey[0] ^= 1;
      try {
        const handle = await assembleGrantSigningSet({
          staged,
          attempt,
          runtime,
          checkedManifest,
          envelopeKey: suppliedKey,
          adapters,
          signal: caller.signal,
          nowMs: () => now,
        });
        checking("result");
        const retired =
          fault === "revoked-handoff" || fault === "expired-handoff";
        if (fault && !retired) {
          assert.equal(handle, null);
          if (
            fault === "party-authority" ||
            fault === "changed-session" ||
            fault === "cancelled-approval"
          ) {
            assert.equal(cmsChecks, 4);
          } else if (fault === "receipt" || fault === "certificate") {
            assert.equal(opened, 2);
            assert.equal(cmsChecks, 2);
          } else if (fault === "committed-approval") {
            assert.equal(committedReads, 2);
            assert.equal(opened, 1);
            assert.equal(layoutChecks, 2);
            assert.equal(cmsChecks, 2);
          } else if (fault === "committed-receipt") {
            assert.equal(committedReads, 3);
            assert.equal(opened, 2);
            assert.equal(layoutChecks, 4);
            assert.equal(cmsChecks, 4);
          } else {
            assert.equal(opened, 0);
            if (fault === "reused-send-evidence") {
              assert.equal(admitted, 0);
              assert.equal(authorized, 0);
            }
            if (fault === "stale-approval" || fault === "stale-session") {
              assert.equal(admitted, 1);
              assert.equal(authorized, 0);
            }
          }
          return;
        }
        assert(handle);
        assert.equal(committedReads, 3);
        assert.equal(layoutChecks, 4);
        assert.equal(cmsChecks, 4);
        if (fault === "revoked-handoff") approvalOwner.abort();
        if (fault === "expired-handoff") now = expiresAtMs;
        const result = takeAssembledGrantSigningSet(handle, attempt, runtime);
        assert.equal(
          takeAssembledGrantSigningSet(handle, attempt, runtime),
          null,
        );
        if (retired) {
          assert.equal(result, null);
          return;
        }
        assert(result && result.slots.length === 2);
        const { instrument } = result;
        assert.equal(instrument.profile, profile);
        assert.equal(instrument.originSha256, grant.originSha256);
        assert.equal(instrument.documentId, source.documentId);
        assert.equal(instrument.sourceVersionId, source.documentVersionId);
        assert.equal(instrument.documentSlot, 1);
        assert.equal(instrument.artifact, result.slots[0].artifact);
        assert.equal(
          instrument.fileSha256,
          evidence.observations[0].fileSha256,
        );
        assert.equal(instrument.issuanceReceiptId, receipts[0][5]);
        assert.notEqual(
          instrument.fileSha256,
          result.slots[1].measured.fileSha256,
        );
      } finally {
        suppliedKey.fill(0);
        owner.revoke();
        caller.abort();
        approvalOwner.abort();
      }
    }

    await run();
    for (const fault of faults) await run(fault);
  } finally {
    initialOwner.revoke();
    documents.dispose();
  }
}

function readPdf(pdf: Observer) {
  return Uint8Array.from({ length: pdf.byteLength }, (_, index) => {
    const byte = pdf.byteAt(index);
    assert(byte !== undefined);
    return byte;
  });
}
