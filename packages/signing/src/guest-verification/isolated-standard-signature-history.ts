// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import type { SigningEvent } from "../signing-events.ts";
import type { Options } from "./isolated-notice.ts";

/** Read the stored anchor independently from the exact T10 prefix. */
export async function readIsolatedJournal(
  db: FixtureSession,
  scope: Options["scope"],
) {
  const { companyId, envelopeId } = scope;
  const envelope = values(companyId, envelopeId);
  const anchor = await db.row<{
    companyId: string;
    envelopeId: string;
    head: string;
    count: number;
  }>(`
    select jsonb_build_object('companyId', company_id, 'envelopeId', id,
      'head', encode(journal_head_digest, 'hex'), 'count', journal_head_sequence)
    from opencharter_private.signing_envelopes where (company_id, id) = (${envelope});
  `);
  const entries = await db.row<
    { event: SigningEvent; digest: string }[]
  >(`
    select jsonb_agg(jsonb_build_object('digest', encode(event_digest, 'hex'),
      'event', jsonb_build_object('version', version, 'companyId', company_id,
        'envelopeId', envelope_id, 'reviewRevisionId', review_revision_id, 'sequence', sequence,
        'occurredAt', to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'type', event_type, 'principalKind', principal_kind, 'principalId', principal_id,
        'sourceCommitment', encode(source_commitment, 'hex'), 'evidenceId', evidence_id,
        'previousDigest', encode(previous_digest, 'hex'))) order by sequence)
    from opencharter_private.signing_events where (company_id, envelope_id) = (${envelope})
      and sequence <= ${anchor.count};
  `);
  return { anchor, entries };
}

/** Independently read the committed T116 projection for the T231 verifier. */
export async function readStandardSignatureHistory(
  db: FixtureSession,
  scope: Options["scope"],
  journalCount: number,
) {
  const { companyId, envelopeId, reviewRevisionId } = scope;
  const signatures = await db.row<unknown[]>(`
    select coalesce(jsonb_agg(jsonb_build_object('consent', x.scope || jsonb_build_object(
      'type', 'consented', 'receiptId', c.receipt_id, 'evidenceId', c.evidence_id,
      'sequence', c.event_sequence, 'consentVersion', c.consent_version),
      'signature', x.scope || jsonb_build_object(
        'type', 'signed', 'receiptId', r.receipt_id, 'evidenceId', r.evidence_id,
        'sequence', r.event_sequence, 'consentReceiptId', c.receipt_id, 'consentEvidenceId', c.evidence_id))
      order by r.event_sequence), '[]'::jsonb)
    from opencharter_private.signing_standard_signature_receipts as r
    join opencharter_private.signing_electronic_consents as c
      on (c.company_id, c.receipt_id, c.envelope_id, c.review_revision_id, c.review_commitment, c.assignment_id,
        c.signer_principal_id, c.contact_version_id, c.flow_id, c.session_id) =
      (r.company_id, r.consent_receipt_id, r.envelope_id, r.review_revision_id, r.review_commitment, r.assignment_id,
        r.signer_principal_id, r.contact_version_id, r.flow_id, r.session_id)
    join opencharter_private.signing_standard_entered_fields as f
      on (f.company_id, f.envelope_id, f.evidence_id) = (r.company_id, r.envelope_id, r.evidence_id)
    cross join lateral (select jsonb_build_object(
      'companyId', r.company_id, 'envelopeId', r.envelope_id, 'reviewRevisionId', r.review_revision_id,
      'reviewRevisionNumber', c.review_revision_number, 'mode', c.mode, 'purpose', c.purpose,
      'reviewCommitment', encode(c.review_commitment, 'hex'), 'assignmentId', r.assignment_id,
      'signerPrincipalId', r.signer_principal_id, 'contactVersionId', r.contact_version_id) as scope) as x
    where (r.company_id, r.envelope_id, r.review_revision_id) =
      (${values(companyId, envelopeId, reviewRevisionId)}) and r.event_sequence <= ${journalCount};
  `);
  return { journalCount, signatures };
}
