// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  openStandardCompletionCertificate,
  sealStandardCompletionCertificate,
} from "../completion-certificate.ts";
import type { CommittedDirectorJourney } from "../guest-verification/isolated-director-journey.ts";
import { readIsolatedJournal } from "../guest-verification/isolated-standard-signature-history.ts";
import { PDF_SEAL_PROFILE_V1 } from "../pdf/seal-reservation.ts";
import { digestSigningEvent, type SigningEvent } from "../signing-events.ts";
import {
  requireFixture,
  values,
  type FixtureSession,
} from "./isolated-session.ts";
import type { StandardIssuanceAuthority } from "./isolated-standard-issuance.ts";

export type CompletionOutput = readonly [
  slot: number,
  receiptId: string,
  resourceId: string,
  versionId: string,
  frameSha256: string,
  coveredSha256: string,
  tokenSha256: string,
  fileSha256: string,
  keyVersion: number,
];

export type PreparedCompletion = {
  completionId: string;
  count: number;
  head: string;
  occurredAt: string;
  commitDeadlineMs: number;
};

type Reader = Parameters<typeof sealStandardCompletionCertificate>[2];
type Journal = Awaited<ReturnType<typeof readIsolatedJournal>>;

export async function readCompletionCertificateFixture(
  db: FixtureSession,
  journey: CommittedDirectorJourney,
  authority: StandardIssuanceAuthority,
  journal: Journal,
  outputs: readonly CompletionOutput[],
  keyVersion: number,
  certificateResourceId: string,
  servicePrincipalId: string,
) {
  const {
    reviewInput: review,
    storedReview,
    envelopeKey,
  } = journey.drawingInput;
  const { signatures } = journey.progress;
  const { companyId, envelopeId, reviewRevisionId } = journey.scopes[0];
  const identity = { companyId, envelopeId, reviewRevisionId };
  const { link } = review;
  requireFixture(link.kind === "governance-consent");
  const contacts = await journey.completionContacts();
  const signerEvidence: {
    verification: Record<string, unknown>;
    address: Record<string, unknown>;
  }[] = [];
  const consentRecords: Record<string, unknown>[] = [];
  for (const { assignmentId, consent, signature } of signatures) {
    const coordinates = values(
      companyId,
      envelopeId,
      reviewRevisionId,
      assignmentId,
    );
    const projection = await db.row<{
      verification: Record<string, unknown>;
      consent: Record<string, unknown>;
      address: Record<string, unknown>;
    }>(`
      select jsonb_build_object(
        'verification', base.fields || jsonb_build_object('operationId', v.operation_id,
          'purpose', g.purpose, 'outcome', g.outcome, 'sequence', v.event_sequence, 'evidenceId', v.evidence_id),
        'consent', base.fields || jsonb_build_object('receiptId', c.receipt_id,
          'sequence', c.event_sequence, 'evidenceId', c.evidence_id,
          'verificationOperationId', c.verification_operation_id),
        'address', (base.fields - 'signerPrincipalId' - 'contactVersionId') ||
          jsonb_build_object('mode', a.mode, 'sequence', a.event_sequence, 'evidenceId', a.evidence_id,
            'wrappedAddress', a.wrapped_address))
      from opencharter_private.signing_standard_signature_receipts as s
      join opencharter_private.signing_electronic_consents as c
        on (c.company_id, c.receipt_id, c.envelope_id, c.review_revision_id, c.assignment_id) =
          (s.company_id, s.consent_receipt_id, s.envelope_id, s.review_revision_id, s.assignment_id)
      join opencharter_private.signing_verified_guest_flows as f
        on (f.company_id, f.operation_id, f.envelope_id, f.review_revision_id, f.assignment_id, f.flow_id, f.session_id) =
          (c.company_id, c.verification_operation_id, c.envelope_id, c.review_revision_id, c.assignment_id,
            c.flow_id, c.session_id)
      join opencharter_private.signing_code_verification_finishes as v
        on (v.company_id, v.operation_id, v.envelope_id, v.outcome) =
          (f.company_id, f.operation_id, f.envelope_id, 'session_created')
      join opencharter_private.signing_code_verification_preparations as p
        on (p.company_id, p.continuation_id, p.transaction_id, p.operation_id, p.assignment_id, p.flow_id) =
          (v.company_id, v.continuation_id, f.finish_transaction_id, f.operation_id, f.assignment_id, f.flow_id)
      join opencharter_private.signing_guest_code_receipts as g
        on (g.company_id, g.operation_id, g.envelope_id, g.review_revision_id, g.assignment_id, g.purpose, g.outcome) =
          (v.company_id, v.operation_id, f.envelope_id, f.review_revision_id, f.assignment_id, 'sign', v.outcome)
      join opencharter_private.signing_address_evidence as a
        on (a.company_id, a.envelope_id, a.review_revision_id, a.assignment_id, a.event_sequence, a.evidence_id) =
          (s.company_id, s.envelope_id, s.review_revision_id, s.assignment_id, s.event_sequence, s.evidence_id)
      cross join lateral (select jsonb_build_object('companyId', s.company_id, 'envelopeId', s.envelope_id,
        'reviewRevisionId', s.review_revision_id, 'assignmentId', s.assignment_id,
        'signerPrincipalId', s.signer_principal_id, 'contactVersionId', s.contact_version_id) as fields) as base
      where (s.company_id, s.envelope_id, s.review_revision_id, s.assignment_id, c.receipt_id, s.receipt_id) =
        (${coordinates}, ${values(consent.receiptId, signature.receiptId)});
    `);
    const director = link.binding.directors.find(
      (row) => row.assignmentId === assignmentId,
    );
    requireFixture(director);
    const contact = contacts.directorContact({ ...director, companyId });
    requireFixture(contact);
    // The T253 fixture delivered the code to this exact synthetic mailbox.
    signerEvidence.push({
      verification: { ...projection.verification, email: contact.email },
      address: projection.address,
    });
    consentRecords.push(projection.consent);
  }

  const sealCertificate = {
    scope: {
      companyId,
      deploymentId: authority.deploymentId,
      purpose: "document-seal",
    },
    generation: authority.certificate[0],
    version: authority.certificate[1],
    leafFingerprintSha256: authority.certificate[2],
    recordSha256: authority.certificate[3],
    profile: PDF_SEAL_PROFILE_V1,
  };
  const finalizationId = authority.attemptId;
  const manifestSha256 = authority.manifestSha256;
  const mode = "standard";
  const slots = outputs.map(
    ([
      documentSlot,
      receiptId,
      ,
      artifactVersionId,
      ,
      coveredSha256,
      tokenSha256,
      fileSha256,
    ]) => {
      const document = review.assignment.documents.find(
        (row) => row.documentSlot === documentSlot,
      );
      requireFixture(document);
      const canonical = {
        ...identity,
        mode,
        finalizationId,
        manifestSha256,
        documentSlot,
        documentId: document.documentId,
        sourceVersionId: document.documentVersionId,
        leafFingerprintSha256: sealCertificate.leafFingerprintSha256,
        profile: PDF_SEAL_PROFILE_V1,
      };
      function artifact(purpose: "input-pdf" | "normalized-pdf") {
        const found = review.artifacts.find(
          (row) =>
            row.documentSlot === documentSlot &&
            row.artifactPurpose === purpose,
        );
        requireFixture(found);
        return {
          resourceId: found.resourceId,
          ciphertextVersionId: found.ciphertextVersionId,
          frameSha256: found.frameSha256.toString("hex"),
        };
      }
      return {
        source: artifact("input-pdf"),
        rendition: artifact("normalized-pdf"),
        issuanceReceiptId: receiptId,
        receipt: {
          ...canonical,
          receiptId,
          sealCertificate,
          coveredSha256,
          tokenSha256,
        },
        completion: { ...canonical, artifactVersionId, fileSha256 },
      };
    },
  );
  // Native observations belong to T261's two-architecture qualification.
  // Here the T260 settlement and T10 chain are real, while the measured
  // whole-file and frame digests stand in for its off-lock adapter.
  const verified = new Map(
    slots.map(({ completion, receipt }) => [
      completion.artifactVersionId,
      {
        mode,
        artifactVersionId: completion.artifactVersionId,
        profile: PDF_SEAL_PROFILE_V1,
        leafFingerprintSha256: sealCertificate.leafFingerprintSha256,
        fileSha256: completion.fileSha256,
        coveredSha256: receipt.coveredSha256,
        tokenSha256: receipt.tokenSha256,
      },
    ]),
  );

  const addressKey = new Uint8Array(32).fill(73);
  const readers: Reader = {
    ...contacts,
    consentReceipt: ({ receiptId }) =>
      consentRecords.find((row) => row.receiptId === receiptId),
    metadataKey: (context) =>
      context.purpose === "signing-evidence"
        ? addressKey
        : contacts.metadataKey(context),
    verifiedPdf: ({ artifactVersionId }) => verified.get(artifactVersionId),
  };
  function records(reply: PreparedCompletion) {
    const completionEvidenceId = reply.completionId;
    const sourceCommitment = journey.progress.review.reviewCommitment;
    const event: SigningEvent = {
      version: 1,
      ...identity,
      sequence: reply.count,
      occurredAt: reply.occurredAt,
      type: "completed",
      principalKind: "service",
      principalId: servicePrincipalId,
      sourceCommitment,
      evidenceId: completionEvidenceId,
      previousDigest: journal.anchor.head,
    };
    requireFixture(
      reply.count === journal.anchor.count + 1 &&
        digestSigningEvent(event) === reply.head,
    );
    return {
      review,
      storedReview,
      checkpoint: {
        companyId,
        envelopeId,
        count: reply.count,
        head: reply.head,
      },
      journal: [...journal.entries, { event, digest: reply.head }],
      history: { ...journey.drawingInput.history, journalCount: reply.count },
      completion: {
        scope: {
          ...review.assignment.context,
          reviewCommitment: sourceCommitment,
        },
        certificateResourceId,
        keyVersion,
        finalizationId,
        manifestSha256,
        sealCertificate,
        completionEvidenceId,
        servicePrincipalId,
        sequence: reply.count,
      },
      signerEvidence,
      slots,
    };
  }

  return {
    seal(reply: PreparedCompletion) {
      const sealed = sealStandardCompletionCertificate(
        envelopeKey,
        records(reply),
        readers,
      );
      requireFixture(sealed.success);
      return sealed.payload;
    },
    open(reply: PreparedCompletion, wrapper: unknown) {
      return openStandardCompletionCertificate(
        envelopeKey,
        records(reply),
        readers,
        wrapper,
      );
    },
    dispose() {
      addressKey.fill(0);
    },
  };
}
