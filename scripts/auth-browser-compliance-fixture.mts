import { randomUUID } from "node:crypto";
import type { ManualObligationFact } from "../apps/worker/src/agent/readers/compliance/index.ts";

export const membershipUpdatedAt = "2026-01-01T00:00:00.123456Z";

function obligationRows(
  userId: string,
  facts: readonly ManualObligationFact[],
) {
  // Values here are generated UUIDs or fixed synthetic fixture text.
  return `
    set local "request.jwt.claim.sub" = '${userId}';
    insert into public.obligations (company_id, id, title, kind, due_on, owner_id,
      rule_reference, source_citation, last_reviewed_on, revision, created_at, updated_at, created_by)
    values ${facts
      .map(
        ({ citation, source, dueOn }) => `(
          '${citation.companyId}', '${citation.obligationId}', '${source.title}', 'deadline',
          '${dueOn}', '${userId}', '${source.ruleReference}', '${source.sourceCitation}',
          '${source.lastReviewedOn}', ${citation.revision}, now(), now(), '${userId}'
        )`,
      )
      .join(",\n")};
  `;
}

export function complianceBrowserFixture(userId: string) {
  const companyId = randomUUID();
  const foreignCompanyId = randomUUID();
  const foreignOwnerId = randomUUID();
  const membershipId = randomUUID();
  const documentId = randomUUID();
  const versionId = randomUUID();

  const facts = Array.from({ length: 25 }, (_, index) => {
    // Give the earliest deadline the highest ID so an ID-only sort fails both lists.
    const suffix = String(index === 0 ? 26 : index + 1).padStart(12, "0");
    const day = String(index < 8 ? index + 1 : index).padStart(2, "0");
    const obligationId = `00000000-0000-4000-8000-${suffix}`;
    const revision = 1;
    return {
      obligationId,
      revision,
      dueOn: `2028-02-${day}`,
      status: "open",
      source: {
        kind: "untrusted_record_text",
        title: `Fictional manual obligation ${index + 1}`,
        ruleReference: "Fictional rule 7",
        sourceCitation: "Fictional rule notes, page 2",
        lastReviewedOn: "2028-01-31",
      },
      citation: {
        kind: "manual_obligation",
        companyId,
        obligationId,
        revision,
      },
    } satisfies ManualObligationFact;
  });
  // The foreign row shares an ID with the exact selection and sorts before it.
  const foreign: ManualObligationFact = {
    ...facts[0],
    dueOn: "2027-12-31",
    source: { ...facts[0].source, title: "Fictional foreign obligation" },
    citation: { ...facts[0].citation, companyId: foreignCompanyId },
  };
  const revised: ManualObligationFact = {
    ...facts[0],
    revision: 2,
    source: {
      ...facts[0].source,
      sourceCitation: "Fictional revised rule notes, page 3",
    },
    citation: { ...facts[0].citation, revision: 2 },
  };
  const initial = facts.slice(0, 10);
  // Insert backwards so storage order cannot establish chronology. The eighth
  // and ninth facts share a due date across the first page boundary.
  const seed = `
    begin;
    set local log_statement = 'none';
    set local log_min_error_statement = 'panic';
    insert into auth.users (id, aud, role)
    values ('${foreignOwnerId}', 'authenticated', 'authenticated');
    insert into public.companies (id, name) values
      ('${companyId}', 'Fictional Compliance Company'),
      ('${foreignCompanyId}', 'Fictional Foreign Compliance Company');
    insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
    values ('${membershipId}', '${companyId}', '${userId}', 'finance', array['compliance'], '${membershipUpdatedAt}');
    insert into public.memberships (company_id, user_id, role, workspace_scopes)
    values ('${foreignCompanyId}', '${foreignOwnerId}', 'admin', array['compliance']);
    ${obligationRows(userId, initial.toReversed())}
    ${obligationRows(foreignOwnerId, [foreign])}
    set local "request.jwt.claim.sub" = '${userId}';
    insert into public.company_keys (company_id, wrapped_key)
    values ('${companyId}', jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
      'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)));
    insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
    values ('${companyId}', '${documentId}', 'Fictional completion evidence', 'compliance',
      'compliance', false, '${userId}');
    insert into public.document_versions (company_id, document_id, id, version_number, media_type,
      size_bytes, content_sha256, encrypted_payload, created_by)
    values ('${companyId}', '${documentId}', '${versionId}', 1, 'application/pdf', 0, repeat('0', 64),
      jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'ciphertext', '',
        'tag', repeat('A', 22)), '${userId}');
    commit;
  `;

  return {
    companyId,
    foreignCompanyId,
    membershipId,
    documentId,
    versionId,
    revised,
    complete: [revised, ...initial.slice(1)],
    partial: [revised, ...facts.slice(1, 24)],
    seed,
    expand: `
      begin;
      set local log_statement = 'none';
      set local log_min_error_statement = 'panic';
      ${obligationRows(userId, facts.slice(initial.length).reverse())}
      commit;
    `,
    revoke: `
      update public.memberships set workspace_scopes = array['equity']
      where company_id = '${companyId}' and id = '${membershipId}'
        and user_id = '${userId}' and workspace_scopes = array['compliance']
      returning updated_at > '${membershipUpdatedAt}'::timestamptz;
    `,
  };
}
