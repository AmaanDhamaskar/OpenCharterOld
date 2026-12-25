import { randomUUID } from "node:crypto";

class CheckFailure extends Error {}

function requireCheck(condition: unknown, message: string): asserts condition {
  if (!condition) throw new CheckFailure(message);
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const membershipUpdatedAt = "2026-01-01T00:00:00.000000Z";
const record = "record_agent_history_read";
const confirm = "confirm_agent_history_read";

// This synthetic envelope only exercises the history head and audit boundary.
const envelope =
  '{"formatVersion":1,"nonce":"AAAAAAAAAAAAAAAA","tag":"AAAAAAAAAAAAAAAAAAAAAA","ciphertext":"AA"}';

type VerificationOptions = {
  apiPort: number;
  serviceKey: string;
  query: (sql: string, signal: AbortSignal) => Promise<string>;
  signal: AbortSignal;
};

export async function verifyHistoryAuditCommits({
  apiPort,
  serviceKey,
  query,
  signal,
}: VerificationOptions) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
  const api = `http://127.0.0.1:${apiPort}`;
  const companyId = randomUUID();
  const actorId = randomUUID();
  const membershipId = randomUUID();
  const sessionId = randomUUID();
  const otherSessionId = randomUUID();
  const claims = {
    role: "authenticated",
    is_anonymous: false,
    sub: actorId,
    session_id: sessionId,
  };

  function request(procedure: typeof record | typeof confirm, body: object) {
    return fetch(`${api}/rest/v1/rpc/${procedure}`, {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.any([deadline, AbortSignal.timeout(5_000)]),
    });
  }

  async function requireReceipt(
    procedure: typeof record | typeof confirm,
    audit: { p_audit_id: string; p_last_sequence: number },
  ) {
    const response = await request(procedure, audit);
    const rows: unknown = await response.json();
    const row: unknown =
      Array.isArray(rows) && rows.length === 1 ? rows[0] : undefined;
    requireCheck(
      response.ok &&
        typeof row === "object" &&
        row !== null &&
        "audit_id" in row &&
        row.audit_id === audit.p_audit_id &&
        "last_sequence" in row &&
        row.last_sequence === audit.p_last_sequence &&
        "audited_at" in row &&
        typeof row.audited_at === "string" &&
        Number.isFinite(Date.parse(row.audited_at)),
      "The history audit RPC returned an invalid receipt.",
    );
    return row.audited_at;
  }

  async function requireDenied(audit: object, failure: string) {
    const response = await request(confirm, audit);
    const body: unknown = await response.json();
    requireCheck(
      response.status === 403 &&
        typeof body === "object" &&
        body !== null &&
        "code" in body &&
        body.code === "42501",
      failure,
    );
  }

  try {
    const runId = await query(
      `begin;
      insert into auth.users (id, email, email_confirmed_at, is_anonymous)
      values ('${actorId}', '${actorId}@example.test', now(), false);
      insert into auth.sessions (id, user_id)
      values ('${sessionId}', '${actorId}'), ('${otherSessionId}', '${actorId}');
      insert into public.companies (id, name)
      values ('${companyId}', 'Fictional History Audit Company');
      insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
      values ('${membershipId}', '${companyId}', '${actorId}', 'admin', array['compliance'], '${membershipUpdatedAt}');
      set local request.jwt.claims = '${JSON.stringify(claims)}';
      set local role authenticated;
      select run_id from public.create_agent_run(
        '${companyId}', '${actorId}', '${membershipId}', '${membershipUpdatedAt}',
        'compliance', 'compliance_close', '${randomUUID()}'
      );
      commit;`,
      deadline,
    );
    requireCheck(uuid.test(runId), "The fictional history run is invalid.");

    const binding = {
      p_company_id: companyId,
      p_actor_id: actorId,
      p_membership_id: membershipId,
      p_membership_updated_at: membershipUpdatedAt,
      p_workspace_scope: "compliance",
      p_task: "compliance_close",
      p_run_id: runId,
      p_verified_claims: claims,
    };
    const audit = { ...binding, p_last_sequence: 1, p_audit_id: randomUUID() };
    await query(
      `select opencharter_private.append_agent_history_event(
        '${companyId}', '${runId}', 1, '${randomUUID()}', 'input', '${envelope}'
      );`,
      deadline,
    );

    // Keep the original UUID and discard the write receipt before confirming.
    const write = await request(record, audit);
    await write.body?.cancel();
    requireCheck(write.ok, "The disposable history audit did not commit.");
    const auditedAt = await requireReceipt(confirm, audit);
    requireCheck(
      (await requireReceipt(record, audit)) === auditedAt &&
        (await requireReceipt(confirm, audit)) === auditedAt,
      "Retrying the committed history audit changed its receipt.",
    );
    await requireDenied(
      {
        ...audit,
        p_verified_claims: { ...claims, session_id: otherSessionId },
      },
      "Another session confirmed the committed history audit.",
    );

    // The gateway commits requests. Open a separate psql transaction for the
    // rollback and confirm through a fresh gateway request after it ends.
    const rolledBack = { ...audit, p_audit_id: randomUUID() };
    const uncommittedId = await query(
      `begin;
      set local role service_role;
      select audit_id from public.record_agent_history_read(
        '${companyId}', '${actorId}', '${membershipId}', '${membershipUpdatedAt}',
        'compliance', 'compliance_close', '${runId}', '${JSON.stringify(claims)}',
        ${rolledBack.p_last_sequence}, '${rolledBack.p_audit_id}'
      );
      rollback;`,
      deadline,
    );
    requireCheck(
      uncommittedId === rolledBack.p_audit_id,
      "The rollback transaction did not return the expected audit UUID.",
    );
    await requireDenied(
      rolledBack,
      "A rolled-back history audit was confirmed.",
    );
    const durableAudits = await query(
      `select count(*) from public.audit_log
      where company_id = '${companyId}' and resource_id = '${runId}'
        and action = 'agent.history.read';`,
      deadline,
    );
    requireCheck(durableAudits === "1", "Expected one durable history audit.");

    await query(
      `select opencharter_private.append_agent_history_event(
        '${companyId}', '${runId}', 2, '${randomUUID()}', 'output', '${envelope}'
      );`,
      deadline,
    );
    await requireDenied(
      audit,
      "A history audit was confirmed after an append.",
    );
    await requireDenied(
      { ...audit, p_last_sequence: 2 },
      "The old history audit was confirmed against the new head.",
    );
    return;
  } catch (error) {
    if (error instanceof CheckFailure) throw error;
  }

  // Unexpected transport and parse errors can contain private response data.
  throw new Error(
    "Could not verify the disposable history audit transactions.",
  );
}
