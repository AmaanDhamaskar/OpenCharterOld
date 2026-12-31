// SPDX-License-Identifier: AGPL-3.0-or-later

import { setTimeout as pause } from "node:timers/promises";
import type { GuestCredentialScope } from "../guest-credentials.ts";
import { readIsolatedNoticeReview } from "../guest-verification/isolated-notice-review.ts";
import {
  readIsolatedJournal,
  readStandardSignatureHistory,
} from "../guest-verification/isolated-standard-signature-history.ts";
import { verifyRecipientJournalProgress } from "../recipient-journal-progress.ts";
import {
  fixtureSession,
  guestCommitExecutor,
  requireFixture,
  values,
  type FixtureSession,
} from "./isolated-session.ts";

type Scope = Extract<GuestCredentialScope, { attemptId: null }>;
type Intent = { scope: Scope; operationId: string };
type Progress = Extract<
  ReturnType<typeof verifyRecipientJournalProgress>,
  { success: true }
>;

export async function readSerialProgress(db: FixtureSession, scope: Scope) {
  const { companyId, envelopeId, reviewRevisionId } = scope;
  const { review, storedReview } = await readIsolatedNoticeReview(
    db,
    companyId,
    envelopeId,
    reviewRevisionId,
  );
  const { anchor, entries } = await readIsolatedJournal(db, scope);
  const history = await readStandardSignatureHistory(db, scope, anchor.count);
  return verifyRecipientJournalProgress(
    review,
    storedReview,
    anchor,
    entries,
    history,
  );
}

async function bindProgress(
  db: FixtureSession,
  intent: Intent,
  progress: Progress,
) {
  const transaction = await db.row<object>(`
    select jsonb_build_object('xid', pg_current_xact_id()::text,
      'backendPid', pg_backend_pid(), 'loginRole', session_user, 'executionRole',
      ${db.splitCommitRoles ? values(guestCommitExecutor) : "current_user"});
  `);
  const verdict = {
    operationId: intent.operationId,
    assignmentId: intent.scope.assignmentId,
    stage: progress.stage.stage,
    transaction,
    review: progress.review,
    journal: progress.checkpoint,
    signatures: progress.signatures,
  };
  await db.row(`
    select to_jsonb(set_config('opencharter.signing_invitation_progress',
      ${values(verdict)}::text, true) is not null);
  `);
}

/** Install T231 only after locking the exact company in this transaction. */
export async function bindSerialInvitation(
  db: FixtureSession,
  intent: Intent,
  reader = db,
) {
  const { companyId, assignmentId } = intent.scope;
  await db.row(`
    select to_jsonb(set_config('opencharter.signing_invitation_progress', '', true) = '');
  `);
  if (db.splitCommitRoles) {
    requireFixture(
      await db.row<boolean>(`select to_jsonb(signing_guest_commit_fixture.lock_serial_company(
        ${values(companyId)}));`),
    );
  } else {
    await db.tag(
      `select id from public.companies where id = ${values(companyId)} for update;`,
      companyId,
    );
  }
  const progress = await readSerialProgress(reader, intent.scope);
  requireFixture(
    progress.success &&
      progress.stage.stage === "individual-signing" &&
      progress.stage.eligibleAssignmentIds.length === 1 &&
      progress.stage.eligibleAssignmentIds[0] === assignmentId,
  );
  await bindProgress(db, intent, progress);
}

export async function assertInvalidSerialProgress(
  db: FixtureSession,
  intent: Intent,
  signed: Intent,
) {
  const eligibility = `select * from opencharter_private.lock_initial_signing_invitation_eligibility(
    ${values(intent.scope.companyId, intent.operationId)});`;
  await db.denied(eligibility);
  await db.tag("begin;", "BEGIN");
  try {
    const progress = await readSerialProgress(db, intent.scope);
    requireFixture(progress.success && progress.signatures.length === 1);
    const [pair] = progress.signatures;
    await bindProgress(db, intent, {
      ...progress,
      signatures: [
        {
          ...pair,
          consent: { ...pair.consent, receiptId: pair.signature.receiptId },
        },
      ],
    });
    await db.tag("savepoint invalid_progress;", "SAVEPOINT");
    await db.denied(eligibility);
    await db.tag("rollback to invalid_progress;", "ROLLBACK");

    await bindProgress(db, intent, {
      ...progress,
      checkpoint: {
        ...progress.checkpoint,
        count: progress.checkpoint.count - 1,
      },
    });
    await db.tag("savepoint stale_checkpoint;", "SAVEPOINT");
    await db.denied(eligibility);
    await db.tag("rollback to stale_checkpoint;", "ROLLBACK");

    await bindProgress(db, signed, progress);
    await db.tag("savepoint signed_assignment;", "SAVEPOINT");
    await db.denied(`select * from opencharter_private.lock_initial_signing_invitation_eligibility(
      ${values(signed.scope.companyId, signed.operationId)});`);
    await db.tag("rollback to signed_assignment;", "ROLLBACK");

    const { companyId, envelopeId, reviewRevisionId, assignmentId } =
      intent.scope;
    await db.tag("savepoint isolated_event;", "SAVEPOINT");
    await db.row(`
      select to_jsonb(j.event_count) from opencharter_private.append_signing_event(
        ${values(companyId, envelopeId, reviewRevisionId, "signed", "recipient", assignmentId)},
        decode(${values(progress.review.reviewCommitment)}, 'hex'), gen_random_uuid()
      ) as j;
    `);
    const { anchor } = await readIsolatedJournal(db, intent.scope);
    requireFixture(!(await readSerialProgress(db, intent.scope)).success);
    await bindProgress(db, intent, { ...progress, checkpoint: anchor });
    await db.denied(eligibility);
    await db.tag("rollback to isolated_event;", "ROLLBACK");

    await bindProgress(db, intent, progress);
    await db.tag(
      `
      update opencharter_private.signing_envelopes set state = 'revoked'
      where (company_id, id) = (${values(companyId, envelopeId)});
    `,
      "UPDATE 1",
    );
    await db.denied(eligibility);
  } finally {
    await db.tag("rollback;", "ROLLBACK");
  }
}

export async function assertLaterClaimAfterSignatureRollback(
  container: string,
  observer: FixtureSession,
  claim: string,
  rollback: () => Promise<void>,
) {
  const contender = fixtureSession(container, "serial_invitation_waiter");
  const denied = contender.denied(claim);
  try {
    let waiting = false;
    for (let attempt = 0; attempt < 50 && !waiting; attempt++) {
      waiting = await observer.row<boolean>(`
        select to_jsonb(exists (select from pg_stat_activity
          where application_name = 'serial_invitation_waiter'
            and cardinality(pg_blocking_pids(pid)) > 0));
      `);
      if (!waiting) await pause(10);
    }
    requireFixture(waiting);
  } finally {
    try {
      await rollback();
      await denied;
    } finally {
      await contender.close();
    }
  }
}
