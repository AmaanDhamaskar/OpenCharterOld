// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import { checkStandardSealManifest } from "../activation/standard-seal-manifest.ts";
import { sealEnvelopePayload } from "../envelope-payloads.ts";
import type { CommittedDirectorJourney } from "../guest-verification/isolated-director-journey.ts";
import { createPdfDrawingCancellation } from "../pdf/job-cancellation.ts";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import { writer } from "../pdf/signing-mark-preview.fixture.ts";
import {
  assembleStandardSigningSet,
  takeAssembledStandardSigningSet,
} from "../pdf/standard-signing-assembly.ts";
import { computeStandardSigningManifest } from "../pdf/standard-signing-manifest.ts";
import {
  budget,
  observe,
  wholeSetPixels,
} from "../pdf/standard-signing-set.fixture.ts";
import { stageStandardSigningSet } from "../pdf/standard-signing-set.ts";
import { encodeStandardPdfFrame } from "../standard-pdf-frame.ts";
import {
  requireFixture,
  values,
  type FixtureSession,
} from "./isolated-session.ts";
import type { StandardFreezeReply } from "./isolated-standard-freeze.ts";
import type {
  CommittedStandardAssembly,
  StandardIssuanceAuthority,
} from "./isolated-standard-issuance.ts";
import { isolatedStandardSupervisor } from "./isolated-standard-supervisor.ts";

type Adapters = Parameters<typeof assembleStandardSigningSet>[0]["adapters"];
type Pdf = Parameters<Adapters["observeLayout"]>[0];
type Provisional = Parameters<Adapters["reopenProtected"]>[0];
type Lease = Parameters<Adapters["readManifest"]>[0];

function digest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

function readBytes(pdf: Pdf) {
  const bytes = Buffer.alloc(pdf.byteLength);
  for (let offset = 0; offset < bytes.length; offset++) {
    const byte = pdf.byteAt(offset);
    requireFixture(byte !== undefined);
    bytes[offset] = byte;
  }
  return bytes;
}

export async function prepareCompletionAssembly(
  reader: FixtureSession,
  journey: CommittedDirectorJourney,
  freeze: StandardFreezeReply["freeze"],
) {
  const { drawing, drawingInput, anchor, entries } = journey;
  const {
    reviewInput: review,
    storedReview,
    envelopeKey,
    history,
  } = drawingInput;
  const { companyId, envelopeId, reviewRevisionId, reviewCommitment } =
    freeze.scope;
  const identity = { companyId, envelopeId, reviewRevisionId };
  const frozen = {
    ...freeze,
    scope: { ...review.assignment.context, reviewCommitment },
  };
  const { link } = review;
  const governance = link.kind === "governance-consent" ? link : null;
  const decision = await reader.row<{
    administrator: typeof review.terms.reviewer;
    decidedAt: string;
    operationId: string;
    evidenceId: string;
    eventSequence: number;
    eventDigest: string;
  }>(`
    select jsonb_build_object(
      'administrator', jsonb_build_object('userId', administrator_id,
        'membershipId', administrator_membership_id, 'membershipUpdatedAt',
        to_char(administrator_membership_updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),
      'decidedAt', to_char(decided_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'operationId', operation_id, 'evidenceId', evidence_id,
      'eventSequence', event_sequence, 'eventDigest', encode(event_digest, 'hex'))
    from opencharter_private.signing_delivery_decisions
    where (company_id, envelope_id, review_revision_id, operation_id, action) =
      (${values(companyId, envelopeId, reviewRevisionId, freeze.sendOperationId, "approve_send")});
  `);
  const supervisor = isolatedStandardSupervisor(freeze);
  const { certificate, qualification, certificateQualification } = supervisor;
  const slots = [...review.assignment.documents]
    .sort((first, second) => first.documentSlot - second.documentSlot)
    .map(({ documentSlot, documentId, documentVersionId }) =>
      Object.freeze({ documentSlot, documentId, documentVersionId }),
    );
  Object.freeze(slots);
  const runtime = Object.freeze({});
  const nowMs = Date.now;
  const frozenHistory = Object.freeze({
    journalCount: history.journalCount,
    signatures: Object.freeze(
      history.signatures.map((fact) => {
        const { consent, signature } = fact as {
          consent: object;
          signature: object;
        };
        return Object.freeze({
          consent: Object.freeze(consent),
          signature: Object.freeze(signature),
        });
      }),
    ),
  });
  const version = review.envelope.keyVersion;
  requireFixture(typeof version === "number");
  const keyVersion = version;

  async function stage() {
    const owner = createPdfDrawingCancellation();
    const attempt = Object.freeze({
      ...identity,
      attemptId: freeze.attemptId,
      slots,
      journalHead: anchor.head,
      reviewCommitment,
      history: frozenHistory,
      deadline: performance.now() + 15_000,
      owner: owner.signal,
    });
    const staged = await stageStandardSigningSet(writer, {
      attempt,
      slots,
      runtime,
      current: () => ({ attempt, runtime }),
      budget: { ...budget, remainingSetPages: 15 },
      remainingClearanceBytes: 4 * pdfProcessingLimits.bytesPerSet,
      remainingRenderPages: 18,
      remainingPixels: 14 * wholeSetPixels,
      reservedProcessBytes: 128 * 1024 * 1024,
      async open({ signal, reopen }) {
        const opened = await drawing.openIndependent(signal, undefined, reopen);
        return {
          attempt,
          input: Object.freeze({
            ...drawingInput,
            normalized: opened.normalized,
            signal,
          }),
        };
      },
      clearance: drawing.clearance.render,
      render: async (request) => observe(request).observation,
    });
    if (!staged.success) {
      throw new Error("Completion candidate staging failed.", {
        cause: staged.code,
      });
    }
    return { staged, attempt, owner };
  }

  const mode = "standard";
  const purpose = "seal-candidate";
  function protect(
    bytes: Uint8Array,
    index: number,
    slot: Lease["slots"][number],
  ) {
    const { documentSlot, documentId, documentVersionId } = slots[index];
    const artifact = {
      resourceId: randomUUID(),
      ciphertextVersionId: randomUUID(),
    };
    const payload = sealEnvelopePayload(
      envelopeKey,
      {
        ...identity,
        resourceId: artifact.resourceId,
        keyVersion,
        mode,
        purpose,
      },
      bytes,
    );
    const encoded = encodeStandardPdfFrame(payload, purpose, bytes.byteLength);
    try {
      const pinned = { ...artifact, frameSha256: encoded.frameSha256 };
      const { coverage } = slot;
      return {
        artifact: pinned,
        frame: new Blob([encoded.frame]),
        candidate: {
          ...identity,
          ...pinned,
          attemptId: freeze.attemptId,
          documentSlot,
          documentId,
          sourceVersionId: documentVersionId,
          fileSha256: coverage.fileSha256,
          byteLength: bytes.byteLength,
        },
        coverage,
      };
    } finally {
      encoded.frame.fill(0);
    }
  }
  const protectedCandidates: ReturnType<typeof protect>[] = [];
  function records() {
    return {
      review,
      storedReview,
      checkpoint: anchor,
      journal: entries,
      history,
      decision: { ...frozen.scope, action: "approve_send", ...decision },
      grants: {
        reviewer: review.terms.reviewer,
        sender: decision.administrator,
        governanceReviewer: governance?.binding.reviewer ?? null,
        governanceAuthor: governance?.approval.author ?? null,
      },
      freeze: frozen,
      candidates: protectedCandidates.map(({ candidate }) => candidate),
      certificate,
      qualification,
      certificateQualification,
      runtime,
      nowMs,
    };
  }

  let manifestSha256 = "";
  const initial = await stage();
  const checked = await checkStandardSealManifest(
    initial.staged,
    initial.attempt,
    runtime,
    async (lease) => {
      for (const [index, slot] of lease.slots.entries()) {
        requireFixture(
          await slot.transferPdf((pdf) => {
            const bytes = readBytes(pdf);
            try {
              protectedCandidates.push(protect(bytes, index, slot));
            } finally {
              bytes.fill(0);
            }
          }),
        );
      }
      const measured = computeStandardSigningManifest(lease, records());
      requireFixture(measured.success);
      manifestSha256 = measured.manifestSha256;
      return { records: records(), storedCommitment: manifestSha256 };
    },
  );
  requireFixture(checked);
  const checkedManifest = checked;
  const sealSlots = protectedCandidates.map(
    ({ candidate, coverage }) =>
      [
        candidate.documentSlot,
        candidate.documentId,
        candidate.sourceVersionId,
        candidate.resourceId,
        candidate.ciphertextVersionId,
        candidate.frameSha256,
        candidate.fileSha256,
        coverage.coveredSha256,
        candidate.byteLength,
      ] as const,
  );

  async function assemble(
    authority: StandardIssuanceAuthority,
    assembly: CommittedStandardAssembly,
  ) {
    const associated = values(
      companyId,
      authority.decisionId,
      assembly.assemblyAuditId,
    );
    const operation = {
      ...identity,
      decisionId: authority.decisionId,
      operationId: assembly.operationId,
      attemptId: freeze.attemptId,
      manifestSha256,
      ownerId: assembly.ownerId,
      operationAdmissionId: assembly.operationAdmissionId,
      supervisorEpoch: authority.certificate[9],
      serviceId: freeze.service.serviceId,
      serviceVersionId: freeze.service.serviceVersionId,
      certificateGeneration: authority.certificate[0],
      certificateVersion: authority.certificate[1],
      leafFingerprintSha256: authority.certificate[2],
      issuedAtMs: freeze.issuedAtMs,
      expiresAtMs: assembly.operationExpiresAtMs,
    };
    const provisional = new Map<string, Provisional>();
    const owner = new AbortController();
    const staged = await stage();

    function observePdf(pdf: Pdf) {
      const bytes = readBytes(pdf);
      try {
        for (const { coverage: candidate } of protectedCandidates) {
          const [, end, start, tail] = candidate.byteRange;
          if (start + tail !== bytes.length) continue;
          const coveredSha256 = createHash("sha256")
            .update(bytes.subarray(0, end))
            .update(bytes.subarray(start))
            .digest("hex");
          if (coveredSha256 !== candidate.coveredSha256) continue;
          const token = bytes.subarray(end, start);
          // The disposable issuer encodes a one-byte integer in a five-byte
          // DER sequence. The native fixture verifies real CMS separately.
          const cmsHex = token.toString("ascii", 1, 11).toLowerCase();
          const issued = assembly.openReplies.find(
            (reply) =>
              reply.coveredSha256 === coveredSha256 && reply.cmsHex === cmsHex,
          );
          requireFixture(issued);
          return {
            layout: {
              byteRange: [0, end, start, tail],
              coveredSha256,
              tokenSha256: digest(token),
              fileSha256: digest(bytes),
            },
            cms: {
              coveredSha256,
              fileSha256: digest(bytes),
              cmsSha256: digest(Buffer.from(cmsHex, "hex")),
              leafFingerprintSha256: authority.certificate[2],
            },
          };
        }
        throw new Error("Synthetic PDF observation failed.");
      } finally {
        bytes.fill(0);
      }
    }

    const adapters: Adapters = {
      seal: supervisor.seal,
      async admission() {
        return supervisor.newAdmission(operation.expiresAtMs);
      },
      async readManifest() {
        return records();
      },
      async readProtectedCandidate(_operation, candidate) {
        const { artifact, frame } =
          protectedCandidates[candidate.documentSlot - 1];
        return { artifact, frame };
      },
      async readOperation() {
        return { operation, admissionSignal: owner.signal };
      },
      async authorize() {
        return assembly.authorizeReply;
      },
      async readCommittedRelease() {
        const reply = await reader.row(`
          select jsonb_build_object('operationId', a.operation_id, 'attemptId', d.attempt_id,
            'decisionId', a.decision_id, 'phase', a.phase, 'slot', a.document_slot,
            'assemblyAuditId', a.step_id, 'slots', exact.slots)
          from opencharter_private.signing_standard_issuance_steps a
          join opencharter_private.signing_standard_seal_decisions d using (company_id, decision_id)
          cross join lateral (
            select jsonb_agg(jsonb_build_array(s.document_slot, s.document_id, s.document_version_id,
              s.candidate_resource_id, s.candidate_version_id, r.receipt_id, i.operation_id,
              encode(r.covered_digest, 'hex'), encode(r.token_digest, 'hex'), encode(r.cms_digest, 'hex'))
              order by s.document_slot) as slots
            from opencharter_private.signing_standard_seal_slots s
            join opencharter_private.signing_standard_issuance_receipts r using (company_id, decision_id, document_slot)
            join opencharter_private.signing_standard_issuance_staged b using (company_id, decision_id, document_slot, receipt_id, cms_digest)
            join opencharter_private.signing_standard_issuance_steps i on
              (i.company_id, i.decision_id, i.step_id) = (r.company_id, r.decision_id, r.settlement_id)
            where (s.company_id, s.decision_id) = (a.company_id, a.decision_id)
          ) exact
          where (a.company_id, a.decision_id, a.step_id) = (${associated})
            and (a.operation_id, a.owner_id, a.operation_admission_id, a.operation_expires_at_ms) =
              (${values(operation.operationId, operation.ownerId, operation.operationAdmissionId)}, ${operation.expiresAtMs})
            and a.assembly_set_digest = sha256(convert_to(exact.slots::text, 'UTF8'));
        `);
        return { operation, reply };
      },
      async openSlot(_operation, _auditId, slot) {
        const reply = assembly.openReplies[slot - 1];
        return { ...reply, certificateVersion: authority.certificate[1] };
      },
      async reopenProtected(output) {
        const copy = {
          artifact: { ...output.artifact },
          frame: output.frame.slice(),
        };
        provisional.set(copy.artifact.ciphertextVersionId, copy);
        return copy;
      },
      async observeLayout(pdf) {
        return observePdf(pdf).layout;
      },
      async observeCms(pdf) {
        return observePdf(pdf).cms;
      },
    };
    try {
      const handle = await assembleStandardSigningSet({
        staged: staged.staged,
        attempt: staged.attempt,
        runtime,
        checkedManifest,
        envelopeKey,
        signal: owner.signal,
        nowMs,
        adapters,
      });
      requireFixture(handle);
      const verified = takeAssembledStandardSigningSet(
        handle,
        staged.attempt,
        runtime,
      );
      requireFixture(verified);
      requireFixture(
        takeAssembledStandardSigningSet(handle, staged.attempt, runtime) ===
          null,
      );
      requireFixture(verified.slots.length === provisional.size);
      for (const { artifact } of verified.slots) {
        const retained = provisional.get(artifact.ciphertextVersionId);
        requireFixture(retained);
        const frame = new Uint8Array(await retained.frame.arrayBuffer());
        try {
          requireFixture(digest(frame) === artifact.frameSha256);
        } finally {
          frame.fill(0);
        }
      }
      return { verified, checkedManifest, supervisor };
    } finally {
      owner.abort();
      staged.owner.revoke();
      provisional.clear();
    }
  }

  return {
    sealSlots,
    manifestSha256,
    certificateFacts: supervisor.certificateFacts,
    assemble,
  };
}

export type CheckedCompletionAssembly = Awaited<
  ReturnType<Awaited<ReturnType<typeof prepareCompletionAssembly>>["assemble"]>
>;
