// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { isDeepStrictEqual as same } from "node:util";
import { readReadyDraftDisplay } from "../draft/preview-display.ts";
import type { DraftCommand } from "../guest-browser/draft-command.ts";
import type { CommittedDraftConsent } from "../guest-proofs/draft-context.ts";
import {
  fixtureSession,
  fixtureSqlState,
  guestCommitExecutor,
  guestCommitLogin,
  requireFixture,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import type {
  ConsentAdapter,
  ConsentConfiguration,
  PreparedConsent,
} from "./consent-contracts.ts";
import { loadGuestConsentWorker } from "./consent-worker.ts";
import { acceptance, consentArguments } from "./isolated-notice-consent.ts";
import type { Options } from "./isolated-notice.ts";
import { readIsolatedNoticeReview } from "./isolated-notice-review.ts";
import {
  assertRetiredSignaturePresentation,
  commitStandardSignature,
} from "./isolated-standard-signature.ts";
import { readStandardSignatureHistory } from "./isolated-standard-signature-history.ts";
import {
  withStandardSignaturePreview,
  type SignatureDrawing,
  type SignaturePreview,
} from "./isolated-standard-signature-preview.ts";
import type { committedNoticeAudit } from "./notice-contracts.ts";

type DraftProofs = Options["verified"]["draft"];
type Held = NonNullable<ReturnType<DraftProofs["preparePlan"]>>;
type Token = Held["durable"];
type Active = { draftVersion: string | null; token: Token };
type Disclosure = ReturnType<typeof committedNoticeAudit.parse>;
type RetirementReason = Parameters<Held["retireCommitted"]>[1];
type Variant = RetirementReason | "complete" | "lost-reply" | "denied";
export type DraftFixture = {
  draftTest: Variant | "signature";
  loadPreviews?: (db: FixtureSession) => Promise<string[]>;
  signatureDrawing?: SignatureDrawing;
  configure: <T>(load: () => T) => T;
  admitDraft: (
    command: DraftCommand | "consent",
    proof: string,
    body: object,
  ) => unknown;
};
type DraftOptions = Options & DraftFixture & { draftReader?: FixtureSession };
type Projection = {
  locked: PreparedConsent["locked"];
  checkedAt: string;
  journal: PreparedConsent["journal"];
  active: Active | null;
  scopeDigest: string;
  consent: CommittedDraftConsent;
  disclosure: Disclosure;
};
type ConsentWorker = ReturnType<typeof loadGuestConsentWorker>;
type Original = Parameters<NonNullable<Parameters<ConsentWorker>[2]>>[0];
type ConsentReply = {
  status: "recorded";
  operationId: string;
  receiptId: string;
  evidenceId: string;
  occurredAt: string;
  journal: PreparedConsent["journal"];
};

const prefix = "opencharter_private.";
const begin = (db: FixtureSession) => db.tag("begin;", "BEGIN");
const rollback = (db: FixtureSession) => db.tag("rollback;", "ROLLBACK");
const commit = (db: FixtureSession) => db.tag("commit;", "COMMIT");
const physical = (db: FixtureSession) =>
  db.row<Token["transaction"]>(`
    select jsonb_build_object('loginRole', session_user, 'backendPid', pg_backend_pid(),
      'xid', pg_current_xact_id()::text);
  `);

function args(options: Options) {
  return values(
    options.scope.companyId,
    options.origin,
    options.proofKeyGeneration,
    options.flowId,
    options.credentialKeyVersion,
    options.servicePrincipalId,
    options.sessionId,
    options.authorityExpiresAt,
  );
}

function lock(options: Options, deadline: number) {
  return `select ${prefix}lock_signing_draft_issuance(${args(options)}, ${deadline});`;
}

export async function assertDraftIneligible(
  options: Options,
  db: FixtureSession,
) {
  await db.denied(lock(options, Date.now() + 4000), "42501");
}

function readDisclosure(db: FixtureSession, options: Options) {
  const { companyId } = options.scope;
  return db.row<Disclosure>(`
    select jsonb_build_object('companyId', a.company_id, 'envelopeId', a.envelope_id,
      'reviewRevisionId', a.review_revision_id, 'reviewRevisionNumber', a.review_revision_number,
      'assignmentId', a.assignment_id, 'purpose', a.purpose, 'mode', a.mode,
      'commitment', encode(a.review_commitment, 'hex'), 'expiresAt',
        to_char(a.review_expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'policies', jsonb_build_object('disclosure', a.disclosure_version, 'accessLogging', a.access_logging_version,
        'consent', a.consent_version, 'retention', a.retention_version, 'retentionDays', a.retention_days),
      'operationId', a.operation_id, 'flowId', a.flow_id, 'sessionId', a.session_id,
      'servicePrincipalId', a.service_principal_id, 'executionRole', a.execution_role,
      'transaction', jsonb_build_object('xid', a.transaction_id::text, 'loginRole', a.login_role, 'backendPid', a.backend_pid),
      'journal', jsonb_build_object('count', a.journal_count, 'head', encode(a.journal_head, 'hex')),
      'workloadExpiresAt', a.workload_expires_at_ms, 'authorityExpiresAt', a.authority_expires_at_ms,
      'sessionExpiresAt', a.session_expires_at_ms, 'responseExpiresAt', a.response_expires_at_ms,
      'checkedAt', to_char(a.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'recordedAt', to_char(a.recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'verifiers', a.verifiers)
    from ${prefix}signing_guest_notice_audits as a
    where (a.company_id, a.flow_id, a.session_id) = (${values(
      companyId,
      options.flowId,
      options.sessionId,
    )});
  `);
}

async function readInputs(db: FixtureSession, options: Options) {
  const { companyId, envelopeId, reviewRevisionId } = options.scope;
  const reviewed = await readIsolatedNoticeReview(
    db,
    companyId,
    envelopeId,
    reviewRevisionId,
  );
  const { anchor: checkpoint, entries: events } = await options.readJournal(db);
  return {
    ...reviewed,
    checkpoint,
    events,
    history:
      options.draftTest === "signature"
        ? await readStandardSignatureHistory(
            db,
            options.scope,
            checkpoint.count,
          )
        : { journalCount: checkpoint.count, signatures: [] },
  };
}

async function readCurrent(
  options: DraftOptions,
  deadline: number,
  checkedDraft: unknown = null,
) {
  const db = options.observer;
  // The candidate projection comes from a short, independent read.
  // Run the real T248 verification only after that transaction is idle.
  const authority = options.draftReader ?? db;
  const projection = await authority.row<Projection>(lock(options, deadline));
  const inputs = await readInputs(db, options);
  requireFixture(same(inputs.checkpoint, projection.journal));
  return {
    projection,
    input: {
      locked: projection.locked,
      checkedAt: projection.checkedAt,
      workloadExpiresAt: options.authorityExpiresAt,
      disclosure: projection.disclosure,
      consent: projection.consent,
      inputs,
      checkedDraft,
    },
  };
}

function verdict(
  options: Options,
  projection: Projection,
  issued: Token,
  checkedDraft = issued.checkedDraft,
) {
  return {
    verified: true,
    action: issued.command,
    command: projection.active?.token.command ?? "consent",
    operationId: issued.operationId,
    requestId: issued.requestId,
    scopeDigest: projection.scopeDigest,
    verifiedAt: issued.issuedAt,
    transaction: issued.transaction,
    executionRole: options.splitCommitRoles ? guestCommitExecutor : "postgres",
    workloadExpiresAt: options.authorityExpiresAt,
    responseExpiresAt: issued.responseExpiresAt,
    consentOperationId: projection.consent.operationId,
    consentTransaction: projection.consent.transaction,
    predecessorOperationId: projection.active?.token.operationId ?? null,
    draftVersion: checkedDraft?.version ?? null,
    draftExpiresAt: checkedDraft?.expiresAt ?? null,
    token: issued,
  };
}

function apply(options: Options, check: object, deadline: number) {
  return `select ${prefix}apply_signing_draft_issuance(${args(options)}, ${deadline}, ${values(check)}::jsonb);`;
}

const acknowledged = (token: Token) => ({
  source: "original",
  commandTag: "COMMIT",
  readyStatus: "I",
  token,
});

async function retireCommitted(
  options: Options,
  db: FixtureSession,
  held: Held,
  reason: RetirementReason,
  stale = false,
) {
  const { companyId } = options.scope;
  const { flowId, servicePrincipalId, sessionId } = options;
  const retirement = held.retireCommitted(
    acknowledged(held.durable),
    reason,
    async (request) => {
      const command = values(
        companyId,
        flowId,
        servicePrincipalId,
        sessionId,
        request.predecessorOperationId,
        request.operationId,
        request.requestId,
        request.reason,
      );
      const deadline = `floor(extract(epoch from clock_timestamp()) * 1000)::bigint + ${values(request.windowMs)}`;
      const statement = `do $retire$ begin perform ${prefix}retire_signing_draft_issuance(${command}, ${deadline}); end; $retire$;`;
      if (stale) {
        await db.denied(statement, "42501");
        return;
      }
      await begin(db);
      await db.tag(statement, "DO");
      await commit(db);
      const committed = await options.observer.row<boolean>(`
        select to_jsonb(
          not exists (select 1 from ${prefix}signing_draft_issuances
            where (company_id, flow_id) = (${values(companyId, flowId)}))
          and (select count(*) from ${prefix}signing_draft_transitions
            where (company_id, flow_id, predecessor_operation_id) =
              (${values(companyId, flowId, request.predecessorOperationId)})) = 1
          and exists (select 1 from ${prefix}signing_draft_transitions
            where (company_id, flow_id, operation_id, request_id, action) =
              (${values(companyId, flowId, request.operationId, request.requestId, reason)}))
        );
      `);
      requireFixture(committed);
    },
  );
  requireFixture(retirement);
  await retirement;
}

async function committedProof(
  options: DraftOptions,
  held: Held,
  deadline: number,
  checkedDraft: unknown = null,
) {
  const { input, projection } = await readCurrent(
    options,
    deadline,
    checkedDraft,
  );
  const { active } = projection;
  requireFixture(active && same(active.token, held.durable));
  const ack = acknowledged(active.token);
  const proof = held.takeTransient(ack, input, Date.now());
  requireFixture(proof && !held.takeTransient(ack, input, Date.now()));
  return proof.proof;
}

async function exercise(
  options: DraftOptions,
  db: FixtureSession,
  original: Original,
) {
  const { flowId, observer, draftTest } = options;
  const admit = (command: DraftCommand, proof: string, body: object = {}) =>
    options.admitDraft(command, proof, { flowId, ...body });
  const { draft } = options.verified;
  let phase = "original consent exchange";
  try {
    await options.signatureChecks?.beforeSignature();
    const releases =
      draftTest === "signature" ? await options.loadPreviews?.(db) : undefined;
    const bootstrap = await readCurrent(options, original.responseExpiresAt);
    await begin(db);
    const issued = {
      operationId: randomUUID(),
      requestId: original.requestId,
      responseExpiresAt: original.responseExpiresAt,
      transaction: await physical(db),
    };
    const held = draft.preparePlan(original.handoff, bootstrap.input, issued);
    requireFixture(held);
    requireFixture(
      !draft.preparePlan(original.handoff, bootstrap.input, issued),
    );
    const check = verdict(options, bootstrap.projection, held.durable);
    for (const crossed of [
      { ...check, consentOperationId: randomUUID() },
      { ...check, executionRole: "unqualified_draft_executor" },
      {
        ...check,
        transaction: { ...check.transaction, loginRole: "other_guest_login" },
      },
    ]) {
      await db.tag("savepoint crossed;", "SAVEPOINT");
      await db.denied(
        apply(options, crossed, issued.responseExpiresAt),
        "42501",
      );
      await db.tag("rollback to crossed;", "ROLLBACK");
    }
    await db.row(
      apply(options, check, issued.responseExpiresAt),
      original.requireLive,
    );
    const scope = values(options.scope.companyId, flowId);
    const uncommitted = await observer.row(
      `select coalesce(${prefix}read_signing_draft_issuance(${scope}), 'null'::jsonb);`,
    );
    requireFixture(uncommitted === null);
    if (!options.splitCommitRoles) {
      await db.tag("set local role oc_draft_commit_login;", "SET");
    }
    await db.tag("commit;", "COMMIT", original.requireLive);

    if (draftTest === "lost-reply") {
      const current = await readCurrent(options, issued.responseExpiresAt);
      requireFixture(same(current.projection.active?.token, held.durable));
      requireFixture(
        !held.takeTransient(
          { source: "historical" },
          current.input,
          Date.now(),
        ),
      );
      requireFixture(
        !held.takeTransient(
          {
            source: "original",
            commandTag: "COMMIT",
            readyStatus: "I",
            token: held.durable,
          },
          current.input,
          Date.now(),
        ),
      );
      return;
    }
    if (draftTest === "revoke") {
      phase = "durable retirement after authority loss";
      const { companyId, envelopeId, reviewRevisionId } = options.scope;
      await observer.tag(
        `
        update public.memberships as m set updated_at = clock_timestamp()
        from ${prefix}signing_review_terms as t
        where (m.company_id, m.id) = (t.company_id, t.reviewer_membership_id)
          and (t.company_id, t.envelope_id, t.review_revision_id) =
            (${values(companyId, envelopeId, reviewRevisionId)});
      `,
        "UPDATE 1",
      );
      await assertDraftIneligible(options, db);
      await retireCommitted(options, db, held, "revoke");
      await assertDraftIneligible(options, db);
      return;
    }

    const planProof = await committedProof(
      options,
      held,
      issued.responseExpiresAt,
    );
    const exchange = () => ({
      responseExpiresAt: Date.now() + 9000,
      signal: new AbortController().signal,
    });

    phase = "exact predecessor and concurrent rotation";
    const controller = new AbortController();
    const next = { ...exchange(), signal: controller.signal };
    const planned = await readCurrent(options, next.responseExpiresAt);
    const predecessor = planned.projection.active?.token;
    requireFixture(predecessor && predecessor.command === "field-plan");
    const authorizePlan = (exchange = next) => {
      const authorized = draft.authorize(
        admit("field-plan", planProof),
        planned.input,
        predecessor,
        Date.now(),
        exchange,
      );
      requireFixture(authorized?.command === "field-plan");
      return authorized;
    };
    const prepareRotation = async (writer: FixtureSession, exchange = next) => {
      const plan = authorizePlan(exchange);
      await begin(writer);
      const rotation = {
        ...plan.reply,
        operationId: randomUUID(),
        transaction: await physical(writer),
      };
      const candidate = plan.prepareNext(planned.input, rotation, Date.now());
      requireFixture(candidate);
      return { plan, candidate };
    };
    const initial = await prepareRotation(db);
    const rotate = (candidate: Held) =>
      verdict(options, planned.projection, candidate.durable);
    const crossed = {
      ...rotate(initial.candidate),
      predecessorOperationId: randomUUID(),
    };
    await db.tag("savepoint stale;", "SAVEPOINT");
    await db.denied(apply(options, crossed, next.responseExpiresAt), "42501");
    await db.tag("rollback to stale;", "ROLLBACK");
    await db.row(
      apply(options, rotate(initial.candidate), next.responseExpiresAt),
    );
    await rollback(db);
    initial.candidate.discard();
    if (draftTest === "complete") {
      phase = "deadline at physical commit and cancelled preparation";
      const short = {
        responseExpiresAt: Date.now() + 1600,
        signal: new AbortController().signal,
      };
      const late = await prepareRotation(db, short);
      await db.row(
        apply(options, rotate(late.candidate), short.responseExpiresAt),
      );
      await db.tag("set local role oc_draft_commit_login;", "SET");
      await setTimeout(Math.max(0, short.responseExpiresAt - Date.now() + 20));
      await db.denied("commit;", "42501");
      late.candidate.discard();

      const abort = new AbortController();
      const cancelled = { ...next, signal: abort.signal };
      const abandoned = authorizePlan(cancelled);
      await begin(db);
      const abandonedFrame = {
        ...abandoned.reply,
        operationId: randomUUID(),
        transaction: await physical(db),
      };
      abort.abort();
      requireFixture(
        !abandoned.prepareNext(planned.input, abandonedFrame, Date.now()),
      );
      await rollback(db);
      const unchanged = await readCurrent(options, next.responseExpiresAt);
      requireFixture(same(unchanged.projection.active?.token, predecessor));
    }
    phase = "simultaneous plans";
    const winner = await prepareRotation(db);
    const loser = fixtureSession(
      options.container,
      "draft_rotation_waiter",
      options.splitCommitRoles,
    );
    try {
      const second = await prepareRotation(loser);
      await db.row(
        apply(options, rotate(winner.candidate), next.responseExpiresAt),
      );
      const denied = loser.denied(
        apply(options, rotate(second.candidate), next.responseExpiresAt),
        "42501",
      );
      try {
        let waiting = false;
        for (let attempt = 0; attempt < 40 && !waiting; attempt += 1) {
          waiting = await observer.row<boolean>(`
            select to_jsonb(exists (select 1 from pg_stat_activity as a
              where a.application_name = 'draft_rotation_waiter' and cardinality(pg_blocking_pids(a.pid)) > 0));
          `);
          if (!waiting) await setTimeout(10);
        }
        requireFixture(waiting);
        await commit(db);
      } finally {
        await denied;
        second.candidate.discard();
      }
    } finally {
      await loser.close();
    }
    phase = "stale cleanup leaves a committed successor intact";
    if (draftTest !== "signature") {
      await retireCommitted(options, db, held, "replace", true);
    }
    if (draftTest === "cancel") {
      phase = "durable retirement after cancellation";
      controller.abort();
      const cancelled = await readCurrent(options, next.responseExpiresAt);
      requireFixture(
        same(cancelled.projection.active?.token, winner.candidate.durable),
      );
      requireFixture(
        !winner.candidate.takeTransient(
          acknowledged(winner.candidate.durable),
          cancelled.input,
          Date.now(),
        ),
      );
      await retireCommitted(options, db, winner.candidate, "cancel");
      return;
    }

    const submitProof = await committedProof(
      options,
      winner.candidate,
      next.responseExpiresAt,
    );
    const afterRotation = await readCurrent(options, next.responseExpiresAt);
    requireFixture(
      !draft.authorize(
        admit("field-plan", planProof),
        afterRotation.input,
        afterRotation.projection.active?.token,
        Date.now(),
        next,
      ),
    );
    await begin(db);
    await db.denied(
      apply(options, rotate(winner.candidate), next.responseExpiresAt),
      "42501",
    );
    await rollback(db);

    phase = "one exact checked draft and all authorized pages";
    const submit = exchange();
    const current = await readCurrent(options, submit.responseExpiresAt);
    const { review } = current.input.inputs;
    const drawing = options.signatureDrawing;
    const fixtureDraft = drawing?.input.submissions.find(
      ({ draft }) => draft.recipientId === options.scope.assignmentId,
    )?.draft;
    const checkedValues = fixtureDraft
      ? review.assignment.fields
          .filter(
            ({ assignmentId }) => assignmentId === options.scope.assignmentId,
          )
          .map(({ fieldId }) => {
            const entry = fixtureDraft.entries.find(
              (item) => item.fieldId === fieldId,
            );
            requireFixture(entry);
            return entry.value;
          })
      : winner.plan.fields.map(() => "Fictional Signer");
    const currentToken = current.projection.active?.token;
    const authorizeSubmit = () => {
      const attempt = draft.authorize(
        admit("submit-draft", submitProof, { values: checkedValues }),
        current.input,
        currentToken,
        Date.now(),
        submit,
      );
      requireFixture(
        attempt?.command === "submit-draft" &&
          attempt.draft &&
          attempt.draftVersion,
      );
      return { ...attempt, draftVersion: attempt.draftVersion };
    };
    const checked = authorizeSubmit();
    const { projection, input } = current;
    const pageSetFor = (preview?: SignaturePreview) => ({
      version: checked.draftVersion,
      sessionId: options.sessionId,
      assignmentId: projection.consent.assignmentId,
      reviewRevisionId: projection.consent.reviewRevisionId,
      reviewCommitment: projection.consent.reviewCommitment,
      expiresAt: preview?.expiresAt ?? Date.now() + 7500,
      journal: {
        count: projection.journal.count,
        head: projection.journal.head,
      },
      values: checkedValues,
      slots:
        preview?.slots ??
        projection.consent.assignedDocuments.map(
          ({ documentId, documentVersionId }) => {
            const doc = review.assignment.documents.find(
              (item) => item.documentId === documentId,
            );
            const rendition = review.artifacts.find(
              (item) =>
                item.documentVersionId === documentVersionId &&
                item.artifactPurpose === "normalized-pdf",
            );
            requireFixture(
              doc && rendition && doc.documentVersionId === documentVersionId,
            );
            return {
              documentSlot: doc.documentSlot,
              documentId,
              documentVersionId,
              resourceId: rendition.resourceId,
              ciphertextVersionId: rendition.ciphertextVersionId,
              // Private clearance IDs come from the synthetic T238 adapter.
              // Committed T241 guest access is verified separately.
              releaseIds: [randomUUID(), randomUUID()],
              // Use synthetic checked descriptors here, including unmarked pages.
              pageDigests: Array.from({ length: doc.pageCount }, () =>
                "a".repeat(64),
              ),
            };
          },
        ),
    });

    async function confirmDraft(
      preview?: SignaturePreview,
      retiredReference?: string,
    ) {
      const pageSet = pageSetFor(preview);
      await begin(db);
      const wrongDraft = authorizeSubmit();
      const transaction = await physical(db);
      requireFixture(
        !wrongDraft.prepareNext(
          { ...input, checkedDraft: pageSet },
          { ...wrongDraft.reply, transaction, operationId: randomUUID() },
          Date.now(),
        ),
      );
      const affirmation = checked.prepareNext(
        { ...input, checkedDraft: pageSet },
        { ...checked.reply, transaction, operationId: randomUUID() },
        Date.now(),
      );
      requireFixture(affirmation);
      const affirmationCheck = verdict(
        options,
        projection,
        affirmation.durable,
      );
      const { checkedDraft } = affirmation.durable;
      requireFixture(
        checkedDraft &&
          same(checkedDraft, {
            version: pageSet.version,
            expiresAt: pageSet.expiresAt,
          }),
      );
      for (const crossed of [
        { ...checkedDraft, version: randomUUID() },
        { ...checkedDraft, expiresAt: checkedDraft.expiresAt + 1 },
      ]) {
        await db.tag("savepoint crossed_draft;", "SAVEPOINT");
        await db.denied(
          apply(
            options,
            verdict(options, projection, affirmation.durable, crossed),
            submit.responseExpiresAt,
          ),
          "42501",
        );
        await db.tag("rollback to crossed_draft;", "ROLLBACK");
        const roleReader = options.splitCommitRoles ? observer : db;
        const remaining = await roleReader.row<Active>(
          `select ${prefix}read_signing_draft_issuance(${scope});`,
        );
        requireFixture(same(remaining, projection.active));
      }
      await db.row(apply(options, affirmationCheck, submit.responseExpiresAt));
      await commit(db);
      const confirmationProof = await committedProof(
        options,
        affirmation,
        submit.responseExpiresAt,
        pageSet,
      );

      phase = "confirmation exact lookup, one-use and retirement";
      const confirmationExchange = () =>
        Object.freeze({
          ...exchange(),
          operationId: randomUUID(),
          requestId: randomUUID(),
        });
      const admitConfirmation = () =>
        admit("confirm-draft", confirmationProof, { confirmed: true });
      const early = preview
        ? { request: confirmationExchange(), handoff: admitConfirmation() }
        : undefined;
      if (early) {
        // The draft is checked and the proof is live, but no pages are shown.
        const unpresented = await readCurrent(
          options,
          early.request.responseExpiresAt,
        );
        const pending = unpresented.projection.active;
        requireFixture(
          early.handoff &&
            pending?.draftVersion === pageSet.version &&
            !draft.authorize(
              early.handoff,
              unpresented.input,
              pending.token,
              Date.now(),
              early.request,
            ),
        );
      }

      const presentation = preview?.present();
      const confirm = confirmationExchange();
      const final = await readCurrent(
        options,
        confirm.responseExpiresAt,
        pageSet,
      );
      const active = final.projection.active;
      requireFixture(active?.draftVersion === pageSet.version);
      if (early) {
        // Supply the now-presented page set to the same spent admission.
        const now = Date.now();
        requireFixture(
          now < early.request.responseExpiresAt &&
            !draft.authorize(
              early.handoff,
              final.input,
              active.token,
              now,
              early.request,
            ),
        );
      }
      const authorizeConfirmation = (
        checkedDraft = pageSet,
        request = confirmationExchange(),
      ) => {
        if (preview) {
          requireFixture(
            presentation &&
              presentation.slots === pageSet.slots &&
              readReadyDraftDisplay(
                presentation.display,
                preview.lease.display,
              ) === presentation.presentation,
          );
        }
        return draft.authorize(
          admitConfirmation(),
          { ...final.input, checkedDraft },
          active.token,
          Date.now(),
          request,
        );
      };
      requireFixture(
        !authorizeConfirmation({ ...pageSet, version: randomUUID() }),
      );
      requireFixture(
        !authorizeConfirmation({
          ...pageSet,
          slots: pageSet.slots.map((slot) => ({
            ...slot,
            pageDigests: slot.pageDigests.map(() => "b".repeat(64)),
          })),
        }),
      );
      requireFixture(
        !authorizeConfirmation({
          ...pageSet,
          slots: pageSet.slots.map((slot) => ({ ...slot, pageDigests: [] })),
        }),
      );
      const confirmed = authorizeConfirmation(pageSet, confirm);
      requireFixture(
        confirmed?.command === "confirm-draft" &&
          confirmed.draftVersion === pageSet.version,
      );

      const lookup = (version: string) =>
        `select ${prefix}lock_signing_draft_confirmation(
          ${args(options)}, ${confirm.responseExpiresAt}, ${values(active.token.operationId, version)});`;
      await db.denied(lookup(randomUUID()), "42501");
      if (draftTest === "edit" || draftTest === "replace") {
        await retireCommitted(options, db, affirmation, draftTest);
        await db.denied(lookup(pageSet.version), "42501");
        const retired = await readCurrent(
          options,
          confirm.responseExpiresAt,
          pageSet,
        );
        requireFixture(
          retired.projection.active === null &&
            !draft.authorize(
              admit("confirm-draft", confirmationProof, { confirmed: true }),
              retired.input,
              retired.projection.active,
              Date.now(),
              confirm,
            ),
        );
        return;
      }

      if (draftTest === "signature") {
        phase = "atomic standard signature under split commit roles";
        requireFixture(
          releases &&
            checked.draft &&
            drawing &&
            preview &&
            presentation &&
            early,
        );
        await commitStandardSignature({
          options,
          db,
          argumentsFor: args(options),
          current: final.input,
          pageSet,
          accessReleaseIds: releases,
          retiredReference,
          draft: checked.draft,
          envelopeKey: drawing.input.envelopeKey,
          preview,
          presentation,
          request: confirm,
          earlyRequest: early.request,
          authorized: confirmed,
          async consumption(deadline, writer) {
            return {
              ...verdict(options, final.projection, active.token),
              action: "consume",
              command: confirmed.command,
              operationId: confirm.operationId,
              requestId: confirm.requestId,
              transaction: await physical(writer),
              responseExpiresAt: deadline,
              verifiedAt: Date.now(),
              token: null,
            };
          },
        });
        return;
      }

      const beginConsumption = async () => {
        const checked = authorizeConfirmation();
        requireFixture(
          checked?.command === "confirm-draft" &&
            checked.draftVersion === pageSet.version &&
            Date.now() < checked.deadline,
        );
        await begin(db);
        const consumption = {
          ...verdict(options, final.projection, active.token),
          action: "consume",
          command: checked.command,
          operationId: randomUUID(),
          requestId: randomUUID(),
          transaction: await physical(db),
          responseExpiresAt: confirm.responseExpiresAt,
          verifiedAt: Date.now(),
          token: null,
        };
        requireFixture(
          same(
            (await db.row<Projection>(lookup(pageSet.version))).active,
            active,
          ),
        );
        await db.row(apply(options, consumption, confirm.responseExpiresAt));
        return consumption;
      };

      // The effect transaction can roll back and restore exactly the same proof.
      await beginConsumption();
      await rollback(db);
      requireFixture(
        same(
          (await db.row<Projection>(lookup(pageSet.version))).active,
          active,
        ),
      );
      phase = "committed one-use confirmation";
      const consumed = await beginConsumption();
      await commit(db);

      function readConsumption() {
        return observer.row<boolean>(`
        select to_jsonb(
          not exists (select 1 from ${prefix}signing_draft_issuances where (company_id, flow_id) = (${scope}))
          and (select count(*) from ${prefix}signing_draft_transitions
            where (company_id, flow_id, action) = (${scope}, 'consume')) = 1
          and exists (select 1 from ${prefix}signing_draft_transitions
            where (company_id, flow_id, operation_id, request_id, predecessor_operation_id, draft_version) =
              (${scope}, ${values(consumed.operationId, consumed.requestId, consumed.predecessorOperationId, pageSet.version)}))
        );
        `);
      }
      requireFixture(await readConsumption());
      await db.denied(lookup(pageSet.version), "42501");
      await db.denied(
        apply(options, consumed, confirm.responseExpiresAt),
        "42501",
      );
      const spent = await readCurrent(
        options,
        confirm.responseExpiresAt,
        pageSet,
      );
      requireFixture(
        spent.projection.active === null &&
          !draft.authorize(
            admit("confirm-draft", confirmationProof, { confirmed: true }),
            spent.input,
            spent.projection.active,
            Date.now(),
            confirm,
          ) &&
          (await readConsumption()),
      );
    }

    if (draftTest === "signature") {
      requireFixture(
        drawing && checked.draft && same(checked.draft, fixtureDraft),
      );
      const { checkpoint, events, history, storedReview } = input.inputs;
      const previewInput = {
        drawing,
        consent: projection.consent,
        journal: projection.journal,
        snapshot: {
          reviewInput: review,
          storedReview,
          checkpoint,
          rows: events,
          history,
        },
        draft: checked.draft,
        expiresAt: Math.min(
          options.authorityExpiresAt,
          projection.locked.state.authorityExpiresAt,
          projection.locked.state.session.expiresAt,
          Date.parse(projection.consent.reviewExpiresAt),
          Date.now() + 18_000,
        ),
      };
      let retiredReference: string | undefined;
      if (drawing.input.reviewInput.link.kind === "governance-consent") {
        await withStandardSignaturePreview(previewInput, (preview) => {
          retiredReference = assertRetiredSignaturePresentation(
            options,
            input,
            preview,
            drawing.input.envelopeKey,
          );
          return Promise.resolve();
        });
      }
      await withStandardSignaturePreview(previewInput, (preview) =>
        confirmDraft(preview, retiredReference),
      );
    } else {
      await confirmDraft();
    }
  } catch (error) {
    const state = fixtureSqlState(error);
    const location =
      error instanceof Error
        ? error.stack?.match(
            /isolated-(?:draft-issuance|standard-signature(?:-preview)?|document-preparation)\.ts:\d+:\d+/g,
          )?.[0]
        : undefined;
    process.stderr.write(
      `Signing draft issuance failed during ${phase}${state ? " SQLSTATE " + state : ""}${location ? " at " + location : ""}.\n`,
    );
    throw new Error("The isolated draft issuance fixture failed.", {
      cause: error,
    });
  }
}

/** T235 drives the actual T234 prepare, finish and acknowledged commit. */
export async function recordDraftConsent(options: DraftOptions, proof: string) {
  const db = fixtureSession(
    options.container,
    "draft_consent_writer",
    options.splitCommitRoles,
  );
  const reader = options.splitCommitRoles ? options.observer : db;
  const configuration: ConsentConfiguration = {
    companyId: options.scope.companyId,
    origin: options.origin,
    proofKeyGeneration: options.proofKeyGeneration,
    credentialKeyVersion: options.credentialKeyVersion,
    servicePrincipalId: options.servicePrincipalId,
    workloadExpiresAt: options.authorityExpiresAt,
    loginRole: options.splitCommitRoles ? guestCommitLogin : "postgres",
    executionRole: options.splitCommitRoles ? guestCommitExecutor : "postgres",
  };
  let recorded: ConsentReply | undefined;
  let progressed = false;
  try {
    const adapter: ConsentAdapter = {
      async runLocked(selector, use, guard) {
        const input = consentArguments(
          args(options),
          selector.requestExpiresAt,
          selector.operationId,
          acceptance,
        );
        await begin(db);
        const transaction = await physical(db);
        const prepare = prefix + "prepare_signing_electronic_consent";
        await use(transaction, {
          prepare: () => db.row(`select ${prepare}(${input});`),
          async readAuthorization() {
            return {
              review: await readInputs(reader, options),
              disclosure: await readDisclosure(reader, options),
            };
          },
          async finish(verdict, beforeSubmit) {
            recorded = await db.row<ConsentReply>(
              `select ${prefix}finish_signing_electronic_consent(${input}, ${values(verdict)}::jsonb);`,
              beforeSubmit,
            );
            return recorded;
          },
        });
        await db.tag("commit;", "COMMIT", guard.beforeCommit);
        return {
          selector,
          transaction,
          result: recorded,
          source: "original",
          commandTag: "COMMIT",
          readyStatus: "I",
        };
      },
    };
    const worker = options.configure(() =>
      loadGuestConsentWorker(configuration, adapter),
    );
    const admitted = options.admitDraft("consent", proof, {
      flowId: options.flowId,
      version: 1,
      accepted: true,
    });
    const response = await worker(
      admitted,
      {
        trustedNow: Date.now,
        requestExpiresAt: Date.now() + 18000,
        signal: new AbortController().signal,
      },
      async (original) => {
        await options.directorJourney?.assertPending();
        await exercise(
          options.splitCommitRoles ? { ...options, draftReader: db } : options,
          db,
          original,
        );
        progressed = true;
      },
    );
    requireFixture(
      response.status === 200 &&
        (await response.text()) === '{"status":"recorded"}' &&
        recorded &&
        progressed,
    );
    return recorded;
  } finally {
    await db.close();
  }
}
