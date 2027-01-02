// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { isDeepStrictEqual as same } from "node:util";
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
const diagnoseCommand =
  "select signing_standard_freeze_fixture.diagnose_completion(decode($1, 'hex'))";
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
    requireFixture(review.link.kind === "governance-consent");
    const { approval, requirements } = review.link;
    const {
      approvalId,
      subjectId,
      approvalRevisionNumber,
      approvalRevisionId,
      author,
    } = approval;
    const approvalKey = values(companyId, approvalId);
    const parent = [
      approvalId,
      subjectId,
      approvalRevisionNumber,
      approvalRevisionId,
      Buffer.from(approval.contentCommitment).toString("hex"),
    ] as const;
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
    const outputs = assembly.slots.map(
      ([slot, , , , , receiptId, , covered, token]): CompletionOutput => [
        slot,
        receiptId,
        randomUUID(),
        randomUUID(),
        digest(),
        covered,
        token,
        digest(),
        keyVersion,
      ],
    );
    const replacement = await journey.firstContactReplacementStatement();
    const certificateFixture = await readCompletionCertificateFixture(
      reader,
      journey,
      authority,
      journal,
      outputs,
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
            issuedAtMs: now - 2,
            permitAtMs: now - 1,
            expiresAtMs: expiresAtMs,
            permitExpiresAtMs: now + 4300,
          },
          journal: [journal.anchor.count, journal.anchor.head],
          approval: parent,
          certificateResourceId,
          certificateVersionId,
          outputs,
        };
      };
      type Request = ReturnType<typeof request>;
      type Phase = keyof typeof commands;

      async function attest(
        db: FixtureSession,
        phase: Phase,
        frame: object,
        admission: Request["admission"],
        command: string = commands[phase],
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
            ${values(login, role)}, sha256(convert_to(${values(command)}, 'UTF8')),
            sha256(convert_to(${values(JSON.stringify(frame))}, 'UTF8')), ${values(admission.id, admission.permitId)});
        `,
          "INSERT 0 1",
        );
        return pid;
      }

      const bind = (db: FixtureSession, phase: Phase, frame: object) =>
        db.bound(commands[phase], [
          Buffer.from(JSON.stringify(frame)).toString("hex"),
        ]);

      async function prepare(db: FixtureSession, frame: Request) {
        await attest(db, "prepare", frame, frame.admission);
        const reply = await bind(db, "prepare", frame);
        requireFixture(reply.state === "00000");
        return JSON.parse(reply.body) as PreparedCompletion;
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
        await attest(db, "prepare", frame, frame.admission);
        const result = await bind(db, "prepare", frame);
        requireFixture(result.state === expected && result.body === "");
        await db.tag("rollback;", "ROLLBACK");
      }

      function certificateFrame(reply: PreparedCompletion, crossHead = false) {
        const wrapper = certificateFixture.seal(reply);
        requireFixture(certificateFixture.open(reply, wrapper).success);
        return {
          companyId,
          completionId: reply.completionId,
          count: reply.count,
          head: crossHead ? digest() : reply.head,
          certificateResourceId,
          certificateVersionId,
          certificate: wrapper,
        };
      }

      async function diagnoseFinish() {
        await writer.tag("rollback;", "ROLLBACK");
        await writer.tag("begin;", "BEGIN");
        try {
          const frame = request();
          const finishFrame = certificateFrame(await prepare(writer, frame));
          await attest(
            writer,
            "finish",
            finishFrame,
            frame.admission,
            diagnoseCommand,
          );
          const reply = await writer.bound(diagnoseCommand, [
            Buffer.from(JSON.stringify(finishFrame)).toString("hex"),
          ]);
          if (reply.state === "00000") {
            const result = JSON.parse(reply.body) as {
              state?: string;
              line?: string;
            };
            if (
              /^[0-9A-Z]{5}$/.test(result.state ?? "") &&
              /^\d+$/.test(result.line ?? "")
            ) {
              process.stderr.write(
                `Disposable completion diagnostic SQLSTATE ${result.state} line ${result.line}.\n`,
              );
            }
          }
        } finally {
          await writer.tag("rollback;", "ROLLBACK");
        }
      }

      async function finish(
        frame: Request,
        reply: PreparedCompletion,
        crossHead = false,
      ) {
        const finishFrame = certificateFrame(reply, crossHead);
        await attest(writer, "finish", finishFrame, frame.admission);
        const result = await bind(writer, "finish", finishFrame);
        if (crossHead) {
          requireFixture(result.state === "42501" && result.body === "");
        } else {
          if (result.state !== "00000") await diagnoseFinish();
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

      if (contactWins) {
        step = "contact revision commits first";
        await editor.tag("begin;", "BEGIN");
        await editor.tag(lockCompany, companyId);
        await editor.tag(replacement, "INSERT 0 1");
        await contender.tag("begin;", "BEGIN");
        const frame = request();
        const pid = await attest(contender, "prepare", frame, frame.admission);
        const pending = bind(contender, "prepare", frame);
        try {
          await requireBlocked(reader, pid);
        } finally {
          await editor.tag("commit;", "COMMIT");
        }
        const result = await pending;
        requireFixture(result.state === "42501" && result.body === "");
        await contender.tag("rollback;", "ROLLBACK");
        await unpublished();
        return;
      }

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
      const race = request();
      const pid = await attest(contender, "prepare", race, race.admission);
      const pending = bind(contender, "prepare", race);
      await editor.tag("begin;", "BEGIN");
      const { editorPid } = await editor.row<{ editorPid: number }>(
        "select jsonb_build_object('editorPid', pg_backend_pid());",
      );
      const waitsForPublication = editor.tag(lockCompany, companyId);
      try {
        await requireBlocked(reader, pid);
        await requireBlocked(reader, editorPid);
      } finally {
        // Simulate the caller losing the tentative receipt. Resolve only
        // from the durable exact record after the physical commit completes.
        await writer.tag("commit;", "COMMIT");
      }
      const losing = await pending;
      requireFixture(losing.state === "42501" && losing.body === "");
      await contender.tag("rollback;", "ROLLBACK");
      await waitsForPublication;
      await editor.tag(replacement, "INSERT 0 1");
      await editor.tag("commit;", "COMMIT");
      await denied(request());

      step = "resolve the exact immutable receipt and preserve history";
      const publication = values(
        prepared.head,
        approvalId,
        approvalRevisionId,
        assembly.assemblyAuditId,
        certificateResourceId,
        certificateVersionId,
      );
      const durable = await reader.row<{
        id: string;
        wrapper: unknown;
        valid: boolean;
      }>(`
        select jsonb_build_object('id', s.completion_id, 'wrapper', c.wrapper, 'valid',
          s.outputs = ${values(outputs)}::jsonb and
          (s.event_sequence, encode(s.event_digest, 'hex'), s.approval_id, s.approval_revision_id,
            s.assembly_audit_id, s.certificate_resource_id, s.certificate_version_id) =
          (${prepared.count}, ${publication})
          and e.state = 'completed' and c.signed_revision_id = s.completion_id
          and (closed.state, closed.predecessor_id, closed.revision_number) =
            ('signed', s.approval_revision_id, s.approval_revision_number + 1)
          and (select count(*) from opencharter_private.signing_events as j
            where (j.company_id, j.envelope_id, j.event_type) = (s.company_id, s.envelope_id, 'completed')) = 1
          and exists (select from opencharter_private.governance_consent_approval_revisions
            where (company_id, approval_id, id, state) = (${values(companyId, sibling, siblingId, "pending")}))
          and not exists (select from opencharter_private.current_governance_consent_declaration(
            ${values(companyId, approvalId, subjectId)}, ${approvalRevisionNumber}, ${values(approvalRevisionId)}))
        )
        from opencharter_private.signing_standard_completion_sets as s
        join opencharter_private.signing_standard_completion_certificates as c using (company_id, completion_id)
        join opencharter_private.signing_envelopes as e on (e.company_id, e.id) = (s.company_id, s.envelope_id)
        join opencharter_private.governance_consent_approval_revisions as closed
          on (closed.company_id, closed.id) = (s.company_id, c.signed_revision_id)
        where (s.company_id, s.decision_id, s.envelope_id, s.review_revision_id) =
          (${associated}, ${values(envelopeId, reviewRevisionId)});
      `);
      requireFixture(durable.valid && durable.id === prepared.completionId);
      requireFixture(
        certificateFixture.open(prepared, durable.wrapper).success,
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
      requireFixture(
        await reader.row<boolean>(`select to_jsonb(count(*) = 2 and bool_or(state = 'pending') and bool_or(state = 'signed'))
          from opencharter_private.governance_consent_approval_revisions where (company_id, approval_id) = (${approvalKey});`),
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
