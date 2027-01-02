// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { isDeepStrictEqual as same } from "node:util";
import { runStandardSealPhase } from "../activation/standard-seal-gate.ts";
import type { CommittedDirectorJourney } from "../guest-verification/isolated-director-journey.ts";
import { readIsolatedJournal } from "../guest-verification/isolated-standard-signature-history.ts";
import { verifyRecipientJournalProgress } from "../recipient-journal-progress.ts";
import {
  fixtureSession,
  fixtureSqlState,
  requireFixture,
  values,
  type FixtureSession,
} from "./isolated-session.ts";
import {
  readCompletionCertificateFixture,
  type CompletionOutput,
  type PreparedCompletion,
} from "./isolated-standard-completion-certificate.ts";
import type { CheckedCompletionAssembly } from "./isolated-standard-completion-assembly.ts";
import type { StandardFreezeReply } from "./isolated-standard-freeze.ts";
import type {
  CommittedStandardAssembly,
  StandardIssuanceAuthority,
} from "./isolated-standard-issuance.ts";

const login = "oc_standard_freeze_login";
const role = "oc_standard_freeze_executor";
const commands = {
  prepare:
    "select signing_standard_freeze_fixture.prepare_completion(decode($1, 'hex'))",
  finish:
    "select signing_standard_freeze_fixture.finish_completion(decode($1, 'hex'))",
} as const;
const digest = () => randomBytes(32).toString("hex");

async function requireBlocked(db: FixtureSession, pid: number) {
  for (let poll = 0; poll < 40; poll++) {
    if (
      await db.row<boolean>(
        `select to_jsonb(cardinality(pg_blocking_pids(${pid})) > 0);`,
      )
    )
      return;
    await pause(20);
  }
  requireFixture(false);
}

export async function checkStandardCompletion(
  container: string,
  journey: CommittedDirectorJourney,
  freeze: StandardFreezeReply["freeze"],
  authority: StandardIssuanceAuthority,
  assembly: CommittedStandardAssembly,
  { verified, checkedManifest, supervisor }: CheckedCompletionAssembly,
  contactWins: boolean,
) {
  const reader = fixtureSession(container, "standard_completion_reader");
  const contender = fixtureSession(
    container,
    "standard_completion_contender",
    false,
    false,
    login,
  );
  const writer = fixtureSession(
    container,
    "standard_completion_writer",
    false,
    false,
    login,
    32768,
  );
  const editor = fixtureSession(container, "standard_completion_editor");
  const verifier = fixtureSession(
    container,
    "standard_completion_verifier",
    false,
    false,
    "oc_standard_completion_verifier",
    32768,
  );
  const scope = journey.scopes[0];
  const { companyId, envelopeId, reviewRevisionId } = scope;
  const {
    decisionId,
    attemptId,
    deploymentId,
    sessionId,
    manifestSha256,
    certificate,
    authProfile,
    expiresAtMs,
  } = authority;
  const associated = values(companyId, decisionId);
  const lockCompany = `select id from public.companies where id = ${values(companyId)} for update;`;
  const certificateResourceId = randomUUID();
  const certificateVersionId = randomUUID();
  let step = "read committed inputs";

  try {
    const { reviewInput: review, storedReview, history } = journey.drawingInput;
    const link = review.link.kind === "governance-consent" ? review.link : null;
    const parent = link
      ? ([
          link.approval.approvalId,
          link.approval.subjectId,
          link.approval.approvalRevisionNumber,
          link.approval.approvalRevisionId,
          Buffer.from(link.approval.contentCommitment).toString("hex"),
        ] as const)
      : null;
    const journal = await readIsolatedJournal(reader, scope);
    const checked = verifyRecipientJournalProgress(
      review,
      storedReview,
      journal.anchor,
      journal.entries,
      {
        ...history,
        journalCount: journal.anchor.count,
      },
    );
    requireFixture(
      checked.success && same(checked.signatures, journey.progress.signatures),
    );
    const keyVersion = review.envelope.keyVersion;
    requireFixture(typeof keyVersion === "number");
    requireFixture(
      verified.attemptId === attemptId &&
        verified.manifestSha256 === manifestSha256 &&
        verified.assemblyAuditId === assembly.assemblyAuditId &&
        same(verified.journal, {
          count: freeze.journalCount,
          head: freeze.journalHead,
        }),
    );
    const outputs = verified.slots.map(
      ({ artifact, evidence, measured }): CompletionOutput => [
        artifact.documentSlot,
        evidence.issuanceReceiptId,
        artifact.resourceId,
        artifact.ciphertextVersionId,
        artifact.frameSha256,
        measured.coveredSha256,
        measured.tokenSha256,
        measured.fileSha256,
        artifact.keyVersion,
      ],
    );
    const certificateFixture = await readCompletionCertificateFixture(
      reader,
      journey,
      { verified, checkedManifest, supervisor },
      journal,
      keyVersion,
      certificateResourceId,
      freeze.service.serviceId,
    );

    try {
      const request = () => {
        const now = Date.now();
        return {
          companyId,
          decisionId,
          attemptId,
          manifestSha256,
          certificateGeneration: Number(certificate[0]),
          supervisorEpoch: certificate[9],
          assemblyAuditId: assembly.assemblyAuditId,
          operationId: assembly.operationId,
          ownerId: assembly.ownerId,
          operationAdmissionId: assembly.operationAdmissionId,
          operationExpiresAtMs: assembly.operationExpiresAtMs,
          authProfile,
          tokenExpiresAtMs: expiresAtMs,
          tokenNotBeforeMs: null,
          workloadDeadlineMs: expiresAtMs,
          commitDeadlineMs: now + 4500,
          admission: {
            id: randomUUID(),
            permitId: randomUUID(),
            issuedAtMs: Math.max(freeze.issuedAtMs, now - 2),
            permitAtMs: Math.max(freeze.issuedAtMs, now - 1),
            expiresAtMs: assembly.operationExpiresAtMs,
            permitExpiresAtMs: Math.min(
              now + 4300,
              assembly.operationExpiresAtMs,
            ),
          },
          journal: [journal.anchor.count, journal.anchor.head],
          approval: parent,
          certificateResourceId,
          certificateVersionId,
          outputs: outputs.map((entry): CompletionOutput => [...entry]),
        };
      };
      type Request = ReturnType<typeof request>;
      type Phase = keyof typeof commands;

      async function writeProof(
        db: FixtureSession,
        phase: Phase,
        frame: object,
        admission: Request["admission"],
      ) {
        const { pid, xid } = await db.row<{ pid: number; xid: string }>(
          "select jsonb_build_object('pid', pg_backend_pid(), 'xid', pg_current_xact_id()::text);",
        );
        await verifier.tag(
          `
          insert into opencharter_private.signing_standard_completion_proofs
            (company_id, decision_id, phase, backend_pid, transaction_id, login_role,
              execution_role, statement_digest, request_digest, admission_id, permit_id)
          values (${associated}, ${values(phase)}, ${pid}, ${values(xid)}::xid8,
            ${values(login, role)}, sha256(convert_to(${values(commands[phase])}, 'UTF8')),
            sha256(convert_to(${values(JSON.stringify(frame))}, 'UTF8')), ${values(admission.id, admission.permitId)});
        `,
          "INSERT 0 1",
        );
        return { pid, xid };
      }

      async function attestPrepare(db: FixtureSession, frame: Request) {
        if (
          !same(frame.outputs, outputs) ||
          frame.assemblyAuditId !== verified.assemblyAuditId ||
          frame.operationId !== verified.operation.operationId ||
          frame.operationAdmissionId !==
            verified.operation.operationAdmissionId ||
          frame.ownerId !== verified.operation.ownerId ||
          frame.manifestSha256 !== verified.manifestSha256 ||
          Date.now() >= frame.admission.permitExpiresAtMs
        ) {
          return null;
        }
        return writeProof(db, "prepare", frame, frame.admission);
      }

      const bind = (db: FixtureSession, phase: Phase, frame: object) =>
        db.bound(commands[phase], [
          Buffer.from(JSON.stringify(frame)).toString("hex"),
        ]);

      function requireRaceDenial(result: { state: string; body: string }) {
        if (result.state !== "42501" && result.state !== "40001") {
          throw new Error("Unexpected completion race outcome.", {
            cause: result.state,
          });
        }
        requireFixture(result.body === "");
      }

      const tickets = new WeakMap<
        Request,
        {
          transaction: { pid: number; xid: string };
          transactionId: string;
          admission: ReturnType<typeof supervisor.admit>;
        }
      >();
      async function prepare(db: FixtureSession, frame: Request) {
        const transactionId = randomUUID();
        const {
          id,
          permitId,
          issuedAtMs,
          permitAtMs,
          expiresAtMs,
          permitExpiresAtMs,
        } = frame.admission;
        const admission = supervisor.admit(
          { id, issuedAtMs, expiresAtMs },
          {
            id: permitId,
            issuedAtMs: permitAtMs,
            expiresAtMs: permitExpiresAtMs,
            transactionId,
          },
        );
        const transaction = await attestPrepare(db, frame);
        requireFixture(transaction);
        tickets.set(frame, { transaction, transactionId, admission });
        const reply = await bind(db, "prepare", frame);
        requireFixture(reply.state === "00000");
        return JSON.parse(reply.body) as PreparedCompletion;
      }

      async function dispatchCommit(
        frame: Request,
        prepared: PreparedCompletion,
        outcome: "confirmed" | "lost" | "disconnected" | "closed",
      ) {
        const ticket = tickets.get(frame);
        requireFixture(ticket);
        const { admission, transactionId, transaction } = ticket;
        requireFixture(
          same(
            transaction,
            await writer.row(
              "select jsonb_build_object('pid', pg_backend_pid(), 'xid', pg_current_xact_id()::text);",
            ),
          ),
        );
        if (outcome === "closed") await admission.close();
        let dispatched = false;
        const settled = await runStandardSealPhase(
          checkedManifest,
          {
            scope: supervisor.scope,
            purpose: "standard-document-seal",
            attemptId,
            manifestSha256,
            operationId: assembly.operationId,
            supervisorEpoch: certificate[9],
            phase: "commit-publication",
            slot: null,
            transactionId,
          },
          admission.admission,
          admission.permit,
          supervisor.seal,
          async () => {
            requireFixture(Date.now() < prepared.commitDeadlineMs);
            dispatched = true;
            if (outcome === "disconnected") {
              // A disconnected transport rolls back its open transaction.
              await writer.tag("rollback;", "ROLLBACK");
            } else {
              await writer.tag("commit;", "COMMIT");
            }
            if (outcome === "lost" || outcome === "disconnected") {
              throw new Error("Synthetic lost commit outcome.");
            }
          },
        );
        requireFixture(dispatched === (outcome !== "closed"));
        requireFixture(settled === (outcome === "confirmed" ? true : null));
        if (outcome === "closed") await writer.tag("rollback;", "ROLLBACK");
      }

      async function denied(
        frame: Request,
        change?: string,
        expected = "42501",
        tag = "UPDATE 1",
      ) {
        const db = change ? editor : contender;
        await db.tag("begin;", "BEGIN");
        if (change) {
          await db.tag(change, tag);
          await db.tag(`set local session authorization ${login};`, "SET");
        }
        // Deliberately supply the trusted proof to test the SQL backstop.
        await writeProof(db, "prepare", frame, frame.admission);
        const result = await bind(db, "prepare", frame);
        requireFixture(result.state === expected && result.body === "");
        await db.tag("rollback;", "ROLLBACK");
      }

      async function finish(
        frame: Request,
        reply: PreparedCompletion,
        crossHead = false,
      ) {
        const wrapper = certificateFixture.seal(reply);
        requireFixture(certificateFixture.open(reply, wrapper).success);
        const finishFrame = {
          companyId,
          completionId: reply.completionId,
          count: reply.count,
          head: crossHead ? digest() : reply.head,
          certificateResourceId,
          certificateVersionId,
          certificate: wrapper,
        };
        const transaction = await writeProof(
          writer,
          "finish",
          finishFrame,
          frame.admission,
        );
        requireFixture(same(transaction, tickets.get(frame)?.transaction));
        const result = await bind(writer, "finish", finishFrame);
        if (crossHead) {
          requireFixture(result.state === "42501" && result.body === "");
        } else {
          requireFixture(result.state === "00000");
          requireFixture(
            same(JSON.parse(result.body), {
              completionId: reply.completionId,
              count: reply.count,
              head: reply.head,
            }),
          );
        }
      }

      const currentHead = async () =>
        (await readIsolatedJournal(reader, scope)).anchor;
      async function unpublished() {
        requireFixture(same(await currentHead(), journal.anchor));
        await journey.assertPending();
      }

      async function readDurable(prepared: PreparedCompletion) {
        return reader.row<{
          id: string;
          wrapper: unknown;
          valid: boolean;
        } | null>(`
          select coalesce((select jsonb_build_object('id', s.completion_id,
            'wrapper', c.wrapper, 'valid',
            s.outputs = ${values(outputs)}::jsonb and
            (s.event_sequence, encode(s.event_digest, 'hex'), s.certificate_resource_id,
              s.certificate_version_id, e.state) =
              (${prepared.count}, ${values(prepared.head, certificateResourceId, certificateVersionId, "completed")})
            and (select count(*) from opencharter_private.signing_events as j
              where (j.company_id, j.envelope_id, j.event_type) = (s.company_id, s.envelope_id, 'completed')) = 1
            and c.signed_revision_id is not distinct from
              (case when s.approval_id is not null then s.completion_id end)
            and jsonb_build_array(s.approval_id, s.subject_id, s.approval_revision_number, s.approval_revision_id)
              = ${values(parent?.slice(0, 4) ?? [null, null, null, null])}::jsonb
          )
          from opencharter_private.signing_standard_completion_sets s
          join opencharter_private.signing_standard_completion_certificates c using (company_id, completion_id)
          join opencharter_private.signing_envelopes e on (e.company_id, e.id) = (s.company_id, s.envelope_id)
          where (s.company_id, s.decision_id, s.envelope_id, s.review_revision_id,
            s.assembly_audit_id, s.completion_id) =
            (${associated}, ${values(envelopeId, reviewRevisionId, assembly.assemblyAuditId, prepared.completionId)})),
          'null'::jsonb);
        `);
      }

      async function confirmHandoff(prepared: PreparedCompletion) {
        const durable = await readDurable(prepared);
        requireFixture(durable?.valid && durable.id === prepared.completionId);
        const settled = await runStandardSealPhase(
          checkedManifest,
          {
            scope: supervisor.scope,
            purpose: "standard-document-seal",
            attemptId,
            manifestSha256,
            operationId: assembly.operationId,
            supervisorEpoch: certificate[9],
            phase: "handoff-publication",
            slot: null,
            transactionId: null,
          },
          supervisor.newAdmission(assembly.operationExpiresAtMs),
          null,
          supervisor.seal,
          () =>
            requireFixture(
              certificateFixture.open(prepared, durable.wrapper).success,
            ),
        );
        requireFixture(settled);
        return durable;
      }

      if (!link) {
        step = "publish the unlinked ordered set";
        await journey.assertPending();
        await writer.tag("begin;", "BEGIN");
        const frame = request();
        const prepared = await prepare(writer, frame);
        await finish(frame, prepared);
        await unpublished();
        await dispatchCommit(frame, prepared, "confirmed");
        await confirmHandoff(prepared);
        await journey.assertPending();
        process.stdout.write(
          "Committed and authenticated the ordered unlinked set and certificate without a Governance revision.\n",
        );
        return;
      }

      const { approval, requirements } = link;
      const {
        approvalId,
        subjectId,
        approvalRevisionNumber,
        approvalRevisionId,
        author,
      } = approval;
      requireFixture(parent);
      const approvalKey = values(companyId, approvalId);
      const readApprovalHistory = () =>
        reader.row<unknown[]>(`
          select jsonb_agg(to_jsonb(r) order by revision_number)
          from opencharter_private.governance_consent_approval_revisions as r
          where (company_id, approval_id) = (${approvalKey});
        `);
      const originalApprovalHistory = await readApprovalHistory();
      const replacement = await journey.firstContactReplacementStatement();

      if (contactWins) {
        step = "contact revision commits first";
        await editor.tag("begin;", "BEGIN");
        await editor.tag(lockCompany, companyId);
        await editor.tag(replacement, "INSERT 0 1");
        await contender.tag("begin;", "BEGIN");
        const frame = request();
        const proof = await attestPrepare(contender, frame);
        requireFixture(proof);
        const { pid } = proof;
        const pending = bind(contender, "prepare", frame);
        try {
          await requireBlocked(reader, pid);
        } finally {
          await editor.tag("commit;", "COMMIT");
        }
        requireRaceDenial(await pending);
        await contender.tag("rollback;", "ROLLBACK");
        await denied(request());
        await unpublished();
        return;
      }

      step = "reject substituted T261 outputs before attestation";
      const proofCount = () =>
        reader.row<number>(`
        select to_jsonb(count(*))
        from opencharter_private.signing_standard_completion_proofs
        where (company_id, decision_id) = (${associated});
      `);
      const beforeSubstitution = await proofCount();
      await contender.tag("begin;", "BEGIN");
      for (const index of [3, 4, 7] as const) {
        const frame = request();
        const substituted = [...frame.outputs[0]] as [...CompletionOutput];
        substituted[index] = index === 3 ? randomUUID() : digest();
        frame.outputs[0] = substituted;
        requireFixture((await attestPrepare(contender, frame)) === null);
      }
      await contender.tag("rollback;", "ROLLBACK");
      requireFixture((await proofCount()) === beforeSubstitution);
      await unpublished();

      step = "crossed, stale, partial and expired inputs";
      await denied({ ...request(), outputs: outputs.slice(0, 1) });
      await denied({ ...request(), outputs: [...outputs].reverse() });
      const [slot, , ...version] = outputs[0];
      const crossed: CompletionOutput = [slot, outputs[1][1], ...version];
      await denied({ ...request(), outputs: [crossed, outputs[1]] });
      await denied({
        ...request(),
        approval: [
          randomUUID(),
          subjectId,
          approvalRevisionNumber,
          approvalRevisionId,
          parent[4],
        ],
      });
      await denied({
        ...request(),
        certificateGeneration: Number(certificate[0]) + 1,
      });
      await denied({ ...request(), assemblyAuditId: randomUUID() });
      await denied({ ...request(), commitDeadlineMs: Date.now() - 1 });
      await denied(
        request(),
        `update auth.sessions set not_after = clock_timestamp() - interval '1 second'
        where id = ${values(sessionId)};`,
      );
      await denied(
        request(),
        `update opencharter_private.signing_standard_seal_scopes
        set certificate_facts = jsonb_set(certificate_facts, '{0}', '"3"'::jsonb)
        where (company_id, deployment_id) = (${values(companyId, deploymentId)});`,
      );
      await denied(
        request(),
        `update public.roles_held set ends_on = current_date - 2
        where (company_id, id) = (${values(companyId, requirements.requiredDirectors[1].appointmentId)});`,
      );
      await denied(
        request(),
        `update public.memberships set updated_at = updated_at + interval '1 microsecond'
        where (company_id, id) = (${values(companyId, author.membershipId)});`,
      );

      const [firstDirector, secondDirector] = requirements.requiredDirectors;
      await denied(
        request(),
        `update public.roles_held set person_id = ${values(firstDirector.personId)}
        where (company_id, id) = (${values(companyId, secondDirector.appointmentId)});`,
      );
      const administratorId = await reader.row<string>(`
        select to_jsonb(body->>'administratorId')
        from opencharter_private.signing_standard_seal_decisions
        where (company_id, decision_id) = (${associated});
      `);
      await denied(
        request(),
        `select (opencharter_private.record_signing_member_session_revocation(
          ${values(companyId, administratorId, sessionId, randomUUID())}) is not null);`,
        "42501",
        "t",
      );
      await denied({
        ...request(),
        journal: [journey.anchor.count, journey.anchor.head],
      });

      const appendRevision = (
        approval: string,
        subject: string,
        id: string,
        predecessor: string | null,
        revision: number,
        state: string,
        commitment: string | null,
      ) => `
        insert into opencharter_private.governance_consent_approval_revisions
          (company_id, approval_id, subject_id, id, predecessor_id, revision_number, state,
            content_commitment, actor_id, actor_membership_id, actor_membership_updated_at)
        values (${values(companyId, approval, subject, id, predecessor, revision, state)},
          decode(${values(commitment)}, 'hex'), ${values(author.userId, author.membershipId)},
          ${values(author.membershipUpdatedAt)}::timestamptz);
      `;
      await reader.denied(
        appendRevision(
          approvalId,
          subjectId,
          randomUUID(),
          approvalRevisionId,
          approvalRevisionNumber + 1,
          "signed",
          null,
        ),
        "23503",
      );
      await denied(
        request(),
        appendRevision(
          approvalId,
          subjectId,
          randomUUID(),
          approvalRevisionId,
          approvalRevisionNumber + 1,
          "withdrawn",
          null,
        ),
        "42501",
        "INSERT 0 1",
      );
      await unpublished();

      step = "rollback, missing certificate and crossed checkpoint";
      await writer.tag("begin;", "BEGIN");
      await prepare(writer, request());
      await writer.denied("commit;", "23503");
      await unpublished();

      await writer.tag("begin;", "BEGIN");
      const crossedCheckpoint = request();
      await finish(
        crossedCheckpoint,
        await prepare(writer, crossedCheckpoint),
        true,
      );
      await writer.tag("rollback;", "ROLLBACK");
      await unpublished();

      await writer.tag("begin;", "BEGIN");
      const rolledBack = request();
      await finish(rolledBack, await prepare(writer, rolledBack));
      await writer.tag("rollback;", "ROLLBACK");
      await unpublished();

      step = "exclusive deadline at commit";
      await writer.tag("begin;", "BEGIN");
      const early = request();
      await finish(early, await prepare(writer, early));
      await writer.denied("set constraints all immediate;", "42501");
      await writer.tag("rollback;", "ROLLBACK");
      await unpublished();
      await writer.tag("begin;", "BEGIN");
      const late = request();
      late.admission.permitExpiresAtMs = Date.now() + 2100;
      const expires = await prepare(writer, late);
      await finish(late, expires);
      await pause(Math.max(0, expires.commitDeadlineMs - Date.now() + 25));
      await writer.denied("commit;", "42501");
      await unpublished();

      step = "close a live supervisor permit after finish";
      await writer.tag("begin;", "BEGIN");
      const closed = request();
      const withheld = await prepare(writer, closed);
      await finish(closed, withheld);
      await dispatchCommit(closed, withheld, "closed");
      requireFixture((await readDurable(withheld)) === null);
      await unpublished();

      step = "reconcile a disconnected transport with no committed set";
      await writer.tag("begin;", "BEGIN");
      const disconnected = request();
      const unresolved = await prepare(writer, disconnected);
      await finish(disconnected, unresolved);
      await dispatchCommit(disconnected, unresolved, "disconnected");
      requireFixture((await readDurable(unresolved)) === null);
      await unpublished();

      const sibling = randomUUID();
      const siblingId = randomUUID();
      await reader.tag(
        appendRevision(
          sibling,
          randomUUID(),
          siblingId,
          null,
          1,
          "pending",
          digest(),
        ),
        "INSERT 0 1",
      );

      step = "publication commits before its competing writer";
      await writer.tag("begin;", "BEGIN");
      const accepted = request();
      const prepared = await prepare(writer, accepted);
      await finish(accepted, prepared);
      await unpublished();
      await contender.tag("begin;", "BEGIN");
      await editor.tag("begin;", "BEGIN");
      const { editorPid } = await editor.row<{ editorPid: number }>(
        "select jsonb_build_object('editorPid', pg_backend_pid());",
      );
      const race = request();
      const proof = await attestPrepare(contender, race);
      requireFixture(proof);
      const { pid } = proof;
      const pending = bind(contender, "prepare", race);
      const waitsForPublication = editor.tag(lockCompany, companyId);
      try {
        await requireBlocked(reader, pid);
        await requireBlocked(reader, editorPid);
      } finally {
        await dispatchCommit(accepted, prepared, "lost");
      }
      requireRaceDenial(await pending);
      await contender.tag("rollback;", "ROLLBACK");
      await waitsForPublication;
      await editor.tag(replacement, "INSERT 0 1");
      await editor.tag("commit;", "COMMIT");
      await denied(request());

      step = "resolve the exact immutable receipt and preserve history";
      const durable = await confirmHandoff(prepared);
      requireFixture(
        await reader.row<boolean>(`
        select to_jsonb(
          (closed.state, closed.predecessor_id, closed.revision_number) =
            ('signed', ${values(approvalRevisionId)}, ${approvalRevisionNumber + 1})
          and exists (select from opencharter_private.governance_consent_approval_revisions
            where (company_id, approval_id, id, state) = (${values(companyId, sibling, siblingId, "pending")}))
          and not exists (select from opencharter_private.current_governance_consent_declaration(
            ${values(companyId, approvalId, subjectId)}, ${approvalRevisionNumber}, ${values(approvalRevisionId)}))
        )
        from opencharter_private.governance_consent_approval_revisions closed
        where (closed.company_id, closed.approval_id, closed.subject_id, closed.id) =
          (${values(companyId, approvalId, subjectId, durable.id)});
      `),
      );
      for (const state of ["pending", "withdrawn"]) {
        await reader.denied(
          appendRevision(
            approvalId,
            subjectId,
            randomUUID(),
            durable.id,
            approvalRevisionNumber + 2,
            state,
            state === "pending" ? digest() : null,
          ),
          "23514",
        );
      }

      await reader.row<unknown>(`
        select to_jsonb(j) from opencharter_private.append_signing_event(${values(companyId, envelopeId, reviewRevisionId)},
          'exported', 'service', ${values(freeze.service.serviceId)},
          decode(${values(journey.progress.review.reviewCommitment)}, 'hex'), ${values(randomUUID())}) as j;
      `);
      const extended = await readIsolatedJournal(reader, scope);
      requireFixture(
        extended.anchor.count === prepared.count + 1 &&
          extended.entries[prepared.count - 1].digest === prepared.head &&
          certificateFixture.open(prepared, durable.wrapper).success,
      );
      const completedHistory = await readApprovalHistory();
      requireFixture(
        completedHistory.length === originalApprovalHistory.length + 1 &&
          same(completedHistory.slice(0, -1), originalApprovalHistory),
      );
      process.stdout.write(
        "Verified linked publication, one-use assembly, permit closure and uncertain commit recovery.\n",
      );
    } finally {
      certificateFixture.dispose();
    }
  } catch (error) {
    const location =
      error instanceof Error
        ? error.stack
            ?.match(
              /isolated-standard-completion(?:-certificate)?\.ts:\d+:\d+/g,
            )
            ?.slice(0, 2)
        : undefined;
    const state = fixtureSqlState(error);
    process.stderr.write(
      `Standard completion fixture failed at ${step}${state ? " SQLSTATE " + state : ""}.\n`,
    );
    if (location) process.stderr.write(location.join(" ") + "\n");
    throw error;
  } finally {
    await contender.close();
    await writer.close();
    await editor.close();
    await verifier.close();
    await reader.close();
  }
}
