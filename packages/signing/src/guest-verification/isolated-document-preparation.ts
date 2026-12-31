// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { isDeepStrictEqual as same } from "node:util";
import { readGuestNotice } from "../guest-notice.ts";
import {
  fixtureSession,
  fixtureSqlState,
  guestCommitExecutor,
  guestCommitLogin,
  requireFixture,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import { verifyRecipientJournalProgress } from "../recipient-journal-progress.ts";
import {
  bindVerdict,
  checkIsolatedDocumentRelease,
} from "./isolated-document-release.ts";
import type { command } from "./isolated-exchange.ts";
import type { Disclosed, Options as NoticeOptions } from "./isolated-notice.ts";
import { readIsolatedNoticeReview } from "./isolated-notice-review.ts";
import { readStandardSignatureHistory } from "./isolated-standard-signature-history.ts";

export type DocumentCommand = {
  command: "preview" | "download";
  ordinal: number;
};

type Options = Pick<
  NoticeOptions,
  | "container"
  | "observer"
  | "scope"
  | "verificationOperationId"
  | "authorityExpiresAt"
  | "readJournal"
  | "verified"
  | "origin"
  | "proofKeyGeneration"
  | "credentialKeyVersion"
  | "documentRelease"
  | "splitCommitRoles"
  | "servicePrincipalId"
  | "draftTest"
> & {
  sessionArgs: string;
  mode: "standard" | "sealed";
  admit: (
    selection: DocumentCommand,
    proof: string,
  ) => ReturnType<typeof command>;
  selection: DocumentCommand;
  proof: string;
  otherProof: string;
  receipt: Disclosed["receipt"];
};

type Prepared = Disclosed & {
  proofCheck: {
    xid: string;
    backendPid: number;
    operationId: string;
    requestExpiresAt: number;
    checkedAt: string;
  };
  link: unknown;
  recipient: unknown;
  stageResult: string;
};

export type PreparationReply = {
  status: string;
  operationId: string;
  preparationId: string;
  deadline: number;
  selection: unknown;
  journal: unknown;
  artifacts: unknown;
};

function measurements(
  review: Awaited<ReturnType<typeof readIsolatedNoticeReview>>["review"],
) {
  const source = review.envelope.mode === "sealed" ? "document" : "input-pdf";
  return review.assignment.documents.flatMap((document) =>
    ([source, "normalized-pdf"] as const).map((artifactPurpose) => {
      const artifact = review.artifacts.find(
        (row) =>
          row.documentSlot === document.documentSlot &&
          row.artifactPurpose === artifactPurpose,
      );
      requireFixture(artifact);
      return {
        documentSlot: document.documentSlot,
        documentId: document.documentId,
        documentVersionId: document.documentVersionId,
        pageCount: document.pageCount,
        artifactPurpose,
        resourceId: artifact.resourceId,
        ciphertextVersionId: artifact.ciphertextVersionId,
        frameBytes: artifact.frame.byteLength,
        frameSha256: createHash("sha256").update(artifact.frame).digest("hex"),
        keyVersion: artifact.keyVersion,
        sealedUploadId: artifact.sealedUploadId,
      };
    }),
  );
}

function sessionProjection(projection: Disclosed) {
  return {
    state: projection.locked.state,
    durable: projection.locked.durable,
    scope: projection.access.scope,
    expiry: projection.access.expiresAt,
    receipt: projection.receipt,
  };
}

async function preflight(
  options: Options,
  authority: FixtureSession,
  deadline = Date.now() + 5000,
) {
  const { observer, scope, sessionArgs, selection, receipt, verified } =
    options;
  const signal = new AbortController().signal;
  const admitted = options.admit(selection, options.proof);
  const crossed = options.admit(selection, options.otherProof);
  requireFixture(
    admitted?.command === selection.command &&
      admitted.ordinal === selection.ordinal &&
      crossed?.command === selection.command,
  );
  const resolved = await authority.row<Disclosed>(`
    select opencharter_private.lock_disclosed_signing_guest_command(
      ${sessionArgs}, ${values(options.authorityExpiresAt, deadline, selection)}::jsonb);
  `);
  // The fixture's autocommit SQL statement is over before either verifier
  // reads or hashes the committed review and journal.
  const { companyId, envelopeId, reviewRevisionId, assignmentId, purpose } =
    scope;
  const { review, storedReview } = await readIsolatedNoticeReview(
    observer,
    companyId,
    envelopeId,
    reviewRevisionId,
  );
  const { anchor, entries } = await options.readJournal(observer);
  const history =
    options.draftTest === "signature"
      ? await readStandardSignatureHistory(observer, scope, anchor.count)
      : { journalCount: anchor.count, signatures: [] };
  const progress = verifyRecipientJournalProgress(
    review,
    storedReview,
    anchor,
    entries,
    history,
  );
  const stage = purpose === "sign" ? "individual-signing" : "viewer-only";
  const current = {
    locked: resolved.locked,
    review,
    storedReview,
    history,
    access: resolved.access,
  };
  const checked = readGuestNotice(
    review,
    storedReview,
    history,
    resolved.access,
  );
  const assignment = review.assignment.assignments.find(
    (row) => row.assignmentId === assignmentId,
  );
  requireFixture(
    checked &&
      assignment &&
      same(checked.scope, scope) &&
      same(receipt, resolved.receipt) &&
      progress.success &&
      same(progress.checkpoint, anchor) &&
      progress.stage.stage === stage &&
      (progress.stage.stage !== "individual-signing" ||
        progress.stage.eligibleAssignmentIds.includes(assignmentId)),
  );
  const now = Date.now();
  requireFixture(
    verified.notice.verify(
      receipt,
      current,
      admitted.request,
      selection,
      now,
      signal,
    ) &&
      !verified.notice.verify(
        receipt,
        current,
        crossed.request,
        selection,
        now,
        signal,
      ),
  );

  const grant = checked.assignedDocuments[selection.ordinal - 1];
  requireFixture(grant);
  const artifacts = measurements(review);
  const normalized = artifacts.find(
    (artifact) =>
      artifact.documentVersionId === grant.documentVersionId &&
      artifact.artifactPurpose === "normalized-pdf",
  );
  requireFixture(normalized);
  const checkedSelection = {
    ...selection,
    document: { ...grant, slot: normalized.documentSlot },
    rendition: {
      artifactPurpose: normalized.artifactPurpose,
      resourceId: normalized.resourceId,
      ciphertextVersionId: normalized.ciphertextVersionId,
      frameSha256: normalized.frameSha256,
      keyVersion: normalized.keyVersion,
    },
  };
  const checkedReview = {
    ...scope,
    reviewRevisionNumber: review.review.reviewRevisionNumber,
    commitment: checked.commitment,
    mode: checked.notice.mode,
    expiresAt: checked.notice.expiresAt,
    policies: {
      disclosure: review.terms.disclosureVersion,
      accessLogging: review.terms.accessLoggingVersion,
      consent: review.terms.electronicConsentVersion,
      retention: review.terms.privateEvidenceRetentionVersion,
      retentionDays: review.retentionPolicy?.retentionDays ?? null,
    },
    documents: checked.assignedDocuments,
  };
  const link =
    review.link.kind === "governance-consent"
      ? {
          kind: review.link.kind,
          approvalRevisionId: review.link.binding.approvalRevisionId,
        }
      : review.link;
  const recipient = {
    assignmentId,
    principalId: assignment.principalId,
    contactVersionId: assignment.contactVersionId,
    role: assignment.role,
    verificationOperationId: options.verificationOperationId,
  };
  const {
    locked: { state, durable },
    access: { scope: resolvedScope, expiresAt },
  } = resolved;
  const releaseScope = {
    ...resolved,
    review: checkedReview,
    journal: progress.checkpoint,
    selection: checkedSelection,
    locked: { state, durable },
    access: { scope: resolvedScope, expiresAt },
  };
  return {
    releaseScope,
    artifacts,
    normalized,
    recipient,
    link,
    stage,
    buildVerdict(prepared: Prepared, operationId: string, deadline: number) {
      const now = Date.now();
      requireFixture(
        now < deadline &&
          now < options.authorityExpiresAt &&
          now < Date.parse(checkedReview.expiresAt) &&
          !signal.aborted &&
          prepared.proofCheck.operationId === operationId &&
          prepared.proofCheck.requestExpiresAt === deadline &&
          prepared.proofCheck.checkedAt === prepared.access.checkedAt &&
          prepared.locked.checkedAt >= resolved.locked.checkedAt &&
          prepared.locked.checkedAt <= now &&
          prepared.access.checkedAt >= resolved.access.checkedAt &&
          Date.parse(prepared.access.checkedAt) >= prepared.locked.checkedAt &&
          Date.parse(prepared.access.checkedAt) <= now &&
          same(sessionProjection(prepared), sessionProjection(resolved)) &&
          same(prepared.review, checkedReview) &&
          same(prepared.journal, progress.checkpoint) &&
          same(prepared.recipient, recipient) &&
          same(prepared.selection, checkedSelection) &&
          same(prepared.link, link) &&
          prepared.stageResult === stage,
      );
      return {
        ...prepared.proofCheck,
        verified: true,
        review: checkedReview,
        journal: progress.checkpoint,
        link,
        recipient,
        disclosureOperationId: receipt.operationId,
        stageResult: stage,
        eligible: true,
        selection: checkedSelection,
      };
    },
  };
}

export type DocumentPreflight = Awaited<ReturnType<typeof preflight>>;

export async function checkIsolatedDocumentPreparation(options: Options) {
  const { container, observer, scope, sessionArgs, selection } = options;
  const { companyId, envelopeId, reviewRevisionId } = scope;
  const revision = values(companyId, envelopeId, reviewRevisionId);
  const writer = fixtureSession(
    container,
    "document_preparation_writer",
    options.splitCommitRoles,
  );
  const authority = options.splitCommitRoles ? writer : observer;
  const operation = randomUUID();
  let phase = "initial verification";
  try {
    function argumentsFor(
      deadline: number,
      operationId: string,
      target = selection,
    ) {
      return `${sessionArgs}, ${values(options.authorityExpiresAt, deadline, operationId, target)}::jsonb`;
    }

    async function begin(
      window: number,
      operationId = operation,
      existingDeadline?: number,
      change?: (db: FixtureSession) => Promise<void>,
    ) {
      const deadline = existingDeadline ?? Date.now() + window;
      const verified = await preflight(options, authority, deadline);
      const args = argumentsFor(deadline, operationId);
      await writer.tag("begin;", "BEGIN");
      await change?.(writer);
      const prepared = await writer.row<Prepared>(`
        select opencharter_private.prepare_signing_document(${args});
      `);
      const verdict = verified.buildVerdict(prepared, operationId, deadline);
      const finish = (supplied: object | null, input = args) =>
        `select opencharter_private.finish_signing_document_preparation(
          ${input}, ${values(supplied)}::jsonb);`;
      async function accept() {
        const reply = await writer.row<PreparationReply>(finish(verdict));
        requireFixture(
          reply.status === "prepared" &&
            reply.operationId === operationId &&
            reply.deadline === deadline &&
            same(reply.selection, verdict.selection) &&
            same(reply.journal, verdict.journal),
        );
        return reply;
      }
      return { deadline, verdict, finish, accept, verified };
    }

    if (options.splitCommitRoles) {
      phase = "split role preparation missed its commit deadline";
      const late = await begin(2000);
      const reply = await late.accept();
      await pause(Math.max(0, late.deadline - Date.now()) + 25);
      await writer.denied("commit;", "42501");
      requireFixture(
        await observer.row<boolean>(`
          select to_jsonb(not exists (
            select from opencharter_private.signing_document_preparations
            where preparation_id = ${values(reply.preparationId)}
          ));
        `),
      );
    }

    if (options.documentRelease) {
      phase = "committed release exchange";
      await checkIsolatedDocumentRelease({
        ...options,
        writer,
        argumentsFor,
        begin: (window) => begin(window, randomUUID()),
        verify: (deadline) => preflight(options, authority, deadline),
      });
      return;
    }

    if (scope.purpose === "sign") {
      phase = "rollback and stale verdict";
      const initial = await begin(5000);
      const { deadline, verdict } = initial;
      await writer.tag("savepoint rejected_verdict;", "SAVEPOINT");
      for (const rejected of [
        initial.finish(null),
        initial.finish(verdict, argumentsFor(deadline, randomUUID())),
        initial.finish(verdict, argumentsFor(deadline + 1, operation)),
        initial.finish(
          verdict,
          argumentsFor(deadline, operation, {
            command: "download",
            ordinal: 2,
          }),
        ),
        ...[
          { verified: false },
          { eligible: false },
          { stageResult: "viewer-only" },
          { link: { kind: "grant" } },
          { journal: {} },
          { review: {} },
          { recipient: {} },
          { selection: {} },
          { xid: "0" },
          { backendPid: 1 },
          { executionRole: "anon" },
          { loginRole: "anon" },
          { checkedAt: "2000-01-01T00:00:00.000000Z" },
        ].map((patch) => initial.finish({ ...verdict, ...patch })),
      ]) {
        await writer.denied(rejected, "42501");
        await writer.tag("rollback to rejected_verdict;", "ROLLBACK");
      }
      await initial.accept();
      await writer.tag("rollback;", "ROLLBACK");

      const retried = await begin(5000, operation, deadline);
      requireFixture(
        retried.verdict.backendPid === initial.verdict.backendPid &&
          retried.verdict.xid !== initial.verdict.xid,
      );
      await writer.tag("savepoint rejected_verdict;", "SAVEPOINT");
      await writer.denied(retried.finish(initial.verdict), "42501");
      await writer.tag("rollback to rejected_verdict;", "ROLLBACK");
      await retried.accept();
      await writer.tag("rollback;", "ROLLBACK");

      phase = "late commit";
      const late = await begin(1200);
      await late.accept();
      await pause(Math.max(0, late.deadline - Date.now()) + 25);
      await writer.denied("commit;", "42501");

      phase = "changed review";
      const replaced = await begin(5000);
      const successor = randomUUID();
      await writer.tag(
        `insert into opencharter_private.signing_envelope_reviews
          (company_id, envelope_id, id, revision_number, mode, review_commitment, recipient_routing)
          select company_id, envelope_id, ${values(successor)}, revision_number + 1, mode,
            sha256('fictional successor'::bytea), recipient_routing
          from opencharter_private.signing_envelope_reviews
          where (company_id, envelope_id, id) = (${revision});`,
        "INSERT 0 1",
      );
      await writer.tag(
        `update opencharter_private.signing_envelopes set
          current_review_revision_id = ${values(successor)},
          current_review_revision_number = current_review_revision_number + 1
          where (company_id, id, current_review_revision_id) = (${revision});`,
        "UPDATE 1",
      );
      await writer.denied(replaced.finish(replaced.verdict), "42501");
      await writer.tag("rollback;", "ROLLBACK");

      phase = "changed journal";
      const moved = await begin(5000);
      await writer.row(`
        select to_jsonb(e.event_count) from opencharter_private.append_signing_event(
          ${revision}, 'failed', 'recipient', ${values(scope.assignmentId)},
          decode(${values(moved.verdict.review.commitment)}, 'hex'), gen_random_uuid()) as e;
      `);
      await writer.denied(moved.finish(moved.verdict), "42501");
      await writer.tag("rollback;", "ROLLBACK");
    } else {
      phase = "missing ungranted artifact";
      const omitted = await begin(5000, operation, undefined, async (db) => {
        const where = `(company_id, envelope_id, review_revision_id) = (${revision})`;
        const outsideGrant = await db.row<boolean>(`
          select to_jsonb(not exists (
            select 1 from opencharter_private.signing_envelope_documents as d
            join opencharter_private.signing_envelope_document_grants as g
              using (company_id, envelope_id, review_revision_id, document_id, document_version_id)
            where (d.company_id, d.envelope_id, d.review_revision_id, d.document_slot, g.assignment_id) =
              (${revision}, 2, ${values(scope.assignmentId)})));
        `);
        requireFixture(outsideGrant);
        // Fault injection on the network-free fixture, always rolled back.
        await db.tag(
          `alter table opencharter_private.signing_reviewed_pdfs
            disable trigger signing_reviewed_pdfs_keep_history;`,
          "ALTER TABLE",
        );
        await db.tag(
          `delete from opencharter_private.signing_reviewed_pdfs
            where ${where} and document_slot = 2 and artifact_purpose = 'input-pdf';`,
          "DELETE 1",
        );
      });
      await writer.denied(omitted.finish(omitted.verdict), "42501");
      await writer.tag("rollback;", "ROLLBACK");
    }

    phase = "commit and independent verification";
    const ready = await begin(2500);
    const reply = await ready.accept();
    await writer.tag("commit;", "COMMIT");
    if (scope.purpose === "sign") {
      phase = "live reservation";
      await writer.denied(
        `select opencharter_private.prepare_signing_document(${argumentsFor(Date.now() + 5000, randomUUID())});`,
        "42501",
      );
    }

    const { review, storedReview } = await readIsolatedNoticeReview(
      observer,
      companyId,
      envelopeId,
      reviewRevisionId,
    );
    const after = await options.readJournal(observer);
    requireFixture(
      storedReview.reviewCommitment.toString("hex") ===
        ready.verdict.review.commitment &&
        same(reply.artifacts, measurements(review)) &&
        same(reply.journal, after.anchor),
    );

    if (scope.purpose === "sign") {
      phase = "reservation expiry";
      await pause(Math.max(0, ready.deadline - Date.now()) + 25);
      await writer.denied(
        `select opencharter_private.prepare_signing_document(${argumentsFor(Date.now() + 5000, operation)});`,
        "42501",
      );
      const renewed = await begin(5000, randomUUID());
      const fresh = await renewed.accept();
      requireFixture(
        fresh.preparationId !== reply.preparationId &&
          same(fresh.selection, reply.selection) &&
          same(fresh.journal, reply.journal),
      );
      await writer.tag("rollback;", "ROLLBACK");
    }
  } catch (error) {
    const state = fixtureSqlState(error);
    const location =
      error instanceof Error
        ? error.stack?.match(/isolated-document-preparation\.ts:\d+:\d+/g)?.[0]
        : undefined;
    process.stderr.write(
      `Signing document preparation fixture failed during ${phase}${state ? " SQLSTATE " + state : ""}${location ? " at " + location : ""}.\n`,
    );
    throw new Error("The isolated document preparation fixture failed.", {
      cause: error,
    });
  } finally {
    await writer.close();
  }
}

/** Commit one real T240/T241 guest preview exchange. */
export async function recordIsolatedStandardPreview(
  options: Options,
  db: FixtureSession,
) {
  const deadline = Date.now() + 6000;
  const operationId = randomUUID();
  const input = `${options.sessionArgs}, ${values(
    options.authorityExpiresAt,
    deadline,
    operationId,
    options.selection,
  )}::jsonb`;
  const checked = await preflight(options, db, deadline);
  await db.tag("begin;", "BEGIN");
  const prepared = await db.row<Prepared>(
    `select opencharter_private.prepare_signing_document(${input});`,
  );
  const verdict = checked.buildVerdict(prepared, operationId, deadline);
  const preparation = await db.row<PreparationReply>(`
    select opencharter_private.finish_signing_document_preparation(
      ${input}, ${values(verdict)}::jsonb);
  `);
  requireFixture(preparation.status === "prepared");
  await db.tag("commit;", "COMMIT");

  const bytes = Buffer.from("Fictional qualified rendering");
  const output = {
    kind: "rendered-preview",
    sha256: createHash("sha256").update(bytes).digest("hex"),
    bytes: bytes.length,
  };
  await bindVerdict(db, {
    verified: true,
    eligible: true,
    preparationId: preparation.preparationId,
    operationId,
    request: {
      origin: options.origin,
      proofKeyGeneration: options.proofKeyGeneration,
      credentialKeyVersion: options.credentialKeyVersion,
      workloadExpiresAt: options.authorityExpiresAt,
      requestExpiresAt: deadline,
    },
    loginRole: guestCommitLogin,
    executionRole: guestCommitExecutor,
    principal: options.servicePrincipalId,
    scope: checked.releaseScope,
    link: checked.link,
    recipient: checked.recipient,
    stageResult: checked.stage,
    artifacts: checked.artifacts,
    output,
  });
  await db.tag("begin;", "BEGIN");
  const released = await db.row<{ status: string; releaseId: string }>(`
    select opencharter_private.accept_signing_document_release(
      ${input}, ${values(preparation.preparationId)}, ${values(output)}::jsonb,
      current_setting('oc_fixture.release_verdict')::jsonb);
  `);
  await db.tag("commit;", "COMMIT");
  requireFixture(released.status === "released" && released.releaseId);
  return released.releaseId;
}
