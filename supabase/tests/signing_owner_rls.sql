-- Run after migration 05490 in the isolated database suite.
do $signing_owner_rls$
declare
  protected_tables constant text[] := array[
    'signing_envelopes',
    'signing_envelope_reviews',
    'signing_envelope_recipients',
    'signing_envelope_documents',
    'signing_envelope_document_grants',
    'signing_envelope_fields',
    'signing_events',
    'signing_guest_invitations',
    'signing_guest_challenges',
    'signing_guest_sessions',
    'signing_guest_limits',
    'signing_address_evidence',
    'signing_director_contact_revisions',
    'governance_consent_approval_revisions',
    'governance_consent_requirements',
    'governance_consent_sources',
    'governance_consent_review_links',
    'signing_reviewed_pdfs',
    'signing_review_policy_versions',
    'signing_review_terms',
    'signing_delivery_decisions',
    'signing_member_session_revocations',
    'signing_guest_code_receipts',
    'signing_invitation_intents',
    'signing_invitation_claims'
  ];
  api_roles constant name[] := array['anon', 'authenticated', 'service_role', 'authenticator'];
  table_privileges constant text := 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN';
  column_privileges constant text := 'SELECT, INSERT, UPDATE, REFERENCES';
  probe_table constant regclass := 'opencharter_private.signing_envelopes'::regclass;
  table_name text;
  table_oid oid;
  api_role name;
  policy_count integer;
  deny_commands text[];
begin
  foreach table_name in array protected_tables loop
    select c.oid into table_oid
    from pg_catalog.pg_class as c
    where c.relnamespace = 'opencharter_private'::regnamespace
      and c.relname = table_name and c.relkind = 'r'
      and c.relrowsecurity and c.relforcerowsecurity;

    if table_oid is null then
      raise exception 'Missing or unprotected Signing or consent table: %', table_name;
    end if;

    if not exists (
      select 1 from pg_catalog.pg_attribute as a
      where a.attrelid = table_oid and a.attname = 'company_id' and a.attnum > 0
        and not a.attisdropped and a.atttypid = 'uuid'::regtype and a.attnotnull
    ) then
      raise exception 'Missing required company_id on Signing or consent table: %', table_name;
    end if;

    -- pg_policy uses a, d, r and w for INSERT, DELETE, SELECT and UPDATE.
    select count(*), array_agg(p.polcmd::text order by p.polcmd) filter (where
      p.polpermissive and p.polroles = array[0::oid]
      and pg_get_expr(p.polqual, p.polrelid) is not distinct from
        case when p.polcmd in ('d', 'r', 'w') then 'false' end
      and pg_get_expr(p.polwithcheck, p.polrelid) is not distinct from
        case when p.polcmd in ('a', 'w') then 'false' end
    )
    into policy_count, deny_commands
    from pg_catalog.pg_policy as p
    where p.polrelid = table_oid;

    if policy_count <> 4 or deny_commands is distinct from array['a', 'd', 'r', 'w'] then
      raise exception 'Unexpected deny policies on Signing or consent table: %', table_name;
    end if;

    -- Effective privilege checks include grants inherited from roles and PUBLIC.
    -- Check ACLs even for roles without USAGE on the schema or with BYPASSRLS.
    foreach api_role in array api_roles loop
      if has_table_privilege(api_role, table_oid, table_privileges)
        or has_any_column_privilege(api_role, table_oid, column_privileges)
      then
        raise exception 'Unexpected effective privilege on Signing or consent table % for %', table_name, api_role;
      end if;
    end loop;
  end loop;

  -- Verify that the checks detect a PostgreSQL 17 MAINTAIN grant through PUBLIC
  -- and a column-only grant through inheritance. Roll back grants and membership
  -- before the shared transaction runs other suites.
  begin
    create role oc_t132_acl_probe nologin;
    grant oc_t132_acl_probe to authenticated with inherit true;
    grant select (company_id) on opencharter_private.signing_envelopes to oc_t132_acl_probe;
    grant maintain on opencharter_private.signing_envelopes to public;

    if not has_table_privilege('anon', probe_table, table_privileges)
      or not has_any_column_privilege('authenticated', probe_table, column_privileges)
      or has_table_privilege('authenticated', probe_table, 'SELECT')
    then
      raise exception 'Signing owner RLS inventory missed a PUBLIC or inherited column privilege';
    end if;

    raise exception 'Roll back Signing owner RLS privilege probes' using errcode = 'OC132';
  exception when sqlstate 'OC132' then
    null;
  end;

  if to_regrole('oc_t132_acl_probe') is not null
    or has_table_privilege('anon', probe_table, table_privileges)
    or has_any_column_privilege('authenticated', probe_table, column_privileges)
  then
    raise exception 'Signing owner RLS privilege probes did not roll back';
  end if;
end;
$signing_owner_rls$;
