// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { isDeepStrictEqual as same } from "node:util";
import type { CommittedDirectorJourney } from "../guest-verification/isolated-director-journey.ts";
import { readIsolatedNoticeReview } from "../guest-verification/isolated-notice-review.ts";
import {
  readIsolatedJournal,
  readStandardSignatureHistory,
} from "../guest-verification/isolated-standard-signature-history.ts";
import { verifyRecipientJournalProgress } from "../recipient-journal-progress.ts";
import {
  fixtureSession,
  requireFixture,
  values,
  type FixtureSession,
} from "./isolated-session.ts";

type Scope = CommittedDirectorJourney["scopes"][number];
type Reviewed = CommittedDirectorJourney["drawingInput"]["reviewInput"];
type Progress = CommittedDirectorJourney["progress"];

const login = "oc_standard_freeze_login";
const executor = "oc_standard_freeze_executor";
const command =
  "select signing_standard_freeze_fixture.freeze(decode($1, 'hex'))";

type Workload = {
  deploymentId: string;
  serviceId: string;
  serviceVersionId: string;
};

type Request = Pick<Scope, "companyId" | "envelopeId" | "reviewRevisionId"> &
  Workload & {
    operationId: string;
    nonce: string;
    commitDeadlineMs: number;
    workloadExpiresAtMs: number;
    expiresAtMs: number;
  };

export type StandardFreezeReply = {
  fence: number;
  freeze: {
    scope: Progress["review"] & { companyId: string; envelopeId: string };
    operationId: string;
    sendOperationId: string;
    attemptId: string;
    journalCount: number;
    journalHead: string;
    finalizationPurpose: string;
    nonce: string;
    issuedAtMs: number;
    expiresAtMs: number;
    service: Workload;
  };
};

function newRequest(
  scope: Scope,
  commitWindowMs = 3800,
  now = Date.now(),
): Request {
  const { companyId, envelopeId, reviewRevisionId } = scope;
  return {
    companyId,
    envelopeId,
    reviewRevisionId,
    deploymentId: randomUUID(),
    serviceId: randomUUID(),
    serviceVersionId: randomUUID(),
    operationId: randomUUID(),
    nonce: randomBytes(32).toString("hex"),
    commitDeadlineMs: now + commitWindowMs,
    workloadExpiresAtMs: now + 90_000,
    expiresAtMs: now + 60_000,
  };
}

function session(container: string, name: string) {
  return fixtureSession(container, name, false, false, login);
}

function bound(db: FixtureSession, request: Request) {
  return db.bound(command, [
    Buffer.from(JSON.stringify(request)).toString("hex"),
  ]);
}

async function accepted(db: FixtureSession, request: Request) {
  const { body, state } = await bound(db, request);
  requireFixture(state === "00000");
  return JSON.parse(body) as StandardFreezeReply;
}

async function denied(db: FixtureSession, request: Request) {
  const { body, state } = await bound(db, request);
  requireFixture(state === "42501" && body === "");
}

async function checkedProjection(
  reader: FixtureSession,
  scope: Scope,
  review: Reviewed,
  progress: Progress,
) {
  const { companyId, envelopeId, reviewRevisionId } = scope;
  const coordinates = values(companyId, envelopeId, reviewRevisionId);
  const { sendOperationId, directorTimeZone } = await reader.row<{
    sendOperationId: string;
    directorTimeZone: string | null;
  }>(`
    select jsonb_build_object('sendOperationId', operation_id,
      'directorTimeZone', case
        when extract(hour from clock_timestamp() at time zone 'Pacific/Kiritimati') >= 22
          then 'America/New_York' else 'Pacific/Kiritimati' end)
    from opencharter_private.signing_delivery_decisions
    where (company_id, envelope_id, review_revision_id, action, purpose, mode) =
      (${coordinates}, 'approve_send', 'signing', 'standard');
  `);
  const artifacts = [...review.assignment.documents]
    .sort((a, b) => a.documentSlot - b.documentSlot)
    .map(({ documentSlot, documentId, documentVersionId, pageCount }) => [
      documentSlot,
      documentId,
      documentVersionId,
      pageCount,
      review.artifacts
        .filter((a) => a.documentSlot === documentSlot)
        .sort((a, b) => a.artifactPurpose.localeCompare(b.artifactPurpose))
        .map((a) => [
          a.artifactPurpose,
          a.resourceId,
          a.ciphertextVersionId,
          Buffer.from(a.frameSha256).toString("hex"),
          a.keyVersion,
        ]),
    ]);
  return {
    review: { companyId, envelopeId, ...progress.review },
    sendOperationId,
    directorTimeZone:
      review.link.kind === "governance-consent" ? directorTimeZone : null,
    journal: progress.checkpoint,
    signatures: progress.signatures,
    artifacts,
  };
}

type Projection = Awaited<ReturnType<typeof checkedProjection>>;

async function publishProof(
  db: FixtureSession,
  reader: FixtureSession,
  request: Request,
  projection: Projection,
  statement = command,
) {
  const { companyId, envelopeId, reviewRevisionId } = request;
  const { pid, xid } = await db.row<{ pid: number; xid: string }>(
    "select jsonb_build_object('pid', pg_backend_pid(), 'xid', pg_current_xact_id()::text);",
  );
  const scope = values(companyId, envelopeId, reviewRevisionId, pid);
  const context = values(login, executor);
  const { directorTimeZone, ...inputs } = projection;
  await reader.tag(
    `insert into opencharter_private.signing_standard_freeze_proofs (
      company_id, envelope_id, review_revision_id, backend_pid, transaction_id,
      login_role, execution_role, statement_digest, request_digest, input_digest, director_time_zone
    ) values (${scope}, ${values(xid)}::xid8, ${context},
      sha256(convert_to(${values(statement)}, 'UTF8')),
      sha256(convert_to(${values(JSON.stringify(request))}, 'UTF8')),
      sha256(convert_to((${values(inputs)}::jsonb)::text, 'UTF8')), ${values(directorTimeZone)});`,
    "INSERT 0 1",
  );
  return pid;
}

async function countFreezes(reader: FixtureSession, companyId: string) {
  return reader.row<number>(`
    select to_jsonb(count(*)) from opencharter_private.signing_standard_freezes
    where company_id = ${values(companyId)};
  `);
}

export async function checkPartialStandardFreeze(
  container: string,
  scope: Scope,
) {
  const reader = fixtureSession(container, "partial_freeze_reader");
  const db = session(container, "partial_freeze_writer");
  try {
    const { companyId, envelopeId, reviewRevisionId } = scope;
    const { review, storedReview } = await readIsolatedNoticeReview(
      reader,
      companyId,
      envelopeId,
      reviewRevisionId,
    );
    const { anchor, entries } = await readIsolatedJournal(reader, scope);
    const history = await readStandardSignatureHistory(
      reader,
      scope,
      anchor.count,
    );
    const progress = verifyRecipientJournalProgress(
      review,
      storedReview,
      anchor,
      entries,
      history,
    );
    requireFixture(
      progress.success &&
        progress.stage.stage === "individual-signing" &&
        progress.signatures.length === 1,
    );
    const projection = await checkedProjection(reader, scope, review, progress);
    await db.tag("begin;", "BEGIN");
    const request = newRequest(scope);
    await publishProof(db, reader, request, projection);
    await denied(db, request);
    await db.tag("rollback;", "ROLLBACK");
    requireFixture((await countFreezes(reader, companyId)) === 0);
  } finally {
    await db.close();
    await reader.close();
  }
}

function fenceCommand(
  reply: StandardFreezeReply,
  directorTimeZone: string | null,
  workloadDeadline = Date.now() + 1500,
) {
  const { freeze, fence } = reply;
  const { companyId, envelopeId, reviewRevisionId } = freeze.scope;
  const { deploymentId, serviceId, serviceVersionId } = freeze.service;
  return `select signing_standard_freeze_fixture.check_fence(${values(
    companyId,
    envelopeId,
    reviewRevisionId,
    freeze.attemptId,
    freeze.operationId,
    fence,
    deploymentId,
    serviceId,
    serviceVersionId,
    workloadDeadline,
    directorTimeZone,
  )});`;
}

async function appendFixtureEvent(
  reader: FixtureSession,
  scope: Scope,
  projection: Projection,
  type: "signed" | "viewed",
) {
  const { companyId, envelopeId, reviewRevisionId, assignmentId } = scope;
  const event = values(
    companyId,
    envelopeId,
    reviewRevisionId,
    type,
    "recipient",
    assignmentId,
  );
  const nextSequence = await reader.row<number>(`
    select to_jsonb(journal_head_sequence + 1)
    from opencharter_private.signing_envelopes
    where (company_id, id) = (${values(companyId, envelopeId)});
  `);
  await reader.tag(
    `select event_count from opencharter_private.append_signing_event(
      ${event}, decode(${values(projection.review.reviewCommitment)}, 'hex'),
      gen_random_uuid());`,
    String(nextSequence),
  );
}

async function checkRejectedAttempts(
  db: FixtureSession,
  reader: FixtureSession,
  scope: Scope,
  projection: Projection,
) {
  // A journal event alone cannot stand in for a committed signature receipt.
  // Run the incomplete inventory probe in its own rollback-only transaction.
  const { companyId, envelopeId, reviewRevisionId } = scope;
  await reader.tag("begin;", "BEGIN");
  await appendFixtureEvent(reader, scope, projection, "signed");
  await reader.denied(
    `select opencharter_private.lock_signing_standard_freeze_inputs(
      ${values(companyId, envelopeId, reviewRevisionId)}, null, null);`,
  );
  await reader.tag("rollback;", "ROLLBACK");

  // First prove a physically bound verdict cannot survive changed bind values,
  // a different SQL statement, or an independently wrong journal head.
  for (const mismatch of [
    "bind",
    "statement",
    "journal",
    "operation",
    "missing-zone",
    "invalid-zone",
  ] as const) {
    await db.tag("begin;", "BEGIN");
    const request = newRequest(scope);
    const attestation = { ...projection };
    if (mismatch === "journal") {
      attestation.journal = { ...projection.journal, head: "0".repeat(64) };
    }
    if (mismatch === "operation") {
      requireFixture(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
          projection.sendOperationId,
        ),
      );
      request.operationId = projection.sendOperationId;
    }
    if (mismatch === "missing-zone") attestation.directorTimeZone = null;
    if (mismatch === "invalid-zone") {
      attestation.directorTimeZone = "Invalid/Fixture";
    }
    await publishProof(
      db,
      reader,
      request,
      attestation,
      mismatch === "statement" ? command + " -- different command" : command,
    );
    await denied(
      db,
      mismatch === "bind"
        ? { ...request, serviceVersionId: randomUUID() }
        : request,
    );
    await db.tag("rollback;", "ROLLBACK");
    requireFixture((await countFreezes(reader, companyId)) === 0);
  }

  for (const outcome of ["rollback", "late", "early"] as const) {
    await db.tag("begin;", "BEGIN");
    const request = newRequest(scope, outcome === "late" ? 1150 : undefined);
    await publishProof(db, reader, request, projection);
    await accepted(db, request);
    requireFixture((await countFreezes(reader, scope.companyId)) === 0);
    if (outcome === "late") {
      await pause(Math.max(request.commitDeadlineMs - Date.now(), 0) + 50);
      await db.denied("commit;", "42501");
    } else {
      if (outcome === "early") {
        await db.denied("set constraints all immediate;", "42501");
      }
      await db.tag("rollback;", "ROLLBACK");
    }
    requireFixture((await countFreezes(reader, scope.companyId)) === 0);
  }
}

async function setDirectorTerm(
  reader: FixtureSession,
  companyId: string,
  director: { appointmentId: string; appointmentUpdatedAt: string },
  start: string,
  end: string | null,
) {
  await reader.tag(
    `update public.roles_held set starts_on = ${values(start)}::date, ends_on = ${values(end)}::date
      where (company_id, id, updated_at) = (${values(companyId, director.appointmentId)},
        ${values(director.appointmentUpdatedAt)}::timestamptz);`,
    "UPDATE 1",
  );
}

async function checkDirectorTerms(
  db: FixtureSession,
  reader: FixtureSession,
  scope: Scope,
  projection: Projection,
  review: Reviewed,
) {
  requireFixture(
    review.link.kind === "governance-consent" && projection.directorTimeZone,
  );
  const [first, second] = review.link.requirements.requiredDirectors;
  const zone = values(projection.directorTimeZone);
  const { yesterday, today, tomorrow } = await reader.row<{
    yesterday: string;
    today: string;
    tomorrow: string;
  }>(`
    select jsonb_build_object('yesterday', civil_date - 1, 'today', civil_date, 'tomorrow', civil_date + 1)
    from (select (clock_timestamp() at time zone ${zone})::date as civil_date) as fixture;
  `);
  const originalStart = "2020-01-01";
  const setTerm = (director: typeof first, start: string, end: string | null) =>
    setDirectorTerm(reader, scope.companyId, director, start, end);
  for (const [director, start, end] of [
    [first, originalStart, yesterday],
    [second, tomorrow, null],
  ] as const) {
    await setTerm(director, start, end);
    await db.tag("begin;", "BEGIN");
    const request = newRequest(scope);
    await publishProof(db, reader, request, projection);
    await denied(db, request);
    await db.tag("rollback;", "ROLLBACK");
    requireFixture((await countFreezes(reader, scope.companyId)) === 0);
    await setTerm(director, originalStart, null);
  }

  // Both inclusive edges are eligible. These synthetic edits deliberately
  // preserve the exact approved versions.
  await setTerm(first, today, null);
  await setTerm(second, originalStart, today);

  // Evaluate the same deadline helper at a repeated and at a skipped
  // midnight. The session time zone must not enter either conversion.
  requireFixture(
    await reader.row<boolean>(`
      select to_jsonb(bool_and(opencharter_private.signing_standard_director_deadline_ms(
        daterange(null, boundary), zone) = 1000 * extract(epoch from expected)))
      from (values
        (date '2024-11-03', 'America/Havana', timestamptz '2024-11-03 04:00:00Z'),
        (date '2011-12-30', 'Pacific/Apia', timestamptz '2011-12-30 10:00:00Z')
      ) as midnights(boundary, zone, expected);
    `),
  );

  return async (reply: StandardFreezeReply) => {
    // Read the common term reserved by the production operation and check
    // the same immutable window immediately before and at its cutoff.
    requireFixture(
      await reader.row<boolean>(`
        with cutoff as (
          select director_term as days, commit_deadline_ms, expires_at_ms,
            opencharter_private.signing_standard_director_deadline_ms(director_term, director_time_zone) as ms
          from opencharter_private.signing_standard_freezes
          where (company_id, envelope_id, review_revision_id) =
            (${values(scope.companyId, scope.envelopeId, scope.reviewRevisionId)})
        )
        select to_jsonb(lower(days) = ${values(today)}::date
          and upper(days) = ${values(tomorrow)}::date
          and commit_deadline_ms <= ms and expires_at_ms <= ms
          and ((to_timestamp((ms - 1) / 1000.0) at time zone ${zone})::date <@ days)
          and not ((to_timestamp(ms / 1000.0) at time zone ${zone})::date <@ days))
        from cutoff;
      `),
    );
    await setTerm(second, originalStart, yesterday);
    await db.denied(fenceCommand(reply, projection.directorTimeZone), "42501");
    await setTerm(second, originalStart, today);
  };
}

export async function checkStandardFreezeTermCutoff(
  container: string,
  journey: CommittedDirectorJourney,
  cutoff: Date,
) {
  const scope = journey.scopes[0];
  const { companyId, envelopeId, reviewRevisionId } = scope;
  const { progress, drawingInput } = journey;
  const { link } = drawingInput.reviewInput;
  requireFixture(
    progress.stage.stage === "standard-signatures-committed" &&
      link.kind === "governance-consent",
  );

  const reader = fixtureSession(container, "term_cutoff_reader");
  const db = session(container, "term_cutoff_writer");
  try {
    // Replace only the four relevant clock reads in the disposable DB.
    await reader.tag(
      `do $fixture$
      declare
        signature text;
        definition text;
      begin
        foreach signature in array array[
          'opencharter_private.stamp_signing_standard_freeze_proof()',
          'opencharter_private.freeze_signing_standard(bytea)',
          'opencharter_private.check_signing_standard_freeze_commit()',
          'opencharter_private.lock_signing_standard_freeze(uuid,uuid,uuid,uuid,uuid,integer,uuid,uuid,uuid,bigint,text)'
        ] loop
          definition := pg_get_functiondef(signature::regprocedure);
          if regexp_count(definition, 'clock_timestamp[(][)]') <> 1 then
            raise check_violation;
          end if;
          execute replace(definition, 'clock_timestamp()',
            'coalesce(nullif(current_setting(''signing_standard_freeze_fixture.now'', true), '''')::timestamptz,
              pg_catalog.clock_timestamp())');
        end loop;
      end;
      $fixture$;`,
      "DO",
    );
    const setClock = (connection: FixtureSession, ms: number) => {
      const instant = new Date(ms).toISOString();
      return connection.tag(
        `select set_config('signing_standard_freeze_fixture.now', ${values(instant)}, false);`,
        instant,
      );
    };
    const zone = "UTC";
    const cutoffMs = cutoff.getTime();
    const beforeCutoff = cutoffMs - 1;
    const lastEligibleDate = new Date(beforeCutoff).toISOString().slice(0, 10);
    const [first, second] = link.requirements.requiredDirectors;
    await setDirectorTerm(
      reader,
      companyId,
      first,
      "2020-01-01",
      cutoff.toISOString().slice(0, 10),
    );
    await setDirectorTerm(
      reader,
      companyId,
      second,
      "2020-01-01",
      lastEligibleDate,
    );
    const projection = {
      ...(await checkedProjection(
        reader,
        scope,
        drawingInput.reviewInput,
        progress,
      )),
      directorTimeZone: zone,
    };

    async function reserve() {
      const request = newRequest(scope, undefined, beforeCutoff);
      requireFixture(
        cutoffMs < request.commitDeadlineMs && cutoffMs < request.expiresAtMs,
      );
      await setClock(db, beforeCutoff);
      await db.tag("begin;", "BEGIN");
      await publishProof(db, reader, request, projection);
      const reply = await accepted(db, request);
      requireFixture(
        reply.freeze.issuedAtMs === beforeCutoff &&
          reply.freeze.expiresAtMs === cutoffMs,
      );
      return reply;
    }

    await setClock(reader, beforeCutoff);
    await reserve();
    await setClock(db, cutoffMs);
    await db.denied("commit;", "42501");
    requireFixture((await countFreezes(reader, companyId)) === 0);

    const reply = await reserve();
    await db.tag("commit;", "COMMIT");
    requireFixture(
      await reader.row<boolean>(`
        select to_jsonb(commit_deadline_ms = ${cutoffMs} and expires_at_ms = ${cutoffMs})
        from opencharter_private.signing_standard_freezes
        where (company_id, envelope_id, review_revision_id) =
          (${values(companyId, envelopeId, reviewRevisionId)});
      `),
    );
    const fence = fenceCommand(reply, zone, cutoffMs + 90_000);
    await db.tag(fence, "t");
    await setClock(db, cutoffMs);
    await db.denied(fence, "42501");
    await journey.assertPending();
  } finally {
    await db.close();
    await reader.close();
  }
}

async function requireBlocked(reader: FixtureSession, pid: number) {
  for (let tries = 0; tries < 40; tries += 1) {
    if (
      await reader.row<boolean>(
        `select to_jsonb(cardinality(pg_blocking_pids(${pid})) = 1);`,
      )
    ) {
      return;
    }
    await pause(20);
  }
  requireFixture(false);
}

export async function checkStandardFreeze(
  container: string,
  journey: CommittedDirectorJourney,
  options: {
    contactCase?: boolean;
    completionCase?: boolean;
    afterCommit?: (
      reply: StandardFreezeReply,
      directorTimeZone: string | null,
    ) => Promise<void | (() => Promise<void>)>;
  } = {},
) {
  const { contactCase = false, completionCase = false, afterCommit } = options;
  const exhaustive = !contactCase && !completionCase;
  const scope = journey.scopes[0];
  const reader = fixtureSession(container, "standard_freeze_reader");
  const db = session(container, "standard_freeze_writer");
  const rival = session(container, "standard_freeze_contender");
  try {
    const { companyId, envelopeId, reviewRevisionId } = scope;
    const { progress, drawingInput } = journey;
    requireFixture(progress.stage.stage === "standard-signatures-committed");
    const projection = await checkedProjection(
      reader,
      scope,
      drawingInput.reviewInput,
      progress,
    );
    const { directorTimeZone } = projection;
    const checkLapsedFence = exhaustive
      ? await checkDirectorTerms(
          db,
          reader,
          scope,
          projection,
          drawingInput.reviewInput,
        )
      : undefined;
    if (exhaustive) {
      await checkRejectedAttempts(db, reader, scope, projection);
      // The live account check runs after the union of authority locks.
      const member = values(drawingInput.reviewInput.terms.reviewer.userId);
      await reader.tag(
        `update auth.users set banned_until = clock_timestamp() + interval '1 minute'
          where id = ${member};`,
        "UPDATE 1",
      );
      await db.tag("begin;", "BEGIN");
      const request = newRequest(scope);
      await publishProof(db, reader, request, projection);
      await denied(db, request);
      await db.tag("rollback;", "ROLLBACK");
      await reader.tag(
        `update auth.users set banned_until = null where id = ${member};`,
        "UPDATE 1",
      );

      // A same-role and same-scope edit still invalidates the locked grant.
      await reader.tag("begin;", "BEGIN");
      await reader.tag(
        `update public.memberships set updated_at = clock_timestamp()
          where (company_id, id) = (${values(companyId, drawingInput.reviewInput.terms.reviewer.membershipId)});`,
        "UPDATE 1",
      );
      await reader.denied(
        `select opencharter_private.lock_signing_standard_freeze_inputs(
          ${values(companyId, envelopeId, reviewRevisionId)}, null, null);`,
      );
      await reader.tag("rollback;", "ROLLBACK");
    }

    await db.tag("begin;", "BEGIN");
    const request = newRequest(scope);
    await publishProof(db, reader, request, projection);
    const reply = await accepted(db, request);
    requireFixture((await countFreezes(reader, companyId)) === 0);
    if (!exhaustive) {
      await db.tag("commit;", "COMMIT");
    } else {
      await rival.tag("begin;", "BEGIN");
      const competing = newRequest(scope);
      const pid = await publishProof(rival, reader, competing, projection);
      const pending = denied(rival, competing);
      try {
        await requireBlocked(reader, pid);
      } finally {
        await db.tag("commit;", "COMMIT");
        await pending;
        await rival.tag("rollback;", "ROLLBACK");
      }
    }

    const { freeze, fence } = reply;
    const { deploymentId, serviceId, serviceVersionId } = request;
    requireFixture(
      fence === projection.review.reviewRevisionNumber &&
        same(freeze.scope, projection.review) &&
        freeze.sendOperationId === projection.sendOperationId &&
        freeze.operationId === request.operationId &&
        freeze.finalizationPurpose === "standard-document-seal" &&
        freeze.nonce === request.nonce &&
        freeze.journalCount === journey.anchor.count &&
        freeze.journalHead === journey.anchor.head &&
        freeze.expiresAtMs === request.expiresAtMs &&
        same(freeze.service, { deploymentId, serviceId, serviceVersionId }) &&
        (await countFreezes(reader, companyId)) === 1,
    );
    await db.tag(fenceCommand(reply, directorTimeZone), "t");
    const afterContactReplacement = await afterCommit?.(
      reply,
      directorTimeZone,
    );
    if (completionCase) return;
    await db.denied(fenceCommand(reply, "UTC"), "42501");
    await db.denied(fenceCommand(reply, null), "42501");
    await db.denied(
      fenceCommand(reply, directorTimeZone, Date.now() - 1),
      "42501",
    );
    await db.denied(
      fenceCommand(
        {
          ...reply,
          freeze: {
            ...freeze,
            service: { ...freeze.service, serviceVersionId: randomUUID() },
          },
        },
        directorTimeZone,
      ),
      "42501",
    );
    await checkLapsedFence?.(reply);
    await journey.assertPending();

    if (contactCase) {
      await journey.replaceFirstContact();
      await db.denied(fenceCommand(reply, directorTimeZone), "42501");
      if (afterContactReplacement) await afterContactReplacement();
      return;
    }

    // A later event does not rewrite the approved candidate inputs.
    await appendFixtureEvent(reader, scope, projection, "viewed");
    await db.tag(fenceCommand(reply, directorTimeZone), "t");
    requireFixture(
      await reader.row<boolean>(`
        select to_jsonb((f.journal_count, f.journal_head) = (${freeze.journalCount},
          decode(${values(freeze.journalHead)}, 'hex'))
          and (f.login_role, f.execution_role) = (${values(login, executor)}))
        from opencharter_private.signing_standard_freezes as f
        where f.company_id = ${values(companyId)};
      `),
    );

    // Same-binds replay on a fresh transaction cannot reuse the old proof.
    await db.tag("begin;", "BEGIN");
    await denied(db, request);
    await db.tag("rollback;", "ROLLBACK");

    await reader.tag(
      `update opencharter_private.signing_envelopes set state = 'draft',
        current_review_revision_id = null, current_review_revision_number = null
        where (company_id, id) = (${values(companyId, envelopeId)});`,
      "UPDATE 1",
    );
    await db.denied(fenceCommand(reply, directorTimeZone), "42501");
    await journey.assertPending();
  } finally {
    await rival.close();
    await db.close();
    await reader.close();
  }
}
