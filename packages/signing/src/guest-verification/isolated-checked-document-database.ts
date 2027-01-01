// SPDX-License-Identifier: AGPL-3.0-or-later

import { isDeepStrictEqual as same } from "node:util";
import {
  fixtureSession,
  guestCommitLogin,
  requireFixture,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import {
  documentAuthorization,
  lockingDocument,
  preparedDocument,
  releasedDocument,
  type DocumentDatabase,
  type DocumentSelector,
} from "./document-contracts.ts";
import { bindVerdict } from "./isolated-document-release.ts";
import type { Options as NoticeOptions } from "./isolated-notice.ts";
import { readIsolatedNoticeProjection } from "./isolated-notice-review.ts";
import { readStandardSignatureHistory } from "./isolated-standard-signature-history.ts";

type Options = Pick<
  NoticeOptions,
  "container" | "observer" | "scope" | "readJournal"
>;
export type DocumentFault =
  | "preparation commit"
  | "release confirmation"
  | "preparation expiry"
  | "substituted frame"
  | "stale authority";

function sessionArguments(selector: DocumentSelector) {
  return values(
    selector.companyId,
    selector.origin,
    selector.proofKeyGeneration,
    selector.flowId,
    selector.credentialKeyVersion,
    selector.servicePrincipalId,
    selector.purpose,
    selector.sessionId,
    selector.workloadExpiresAt,
    selector.requestExpiresAt,
  );
}

function documentArguments(selector: DocumentSelector) {
  const operation = values(selector.operationId, selector.selection);
  return `${sessionArguments(selector)}, ${operation}::jsonb`;
}

const now = `to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

function utc(column: string) {
  return `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export function isolatedCheckedDocumentDatabase(
  options: Options,
  fault?: DocumentFault,
) {
  const { container, observer, scope } = options;
  const { companyId, envelopeId, reviewRevisionId, assignmentId } = scope;
  const coordinates = values(
    companyId,
    envelopeId,
    reviewRevisionId,
    assignmentId,
  );
  const verdictSql = "current_setting('oc_fixture.release_verdict')::jsonb";
  const trace: {
    failedCommit: boolean;
    preparation?: ReturnType<typeof preparedDocument.parse>;
    release?: ReturnType<typeof releasedDocument.parse>;
    deniedStale: boolean;
    activeWriter: boolean;
    databaseCalls: number;
    readRelease: boolean;
    phase: string;
  } = {
    failedCommit: false,
    deniedStale: false,
    activeWriter: false,
    databaseCalls: 0,
    readRelease: false,
    phase: "initial read",
  };

  async function readAuthorization(
    selector: DocumentSelector,
    includeFrames: boolean,
    reader = observer,
  ) {
    requireFixture(!trace.activeWriter && selector.companyId === companyId);
    // Complete the short autocommit T233 observation before reading frames,
    // disclosing review data or running any TypeScript verification.
    const authorityReader = fixtureSession(
      container,
      "checked_document_authority",
      true,
    );
    const args = sessionArguments(selector);
    const selection = values(selector.selection);
    const authority = await (async () => {
      try {
        return await authorityReader.row<Record<string, unknown>>(`
          select opencharter_private.lock_disclosed_signing_guest_command(
            ${args}, ${selection}::jsonb);
        `);
      } finally {
        await authorityReader.close();
      }
    })();
    await bindVerdict(reader, authority);
    const live = await reader.row<{ authority: unknown; scopeDigest: string }>(`
      with live as (select ${verdictSql} as scope)
      select jsonb_build_object('scopeDigest',
        opencharter_private.signing_document_release_scope_digest(live.scope),
        'authority', live.scope || jsonb_build_object(
          'link', case when t.consent_approval_revision_id is null then '{"kind":"none"}'::jsonb
            else jsonb_build_object('kind', 'governance-consent',
              'approvalRevisionId', t.consent_approval_revision_id) end,
          'recipient', jsonb_build_object('assignmentId', r.assignment_id,
            'principalId', r.principal_id, 'contactVersionId', r.contact_version_id,
            'role', r.role, 'verificationOperationId', live.scope #>> '{locked,state,slot,operationId}'),
          'stageResult', case r.role when 'signer' then 'individual-signing' else 'viewer-only' end))
      from opencharter_private.signing_envelope_recipients r
      join opencharter_private.signing_review_terms t using (company_id, envelope_id, review_revision_id)
      cross join live
      where (r.company_id, r.envelope_id, r.review_revision_id, r.assignment_id) = (${coordinates});
    `);
    const disclosureBinding = values(
      selector.flowId,
      selector.sessionId,
      selector.servicePrincipalId,
    );
    const disclosure = await reader.row<unknown>(`
      select jsonb_build_object('companyId', a.company_id,
        'envelopeId', a.envelope_id, 'reviewRevisionId', a.review_revision_id,
        'reviewRevisionNumber', a.review_revision_number, 'assignmentId', a.assignment_id,
        'operationId', a.operation_id, 'flowId', a.flow_id, 'sessionId', a.session_id,
        'servicePrincipalId', a.service_principal_id, 'purpose', a.purpose, 'mode', a.mode,
        'commitment', encode(a.review_commitment, 'hex'), 'expiresAt', ${utc("a.review_expires_at")},
        'policies', jsonb_build_object('disclosure', a.disclosure_version, 'accessLogging', a.access_logging_version,
          'consent', a.consent_version, 'retention', a.retention_version, 'retentionDays', a.retention_days),
        'transaction', jsonb_build_object('xid', a.transaction_id::text,
          'backendPid', a.backend_pid, 'loginRole', a.login_role),
        'executionRole', a.execution_role, 'verifiers', a.verifiers,
        'journal', jsonb_build_object('count', a.journal_count, 'head', encode(a.journal_head, 'hex')),
        'workloadExpiresAt', a.workload_expires_at_ms, 'authorityExpiresAt', a.authority_expires_at_ms,
        'sessionExpiresAt', a.session_expires_at_ms, 'responseExpiresAt', a.response_expires_at_ms,
        'checkedAt', ${utc("a.checked_at")}, 'recordedAt', ${utc("a.recorded_at")})
      from opencharter_private.signing_guest_notice_audits a
      where (a.company_id, a.envelope_id, a.review_revision_id, a.assignment_id) = (${coordinates})
        and (a.flow_id, a.session_id, a.service_principal_id) =
          (${disclosureBinding});
    `);
    const projection = await readIsolatedNoticeProjection(
      reader,
      companyId,
      envelopeId,
      reviewRevisionId,
      includeFrames,
    );
    const { anchor, entries } = await options.readJournal(reader);
    const history = await readStandardSignatureHistory(
      reader,
      scope,
      anchor.count,
    );
    const review: Partial<typeof projection.review> = projection.review;
    if (!includeFrames) delete review.artifacts;
    return documentAuthorization.parse({
      ...live,
      disclosure,
      review: {
        review,
        storedReview: projection.storedReview,
        history,
        checkpoint: anchor,
        events: entries,
      },
    });
  }

  const database: DocumentDatabase = {
    stillCurrent: (selector) => selector.companyId === companyId,
    readAuthorization: (selector) => {
      trace.databaseCalls += 1;
      trace.phase = "outside-lock authorization";
      return readAuthorization(selector, true);
    },
    async runPreparation(selector, use, guard) {
      trace.databaseCalls += 1;
      trace.phase = "preparation";
      const db = fixtureSession(container, "checked_preparation_writer", true);
      const args = documentArguments(selector);
      trace.activeWriter = true;
      try {
        await db.tag("begin isolation level read committed;", "BEGIN");
        if (fault === "preparation commit") {
          await db.tag(
            "set local oc_fixture.fail_checked_document_commit = 'on';",
            "SET",
          );
        }
        const physical = await transaction(db);
        let checkedAt: string | undefined;
        let result: ReturnType<typeof preparedDocument.parse> | undefined;
        await use(physical, {
          async prepare() {
            const locked = lockingDocument.parse(
              await db.row(`
              select opencharter_private.prepare_signing_document(${args});
            `),
            );
            checkedAt = locked.access.checkedAt;
            return locked;
          },
          async finish(verdict, beforeSubmit) {
            await bindVerdict(db, verdict);
            result = preparedDocument.parse(
              await db.row(
                `
              select opencharter_private.finish_signing_document_preparation(${args}, ${verdictSql});
            `,
                beforeSubmit,
              ),
            );
            return result;
          },
        });
        requireFixture(result && checkedAt);
        if (fault === "preparation commit") {
          guard.beforeCommit();
          await db.denied("commit;", "23514");
          trace.failedCommit = true;
          return undefined;
        }
        await db.tag("commit;", "COMMIT", guard.beforeCommit);
        trace.preparation = result;
        return { ...confirmation(selector, physical), result, checkedAt };
      } finally {
        await db.close();
        trace.activeWriter = false;
      }
    },
    async readPreparation(selector, physical, id) {
      trace.databaseCalls += 1;
      trace.phase = "preparation audit";
      requireFixture(!trace.activeWriter);
      const preparationBinding = values(
        id,
        selector.operationId,
        selector.flowId,
        selector.sessionId,
        selector.servicePrincipalId,
      );
      const audit = await observer.row<{
        transaction: typeof physical;
        result: unknown;
      }>(`
        select jsonb_build_object(
          'transaction', jsonb_build_object('xid', p.transaction_id::text,
            'backendPid', p.backend_pid, 'loginRole', p.login_role),
          'executionRole', p.execution_role, 'request', p.release_request->'arguments',
          'scopeDigest', p.release_request->>'scope', 'envelopeId', p.envelope_id,
          'reviewRevisionId', p.review_revision_id, 'reviewRevisionNumber', p.review_revision_number,
          'commitment', encode(p.review_commitment, 'hex'), 'mode', p.mode,
          'disclosureOperationId', p.disclosure_operation_id, 'link', p.release_request->'link',
          'recipient', p.release_request->'recipient', 'stageResult', p.release_request->>'stageResult',
          'reviewExpiresAt', ${utc("p.review_expires_at")}, 'preparedAt', ${utc("p.prepared_at")},
          'checkedAt', ${now},
          'result', jsonb_build_object(
            'status', 'prepared', 'operationId', p.operation_id, 'preparationId', p.preparation_id,
            'deadline', p.deadline_ms, 'artifacts', p.artifacts,
            'journal', jsonb_build_object('companyId', p.company_id, 'envelopeId', p.envelope_id,
              'count', p.journal_count, 'head', encode(p.journal_head, 'hex')),
            'selection', jsonb_build_object('command', p.command, 'ordinal', p.ordinal,
              'document', jsonb_build_object('slot', p.document_slot,
                'documentId', p.document_id, 'documentVersionId', p.document_version_id, 'access', p.access),
              'rendition', m.artifact - 'documentSlot' - 'documentId' - 'documentVersionId' - 'pageCount'
                - 'frameBytes' - 'sealedUploadId')))
        from opencharter_private.signing_document_preparations p
        cross join lateral jsonb_array_elements(p.artifacts) as m(artifact)
        where (p.company_id, p.envelope_id, p.review_revision_id, p.assignment_id) = (${coordinates})
          and (p.preparation_id, p.operation_id, p.flow_id, p.session_id, p.service_principal_id)
            = (${preparationBinding})
          and (m.artifact->>'documentSlot', m.artifact->>'artifactPurpose', m.artifact->>'resourceId', m.artifact->>'ciphertextVersionId')
            = (p.document_slot::text, p.rendition_purpose, p.rendition_resource_id::text, p.rendition_ciphertext_version_id::text);
      `);
      requireFixture(
        same(audit.transaction, physical) &&
          same(preparedDocument.parse(audit.result), trace.preparation),
      );
      return { selector, ...audit };
    },
    async runRelease(selector, use, guard) {
      trace.databaseCalls += 1;
      trace.phase = "release";
      if (fault === "stale authority") {
        const session = values(companyId, selector.sessionId);
        await observer.tag(
          `
          update opencharter_private.signing_guest_sessions
          set revoked_at = clock_timestamp()
          where (company_id, id) = (${session}) and revoked_at is null;
        `,
          "UPDATE 1",
        );
      }
      const db = fixtureSession(container, "checked_release_writer", true);
      const args = documentArguments(selector);
      trace.activeWriter = true;
      try {
        await db.tag("begin isolation level read committed;", "BEGIN");
        const physical = await transaction(db);
        let result: ReturnType<typeof releasedDocument.parse> | undefined;
        await use(physical, {
          async accept(verdict, beforeSubmit) {
            await bindVerdict(db, verdict);
            const releaseParameters = values(
              verdict.preparationId,
              verdict.output,
            );
            const statement = `
              select opencharter_private.accept_signing_document_release(
                ${args}, ${releaseParameters}::jsonb, ${verdictSql});
            `;
            try {
              result = releasedDocument.parse(
                await db.row(statement, beforeSubmit),
              );
              return result;
            } catch (error) {
              trace.deniedStale =
                fault === "stale authority" &&
                error instanceof Error &&
                error.cause === "42501";
              throw error;
            }
          },
        });
        requireFixture(result);
        await db.tag("commit;", "COMMIT", guard.beforeCommit);
        trace.release = result;
        if (fault === "release confirmation") return undefined;
        return { ...confirmation(selector, physical), result };
      } finally {
        await db.close();
        trace.activeWriter = false;
      }
    },
    async readRelease(selector, physical, id) {
      trace.databaseCalls += 1;
      trace.phase = "release audit";
      requireFixture(!trace.activeWriter && trace.preparation);
      const releaseBinding = values(
        id,
        selector.operationId,
        trace.preparation.preparationId,
        physical.backendPid,
        physical.loginRole,
      );
      const audit = await observer.row<{
        transactionId: string;
        output: unknown;
        journal: unknown;
        releaseId: string;
      }>(`
        select jsonb_build_object('companyId', r.company_id, 'envelopeId', r.envelope_id,
          'transactionId', r.transaction_id::text, 'operationId', r.operation_id,
          'preparationId', r.preparation_id, 'releaseId', r.release_id,
          'output', jsonb_build_object('kind', r.output_kind, 'bytes', r.output_bytes,
            'sha256', encode(r.output_sha256, 'hex')),
          'journal', jsonb_build_object('companyId', r.company_id, 'envelopeId', r.envelope_id,
            'count', r.event_count, 'head', encode(r.event_digest, 'hex')),
          'acceptedAt', ${utc("r.accepted_at")}, 'checkedAt', ${now})
        from opencharter_private.signing_document_releases r
        join opencharter_private.signing_document_preparations p using (company_id, preparation_id)
        join opencharter_private.signing_events e on
          (e.company_id, e.envelope_id, e.sequence, e.event_digest) =
          (r.company_id, r.envelope_id, r.event_count, r.event_digest)
        where (p.company_id, p.envelope_id, p.review_revision_id, p.assignment_id) = (${coordinates})
          and (r.release_id, r.operation_id, r.preparation_id, r.backend_pid, r.login_role) =
            (${releaseBinding})
          and (e.evidence_id, e.previous_digest, e.review_revision_id,
            e.principal_kind, e.principal_id, e.source_commitment, e.event_type) =
            (r.release_id, p.journal_head, p.review_revision_id, 'recipient',
              p.assignment_id, p.review_commitment, case p.command when 'preview' then 'viewed' else 'downloaded' end)
          and r.event_count = p.journal_count + 1;
      `);
      requireFixture(
        audit.transactionId === physical.xid &&
          same(audit.output, trace.release?.output) &&
          same(audit.journal, trace.release?.journal),
      );
      trace.readRelease = true;
      return audit;
    },
  };

  return { database, trace, readAuthorization };
}

function transaction(db: FixtureSession) {
  return db.row<{ xid: string; backendPid: number; loginRole: string }>(`
    select jsonb_build_object('xid', pg_current_xact_id()::text,
      'backendPid', pg_backend_pid(), 'loginRole', session_user);
  `);
}

function confirmation(
  selector: DocumentSelector,
  physical: Awaited<ReturnType<typeof transaction>>,
) {
  requireFixture(physical.loginRole === guestCommitLogin);
  // psql emits the command tag and then processes the following local
  // marker after libpq finishes the query. The pipe has no wire-status field.
  return {
    selector,
    transaction: physical,
    source: "original",
    commandTag: "COMMIT",
    readyStatus: "I",
  };
}
