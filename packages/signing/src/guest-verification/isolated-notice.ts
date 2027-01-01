// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { readDisclosedCommandBody } from "../guest-browser/disclosed-command.ts";
import { readGuestNotice } from "../guest-notice.ts";
import type { loadGuestProofs } from "../guest-proofs/worker.ts";
import {
  assertFixtureDenial,
  fixtureSession,
  fixtureSqlState,
  guestCommitLogin,
  requireFixture,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import { verifyRecipientJournalProgress } from "../recipient-journal-progress.ts";
import type { SigningEvent } from "../signing-events.ts";
import {
  checkIsolatedDocumentPreparation,
  recordIsolatedStandardPreview,
  type DocumentCommand,
} from "./isolated-document-preparation.ts";
import {
  assertDraftIneligible,
  recordDraftConsent,
  type DraftFixture,
} from "./isolated-draft-issuance.ts";
import type { CheckedDocumentArtifacts } from "./isolated-checked-document-artifacts.ts";
import type { command, Fixture } from "./isolated-exchange.ts";
import {
  acceptance,
  assertConsentDenied,
  consentArguments,
  recordIsolatedConsent,
} from "./isolated-notice-consent.ts";
import { readIsolatedNoticeReview } from "./isolated-notice-review.ts";
import { readStandardSignatureHistory } from "./isolated-standard-signature-history.ts";

type Verified = ReturnType<ReturnType<typeof loadGuestProofs>["verifiedFlow"]>;
type Held = NonNullable<ReturnType<Verified["notice"]["prepare"]>>;
type Locked = { checkedAt: number; state: unknown; durable: unknown };
type Prepared = Locked & {
  proofCheck: {
    operationId: string;
    checkedAt: string;
    backendPid: number;
    xid: string;
  };
  noticeScope: Scope & { journal: Checkpoint };
};
type Scope = Fixture["scope"] & {
  reviewRevisionNumber: number;
  commitment: string;
  mode: string;
  expiresAt: string;
  policies: {
    disclosure: number;
    accessLogging: number;
    consent: number | null;
    retention: number | null;
    retentionDays: number | null;
  };
  documents: readonly {
    documentId: string;
    documentVersionId: string;
    access: string;
  }[];
};
type Checkpoint = { count: number; head: string };
type Receipt = { operationId: string; verifiers: Held["verifiers"] };
export type PendingConsent = {
  assignmentId: string;
  evidenceId: string;
  sequence: number;
  occurredAt: string;
};
export type Disclosed = {
  locked: Locked;
  access: {
    scope: Fixture["scope"];
    checkedAt: string;
    expiresAt: string;
  };
  receipt: Receipt;
  review: Scope;
  journal: Checkpoint & { companyId: string; envelopeId: string };
  selection: unknown;
};

export type Options = {
  container: string;
  observer: FixtureSession;
  scope: Fixture["scope"];
  origin: string;
  proofKeyGeneration: number;
  credentialKeyVersion: number;
  servicePrincipalId: string;
  authorityExpiresAt: number;
  flowId: string;
  sessionId: string;
  verificationOperationId: string;
  request: unknown;
  verified: Verified;
  previousConsent?: PendingConsent;
  documentRelease?: boolean;
  splitCommitRoles?: boolean;
  draftTest?: DraftFixture["draftTest"];
  signatureDrawing?: DraftFixture["signatureDrawing"];
  directorJourney?: {
    artifacts: CheckedDocumentArtifacts;
    assertPending: () => Promise<void>;
  };
  signatureChecks?: {
    beforeSignature: () => Promise<void>;
    raceRollback: (rollback: () => Promise<void>) => Promise<void>;
    raceCommit: (commit: () => Promise<void>) => Promise<void>;
    keepRecovery: (recover: () => Promise<void>) => void;
  };
  configure?: DraftFixture["configure"];
  admitDraft?: DraftFixture["admitDraft"];
  admitDocument?: (
    selection: DocumentCommand,
    proof: string,
  ) => ReturnType<typeof command>;
  readJournal: (db: FixtureSession) => Promise<{
    anchor: Checkpoint & { companyId: string; envelopeId: string };
    entries: { event: SigningEvent; digest: string }[];
  }>;
};

type AdmitFixtureCommand = (
  path: string,
  proof: string,
  body: object,
) => ReturnType<typeof command>;

async function assertDisclosedDenied(
  db: FixtureSession,
  call: string,
  inTransaction = false,
) {
  if (db.splitCommitRoles) {
    await assertFixtureDenial(db, `select ${call};`, inTransaction);
    return;
  }
  await db.tag(
    `do $denial$
      declare detail text; hint text;
      begin
        perform ${call};
        raise exception 'Unexpected disclosed command success';
      exception when insufficient_privilege then
        get stacked diagnostics detail = pg_exception_detail, hint = pg_exception_hint;
        if (sqlerrm, detail, hint) is distinct from ('Signing disclosed guest command unavailable', '', '') then
          raise exception 'Unexpected disclosed command diagnostic';
        end if;
      end;
    $denial$;`,
    "DO",
  );
}

export async function recordIsolatedNotice(options: Options) {
  const checkedProfile = process.env.OC_CHECKED_DOCUMENT_FIXTURE;
  const checkedExchange =
    checkedProfile === "standard" || checkedProfile === "sealed";
  const {
    container,
    observer,
    scope,
    sessionId,
    verificationOperationId,
    verified,
    request,
    previousConsent,
  } = options;
  const { companyId, envelopeId, reviewRevisionId, assignmentId, purpose } =
    scope;
  const operationId = randomUUID();
  const responseExpiresAt = Date.now() + 10_000;
  const signal = new AbortController().signal;
  const sessionArgs = values(
    companyId,
    options.origin,
    options.proofKeyGeneration,
    options.flowId,
    options.credentialKeyVersion,
    options.servicePrincipalId,
    purpose,
  );
  const liveArgs = values(sessionId, options.authorityExpiresAt);
  const noticeArgs = `${sessionArgs}, ${liveArgs}, ${values(responseExpiresAt, operationId)}`;
  const disclosedCall = (command: object) =>
    `opencharter_private.lock_disclosed_signing_guest_command(
      ${sessionArgs}, ${liveArgs}, ${values(responseExpiresAt, command)}::jsonb)`;
  const firstPreview: DocumentCommand = { command: "preview", ordinal: 1 };
  const secondDownload: DocumentCommand = { command: "download", ordinal: 2 };
  const acceptConsent = acceptance;
  const priorConsents = previousConsent ? [previousConsent] : [];
  const snapshot = () =>
    observer.row<unknown>(`
    select signing_verify_fixture.session_snapshot(${values(companyId, verificationOperationId)});
  `);
  const before = await snapshot();
  requireFixture(before);
  const writer = fixtureSession(
    container,
    "guest_notice_writer",
    options.splitCommitRoles,
  );
  const reviewReader = options.splitCommitRoles ? observer : writer;
  let held: Held | undefined;
  try {
    if (options.splitCommitRoles) {
      requireFixture(
        await writer.row<boolean>(`
          select to_jsonb(session_user = '${guestCommitLogin}' and current_user = session_user);
        `),
      );
      await writer.denied(
        "select * from opencharter_private.signing_guest_sessions;",
        "42501",
      );
      await writer.denied(
        "update opencharter_private.signing_guest_sessions set revoked_at = null;",
        "42501",
      );
    }
    await assertDisclosedDenied(writer, disclosedCall(firstPreview));
    await writer.tag("begin;", "BEGIN");
    const prepared = await writer.row<Prepared>(`
      select opencharter_private.prepare_verified_signing_guest_notice(${noticeArgs});
    `);
    const { review, storedReview } = await readIsolatedNoticeReview(
      reviewReader,
      companyId,
      envelopeId,
      reviewRevisionId,
    );
    const { anchor, entries } = await options.readJournal(reviewReader);
    const { count, head } = anchor;
    const journal = { count, head };
    const effects = new Set(["viewed", "downloaded", "signed"]);
    requireFixture(
      entries.length > 1 &&
        (options.draftTest === "signature" ||
          entries.every(({ event }) => !effects.has(event.type))),
    );
    const history =
      options.draftTest === "signature"
        ? await readStandardSignatureHistory(observer, scope, entries.length)
        : { journalCount: entries.length, signatures: [] };
    const progress = verifyRecipientJournalProgress(
      review,
      storedReview,
      anchor,
      entries,
      history,
    );
    const stage = purpose === "sign" ? "individual-signing" : "viewer-only";
    requireFixture(
      progress.success &&
        same(progress.checkpoint, anchor) &&
        same(progress.pendingConsents, priorConsents) &&
        progress.stage.stage === stage &&
        (progress.stage.stage !== "individual-signing" ||
          progress.stage.eligibleAssignmentIds.includes(assignmentId)),
    );
    requireFixture(
      !verifyRecipientJournalProgress(
        review,
        storedReview,
        { ...anchor, head: "0".repeat(64) },
        entries,
        history,
      ).success,
    );

    const access = {
      scope,
      expiresAt: review.terms.expiresAt,
      checkedAt: prepared.proofCheck.checkedAt,
    };
    const checked = readGuestNotice(review, storedReview, history, access);
    requireFixture(
      checked && progress.review.reviewCommitment === checked.commitment,
    );
    const reviewed = {
      ...checked.scope,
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
    const { mode } = checked.notice;
    const sealed = mode === "sealed";
    const limited =
      !sealed && assignmentId === review.assignment.assignments[0].assignmentId;
    const expectedSlots = options.signatureDrawing
      ? [1, 2]
      : limited
        ? [1, 3]
        : [1, 2, 3];
    requireFixture(
      same(prepared.noticeScope, { ...reviewed, journal }) &&
        prepared.proofCheck.operationId === operationId &&
        same(
          reviewed.documents.map(({ access }) => access),
          expectedSlots.map((slot) =>
            !sealed && slot === 1 ? "preview-only" : "preview-and-download",
          ),
        ),
    );
    const current = {
      locked: {
        checkedAt: prepared.checkedAt,
        state: prepared.state,
        durable: prepared.durable,
      },
      review,
      storedReview,
      history,
      access,
    };
    held = verified.notice.prepare(
      request,
      current,
      operationId,
      Date.now(),
      responseExpiresAt,
      signal,
    );
    requireFixture(held);
    const verdict = {
      ...prepared.proofCheck,
      verified: true,
      review: reviewed,
      progress: {
        scope: reviewed,
        journal,
        eligible: true,
        stage: progress.stage.stage,
      },
      verifiers: held.verifiers,
    };
    requireFixture(
      same(
        await writer.row(`
          select opencharter_private.finish_verified_signing_guest_notice(
            ${noticeArgs}, ${values(verdict)}::jsonb);
        `),
        { status: "recorded" },
      ),
    );

    const audit = () =>
      observer.row<Receipt | null>(`
      select coalesce((select jsonb_build_object('operationId', a.operation_id, 'verifiers', a.verifiers)
        from opencharter_private.signing_guest_notice_audits as a
        where (a.company_id, a.operation_id, a.flow_id, a.session_id, a.envelope_id, a.review_revision_id,
            a.review_revision_number, a.assignment_id, a.purpose, a.mode, a.backend_pid, a.transaction_id,
            a.journal_count, a.journal_head, a.review_commitment) =
          (${values(
            companyId,
            operationId,
            options.flowId,
            sessionId,
            envelopeId,
            reviewRevisionId,
            reviewed.reviewRevisionNumber,
            assignmentId,
            purpose,
            reviewed.mode,
            prepared.proofCheck.backendPid,
          )}, ${values(prepared.proofCheck.xid)}::xid8,
            ${count}, decode('${head}', 'hex'), decode('${checked.commitment}', 'hex'))), 'null'::jsonb);
    `);
    requireFixture((await audit()) === null && same(await snapshot(), before));
    await assertDisclosedDenied(writer, disclosedCall(firstPreview), true);
    await writer.tag("commit;", "COMMIT");
    const receipt = await audit();
    await options.directorJourney?.assertPending();
    requireFixture(
      receipt &&
        same(receipt.verifiers, held.verifiers) &&
        same(await snapshot(), before),
    );

    await writer.tag("begin;", "BEGIN");
    const selectCommand = (command: object) =>
      writer.row<Disclosed>(`select ${disclosedCall(command)};`);
    const fresh = await selectCommand(firstPreview);
    const assertDocument = (
      projection: Disclosed,
      target: { command: string; ordinal: number },
      slot: number,
    ) => {
      const grant = reviewed.documents[target.ordinal - 1];
      const artifact = review.artifacts.find(
        (row) =>
          row.documentVersionId === grant.documentVersionId &&
          row.artifactPurpose === "normalized-pdf",
      );
      requireFixture(
        artifact &&
          artifact.documentSlot === slot &&
          same(projection.receipt, receipt) &&
          same(projection.review, reviewed) &&
          same(projection.journal, anchor) &&
          same(projection.access.scope, scope) &&
          projection.access.expiresAt === checked.notice.expiresAt &&
          /\.\d{6}Z$/.test(projection.access.checkedAt) &&
          same(projection.selection, {
            ...target,
            document: { ...grant, slot },
            rendition: {
              artifactPurpose: "normalized-pdf",
              resourceId: artifact.resourceId,
              ciphertextVersionId: artifact.ciphertextVersionId,
              frameSha256: artifact.frameSha256.toString("hex"),
              keyVersion: artifact.keyVersion,
            },
          }),
      );
    };
    assertDocument(fresh, firstPreview, 1);
    const downloaded = await selectCommand(secondDownload);
    assertDocument(downloaded, secondDownload, expectedSlots[1]);
    await assertDisclosedDenied(
      writer,
      disclosedCall({ ...firstPreview, ordinal: expectedSlots.length + 1 }),
      true,
    );
    if (!sealed) {
      await assertDisclosedDenied(
        writer,
        disclosedCall({ ...secondDownload, ordinal: 1 }),
        true,
      );
    }
    let consentSelection: Disclosed | undefined;
    if (purpose === "sign") {
      consentSelection = await selectCommand(acceptConsent);
      requireFixture(
        same(consentSelection.receipt, receipt) &&
          same(consentSelection.journal, anchor) &&
          same(consentSelection.selection, {
            ...acceptConsent,
            documents: reviewed.documents,
          }),
      );
    } else {
      await assertDisclosedDenied(writer, disclosedCall(acceptConsent), true);
    }
    const currentFrom = (projection: Disclosed) => ({
      ...current,
      locked: projection.locked,
      access: projection.access,
    });
    const freshCurrent = currentFrom(fresh);
    const presented = held.takeTransient(receipt, freshCurrent, Date.now());
    requireFixture(
      presented &&
        same(presented.notice, checked.notice) &&
        !held.takeTransient(receipt, freshCurrent, Date.now()),
    );
    requireFixture(request && typeof request === "object");
    const preview = presented.proofs.documents[0].preview;
    const download = presented.proofs.documents[1].download;
    const consent = presented.proofs.consent;
    requireFixture(
      Boolean(presented.proofs.documents[0].download) === sealed && download,
    );
    const verifies = (
      proof: string,
      target: object,
      stored = fresh.receipt,
      live = freshCurrent,
    ) =>
      verified.notice.verify(
        stored,
        live,
        { ...request, proof },
        target,
        Date.now(),
        signal,
      );
    requireFixture(
      verifies(preview, { command: "preview", ordinal: 1 }) &&
        verifies(
          download,
          secondDownload,
          downloaded.receipt,
          currentFrom(downloaded),
        ) &&
        !verifies(preview, { command: "download", ordinal: 1 }) &&
        !verifies(download, { command: "download", ordinal: 1 }) &&
        !verifies(preview, { command: "preview", ordinal: 2 }) &&
        !verifies(
          preview,
          { command: "preview", ordinal: 1 },
          { ...receipt, operationId: randomUUID() },
        ) &&
        (purpose === "sign"
          ? consent &&
            consentSelection &&
            verifies(
              consent,
              { command: "consent" },
              consentSelection.receipt,
              currentFrom(consentSelection),
            )
          : consent === null && !verifies(preview, { command: "consent" })),
    );
    await writer.tag("commit;", "COMMIT");
    requireFixture(same(await snapshot(), before));
    try {
      await writer.row(`
        select opencharter_private.prepare_verified_signing_guest_notice(${noticeArgs});
      `);
      requireFixture(false);
    } catch (error) {
      requireFixture(fixtureSqlState(error) === "42501");
    }

    // Use the admitted T230 body and the separate consent proof from the
    // original committed T224 notice. No browser or secret material enters SQL.
    const admitted = readDisclosedCommandBody(
      "consent",
      JSON.stringify({ flowId: options.flowId, version: 1, accepted: true }),
    );
    requireFixture(
      admitted?.command === "consent" && admitted.flowId === options.flowId,
    );
    // The disposable caller delegates its draft admission to the same T230
    // browser command reader. The checked profile uses its document paths.
    const admitDraft = options.admitDraft as AdmitFixtureCommand | undefined;
    const admitDocument =
      checkedExchange && admitDraft
        ? (selection: DocumentCommand, proof: string) =>
            admitDraft(selection.command, proof, {
              flowId: options.flowId,
              ordinal: selection.ordinal,
            })
        : options.admitDocument;
    async function prepareDocument(
      selection: DocumentCommand,
      proof: string,
      otherProof: string,
    ) {
      if (!admitDocument) return;
      requireFixture(receipt);
      const fixture = {
        ...options,
        sessionArgs: `${sessionArgs}, ${values(sessionId)}`,
        admit: admitDocument,
        mode,
        selection,
        proof,
        otherProof,
        receipt,
      };
      if (checkedExchange) {
        if (purpose === "view" && checkedProfile === "sealed") return;
        const { checkIsolatedDocumentWorker } =
          await import("./isolated-checked-document-exchange.ts");
        await checkIsolatedDocumentWorker(fixture);
      } else {
        await checkIsolatedDocumentPreparation(fixture);
      }
    }
    const consentArgs = values(
      companyId,
      options.origin,
      options.proofKeyGeneration,
      options.flowId,
      options.credentialKeyVersion,
      options.servicePrincipalId,
      sessionId,
      options.authorityExpiresAt,
    );
    if (purpose === "view") {
      const args = consentArguments(
        consentArgs,
        Date.now() + 5_000,
        randomUUID(),
        acceptance,
      );
      await assertConsentDenied(
        writer,
        `opencharter_private.prepare_signing_electronic_consent(${args})`,
      );
      requireFixture(same(await snapshot(), before));
      if (options.draftTest === "denied") {
        await assertDraftIneligible(options, writer);
      }
      await prepareDocument(
        { command: "download", ordinal: 2 },
        download,
        preview,
      );
      return;
    }

    const signer = review.assignment.assignments.find(
      (row) => row.assignmentId === assignmentId,
    );
    requireFixture(consent && signer);
    const checkedSigner = {
      assignmentId,
      signerPrincipalId: signer.principalId,
      contactVersionId: signer.contactVersionId,
      verificationOperationId,
    };
    if (options.draftTest && options.draftTest !== "denied") {
      const { draftTest, configure, admitDraft } = options;
      requireFixture(!sealed && configure && admitDraft);
      if (draftTest === "signature") {
        await assertDraftIneligible(options, writer);
      }
      async function loadPreviews(db?: FixtureSession) {
        requireFixture(admitDocument && receipt && presented && download);
        const releases: string[] = [];
        for (const [index, item] of presented.proofs.documents.entries()) {
          const input = {
            ...options,
            sessionArgs: `${sessionArgs}, ${values(sessionId)}`,
            admit: admitDocument,
            mode: "standard" as const,
            selection: { command: "preview" as const, ordinal: index + 1 },
            proof: item.preview,
            otherProof: download,
            receipt,
          };
          const drawing = options.signatureDrawing;
          if (
            options.directorJourney ||
            (index === 0 &&
              drawing?.input.reviewInput.link.kind === "governance-consent")
          ) {
            const { checkedDocumentArtifactsFromDrawing } =
              await import("./isolated-checked-document-artifacts.ts");
            const { checkIsolatedDocumentWorker } =
              await import("./isolated-checked-document-exchange.ts");
            requireFixture(drawing);
            const artifacts =
              options.directorJourney?.artifacts ??
              (await checkedDocumentArtifactsFromDrawing(drawing));
            const release = await checkIsolatedDocumentWorker(
              { ...input, artifacts },
              "single transfer",
            );
            requireFixture(release);
            releases.push(release.releaseId);
            process.stdout.write(
              "Checked a document transfer from the committed director review.\n",
            );
            await options.directorJourney?.assertPending();
          } else {
            requireFixture(db);
            releases.push(await recordIsolatedStandardPreview(input, db));
          }
        }
        return releases;
      }
      const checkedPreviews = options.directorJourney
        ? await loadPreviews()
        : undefined;
      const reply = await recordDraftConsent(
        {
          ...options,
          draftTest,
          configure,
          admitDraft,
          loadPreviews: (db) =>
            checkedPreviews
              ? Promise.resolve(checkedPreviews)
              : loadPreviews(db),
        },
        consent,
      );
      await options.directorJourney?.assertPending();
      return {
        assignmentId,
        evidenceId: reply.evidenceId,
        sequence: reply.journal.count,
        occurredAt: reply.occurredAt,
      };
    }
    const reply = await recordIsolatedConsent({
      container,
      observer,
      writer,
      args: consentArgs,
      companyId,
      stress:
        !checkedExchange &&
        !sealed &&
        signer.routing === "parallel" &&
        !previousConsent,
      splitCommitRoles: options.splitCommitRoles,
      async snapshot() {
        return {
          session: await snapshot(),
          journal: (await options.readJournal(observer)).anchor,
        };
      },
      async authorize(prepared) {
        const liveJournal = await options.readJournal(reviewReader);
        const liveProgress = verifyRecipientJournalProgress(
          review,
          storedReview,
          liveJournal.anchor,
          liveJournal.entries,
          history,
        );
        requireFixture(
          liveProgress.success &&
            liveProgress.stage.stage === "individual-signing" &&
            liveProgress.stage.eligibleAssignmentIds.includes(assignmentId) &&
            !liveProgress.pendingConsents.some(
              (pending) => pending.assignmentId === assignmentId,
            ) &&
            same(liveProgress.checkpoint, prepared.journal) &&
            same(prepared.journal, anchor) &&
            same(prepared.review, reviewed) &&
            same(prepared.receipt, receipt) &&
            same(prepared.signer, checkedSigner) &&
            same(prepared.selection, {
              command: admitted.command,
              version: admitted.version,
              accepted: admitted.accepted,
              documents: reviewed.documents,
            }) &&
            verifies(
              consent,
              { command: admitted.command },
              prepared.receipt,
              currentFrom(prepared),
            ),
        );
        return {
          ...prepared.proofCheck,
          verified: true,
          review: reviewed,
          journal: liveProgress.checkpoint,
          signer: checkedSigner,
          disclosureOperationId: receipt.operationId,
          stageResult: liveProgress.stage.stage,
          eligible: true,
          selection: prepared.selection,
        };
      },
      async verify(reply) {
        const after = await options.readJournal(observer);
        const committedProgress = verifyRecipientJournalProgress(
          review,
          storedReview,
          after.anchor,
          after.entries,
          { ...history, journalCount: after.anchor.count },
        );
        requireFixture(
          committedProgress.success &&
            same(committedProgress.stage, progress.stage) &&
            committedProgress.signatures.length === 0 &&
            same(committedProgress.pendingConsents, [
              ...priorConsents,
              {
                assignmentId,
                evidenceId: reply.evidenceId,
                sequence: reply.journal.count,
                occurredAt: reply.occurredAt,
              },
            ]) &&
            same(reply.journal, after.anchor) &&
            same(after.entries.slice(0, -1), entries) &&
            same(await audit(), receipt),
        );
        if (signer.routing === "serial") {
          const laterSigner = review.assignment.assignments.find(
            ({ serialSlot }) => serialSlot === 2,
          );
          requireFixture(
            signer.serialSlot === 1 &&
              laterSigner &&
              committedProgress.stage.stage === "individual-signing" &&
              same(committedProgress.stage.eligibleAssignmentIds, [
                assignmentId,
              ]) &&
              !readGuestNotice(
                review,
                storedReview,
                { ...history, journalCount: after.anchor.count },
                {
                  ...access,
                  scope: { ...scope, assignmentId: laterSigner.assignmentId },
                },
              ),
          );
        }
        const receiptMatches = await observer.row<boolean>(`
          select to_jsonb(exists (
            select 1 from opencharter_private.signing_electronic_consents as c
            where (c.company_id, c.envelope_id, c.review_revision_id, c.review_revision_number, c.assignment_id,
              c.signer_principal_id, c.contact_version_id, c.verification_operation_id, c.disclosure_operation_id,
              c.flow_id, c.session_id, c.receipt_id, c.operation_id, c.evidence_id, c.mode) =
              (${values(
                companyId,
                envelopeId,
                reviewRevisionId,
                reviewed.reviewRevisionNumber,
                assignmentId,
                signer.principalId,
                signer.contactVersionId,
                verificationOperationId,
                receipt.operationId,
                options.flowId,
                sessionId,
                reply.receiptId,
                reply.operationId,
                reply.evidenceId,
                reviewed.mode,
              )})
              and c.purpose = 'signing' and c.accepted and c.consent_version = 1
              and c.assigned_documents = ${values(reviewed.documents)}::jsonb
              and c.review_commitment = decode(${values(checked.commitment)}, 'hex')
              and c.occurred_at = ${values(reply.occurredAt)}::timestamptz
              and (c.previous_sequence, c.previous_digest, c.event_sequence, c.event_digest) =
                (${anchor.count}, decode(${values(anchor.head)}, 'hex'),
                  ${reply.journal.count}, decode(${values(reply.journal.head)}, 'hex'))
          ));
        `);
        requireFixture(receiptMatches);
      },
    });
    if (options.draftTest === "denied") {
      await assertDraftIneligible(options, writer);
    }
    if (sealed) {
      await prepareDocument(secondDownload, download, preview);
    } else {
      await prepareDocument(firstPreview, preview, download);
    }
    return {
      assignmentId,
      evidenceId: reply.evidenceId,
      sequence: reply.journal.count,
      occurredAt: reply.occurredAt,
    };
  } catch (error) {
    const location =
      error instanceof Error
        ? error.stack
            ?.match(/isolated-notice(?:-review|-consent)?\.ts:\d+:\d+/g)
            ?.slice(0, 3)
        : undefined;
    if (location) process.stderr.write(location.join(" ") + "\n");
    const sqlState = fixtureSqlState(error);
    if (sqlState) {
      process.stderr.write("Guest notice SQLSTATE " + sqlState + "\n");
    }
    throw new Error("The isolated committed notice fixture failed.", {
      cause: error,
    });
  } finally {
    held?.discard();
    await writer.close();
  }
}
