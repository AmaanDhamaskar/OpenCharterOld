// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import {
  encodeIssuedSealReservation,
  PDF_SEAL_PROFILE_V1,
} from "../pdf/seal-reservation.ts";
import {
  fixtureSession,
  requireFixture,
  values,
  type FixtureSession,
} from "./isolated-session.ts";

const login = "oc_standard_freeze_login";
const role = "oc_standard_freeze_executor";
const command =
  "select signing_standard_freeze_fixture.issuance(decode($1, 'hex'))";

type Authority = {
  companyId: string;
  decisionId: string;
  attemptId: string;
  deploymentId: string;
  sessionId: string;
  manifestSha256: string;
  certificate: readonly string[];
  expiresAtMs: number;
  authProfile: readonly string[];
  coveredDigests: readonly string[];
};

type Operation = {
  operationId: string;
  ownerId: string;
  operationAdmissionId: string;
  operationExpiresAtMs: number;
};

type Phase =
  | "claim"
  | "issue"
  | "settle"
  | "recover"
  | "abort"
  | "authorize-assembly"
  | "open-assembly";

type Measurement = [string, string, string, number, string];

type Reply = {
  operationId: string;
  phase: Phase;
  slot: number | null;
  receiptId?: string;
  coveredSha256?: string;
  tokenSha256?: string;
  assemblyAuditId?: string;
  slots?: [number, ...string[]][];
  cmsHex?: string;
};

export async function checkStandardIssuance(
  container: string,
  authority: Authority,
  failSecondSlot: boolean,
) {
  const reader = fixtureSession(container, "standard_issuance_reader");
  const writer = fixtureSession(
    container,
    "standard_issuance_writer",
    false,
    false,
    login,
  );
  const contender = fixtureSession(
    container,
    "standard_issuance_contender",
    false,
    false,
    login,
  );
  const verifier = fixtureSession(
    container,
    "standard_issuance_verifier",
    false,
    false,
    "oc_standard_issuance_verifier",
  );
  const {
    companyId,
    decisionId,
    attemptId,
    deploymentId,
    sessionId,
    manifestSha256,
    certificate,
    expiresAtMs,
    authProfile,
    coveredDigests,
  } = authority;
  const certificateGeneration = Number(certificate[0]);
  const scope = values(companyId, decisionId);

  function operation(operationExpiresAtMs = expiresAtMs): Operation {
    return {
      operationId: randomUUID(),
      ownerId: randomUUID(),
      operationAdmissionId: randomUUID(),
      operationExpiresAtMs,
    };
  }

  function request(
    phase: Phase,
    slot: number | null,
    owner: Operation,
    measurement: Measurement | null = null,
    assemblyAuditId: string | null = null,
  ) {
    const now = Date.now();
    return {
      companyId,
      decisionId,
      attemptId,
      manifestSha256,
      certificateGeneration,
      supervisorEpoch: certificate[9],
      phase,
      slot,
      ...owner,
      measurement,
      assemblyAuditId,
      authProfile,
      tokenExpiresAtMs: expiresAtMs,
      tokenNotBeforeMs: null,
      workloadDeadlineMs: expiresAtMs,
      commitDeadlineMs: now + 4200,
      admission: {
        id: randomUUID(),
        permitId: randomUUID(),
        issuedAtMs: now - 2,
        permitAtMs: now - 1,
        expiresAtMs: owner.operationExpiresAtMs,
        permitExpiresAtMs: Math.min(now + 4100, owner.operationExpiresAtMs),
      },
    };
  }

  type Frame = ReturnType<typeof request>;

  async function begin(db: FixtureSession, frame: Frame, verify = true) {
    await db.tag("begin;", "BEGIN");
    const { pid, xid } = await db.row<{ pid: number; xid: string }>(
      "select jsonb_build_object('pid', pg_backend_pid(), 'xid', pg_current_xact_id()::text);",
    );
    if (verify) {
      // Synthetic native-verifier and supervisor observation. The independent
      // login binds the exact binary frame and both phase permissions.
      await verifier.tag(
        `insert into opencharter_private.signing_standard_issuance_proofs
          (company_id, decision_id, backend_pid, transaction_id, login_role, execution_role,
            statement_digest, request_digest, admission_id, permit_id)
        values (${scope}, ${pid}, ${values(xid)}::xid8, ${values(login, role)},
          sha256(convert_to(${values(command)}, 'UTF8')),
          sha256(convert_to(${values(JSON.stringify(frame))}, 'UTF8')),
          ${values(frame.admission.id, frame.admission.permitId)});`,
        "INSERT 0 1",
      );
    }
    return pid;
  }

  function bind(db: FixtureSession, frame: Frame) {
    return db.bound(command, [
      Buffer.from(JSON.stringify(frame), "utf8").toString("hex"),
    ]);
  }

  async function tentative(db: FixtureSession, frame: Frame) {
    const response = await bind(db, frame);
    requireFixture(response.state === "00000");
    const reply = JSON.parse(response.body) as Reply;
    requireFixture(
      reply.operationId === frame.operationId &&
        reply.phase === frame.phase &&
        reply.slot === frame.slot,
    );
    return reply;
  }

  async function exchange(frame: Frame, commit = true) {
    await begin(writer, frame);
    const reply = await tentative(writer, frame);
    if (commit) {
      await writer.tag("commit;", "COMMIT");
    } else {
      await writer.tag("rollback;", "ROLLBACK");
    }
    return reply;
  }

  async function denied(frame: Frame, verifiedFrame: Frame | null = frame) {
    await begin(writer, verifiedFrame ?? frame, verifiedFrame !== null);
    const reply = await bind(writer, frame);
    requireFixture(reply.state === "42501" && reply.body === "");
    await writer.tag("rollback;", "ROLLBACK");
  }

  async function measure(slot: number, value: number): Promise<Measurement> {
    const cms = Uint8Array.of(0x30, 0x03, 0x02, 0x01, value);
    const token = await encodeIssuedSealReservation(PDF_SEAL_PROFILE_V1, cms);
    requireFixture(token);
    return [
      coveredDigests[slot - 1],
      token.tokenSha256,
      certificate[2],
      Number(certificate[1]),
      Buffer.from(cms).toString("hex"),
    ];
  }

  async function checkIssued(count: number) {
    requireFixture(
      await reader.row<boolean>(`
        select to_jsonb(count(*) = ${count} and count(*) = (
          select count(*) from opencharter_private.signing_events as event
          join opencharter_private.signing_standard_seal_decisions as d
            using (company_id, envelope_id, review_revision_id)
          where (d.company_id, d.decision_id, event.event_type) = (${scope}, 'seal_issued')
        ))
        from opencharter_private.signing_standard_issuance_receipts as r
        join opencharter_private.signing_standard_issuance_staged as b
          using (company_id, decision_id, document_slot, receipt_id, cms_digest)
        join opencharter_private.signing_events as e
          on (e.company_id, e.envelope_id, e.review_revision_id, e.sequence, e.event_digest,
            e.event_type, e.principal_kind, e.source_commitment, e.evidence_id) =
            (r.company_id, r.envelope_id, r.review_revision_id, r.event_sequence, r.event_digest,
              'seal_issued', 'service', r.manifest_digest, r.receipt_id)
        where (r.company_id, r.decision_id) = (${scope});
      `),
    );
  }

  try {
    requireFixture(coveredDigests.length === 2);
    const first = operation();
    const second = operation();
    const assembler = operation();
    const firstClaim = request("claim", 1, first);
    if (failSecondSlot) {
      await exchange(firstClaim);
    } else {
      await begin(writer, firstClaim);
      await tentative(writer, firstClaim);
      const competingClaim = request("claim", 1, operation());
      const pid = await begin(contender, competingClaim);
      const pending = bind(contender, competingClaim);
      try {
        let blocked = false;
        for (let poll = 0; poll < 30 && !blocked; poll += 1) {
          blocked = await reader.row<boolean>(
            `select to_jsonb(cardinality(pg_blocking_pids(${pid})) > 0);`,
          );
          if (!blocked) await pause(20);
        }
        requireFixture(blocked);
      } finally {
        await writer.tag("commit;", "COMMIT");
        const reply = await pending;
        requireFixture(reply.state === "42501" && reply.body === "");
        await contender.tag("rollback;", "ROLLBACK");
      }
    }

    await denied(request("issue", 2, first));
    await denied(request("issue", 1, { ...first, ownerId: randomUUID() }));
    await denied(request("issue", 1, first), null);
    const issue = await exchange(request("issue", 1, first));
    requireFixture(issue.coveredSha256 === coveredDigests[0]);
    await denied(request("issue", 1, first));

    const firstMeasurement = await measure(1, 1);
    const otherMeasurement = await measure(1, 2);
    const original = request("settle", 1, first, firstMeasurement);
    await denied({ ...original, measurement: otherMeasurement }, original);
    const crossedToken: Measurement = [...firstMeasurement];
    crossedToken[1] = otherMeasurement[1];
    await denied(request("settle", 1, first, crossedToken));
    await checkIssued(0);

    // Retain a deliberately discarded tentative result on the fixture side
    // only long enough to prove that the committed receipt survives its loss.
    await exchange(request("settle", 1, first, firstMeasurement));
    const recovered = await exchange(request("recover", 1, first));
    requireFixture(
      recovered.tokenSha256 === firstMeasurement[1] &&
        recovered.cmsHex === undefined,
    );
    const recoveredAgain = await exchange(request("recover", 1, first));
    requireFixture(
      recovered.receiptId !== undefined &&
        recovered.receiptId === recoveredAgain.receiptId,
    );
    await denied(request("settle", 1, first, firstMeasurement));
    await denied(request("recover", 1, second));
    await denied(request("authorize-assembly", null, assembler));
    await checkIssued(1);

    await exchange(request("claim", 2, second));
    await exchange(request("issue", 2, second));
    const secondMeasurement = await measure(2, 3);
    if (failSecondSlot) {
      await denied(request("settle", 2, second, firstMeasurement));
      await exchange(request("abort", 2, second));
      await denied(request("settle", 2, second, secondMeasurement));
      await denied(request("authorize-assembly", null, assembler));
      await denied(request("recover", 1, first));
      await checkIssued(1);
      return;
    }

    const deployment = values(companyId, deploymentId);
    await reader.tag(
      `update opencharter_private.signing_standard_seal_scopes
        set certificate_facts = jsonb_set(certificate_facts, '{0}', '"3"'::jsonb)
        where (company_id, deployment_id) = (${deployment});`,
      "UPDATE 1",
    );
    await denied(request("settle", 2, second, secondMeasurement));
    await denied(request("recover", 1, first));
    await reader.tag(
      `update opencharter_private.signing_standard_seal_scopes
        set certificate_facts = ${values(certificate)}::jsonb
        where (company_id, deployment_id) = (${deployment});`,
      "UPDATE 1",
    );

    const lateRecovery = request("recover", 1, first);
    lateRecovery.admission.permitExpiresAtMs = Date.now() + 1500;
    await begin(writer, lateRecovery);
    await tentative(writer, lateRecovery);
    await pause(
      Math.max(0, lateRecovery.admission.permitExpiresAtMs - Date.now() + 30),
    );
    await writer.denied("commit;", "42501");

    await reader.tag(
      `update auth.sessions set not_after = clock_timestamp() - interval '1 second'
        where id = ${values(sessionId)};`,
      "UPDATE 1",
    );
    await denied(request("settle", 2, second, secondMeasurement));
    await reader.tag(
      `update auth.sessions set not_after = null where id = ${values(sessionId)};`,
      "UPDATE 1",
    );

    const secondReceipt = await exchange(
      request("settle", 2, second, secondMeasurement),
    );
    requireFixture(secondReceipt.coveredSha256 === coveredDigests[1]);
    await checkIssued(2);

    await denied(request("authorize-assembly", null, first));
    const revertedAudit = await exchange(
      request("authorize-assembly", null, assembler),
      false,
    );
    const revertedAuditId = revertedAudit.assemblyAuditId;
    requireFixture(revertedAuditId);
    await denied(request("open-assembly", 1, assembler, null, revertedAuditId));

    const audit = await exchange(
      request("authorize-assembly", null, assembler),
    );
    requireFixture(
      audit.assemblyAuditId &&
        audit.slots?.map(([slot]) => slot).join(",") === "1,2" &&
        audit.slots[0][5] === recovered.receiptId &&
        audit.slots[1][5] === secondReceipt.receiptId,
    );
    await denied(
      request("open-assembly", 1, first, null, audit.assemblyAuditId),
    );
    const firstOpen = await exchange(
      request("open-assembly", 1, assembler, null, audit.assemblyAuditId),
    );
    const secondOpen = await exchange(
      request("open-assembly", 2, assembler, null, audit.assemblyAuditId),
    );
    requireFixture(
      firstOpen.cmsHex === firstMeasurement[4] &&
        secondOpen.cmsHex === secondMeasurement[4] &&
        firstOpen.receiptId === recovered.receiptId &&
        secondOpen.receiptId === secondReceipt.receiptId,
    );
  } finally {
    await contender.close();
    await writer.close();
    await verifier.close();
    await reader.close();
  }
}
