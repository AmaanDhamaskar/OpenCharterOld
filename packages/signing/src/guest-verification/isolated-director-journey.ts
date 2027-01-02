// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import type { SealedEnvelopePayload } from "../envelope-payloads.ts";
import type { GuestCredentialScope } from "../guest-credentials.ts";
import {
  requireFixture,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import { createPdfDrawingCancellation } from "../pdf/job-cancellation.ts";
import { standardDrawingFixture } from "../pdf/standard-signing-mark-drawing.fixture.ts";
import { createStandardSigningMarkDrawingJob } from "../pdf/standard-signing-mark-drawing.ts";
import { verifyRecipientJournalProgress } from "../recipient-journal-progress.ts";
import { checkedDocumentArtifactsFromDrawing } from "./isolated-checked-document-artifacts.ts";
import { isolatedDirectorContacts } from "./isolated-director-contacts.ts";
import {
  readIsolatedNoticeReview,
  seedIsolatedNoticeReview,
} from "./isolated-notice-review.ts";
import {
  readIsolatedJournal,
  readStandardSignatureHistory,
} from "./isolated-standard-signature-history.ts";
import type { SignatureDrawing } from "./isolated-standard-signature-preview.ts";

type Scope = Extract<GuestCredentialScope, { attemptId: null }>;
const directorCompanyPrefix = "00000253";

/** Admit the reserved synthetic namespace in the disposable T266 profile. */
export async function installDirectorJourneyScope(observer: FixtureSession) {
  await observer.tag(
    `create or replace function signing_guest_commit_fixture.in_scope(tenant uuid)
      returns boolean language sql immutable strict security invoker
      set search_path = pg_catalog, pg_temp
      return tenant in ('00000000-0000-4000-8000-000000000266'::uuid,
        '00000000-0000-4000-8000-000000000267'::uuid,
        '00000000-0000-4000-8000-000000000249'::uuid,
        '00000000-0000-4000-8000-000000000250'::uuid,
        '00000000-0000-4000-8000-000000000251'::uuid)
        or tenant::text like '${directorCompanyPrefix}-%';`,
    "CREATE FUNCTION",
  );
}

export async function seedIsolatedDirectorJourney(
  observer: FixtureSession,
  name: string,
  reviewExpiresAt?: string,
  governanceLinked = true,
) {
  const companyId = `${directorCompanyPrefix}-${randomUUID().slice(9)}`;
  const envelopeKey = randomBytes(32);
  const drawing = await standardDrawingFixture({
    companyId,
    envelopeKey,
    governanceLinked,
    guestPreviews: true,
    routing: "serial",
    reverse: true,
    recordIdentity: () => randomUUID(),
  });
  const contacts = isolatedDirectorContacts(companyId);
  try {
    const { link, review } = drawing.input.reviewInput;
    const { envelopeId, reviewRevisionId } = review;
    const binding = link.kind === "governance-consent" ? link.binding : null;
    await seedIsolatedNoticeReview(
      observer,
      name,
      true,
      true,
      "standard",
      companyId,
      drawing,
      contacts,
      reviewExpiresAt,
    );
    const assignments =
      binding?.directors ?? drawing.input.reviewInput.assignment.assignments;
    const scopes = assignments.map(({ assignmentId }): Scope => ({
      companyId,
      envelopeId,
      reviewRevisionId,
      assignmentId,
      purpose: "sign",
      attemptId: null,
    }));
    const artifacts = await checkedDocumentArtifactsFromDrawing(drawing);
    const checkpoint = () => readIsolatedJournal(observer, scopes[0]);
    const coordinates = values(companyId, envelopeId, reviewRevisionId);
    const approvalCoordinates = values(
      companyId,
      binding?.approvalId ?? null,
      binding?.approvalRevisionId ?? null,
      binding?.approvalRevisionNumber ?? null,
      "pending",
    );
    const assertPending = async () => {
      if (!binding) {
        requireFixture(
          await observer.row<boolean>(`
            select to_jsonb(not exists (
              select from opencharter_private.governance_consent_approval_revisions
              where company_id = ${values(companyId)}
            ));
          `),
        );
        return;
      }
      requireFixture(
        await observer.row<boolean>(`
          select to_jsonb(exists (
            select from opencharter_private.governance_consent_approval_revisions a
            where (a.company_id, a.approval_id, a.id, a.revision_number, a.state) =
              (${approvalCoordinates})
              and not exists (
                select from opencharter_private.governance_consent_approval_revisions newer
                where (newer.company_id, newer.approval_id) = (a.company_id, a.approval_id)
                  and newer.revision_number > a.revision_number
              )
          ));
        `),
      );
    };
    async function assertAuthorizedDecision() {
      requireFixture(
        await observer.row<boolean>(`
          select to_jsonb(exists (
            select from opencharter_private.signing_delivery_decisions d
            join opencharter_private.signing_envelope_reviews r
              on (r.company_id, r.envelope_id, r.id, r.revision_number, r.mode, r.review_commitment) =
                (d.company_id, d.envelope_id, d.review_revision_id, d.review_revision_number, d.mode, d.review_commitment)
            join public.memberships m
              on (m.company_id, m.id, m.user_id, m.updated_at, m.role) =
                (d.company_id, d.administrator_membership_id, d.administrator_id, d.administrator_membership_updated_at, 'admin')
            join auth.users u on u.id = m.user_id and u.is_anonymous is false
            join opencharter_private.signing_events e
              on (e.company_id, e.envelope_id, e.review_revision_id, e.sequence, e.event_digest, e.evidence_id) =
                (d.company_id, d.envelope_id, d.review_revision_id, d.event_sequence, d.event_digest, d.evidence_id)
            where (d.company_id, d.envelope_id, d.review_revision_id) = (${coordinates})
              and (d.action, d.mode, d.purpose) = ('approve_send', 'standard', 'signing')
              and (e.event_type, e.principal_kind, e.principal_id, e.source_commitment) =
                ('send_authorized', 'member', m.id, d.review_commitment)
              and d.initial_invitation_set_version = 1
          ));
        `),
      );
    }
    const snapshot = () => {
      const relations = [
        "signing_invitation_dispatch_attempts",
        "signing_invitation_observations",
        "signing_initial_code_work",
        "signing_code_dispatch_attempts",
        "signing_code_observations",
        "signing_guest_sessions",
        "signing_guest_notice_audits",
        "signing_document_preparations",
        "signing_document_releases",
        "signing_electronic_consents",
        "signing_standard_signature_receipts",
        "signing_standard_entered_fields",
      ];
      const counts = relations.map(
        (relation) => `(select count(*) from opencharter_private.${relation}
          where company_id = ${values(companyId)})`,
      );
      return observer.row<number[]>(`select jsonb_build_array(${counts});`);
    };
    await assertAuthorizedDecision();
    await assertPending();
    if (binding) await contacts.checkRoster(observer, scopes[0], true, true);
    return {
      drawing,
      artifacts,
      contacts,
      governanceLinked,
      scopes,
      assertPending,
      checkpoint,
      snapshot,
      dispose() {
        drawing.cancellation.revoke();
        for (const { bytes } of artifacts.sources) bytes.fill(0);
        for (const document of artifacts.pdfs) document.fill(0);
        envelopeKey.fill(0);
        contacts.dispose();
      },
    };
  } catch (error) {
    drawing.cancellation.revoke();
    envelopeKey.fill(0);
    contacts.dispose();
    throw error;
  }
}

async function readCommittedSubmissions(
  db: FixtureSession,
  scopes: readonly Scope[],
  drawing: SignatureDrawing,
) {
  const [first, second] = scopes;
  const { companyId, envelopeId, reviewRevisionId } = first;
  const { anchor, entries } = await readIsolatedJournal(db, first);
  const { review, storedReview } = await readIsolatedNoticeReview(
    db,
    companyId,
    envelopeId,
    reviewRevisionId,
  );
  const history = await readStandardSignatureHistory(db, first, anchor.count);
  const progress = verifyRecipientJournalProgress(
    review,
    storedReview,
    anchor,
    entries,
    history,
  );
  requireFixture(
    progress.success &&
      progress.stage.stage === "standard-signatures-committed" &&
      progress.pendingConsents.length === 0 &&
      same(
        progress.signatures.map(({ assignmentId }) => assignmentId),
        [first.assignmentId, second.assignmentId],
      ),
  );
  requireFixture(same(progress.checkpoint, anchor));
  const participantEvents = [
    "delivery_accepted",
    "delivery_accepted",
    "verified",
    "viewed",
    "viewed",
    "consented",
    "signed",
  ];
  requireFixture(
    same(
      entries.map(({ event }) => event.type),
      ["send_authorized", ...participantEvents, ...participantEvents],
    ) &&
      new Set(entries.map(({ event }) => event.evidenceId)).size ===
        entries.length,
  );
  const submissions = [];
  for (const [index, pair] of progress.signatures.entries()) {
    const offset = 1 + index * participantEvents.length;
    const signerEvents = entries.slice(
      offset + 2,
      offset + participantEvents.length,
    );
    requireFixture(
      signerEvents.every(
        ({ event }) =>
          event.principalKind === "recipient" &&
          event.principalId === pair.assignmentId,
      ) &&
        entries[pair.consent.sequence - 1].event.evidenceId ===
          pair.consent.evidenceId &&
        entries[pair.signature.sequence - 1].event.evidenceId ===
          pair.signature.evidenceId,
    );
    const { signature } = history.signatures[index] as {
      signature: typeof pair.signature;
    };
    const receiptCoordinates = values(
      companyId,
      envelopeId,
      reviewRevisionId,
      pair.assignmentId,
      pair.signature.receiptId,
      pair.signature.evidenceId,
    );
    const fields = await db.row<SealedEnvelopePayload>(`
      select f.wrapped_fields from opencharter_private.signing_standard_entered_fields f
      join opencharter_private.signing_standard_signature_receipts r using (company_id, envelope_id, evidence_id)
      where (r.company_id, r.envelope_id, r.review_revision_id, r.assignment_id, r.receipt_id, r.evidence_id) =
        (${receiptCoordinates});
    `);
    const draft = drawing.input.submissions.find(
      (item) => item.draft.recipientId === pair.assignmentId,
    )?.draft;
    requireFixture(draft);
    submissions.push(
      Object.freeze({
        draft,
        signature: Object.freeze(signature),
        fields: Object.freeze(fields),
      }),
    );
  }

  const { normalized, signal, envelopeKey } = drawing.input;
  const drawingInput = Object.freeze({
    normalized,
    review: drawing.input.review,
    signal,
    reviewInput: review,
    storedReview,
    history,
    submissions: Object.freeze(submissions),
    envelopeKey,
  });
  const validationOwner = createPdfDrawingCancellation();
  try {
    const { normalized: reopened } = await drawing.openIndependent(
      validationOwner.signal,
    );
    const checkedDrawing = createStandardSigningMarkDrawingJob(
      Object.freeze({
        ...drawingInput,
        normalized: reopened,
        signal: validationOwner.signal,
      }),
    );
    if (!checkedDrawing.success) {
      process.stderr.write(
        `Committed director drawing failed: ${checkedDrawing.code}.\n`,
      );
    }
    requireFixture(checkedDrawing.success);
  } finally {
    validationOwner.revoke();
  }
  return { anchor, entries, progress, drawingInput, scopes, drawing };
}

export async function readCommittedDirectorJourney(
  observer: FixtureSession,
  fixture: Awaited<ReturnType<typeof seedIsolatedDirectorJourney>>,
) {
  await fixture.assertPending();
  const result = await readCommittedSubmissions(
    observer,
    fixture.scopes,
    fixture.drawing,
  );
  if (fixture.governanceLinked) {
    await fixture.contacts.checkRoster(observer, fixture.scopes[1], true);
  }
  return {
    ...result,
    assertPending: fixture.assertPending,
    replaceFirstContact: () =>
      fixture.contacts.replaceContact(observer, fixture.scopes[0]),
    firstContactReplacementStatement: () =>
      fixture.contacts.contactReplacementStatement(observer, fixture.scopes[0]),
    completionContacts: () =>
      fixture.contacts.completionContacts(observer, fixture.scopes[0]),
  };
}

export type CommittedDirectorJourney = Awaited<
  ReturnType<typeof readCommittedDirectorJourney>
>;
