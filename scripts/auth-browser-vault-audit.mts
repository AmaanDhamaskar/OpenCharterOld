import { randomUUID } from "node:crypto";
import { createVaultAnswerReaders } from "../apps/worker/src/agent/readers/vault/index.ts";
import {
  decisionsReceipt,
  reviewDerivativeReceipt,
  searchTextReceipt,
} from "../apps/worker/src/documents/review-rpc-schema.ts";
import { deriveAgentRunGrant } from "../packages/core/src/agent-grants.ts";

const derivative = "read_document_extraction_derivative";
const cases = [
  {
    procedure: derivative,
    purpose: "search",
    material: "text",
    schema: searchTextReceipt,
  },
  {
    procedure: derivative,
    purpose: "review",
    material: "text",
    schema: reviewDerivativeReceipt,
  },
  {
    procedure: derivative,
    purpose: "review",
    material: "suggestions",
    schema: reviewDerivativeReceipt,
  },
  {
    procedure: "read_document_term_decisions",
    purpose: "review",
    material: "decisions",
    schema: decisionsReceipt,
  },
] as const;

const membershipUpdatedAt = "2026-01-01T00:00:00.000000Z";

// The RPCs validate metadata and return ciphertext. This fixture checks their
// transaction boundary, so the envelopes only need valid framing.
function envelope(bytes: number) {
  return {
    formatVersion: 1,
    nonce: Buffer.alloc(12).toString("base64url"),
    ciphertext: Buffer.alloc(bytes).toString("base64url"),
    tag: Buffer.alloc(16).toString("base64url"),
  };
}

type VaultAuditFixture = {
  companyId: string;
  userId: string;
  membershipId: string;
  documentId: string;
  versionId: string;
  decisionId: string;
};

function fixtureSql(fixture: VaultAuditFixture) {
  const { companyId, userId, membershipId, documentId, versionId, decisionId } =
    fixture;
  const creatorId = randomUUID();
  const wrappedKey = { ...envelope(32), masterKeyVersion: 1 };
  return `
    begin;
    set local log_statement = 'none';
    set local log_min_error_statement = 'panic';
    insert into auth.users (id, email, email_confirmed_at) values
      ('${creatorId}', '${creatorId}@example.test', now()),
      ('${userId}', '${userId}@example.test', now());
    insert into public.companies (id, name)
    values ('${companyId}', 'Fictional Vault Audit Company');
    insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
    values ('${membershipId}', '${companyId}', '${userId}', 'admin', array['legal'], '${membershipUpdatedAt}');
    insert into public.company_keys (company_id, wrapped_key)
    values ('${companyId}', '${JSON.stringify(wrappedKey)}');
    insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
    values ('${companyId}', '${documentId}', 'Fictional Vault Audit Document', 'contracts', 'legal', false, '${creatorId}');
    insert into public.document_versions (company_id, id, document_id, version_number, media_type, size_bytes,
      content_sha256, encrypted_payload, created_by)
    values ('${companyId}', '${versionId}', '${documentId}', 1, 'application/pdf', 3,
      repeat('0', 64), '${JSON.stringify(envelope(3))}', '${creatorId}');
    update public.document_extraction_jobs
    set status = 'succeeded', attempt = 1, available_at = null, finished_at = clock_timestamp()
    where company_id = '${companyId}' and document_id = '${documentId}' and document_version_id = '${versionId}';
    insert into public.document_extraction_results (company_id, document_id, document_version_id, created_by,
      text_status, page_count, proposal_count, text_envelope, suggestions_envelope)
    values ('${companyId}', '${documentId}', '${versionId}', '${creatorId}', 'text', 1, 1,
      '${JSON.stringify(envelope(6))}', '${JSON.stringify(envelope(9))}');
    insert into public.document_term_decisions (company_id, id, document_id, document_version_id, proposal_index,
      action, decision_envelope, created_by, created_at, updated_at)
    values ('${companyId}', '${decisionId}', '${documentId}', '${versionId}', 0,
      'dismiss', '${JSON.stringify(envelope(12))}', '${userId}', now(), now());
    commit;
  `;
}

function checkReaderConfiguration(
  { companyId, userId, membershipId }: VaultAuditFixture,
  api: string,
  anonKey: string,
  serviceKey: string,
) {
  const scope = { companyId, userId, membershipId, membershipUpdatedAt };
  const grant = deriveAgentRunGrant(
    {
      companyId,
      userId,
      access: "membership",
      membership: {
        companyId,
        userId,
        id: membershipId,
        updatedAt: membershipUpdatedAt,
        role: "admin",
        workspace_scopes: ["legal"],
      },
    },
    { ...scope, workspace: "legal", task: "vault_read", kind: "interactive" },
  );
  if (!grant) throw new Error("Could not construct the fictional vault grant.");

  for (const verifiedGateway of [undefined, "true", api]) {
    const reader = createVaultAnswerReaders(
      {
        NEXT_PUBLIC_SUPABASE_URL: api,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
        SUPABASE_SERVICE_ROLE_KEY: serviceKey,
        AGENT_VAULT_COMMIT_ONLY_GATEWAY: verifiedGateway,
      },
      grant,
      "unused-fixture-bearer",
      {
        unwrapCompanyKey() {
          throw new Error("This check does not open vault material.");
        },
      },
    );
    if ((reader !== null) !== (verifiedGateway === api))
      throw new Error("The vault gateway verification setting was misapplied.");
  }
}

type VerificationOptions = {
  apiPort: number;
  anonKey: string;
  serviceKey: string;
  query: (sql: string, signal: AbortSignal) => Promise<string>;
  signal: AbortSignal;
};

export async function verifyVaultAuditCommits({
  apiPort,
  anonKey,
  serviceKey,
  query,
  signal,
}: VerificationOptions) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
  const api = `http://127.0.0.1:${apiPort}`;
  const fixture = {
    companyId: randomUUID(),
    userId: randomUUID(),
    membershipId: randomUUID(),
    documentId: randomUUID(),
    versionId: randomUUID(),
    decisionId: randomUUID(),
  };
  const { companyId, userId, documentId, versionId, decisionId } = fixture;
  const scope = {
    p_company_id: companyId,
    p_actor_id: userId,
    p_document_id: documentId,
    p_version_id: versionId,
  };
  await query(fixtureSql(fixture), deadline);

  async function requireAudits(
    { purpose, material }: (typeof cases)[number],
    exact: number,
    total: number,
  ) {
    // Each query opens a new psql session after the HTTP response is consumed.
    const match = await query(
      `select count(*) = ${total} and count(*) filter (
        where company_id = '${companyId}' and created_by = '${userId}'
          and resource_type = 'document' and details = jsonb_build_object(
            'document_version_id', '${versionId}'::uuid,
            'purpose', '${purpose}'::text, 'material', '${material}'::text
          )
      ) = ${exact}
      from public.audit_log
      where resource_id = '${documentId}' and action = 'vault.document.read';`,
      deadline,
    );
    if (match !== "t")
      throw new Error(
        `Unexpected durable vault audit count for ${purpose}/${material}.`,
      );
  }

  async function request(
    { procedure, purpose, material, schema }: (typeof cases)[number],
    requestRollback: boolean,
    auditBlocked: boolean,
  ) {
    try {
      const response = await fetch(`${api}/rest/v1/rpc/${procedure}`, {
        method: "POST",
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          "Content-Type": "application/json",
          ...(requestRollback ? { Prefer: "tx=rollback" } : {}),
        },
        body: JSON.stringify(
          procedure === derivative
            ? { ...scope, p_purpose: purpose, p_derivative: material }
            : scope,
        ),
        redirect: "error",
        signal: AbortSignal.any([deadline, AbortSignal.timeout(5_000)]),
      });
      const body: unknown = await response.json();
      if (auditBlocked) {
        return (
          response.status === 400 &&
          typeof body === "object" &&
          body !== null &&
          "code" in body &&
          body.code === "P0001" &&
          "message" in body &&
          body.message === "Vault access audit unavailable"
        );
      }
      const parsed = schema.safeParse(body);
      if (
        response.status !== 200 ||
        response.headers.has("preference-applied") ||
        !parsed.success
      )
        return false;
      const receipt = parsed.data;
      return (
        receipt.company_id === companyId &&
        receipt.document_id === documentId &&
        receipt.document_version_id === versionId &&
        ("decisions" in receipt
          ? receipt.decisions.length === 1 &&
            receipt.decisions[0].decision_id === decisionId &&
            receipt.decisions[0].actor_id === userId
          : receipt.derivative === material && receipt.page_count === 1)
      );
    } catch {
      return false;
    }
  }

  let total = 0;
  for (const testCase of cases) {
    let exact = 0;
    for (const requestRollback of [false, true]) {
      await requireAudits(testCase, exact, total);
      if (!(await request(testCase, requestRollback, false))) {
        const mode = requestRollback ? "rollback preference" : "ordinary read";
        throw new Error(
          `Unexpected vault gateway response for ${testCase.purpose}/${testCase.material} with ${mode}.`,
        );
      }
      await requireAudits(testCase, ++exact, ++total);
    }
  }

  // Suppress only this fixture's read audits. The disposable project owns the
  // trigger and is removed by the launcher even if a check fails.
  await query(
    `create function opencharter_private.suppress_vault_commit_check_audit()
    returns trigger language plpgsql as $$ begin return null; end; $$;
    create trigger suppress_vault_commit_check_audit before insert on public.audit_log
    for each row when (
      new.company_id = '${companyId}' and new.resource_id = '${documentId}'
      and new.action = 'vault.document.read'
    ) execute function opencharter_private.suppress_vault_commit_check_audit();`,
    deadline,
  );
  for (const testCase of cases) {
    for (const requestRollback of [false, true]) {
      await requireAudits(testCase, 2, total);
      if (!(await request(testCase, requestRollback, true)))
        throw new Error(
          `The vault gateway did not report an audit failure for ${testCase.purpose}/${testCase.material}.`,
        );
      await requireAudits(testCase, 2, total);
    }
  }

  checkReaderConfiguration(fixture, api, anonKey, serviceKey);
}
