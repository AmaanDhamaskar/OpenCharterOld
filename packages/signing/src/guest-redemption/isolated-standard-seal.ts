// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import type { CommittedDirectorJourney } from "../guest-verification/isolated-director-journey.ts";
import {
  fixtureSession,
  requireFixture,
  values,
  type FixtureSession,
} from "./isolated-session.ts";
import {
  prepareCompletionAssembly,
  type CheckedCompletionAssembly,
} from "./isolated-standard-completion-assembly.ts";
import type { StandardFreezeReply } from "./isolated-standard-freeze.ts";
import {
  checkStandardIssuance,
  type CommittedStandardAssembly,
  type StandardIssuanceAuthority,
} from "./isolated-standard-issuance.ts";

const login = "oc_standard_freeze_login";
const role = "oc_standard_freeze_executor";
const command =
  "select signing_standard_freeze_fixture.seal_decision(decode($1, 'hex'), $2::boolean)";

const digest = () => randomBytes(32).toString("hex");

function open(container: string, name: string, principal = login) {
  return fixtureSession(container, name, false, false, principal);
}

type Receipt = {
  decisionId: string;
  receiptId: string;
  operationId: string;
  attemptId: string;
};

export async function checkStandardSealApproval(
  container: string,
  journey: CommittedDirectorJourney,
  { freeze, fence }: StandardFreezeReply,
  directorTimeZone: string | null,
  contactCase: boolean,
  afterAssembly?: (
    authority: StandardIssuanceAuthority,
    assembly: CommittedStandardAssembly,
    verifiedAssembly: CheckedCompletionAssembly,
  ) => Promise<void>,
) {
  const exhaustive = !contactCase && !afterAssembly;
  const reader = fixtureSession(container, "seal_approval_reader");
  const observer = open(
    container,
    "seal_approval_observer",
    "oc_standard_seal_observer",
  );
  const verifier = open(
    container,
    "seal_approval_verifier",
    "oc_standard_seal_verifier",
  );
  const finalizer = open(container, "seal_approval_acceptor");
  const rival = open(container, "seal_approval_rival");
  const { companyId, envelopeId, reviewRevisionId } = freeze.scope;
  const { deploymentId } = freeze.service;
  const coordinates = values(companyId, envelopeId, reviewRevisionId);
  const authProfile = ["v2.200.0", ...Array.from({ length: 5 }, digest)];
  const sessionId = randomUUID();
  const decisionId = randomUUID();
  const priorAuthorityId =
    journey.drawingInput.reviewInput.terms.reviewer.userId;
  // The original authority is a v4 UUID. Put the new account after it in ID order.
  const administratorId = `ffffffff-ffff-7fff-bfff-${randomUUID().slice(-12)}`;

  async function rowCount() {
    return reader.row<number>(`select to_jsonb(count(*))
      from opencharter_private.signing_standard_seal_decisions
      where company_id = ${values(companyId)};`);
  }

  try {
    requireFixture(priorAuthorityId < administratorId);
    await reader.tag(
      `insert into auth.users (id, email, email_confirmed_at, is_anonymous)
        values (${values(administratorId, administratorId + "@example.test")}, clock_timestamp(), false);`,
      "INSERT 0 1",
    );
    const authority = await reader.row<{
      administratorId: string;
      membershipId: string;
      membershipVersion: string;
    }>(`
      with member as (
        insert into public.memberships (company_id, user_id, role)
        values (${values(companyId, administratorId)}, 'admin')
        returning id, user_id, updated_at
      )
      select jsonb_build_object('administratorId', user_id, 'membershipId', id, 'membershipVersion',
        to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
      from member;
    `);
    await reader.tag(
      `
      insert into auth.sessions (id, user_id) values (${values(sessionId, authority.administratorId)});
      `,
      "INSERT 0 1",
    );
    const profileDigests = authProfile
      .slice(1)
      .map((hash) => `decode(${values(hash)}, 'hex')`)
      .join(", ");
    await reader.tag(
      `
      insert into opencharter_private.signing_auth_generations (
        company_id, generation, auth_version, deployment_commitment, auth_build_commitment,
        policy_commitment, issuer_commitment, database_commitment, timebox_configured,
        inactivity_timeout_configured, low_aal_timeout_configured, single_per_user
      ) values (${values(companyId)}, 1, ${values(authProfile[0])},
        ${profileDigests},
        false, false, false, false);
      `,
      "INSERT 0 1",
    );

    // The fixture stands in for qualified storage reopen, T251 verification,
    // original user confirmation and the T258 primary and supervisor.
    // An inactive-certificate revocation can advance the generation while
    // the original qualified certificate remains active.
    const completion = afterAssembly
      ? await prepareCompletionAssembly(reader, journey, freeze)
      : undefined;
    const certificate = completion?.certificateFacts ?? [
      "2",
      "1",
      ...Array.from({ length: 7 }, digest),
      randomUUID(),
    ];
    const slots =
      completion?.sealSlots ??
      [...journey.drawingInput.reviewInput.assignment.documents]
        .sort((first, second) => first.documentSlot - second.documentSlot)
        .map(
          ({ documentSlot, documentId, documentVersionId }) =>
            [
              documentSlot,
              documentId,
              documentVersionId,
              randomUUID(),
              randomUUID(),
              digest(),
              digest(),
              digest(),
              1024,
            ] as const,
        );
    await reader.tag(
      `
      insert into opencharter_private.signing_standard_seal_scopes
        (company_id, deployment_id, certificate_facts, active, not_before_ms, not_after_ms)
      values (${values(companyId, deploymentId)}, ${values(certificate)}::jsonb,
        true, ${freeze.issuedAtMs}, ${freeze.expiresAtMs});
      `,
      "INSERT 0 1",
    );
    const body = {
      action: "approve-standard-seal",
      companyId,
      envelopeId,
      reviewRevisionId,
      fence,
      attemptId: freeze.attemptId,
      freezeOperationId: freeze.operationId,
      decisionId,
      operationId: randomUUID(),
      ...authority,
      sessionId,
      authGeneration: "1",
      ...freeze.service,
      directorTimeZone,
      nonce: digest(),
      manifestSha256: completion?.manifestSha256 ?? digest(),
      certificate,
      slots,
    };

    const request = (decision = body, recover = false) => {
      const now = Date.now();
      return {
        decision,
        recover,
        authProfile,
        tokenExpiresAtMs: freeze.expiresAtMs,
        tokenNotBeforeMs: null,
        workloadDeadlineMs: freeze.expiresAtMs,
        commitDeadlineMs: now + 4200,
        admission: {
          id: randomUUID(),
          permitId: randomUUID(),
          issuedAtMs: now - 5,
          permitAtMs: now,
          expiresAtMs: freeze.expiresAtMs,
          permitExpiresAtMs: Math.min(freeze.expiresAtMs, now + 4500),
        },
      };
    };
    type Request = ReturnType<typeof request>;

    async function observe(decision: typeof body) {
      await observer.tag(
        `
        insert into opencharter_private.signing_standard_seal_observations
          (company_id, envelope_id, review_revision_id, decision_id, body_digest)
        values (${coordinates}, ${values(decision.decisionId)},
          sha256(convert_to((${values(decision)}::jsonb)::text, 'UTF8')));
        `,
        "INSERT 0 1",
      );
    }

    async function publish(
      db: FixtureSession,
      frame: Request,
      publisher = verifier,
    ) {
      const { pid, xid } = await db.row<{ pid: number; xid: string }>(
        "select jsonb_build_object('pid', pg_backend_pid(), 'xid', pg_current_xact_id()::text);",
      );
      await publisher.tag(
        `
        insert into opencharter_private.signing_standard_seal_proofs
          (company_id, envelope_id, review_revision_id, backend_pid, transaction_id,
            login_role, execution_role, statement_digest, request_digest, admission_id, permit_id)
        values (${coordinates}, ${pid}, ${values(xid)}::xid8, ${values(login, role)},
          sha256(convert_to(${values(command)}, 'UTF8')),
          sha256(convert_to(${values(JSON.stringify(frame))}, 'UTF8')),
          ${values(frame.admission.id, frame.admission.permitId)});
        `,
        "INSERT 0 1",
      );
      return pid;
    }

    const bind = (db: FixtureSession, frame: Request) =>
      db.bound(command, [
        Buffer.from(JSON.stringify(frame)).toString("hex"),
        String(frame.recover),
      ]);

    async function deny(db: FixtureSession, frame: Request) {
      const reply = await bind(db, frame);
      requireFixture(reply.state === "42501" && reply.body === "");
    }

    async function accept(db: FixtureSession, frame: Request) {
      const reply = await bind(db, frame);
      requireFixture(reply.state === "00000");
      const receipt = JSON.parse(reply.body) as Receipt;
      requireFixture(receipt.operationId === frame.decision.operationId);
      return receipt;
    }

    async function refuses(frame: Request, proof = true) {
      await finalizer.tag("begin;", "BEGIN");
      if (proof) await publish(finalizer, frame);
      await deny(finalizer, frame);
      await finalizer.tag("rollback;", "ROLLBACK");
    }

    async function acceptWithAuthorityCheck(frame: Request) {
      if (contactCase) {
        await publish(finalizer, frame);
        return accept(finalizer, frame);
      }

      const locker = fixtureSession(container, "seal_approval_auth_locker");
      try {
        await locker.tag("begin;", "BEGIN");
        const blocker = await locker.row<number>(`
          select to_jsonb(pg_backend_pid()) from auth.users
          where id = ${values(priorAuthorityId)} for no key update;
        `);
        const pid = await publish(finalizer, frame);
        const pending = accept(finalizer, frame);
        let receipt: Receipt;
        try {
          let blocked = false;
          for (let tries = 0; tries < 30 && !blocked; tries += 1) {
            blocked = await reader.row<boolean>(
              `select to_jsonb(${blocker} = any(pg_blocking_pids(${pid})));`,
            );
            if (!blocked) await pause(20);
          }
          requireFixture(blocked);
          // The earlier Auth user must block both the later account and its session.
          requireFixture(
            await reader.row<boolean>(`
              select to_jsonb(true) from auth.users where id = ${values(administratorId)}
              for no key update nowait;
            `),
          );
          requireFixture(
            await reader.row<boolean>(`
              select to_jsonb(true) from auth.sessions where id = ${values(sessionId)}
              for no key update nowait;
            `),
          );
        } finally {
          await locker.tag("rollback;", "ROLLBACK");
          receipt = await pending;
        }
        return receipt;
      } finally {
        await locker.close();
      }
    }

    async function recover(
      receipt: Receipt,
      read = request(body, true),
      finish = (db: FixtureSession) => db.tag("commit;", "COMMIT"),
    ) {
      const recovery = open(container, "seal_approval_recovery");
      try {
        await recovery.tag("begin;", "BEGIN");
        await publish(recovery, read);
        const recovered = await accept(recovery, read);
        requireFixture(
          recovered.receiptId === receipt.receiptId &&
            recovered.decisionId === decisionId,
        );
        await finish(recovery);
      } finally {
        await recovery.close();
      }
    }

    async function rejectLateRecovery(
      receipt: Receipt,
      frame: Request,
      deadlineMs: number,
    ) {
      await recover(receipt, frame, async (db) => {
        await pause(Math.max(0, deadlineMs - Date.now() + 35));
        await db.denied("commit;", "42501");
      });
    }

    if (exhaustive) {
      // T95 approval is already committed, but the human sealing observation
      // has not been recorded. A request and independent proof alone fail.
      await refuses(request());
    }
    await observe(body);
    if (exhaustive) {
      await refuses(request(), false);
      await refuses(request({ ...body, manifestSha256: digest() }));
      const changedSlots = slots.map((slot) => {
        const [index, doc, source, resource, version, , pdf, covered, size] =
          slot;
        return [
          index,
          doc,
          source,
          resource,
          version,
          digest(),
          pdf,
          covered,
          size,
        ] as const;
      });
      await refuses(request({ ...body, slots: changedSlots }));
      await refuses(request({ ...body, decisionId: randomUUID() }));

      for (const change of [
        { slots: [...slots].reverse() },
        { slots: slots.slice(0, 1) },
        { certificate: ["3", ...certificate.slice(1)] },
        { authGeneration: "2" },
        { membershipVersion: "2020-01-01T00:00:00.000000Z" },
      ]) {
        const wrong = {
          ...body,
          ...change,
          decisionId: randomUUID(),
          operationId: randomUUID(),
        };
        await observe(wrong);
        await refuses(request(wrong));
      }
      requireFixture((await rowCount()) === 0);

      // Expiry after a provisional reply leaves no decision, receipt or event.
      await finalizer.tag("begin;", "BEGIN");
      const expiring = { ...request(), tokenExpiresAtMs: Date.now() + 2200 };
      await publish(finalizer, expiring);
      await accept(finalizer, expiring);
      await pause(Math.max(0, expiring.tokenExpiresAtMs - Date.now() + 35));
      await finalizer.denied("commit;", "42501");
      requireFixture((await rowCount()) === 0);
    }

    await finalizer.tag("begin;", "BEGIN");
    const frame = request();
    const receipt = await acceptWithAuthorityCheck(frame);
    requireFixture((await rowCount()) === 0);
    if (!exhaustive) {
      await finalizer.tag("commit;", "COMMIT");
    } else {
      const other = {
        ...body,
        operationId: randomUUID(),
        decisionId: randomUUID(),
        nonce: digest(),
      };
      // The human/worker writes use committed freeze references, so neither
      // needs the accepting transaction's company or envelope locks.
      await observe(other);
      await rival.tag("begin;", "BEGIN");
      const competing = request(other);
      const pid = await publish(rival, competing);
      const losing = deny(rival, competing);
      let blocked = false;
      try {
        for (let tries = 0; tries < 30 && !blocked; tries += 1) {
          blocked = await reader.row<boolean>(
            `select to_jsonb(cardinality(pg_blocking_pids(${pid})) > 0);`,
          );
          if (!blocked) await pause(20);
        }
        requireFixture(blocked);
      } finally {
        await finalizer.tag("commit;", "COMMIT");
        await losing;
        await rival.tag("rollback;", "ROLLBACK");
      }
    }

    requireFixture((await rowCount()) === 1);
    requireFixture(
      await reader.row<boolean>(`
      select to_jsonb(d.receipt_id = ${values(receipt.receiptId)}
        and d.administrator_membership_id = ${values(authority.membershipId)}
        and exists (
          select from opencharter_private.signing_delivery_decisions as send
          where (send.company_id, send.envelope_id, send.review_revision_id, send.administrator_id) =
            (d.company_id, d.envelope_id, d.review_revision_id, ${values(priorAuthorityId)})
        )
        and e.event_type = 'seal_authorized' and e.principal_id = d.administrator_membership_id
        and e.evidence_id = d.audit_id and e.source_commitment = d.manifest_digest
        and f.journal_count = ${freeze.journalCount} and encode(f.journal_head, 'hex') = ${values(freeze.journalHead)}
        and (select count(*) from opencharter_private.signing_events as j
          where j.company_id = d.company_id and j.envelope_id = d.envelope_id and j.event_type = 'seal_authorized') = 1
        and (select jsonb_agg(jsonb_build_array(s.document_slot, s.document_id, s.document_version_id,
          s.candidate_resource_id, s.candidate_version_id, encode(s.frame_digest, 'hex'), encode(s.pdf_digest, 'hex'),
          encode(s.covered_digest, 'hex'), s.pdf_bytes) order by s.document_slot)
          from opencharter_private.signing_standard_seal_slots as s
          where (s.company_id, s.decision_id) = (d.company_id, d.decision_id)) = d.body->'slots')
      from opencharter_private.signing_standard_seal_decisions as d
      join opencharter_private.signing_events as e
        on (e.company_id, e.envelope_id, e.sequence, e.event_digest) =
          (d.company_id, d.envelope_id, d.event_sequence, d.event_digest)
      join opencharter_private.signing_standard_freezes as f
        on (f.company_id, f.attempt_id) = (d.company_id, d.attempt_id)
      where (d.company_id, d.decision_id) = (${values(companyId, decisionId)});
      `),
    );
    await recover(receipt);
    const issuance = {
      companyId,
      decisionId,
      attemptId: freeze.attemptId,
      deploymentId,
      sessionId,
      manifestSha256: body.manifestSha256,
      certificate,
      expiresAtMs: freeze.expiresAtMs,
      authProfile,
      coveredDigests: slots.map((slot) => slot[7]),
    };
    const assembly = await checkStandardIssuance(
      container,
      issuance,
      contactCase,
    );
    if (afterAssembly) {
      requireFixture(assembly && completion);
      const verifiedAssembly = await completion.assemble(issuance, assembly);
      await afterAssembly(issuance, assembly, verifiedAssembly);
      return;
    }

    if (contactCase) {
      return async () => {
        // The original contact was replaced after the successful approval.
        const recovery = open(container, "seal_contact_recovery");
        const rechecker = open(
          container,
          "seal_contact_verifier",
          "oc_standard_seal_verifier",
        );
        try {
          const frame = request(body, true);
          await recovery.tag("begin;", "BEGIN");
          await publish(recovery, frame, rechecker);
          await deny(recovery, frame);
          await recovery.tag("rollback;", "ROLLBACK");
        } finally {
          await recovery.close();
          await rechecker.close();
        }
      };
    }

    // An early constraint check must fail while the recovery is still eligible.
    await recover(receipt, request(body, true), async (db) => {
      await db.denied("set constraints all immediate;", "42501");
      await db.tag("rollback;", "ROLLBACK");
    });

    // The fresh permit can expire before the caller's requested commit deadline.
    const shortPermit = request(body, true);
    shortPermit.admission.permitExpiresAtMs =
      shortPermit.admission.permitAtMs + 2200;
    await rejectLateRecovery(
      receipt,
      shortPermit,
      shortPermit.admission.permitExpiresAtMs,
    );

    // Narrow the live session independently of the original decision and token.
    const sessionDeadlineMs = Date.now() + 2200;
    await reader.tag(
      `update auth.sessions set not_after = to_timestamp(${sessionDeadlineMs}::double precision / 1000)
        where id = ${values(sessionId)};`,
      "UPDATE 1",
    );
    await rejectLateRecovery(receipt, request(body, true), sessionDeadlineMs);
    requireFixture(
      await reader.row<boolean>(`
        select to_jsonb(count(*) = 1) from opencharter_private.signing_standard_seal_recoveries
        where (company_id, decision_id) = (${values(companyId, decisionId)});
      `),
    );
    await reader.tag(
      `update auth.sessions set not_after = null where id = ${values(sessionId)};`,
      "UPDATE 1",
    );

    const revocation = values(
      companyId,
      authority.administratorId,
      sessionId,
      randomUUID(),
    );
    await reader.tag(
      `select (opencharter_private.record_signing_member_session_revocation(${revocation}) is not null);`,
      "t",
    );
    await refuses(request(body, true));
  } catch (error) {
    const locationPattern =
      /isolated-standard-(?:seal|issuance|supervisor|completion-assembly)\.ts:\d+:\d+/g;
    const location =
      error instanceof Error
        ? error.stack?.match(locationPattern)?.slice(0, 2)
        : undefined;
    if (location) process.stderr.write(location.join(" ") + "\n");
    throw error;
  } finally {
    await rival.close();
    await finalizer.close();
    await verifier.close();
    await observer.close();
    await reader.close();
  }
}
