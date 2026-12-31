// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { isDeepStrictEqual as same } from "node:util";
import {
  fixtureSession,
  fixtureSqlState,
  guestCommitExecutor,
  guestCommitLogin,
  requireFixture,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import { canonicalizeSigningEvent } from "../signing-events.ts";
import type {
  DocumentCommand,
  DocumentPreflight,
  PreparationReply,
} from "./isolated-document-preparation.ts";
import type { Options as NoticeOptions } from "./isolated-notice.ts";

type Options = Pick<
  NoticeOptions,
  | "container"
  | "observer"
  | "scope"
  | "origin"
  | "proofKeyGeneration"
  | "credentialKeyVersion"
  | "servicePrincipalId"
  | "authorityExpiresAt"
  | "readJournal"
  | "splitCommitRoles"
> & {
  writer: FixtureSession;
  mode: "standard" | "sealed";
  selection: DocumentCommand;
  argumentsFor: (deadline: number, operationId: string) => string;
  begin: (window: number) => Promise<{
    accept: () => Promise<PreparationReply>;
    verified: DocumentPreflight;
  }>;
  verify: (deadline: number) => Promise<DocumentPreflight>;
};

type ReleaseReply = {
  status: string;
  operationId: string;
  preparationId: string;
  releaseId: string;
  selection: unknown;
  output: unknown;
  deadline: number;
  journal: unknown;
};

const verdictSql = "current_setting('oc_fixture.release_verdict')::jsonb";

export async function bindVerdict(db: FixtureSession, verdict: object) {
  // Keep each statement within the fixture pipe's bound. This setting is
  // scratch for the disposable owner fixture, never used by a command.
  const serialized = JSON.stringify(verdict);
  for (let start = 0; start < serialized.length; start += 2000) {
    const prefix =
      start === 0 ? "''" : "current_setting('oc_fixture.release_verdict')";
    requireFixture(
      await db.row<boolean>(`
        select to_jsonb(length(set_config('oc_fixture.release_verdict',
          ${prefix} || ${values(serialized.slice(start, start + 2000))}, false)) > 0);
      `),
    );
  }
}

async function waitForBlock(observer: FixtureSession) {
  const deadline = Date.now() + 1250;
  while (Date.now() < deadline) {
    const blocked = await observer.row<boolean>(`
      select to_jsonb(exists (
        select 1 from pg_stat_activity as a
        join pg_stat_activity as b on b.pid = any(pg_blocking_pids(a.pid))
        where a.application_name = 'document_release_waiter'
          and b.application_name = 'document_preparation_writer'
          and a.wait_event_type = 'Lock'));
    `);
    if (blocked) return;
    await pause(20);
  }
  throw new Error(
    "Document release waiter did not block on the authority lock.",
  );
}

function sealedOutput(frame: { frameSha256: string; frameBytes: number }) {
  return {
    kind: "sealed-ciphertext",
    sha256: frame.frameSha256,
    bytes: frame.frameBytes,
  };
}

export async function checkIsolatedDocumentRelease(options: Options) {
  const { writer, observer, scope, selection, argumentsFor, verify, begin } =
    options;
  const { companyId, envelopeId, assignmentId, reviewRevisionId, purpose } =
    scope;
  const reviewArgs = values(companyId, envelopeId, reviewRevisionId);
  const waiter = fixtureSession(
    options.container,
    "document_release_waiter",
    options.splitCommitRoles,
  );
  const preview = selection.command === "preview";
  const sealed = options.mode === "sealed";
  const eventType = preview ? "viewed" : "downloaded";
  // The standard fixture stands in for the renderer and PDF opening.
  // For sealed mode the measured T71 frame is itself the transfer.
  const fixtureOutput = preview
    ? Buffer.from("Fictional qualified preview")
    : Buffer.of(42);
  const standardOutput = {
    kind: preview ? "rendered-preview" : "normalized-pdf",
    sha256: createHash("sha256").update(fixtureOutput).digest("hex"),
    bytes: fixtureOutput.byteLength,
  };
  let phase = "preflight";
  const expired: PreparationReply[] = [];

  function verdict(prepared: PreparationReply, verified: DocumentPreflight) {
    requireFixture(
      verified.releaseScope.review.mode === options.mode &&
        same(prepared.artifacts, verified.artifacts) &&
        same(prepared.selection, verified.releaseScope.selection) &&
        same(prepared.journal, verified.releaseScope.journal),
    );
    return {
      verified: true,
      eligible: true,
      preparationId: prepared.preparationId,
      operationId: prepared.operationId,
      request: {
        origin: options.origin,
        proofKeyGeneration: options.proofKeyGeneration,
        credentialKeyVersion: options.credentialKeyVersion,
        workloadExpiresAt: options.authorityExpiresAt,
        requestExpiresAt: prepared.deadline,
      },
      loginRole: options.splitCommitRoles ? guestCommitLogin : "postgres",
      executionRole: options.splitCommitRoles
        ? guestCommitExecutor
        : "postgres",
      principal: options.servicePrincipalId,
      scope: verified.releaseScope,
      link: verified.link,
      recipient: verified.recipient,
      stageResult: verified.stage,
      artifacts: verified.artifacts,
      output: sealed ? sealedOutput(verified.normalized) : standardOutput,
    };
  }

  function releaseCall(
    prepared: PreparationReply,
    { output }: ReturnType<typeof verdict>,
  ) {
    return (
      supplied = verdictSql,
      transfer: object = output,
      args = argumentsFor(prepared.deadline, prepared.operationId),
      preparationId = prepared.preparationId,
    ) => `select opencharter_private.accept_signing_document_release(
      ${args}, ${values(preparationId)}, ${values(transfer)}::jsonb, ${supplied});`;
  }

  async function countReleases(expected: number, db = observer) {
    const count = await db.row<number>(`
      select to_jsonb(count(*)) from opencharter_private.signing_document_releases
      where company_id = ${values(companyId)};
    `);
    requireFixture(count === expected);
  }

  async function assertNoRelease(prepared: PreparationReply) {
    await countReleases(0);
    const { anchor } = await options.readJournal(observer);
    const count = await observer.row<number>(`
      select to_jsonb(count(*)) from opencharter_private.signing_events
      where (company_id, envelope_id) = (${values(companyId, envelopeId)});
    `);
    requireFixture(same(anchor, prepared.journal) && count === anchor.count);
  }

  async function replaceReview() {
    const successor = values(randomUUID());
    await writer.tag(
      `insert into opencharter_private.signing_envelope_reviews
        (company_id, envelope_id, id, revision_number, mode, review_commitment, recipient_routing)
        select company_id, envelope_id, ${successor}, revision_number + 1, mode,
          sha256('fictional release successor'::bytea), recipient_routing
        from opencharter_private.signing_envelope_reviews
        where (company_id, envelope_id, id) = (${reviewArgs});`,
      "INSERT 0 1",
    );
    await writer.tag(
      `update opencharter_private.signing_envelopes set
        current_review_revision_id = ${successor},
        current_review_revision_number = current_review_revision_number + 1
        where (company_id, id, current_review_revision_id) = (${reviewArgs});`,
      "UPDATE 1",
    );
  }

  try {
    if (purpose === "sign" && !sealed) {
      phase = "same-transaction preparation and expiry after waiting";
      const short = await begin(2500);
      const expiring = await short.accept();
      expired.push(expiring);
      const tentative = verdict(expiring, short.verified);
      await bindVerdict(writer, tentative);
      await writer.tag("savepoint release_denial;", "SAVEPOINT");
      await writer.denied(releaseCall(expiring, tentative)(), "42501");
      await writer.tag("rollback to release_denial;", "ROLLBACK");
      await writer.tag("commit;", "COMMIT");

      const checked = verdict(expiring, await verify(expiring.deadline));
      await bindVerdict(waiter, checked);
      await writer.tag("begin;", "BEGIN");
      const locked = await writer.row<boolean>(`
        select to_jsonb(true) from public.companies
        where id = ${values(companyId)} for no key update;
      `);
      requireFixture(locked);
      const denied = waiter.denied(releaseCall(expiring, checked)(), "42501");
      // Install a rejection handler while the observer checks the blocked call.
      void denied.catch(() => undefined);
      await waitForBlock(observer);
      await pause(Math.max(0, expiring.deadline - Date.now()) + 30);
      await writer.tag("commit;", "COMMIT");
      await denied;
      await assertNoRelease(expiring);

      phase = "release accepted before expiry and rolled back at commit";
      const late = await begin(4000);
      const expiringAtCommit = await late.accept();
      expired.push(expiringAtCommit);
      await writer.tag("commit;", "COMMIT");
      const checkedLate = verdict(
        expiringAtCommit,
        await verify(expiringAtCommit.deadline),
      );
      await bindVerdict(writer, checkedLate);
      await writer.tag("begin;", "BEGIN");
      const release = await writer.row<ReleaseReply>(
        releaseCall(expiringAtCommit, checkedLate)(),
      );
      await countReleases(1, writer);
      const tentativeJournal = await options.readJournal(writer);
      requireFixture(
        release.status === "released" &&
          release.preparationId === expiringAtCommit.preparationId &&
          same(release.journal, tentativeJournal.anchor) &&
          tentativeJournal.anchor.count ===
            checkedLate.scope.journal.count + 1 &&
          tentativeJournal.entries.at(-1)?.event.evidenceId ===
            release.releaseId &&
          tentativeJournal.entries.at(-1)?.event.type === eventType,
      );
      await assertNoRelease(expiringAtCommit);
      const databaseNow = () =>
        observer.row<number>(`
          select to_jsonb(floor(extract(epoch from clock_timestamp()) * 1000)::bigint);
        `);
      let now = await databaseNow();
      requireFixture(now < expiringAtCommit.deadline);
      while (now < expiringAtCommit.deadline) {
        await pause(expiringAtCommit.deadline - now);
        now = await databaseNow();
      }
      await writer.denied("commit;", "42501");
      await assertNoRelease(expiringAtCommit);
    }

    if (options.splitCommitRoles) {
      phase = "split role release missed its commit deadline";
      const late = await begin(3000);
      const expiring = await late.accept();
      await writer.tag("commit;", "COMMIT");
      const checkedLate = verdict(expiring, await verify(expiring.deadline));
      await bindVerdict(writer, checkedLate);
      await writer.tag("begin;", "BEGIN");
      const reply = await writer.row<ReleaseReply>(
        releaseCall(expiring, checkedLate)(),
      );
      requireFixture(reply.status === "released");
      await pause(Math.max(0, expiring.deadline - Date.now()) + 25);
      await writer.denied("commit;", "42501");
      await assertNoRelease(expiring);
    }

    phase = "committed preparation and fresh outside-lock verification";
    const attempt = await begin(6500);
    const prepared = await attempt.accept();
    requireFixture(
      expired.every(
        (old) =>
          prepared.preparationId !== old.preparationId &&
          prepared.operationId !== old.operationId &&
          same(prepared.journal, old.journal) &&
          same(prepared.selection, old.selection),
      ),
    );
    await writer.tag("commit;", "COMMIT");
    const verified = await verify(prepared.deadline);
    const checked = verdict(prepared, verified);
    const accept = releaseCall(prepared, checked);
    const { output } = checked;
    await bindVerdict(writer, checked);
    await bindVerdict(waiter, checked);

    if (sealed) {
      phase = "crossed sealed normalized ciphertext";
      const crossed = verified.artifacts.find(
        (artifact) =>
          artifact.artifactPurpose === "normalized-pdf" &&
          artifact.documentSlot !== verified.normalized.documentSlot,
      );
      requireFixture(
        crossed &&
          crossed.frameBytes === verified.normalized.frameBytes &&
          crossed.frameSha256 !== verified.normalized.frameSha256,
      );
      const wrongOutput = sealedOutput(crossed);
      const wrongVerdict = `${verdictSql} || jsonb_build_object('output', ${values(wrongOutput)}::jsonb)`;
      await writer.denied(accept(wrongVerdict, wrongOutput), "42501");
      await assertNoRelease(prepared);
    } else if (purpose === "sign") {
      phase = "crossed verifier, output and request controls";
      for (const rejected of [
        accept("null"),
        accept(`${verdictSql} - 'eligible'`),
        accept(`${verdictSql} - 'artifacts'`),
        accept(`${verdictSql} - 'scope'`),
        accept(`${verdictSql} || '{"executionRole":"anon"}'::jsonb`),
        accept(verdictSql, { ...output, kind: "normalized-pdf" }),
        accept(verdictSql, { ...output, sha256: "a".repeat(64) }),
        accept(verdictSql, { ...output, bytes: output.bytes + 1 }),
        accept(
          verdictSql,
          output,
          argumentsFor(prepared.deadline + 1, prepared.operationId),
        ),
        accept(
          verdictSql,
          output,
          argumentsFor(prepared.deadline, randomUUID()),
        ),
        accept(verdictSql, output, undefined, randomUUID()),
      ]) {
        await writer.denied(rejected, "42501");
      }

      phase = "replaced review";
      await writer.tag("begin;", "BEGIN");
      await replaceReview();
      await writer.denied(accept(), "42501");
      await writer.tag("rollback;", "ROLLBACK");

      phase = "changed journal";
      await writer.tag("begin;", "BEGIN");
      await writer.row<number>(`
        select to_jsonb(e.event_count) from opencharter_private.append_signing_event(
          ${reviewArgs}, 'failed', 'recipient', ${values(assignmentId)},
          decode(${values(checked.scope.review.commitment)}, 'hex'), gen_random_uuid()) as e;
      `);
      await writer.denied(accept(), "42501");
      await writer.tag("rollback;", "ROLLBACK");
    } else {
      phase = "wrong normalized PDF byte length";
      const wrongOutput = { ...output, bytes: output.bytes + 1 };
      const wrongVerdict = `${verdictSql} || jsonb_build_object('output', ${values(wrongOutput)}::jsonb)`;
      await writer.denied(accept(wrongVerdict, wrongOutput), "42501");
    }

    if (options.splitCommitRoles) {
      phase = "same-session revocation before and after acceptance";
      const session = await observer.row<string>(`
        select to_jsonb(session_id) from opencharter_private.signing_document_preparations
        where preparation_id = ${values(prepared.preparationId)};
      `);
      const revoke = `select to_jsonb(signing_guest_commit_fixture.revoke_session(
        ${values(companyId, session)}));`;
      await writer.tag("begin;", "BEGIN");
      requireFixture(await writer.row<boolean>(revoke));
      await writer.denied(accept(), "42501");
      await writer.tag("rollback;", "ROLLBACK");

      await writer.tag("begin;", "BEGIN");
      requireFixture(
        (await writer.row<ReleaseReply>(accept())).status === "released",
      );
      requireFixture(
        await writer.row<boolean>(
          `select to_jsonb(session_user = '${guestCommitLogin}' and current_user = session_user)
            from pg_advisory_unlock_all();`,
        ),
      );
      await writer.denied(revoke, "42501");
      await writer.tag("rollback;", "ROLLBACK");
      await assertNoRelease(prepared);
    }

    phase = "rollback of an accepted release and event";
    await writer.tag("begin;", "BEGIN");
    const rolledBack = await writer.row<ReleaseReply>(accept());
    requireFixture(rolledBack.status === "released");
    await countReleases(0);
    await writer.tag("rollback;", "ROLLBACK");
    requireFixture(
      same((await options.readJournal(observer)).anchor, prepared.journal),
    );

    phase = "simultaneous acceptance";
    await writer.tag("begin;", "BEGIN");
    const winner = await writer.row<ReleaseReply>(accept());
    const loser = waiter.denied(accept(), "42501");
    void loser.catch(() => undefined);
    await waitForBlock(observer);
    await countReleases(0);
    requireFixture(
      same((await options.readJournal(observer)).anchor, prepared.journal),
    );
    await writer.tag("commit;", "COMMIT");
    await loser;

    phase = "post-commit evidence and abandoned response";
    // Consult the independent snapshot after abandoning the response.
    // Possession of the exact old SQL inputs cannot spend it again.
    await waiter.denied(accept(), "42501");
    await countReleases(1);
    const after = await options.readJournal(observer);
    const recorded = after.entries.at(-1);
    requireFixture(
      recorded &&
        after.anchor.count === checked.scope.journal.count + 1 &&
        after.anchor.head === recorded.digest &&
        recorded.event.type === eventType &&
        recorded.event.principalKind === "recipient" &&
        recorded.event.principalId === assignmentId &&
        recorded.event.reviewRevisionId === reviewRevisionId &&
        recorded.event.sourceCommitment === checked.scope.review.commitment &&
        recorded.event.previousDigest === checked.scope.journal.head,
    );
    const canonical = canonicalizeSigningEvent(recorded.event);
    const evidence = await observer.row<{
      preparationId: string;
      operationId: string;
      releaseId: string;
      output: unknown;
      eventBytes: string;
    }>(`
      select jsonb_build_object('preparationId', r.preparation_id, 'operationId', r.operation_id,
        'releaseId', r.release_id,
        'output', jsonb_build_object('kind', r.output_kind, 'sha256', encode(r.output_sha256, 'hex'), 'bytes', r.output_bytes),
        'eventBytes', convert_from(opencharter_private.canonical_signing_event_bytes(
          e.version, e.company_id, e.envelope_id, e.review_revision_id, e.sequence, e.occurred_at,
          e.event_type, e.principal_kind, e.principal_id, e.source_commitment, e.evidence_id, e.previous_digest), 'UTF8'))
      from opencharter_private.signing_document_releases as r
      join opencharter_private.signing_events as e
        on (e.company_id, e.envelope_id, e.sequence, e.event_digest) =
          (r.company_id, r.envelope_id, r.event_count, r.event_digest)
      where r.company_id = ${values(companyId)};
    `);
    requireFixture(
      winner.status === "released" &&
        winner.operationId === prepared.operationId &&
        winner.preparationId === prepared.preparationId &&
        winner.releaseId !== rolledBack.releaseId &&
        winner.releaseId === recorded.event.evidenceId &&
        winner.deadline === prepared.deadline &&
        same(winner.selection, prepared.selection) &&
        same(winner.output, output) &&
        same(winner.journal, after.anchor) &&
        evidence.releaseId === winner.releaseId &&
        evidence.preparationId === prepared.preparationId &&
        evidence.operationId === prepared.operationId &&
        same(evidence.output, output) &&
        evidence.eventBytes === canonical,
    );

    if (purpose === "view") {
      phase = "fresh preparation after the interrupted committed transfer";
      await pause(Math.max(0, prepared.deadline - Date.now()) + 25);
      await waiter.denied(accept(), "42501");
      const renewed = await begin(5000);
      const fresh = await renewed.accept();
      await writer.tag("commit;", "COMMIT");
      requireFixture(
        fresh.operationId !== prepared.operationId &&
          fresh.preparationId !== prepared.preparationId &&
          same(fresh.selection, prepared.selection) &&
          same(fresh.journal, after.anchor) &&
          same((await options.readJournal(observer)).anchor, after.anchor),
      );
      await countReleases(1);
    }
  } catch (error) {
    const state = fixtureSqlState(error);
    const location =
      error instanceof Error
        ? error.stack?.match(/isolated-document-release\.ts:\d+:\d+/g)?.[0]
        : undefined;
    process.stderr.write(
      `Signing document release fixture failed during ${phase}${state ? " SQLSTATE " + state : ""}${location ? " at " + location : ""}.\n`,
    );
    throw new Error("The isolated document release fixture failed.", {
      cause: error,
    });
  } finally {
    await waiter.close();
  }
}
