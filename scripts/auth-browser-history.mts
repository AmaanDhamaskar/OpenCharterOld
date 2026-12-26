import { randomBytes, randomUUID } from "node:crypto";
import { createAgentHistoryAccess } from "../apps/worker/src/agent/history/access/index.ts";
import { claimsSchema } from "../apps/worker/src/agent/journal/schema.ts";
import { readClaims } from "../apps/worker/src/agent/readers/compliance/transport.ts";

class CheckFailure extends Error {}

function requireCheck(condition: unknown, message: string): asserts condition {
  if (!condition) throw new CheckFailure(message);
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const membershipUpdatedAt = "2026-01-01T00:00:00.123456Z";
const record = "record_agent_history_read";
const confirm = "confirm_agent_history_read";

// This synthetic envelope only exercises the history head and audit boundary.
const envelope =
  '{"formatVersion":1,"nonce":"AAAAAAAAAAAAAAAA","tag":"AAAAAAAAAAAAAAAAAAAAAA","ciphertext":"AA"}';

type VerificationOptions = {
  apiPort: number;
  anonKey: string;
  serviceKey: string;
  query: (sql: string, signal: AbortSignal) => Promise<string>;
  signal: AbortSignal;
};

export async function verifyHistoryAuditCommits({
  apiPort,
  anonKey,
  serviceKey,
  query,
  signal,
}: VerificationOptions) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
  const api = `http://127.0.0.1:${apiPort}`;
  const companyId = randomUUID();
  const membershipId = randomUUID();
  const requestId = randomUUID();

  function post(path: string, key: string, body: object, prefer?: string) {
    return fetch(api + path, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
        "Accept-Encoding": "identity",
        ...(prefer && { Prefer: prefer }),
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.any([deadline, AbortSignal.timeout(5_000)]),
    });
  }

  function request(
    procedure: typeof record | typeof confirm,
    body: object,
    prefer?: string,
  ) {
    return post("/rest/v1/rpc/" + procedure, serviceKey, body, prefer);
  }

  async function auth(path: string, key: string, body: object) {
    const response = await post(path, key, body);
    if (!response.ok) {
      await response.body?.cancel();
      throw new CheckFailure(
        `History auth failed at ${path} with HTTP ${response.status}.`,
      );
    }
    return response.json();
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
    const email = randomUUID() + "@example.test";
    const password = "Aa1!" + randomBytes(32).toString("base64url");
    const account = await auth("/auth/v1/admin/generate_link", serviceKey, {
      type: "signup",
      email,
      password,
    });
    requireCheck(
      typeof account?.hashed_token === "string",
      "The fictional history confirmation receipt is invalid.",
    );
    const original = await auth("/auth/v1/verify", anonKey, {
      type: "signup",
      token_hash: account.hashed_token,
    });
    const link = await auth("/auth/v1/admin/generate_link", serviceKey, {
      type: "magiclink",
      email,
    });
    requireCheck(
      typeof link?.hashed_token === "string" &&
        link.verification_type === "magiclink",
      "The returning viewer's fictional sign-in link is invalid.",
    );
    const returning = await auth("/auth/v1/verify", anonKey, {
      type: "magiclink",
      token_hash: link.hashed_token,
    });
    requireCheck(
      typeof original?.access_token === "string" &&
        typeof returning?.access_token === "string",
      "The fictional history sign-in receipts are invalid.",
    );
    const initiator = claimsSchema.parse(readClaims(original.access_token));
    const claims = claimsSchema.parse(readClaims(returning.access_token));
    const actorId = claims.sub;
    requireCheck(
      actorId === initiator.sub && claims.session_id !== initiator.session_id,
      "The fictional history sessions do not share the expected actor.",
    );

    const runId = await query(
      `begin;
      insert into public.companies (id, name)
      values ('${companyId}', 'Fictional History Audit Company');
      insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
      values ('${membershipId}', '${companyId}', '${actorId}', 'admin', array['compliance'], '${membershipUpdatedAt}');
      set local request.jwt.claims = '${JSON.stringify(initiator)}';
      set local role authenticated;
      select run_id from public.create_agent_run(
        '${companyId}', '${actorId}', '${membershipId}', '${membershipUpdatedAt}',
        'compliance', 'compliance_close', '${requestId}'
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
        p_verified_claims: initiator,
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
    const preferred = { ...audit, p_audit_id: randomUUID() };
    const preferredWrite = await request(record, preferred, "tx=rollback");
    await preferredWrite.body?.cancel();
    requireCheck(
      preferredWrite.ok &&
        preferredWrite.headers.get("preference-applied") !== "tx=rollback",
      "The disposable history gateway accepted a rollback preference.",
    );
    await requireReceipt(confirm, preferred);
    const durableAudits = await query(
      `select count(*) from public.audit_log
      where company_id = '${companyId}' and resource_id = '${runId}'
        and action = 'agent.history.read';`,
      deadline,
    );
    requireCheck(durableAudits === "2", "Expected two durable history audits.");

    const access = createAgentHistoryAccess({
      NEXT_PUBLIC_SUPABASE_URL: api,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
      SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    });
    requireCheck(access, "The history access helper is unavailable.");
    const history = await access.verify(
      {
        runId,
        run: {
          kind: "interactive",
          companyId,
          userId: actorId,
          membershipId,
          membershipUpdatedAt,
          task: "compliance_close",
          workspace: "compliance",
        },
      },
      returning.access_token,
      deadline,
    );
    requireCheck(
      history.registration.binding.requestId === requestId &&
        history.registration.originalSessionId === initiator.session_id &&
        history.viewerClaims.session_id === claims.session_id,
      "The history worker did not preserve session provenance.",
    );
    const workerAudit = await history.auditRead(1, deadline);
    requireCheck(
      uuid.test(workerAudit.audit_id) && workerAudit.last_sequence === 1,
      "The history worker did not confirm its committed audit.",
    );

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
    const stale = await history.auditRead(1, deadline).catch(() => null);
    requireCheck(stale === null, "The history worker accepted a stale head.");
    return;
  } catch (error) {
    if (error instanceof CheckFailure) throw error;
  }

  // Unexpected transport and parse errors can contain private response data.
  throw new Error(
    "Could not verify the disposable history audit transactions.",
  );
}
