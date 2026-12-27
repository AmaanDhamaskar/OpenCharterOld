-- Fixtures and temporary grants are rolled back independently of other suites.
create function pg_temp.assert_review_terms(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Review terms assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_review_terms(
  p_sql text, p_code text, p_case text, p_constraint text default null, p_message_prefix text default null
)
returns void language plpgsql as $$
declare
  failed_constraint text;
  failure_message text;
begin
  execute p_sql;
  raise exception 'Unexpected review terms success' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failed_constraint = constraint_name, failure_message = message_text;
  if sqlstate <> p_code
    or (p_constraint is not null and failed_constraint is distinct from p_constraint)
    or (p_message_prefix is not null and not starts_with(failure_message, p_message_prefix)) then
    raise exception 'Review terms assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.review_terms_insert(p_terms jsonb)
returns text language sql as $$
  select format('insert into opencharter_private.signing_review_terms (%s) values (%s)',
    string_agg(format('%I', key), ', ' order by key),
    string_agg(format('%L', value), ', ' order by key))
  from jsonb_each_text(p_terms);
$$;

create function pg_temp.review_terms_current(p_terms jsonb, p_time timestamptz default clock_timestamp())
returns boolean language sql as $$
  select exists (
    select 1 from opencharter_private.current_signing_review_terms(
      (p_terms ->> 'company_id')::uuid, (p_terms ->> 'envelope_id')::uuid,
      (p_terms ->> 'review_revision_id')::uuid, (p_terms ->> 'review_revision_number')::integer, p_time
    )
  );
$$;

create function pg_temp.review_terms_fixture(
  p_tenant uuid, p_reviewer public.memberships, p_purpose text, p_mode text,
  p_assembler public.memberships default null, p_envelope uuid default null, p_revision_number integer default 1
)
returns jsonb language plpgsql as $$
declare
  envelope uuid := coalesce(p_envelope, gen_random_uuid());
  revision uuid := gen_random_uuid();
begin
  if p_envelope is null then
    insert into opencharter_private.signing_envelopes (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
    values (p_tenant, envelope, p_purpose, p_mode,
      case when p_mode = 'standard' then 1 end,
      case when p_mode = 'standard' then jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
        'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)) end);
  end if;
  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters, recipient_routing)
  values (p_tenant, envelope, revision, p_revision_number, p_mode, decode(repeat('00', 32), 'hex'),
    case when p_mode = 'sealed' then jsonb_build_object('version', 1, 'iterations', 600000, 'salt', repeat('0', 32)) end,
    'parallel');
  update opencharter_private.signing_envelopes
  set state = 'reviewed', current_review_revision_id = revision, current_review_revision_number = p_revision_number
  where (company_id, id) = (p_tenant, envelope);

  return jsonb_build_object('company_id', p_tenant, 'envelope_id', envelope, 'review_revision_id', revision,
    'review_revision_number', p_revision_number, 'purpose', p_purpose, 'mode', p_mode, 'reviewer_id', p_reviewer.user_id,
    'reviewer_membership_id', p_reviewer.id, 'reviewer_membership_updated_at', p_reviewer.updated_at,
    'expires_at', clock_timestamp() + interval '1 day', 'disclosure_version', 1, 'access_logging_version', 1,
    'electronic_consent_version', case when p_purpose = 'signing' then 1 end,
    'private_evidence_retention_version', case when p_purpose = 'signing' then 1 end,
    'assembler_id', p_assembler.user_id, 'assembler_membership_id', p_assembler.id,
    'assembler_membership_updated_at', p_assembler.updated_at);
end;
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  home_admin uuid := gen_random_uuid();
  away_admin uuid := gen_random_uuid();
  assembler uuid := gen_random_uuid();
  caller uuid := gen_random_uuid();
  home_grant public.memberships;
  away_grant public.memberships;
  assembler_grant public.memberships;
  caller_grant public.memberships;
  replacement_grant public.memberships;
  tenant uuid;
  profile record;
  standard_terms jsonb;
  sealed_terms jsonb;
  viewer_terms jsonb;
  probe_terms jsonb;
  successor jsonb;
  expiry timestamptz;
  home_envelope uuid;
  home_revision uuid;
  terminal_state text;
  column_name text;
  target_table text;
  table_name text;
  terms_table constant text := 'opencharter_private.signing_review_terms';
  policy_table constant text := 'opencharter_private.signing_review_policy_versions';
  lookup_sig constant text :=
    'opencharter_private.current_signing_review_terms(uuid, uuid, uuid, integer, timestamptz)';
  insert_sig constant text := 'opencharter_private.check_signing_review_terms_insert()';
  binding_check constant text := 'signing_review_terms_current';
  probe_insert text;
  probe_lookup text;
  db_role text;
  app_role text;
  rls_phase boolean;
  affected integer;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', clock_timestamp(), false
  from unnest(array[home_admin, away_admin, assembler, caller]) as users(id);
  insert into public.companies (id, name) values (home, 'Fictional Home'), (away, 'Fictional Away');
  insert into public.memberships (company_id, user_id, role, updated_at)
    values (home, home_admin, 'admin', '2026-01-05 07:08:09.123456+00') returning * into home_grant;
  insert into public.memberships (company_id, user_id, role, updated_at)
    values (away, away_admin, 'admin', '2026-01-05 07:08:09.654321+00') returning * into away_grant;
  insert into public.memberships (company_id, user_id, role)
    values (home, assembler, 'admin') returning * into assembler_grant;
  insert into public.memberships (company_id, user_id, role)
    values (home, caller, 'member') returning * into caller_grant;

  foreach tenant in array array[home, away] loop
    insert into public.company_keys (company_id, wrapped_key, created_by)
    values (tenant, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
      'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)), case when tenant = home then home_admin else away_admin end);
    for profile in select * from (values ('signing', 'standard'), ('signing', 'sealed'), ('secure-send', 'standard'))
      as profiles(purpose, mode)
    loop
      insert into opencharter_private.signing_review_policy_versions (company_id, purpose, mode, kind, version)
      values (tenant, profile.purpose, profile.mode, 'disclosure', 1),
        (tenant, profile.purpose, profile.mode, 'access-logging', 1);
      if profile.purpose = 'signing' then
        insert into opencharter_private.signing_review_policy_versions (company_id, purpose, mode, kind, version, retention_days)
        values (tenant, profile.purpose, profile.mode, 'private-evidence-retention', 1, 90),
          (tenant, profile.purpose, profile.mode, 'electronic-consent', 1, null);
      end if;
    end loop;
  end loop;

  standard_terms := pg_temp.review_terms_fixture(home, home_grant, 'signing', 'standard');
  sealed_terms := pg_temp.review_terms_fixture(home, home_grant, 'signing', 'sealed', assembler_grant);
  viewer_terms := pg_temp.review_terms_fixture(away, away_grant, 'secure-send', 'standard');
  home_envelope := (standard_terms ->> 'envelope_id')::uuid;
  home_revision := (standard_terms ->> 'review_revision_id')::uuid;
  expiry := (standard_terms ->> 'expires_at')::timestamptz;

  perform pg_temp.assert_review_terms(not pg_temp.review_terms_current(standard_terms), 'review without terms is ineligible');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms ||
    jsonb_build_object('review_revision_number', 2)), '23503', 'GUID and number must match', 'signing_review_terms_revision_fkey');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms ||
    jsonb_build_object('review_revision_id', sealed_terms ->> 'review_revision_id')),
    '23503', 'review must belong to the exact envelope', 'signing_review_terms_revision_fkey');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms ||
    jsonb_build_object('company_id', away, 'reviewer_membership_id', away_grant.id)),
    '23503', 'review and envelope must belong to the same tenant');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms ||
    jsonb_build_object('reviewer_membership_id', away_grant.id)),
    '23503', 'cross-tenant reviewer grant', 'signing_review_terms_reviewer_fkey');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(sealed_terms ||
    jsonb_build_object('assembler_id', away_admin, 'assembler_membership_id', away_grant.id,
      'assembler_membership_updated_at', away_grant.updated_at)),
    '23503', 'cross-tenant assembler grant', 'signing_review_terms_assembler_fkey');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms ||
    jsonb_build_object('reviewer_membership_id', gen_random_uuid())),
    '23503', 'missing reviewer grant', 'signing_review_terms_reviewer_fkey');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(sealed_terms ||
    jsonb_build_object('assembler_membership_id', gen_random_uuid())),
    '23503', 'missing assembler grant', 'signing_review_terms_assembler_fkey');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms ||
    jsonb_build_object('reviewer_id', assembler)), '23514', 'crossed identity in the same tenant', binding_check);
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms ||
    jsonb_build_object('reviewer_membership_updated_at', home_grant.updated_at - interval '1 microsecond')),
    '23514', 'full reviewer membership version is required', binding_check);
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(sealed_terms ||
    jsonb_build_object('assembler_membership_updated_at', assembler_grant.updated_at - interval '1 microsecond')),
    '23514', 'full assembler membership version is required', binding_check);
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(sealed_terms ||
    jsonb_build_object('assembler_id', caller_grant.user_id, 'assembler_membership_id', caller_grant.id,
      'assembler_membership_updated_at', caller_grant.updated_at)),
    '23514', 'a live nonadministrator cannot assemble', binding_check);

  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms ||
    jsonb_build_object('expires_at', clock_timestamp())), '23514', 'expiry must be in the future', binding_check);
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms ||
    jsonb_build_object('expires_at', 'infinity')), '23514', 'expiry must be finite');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms ||
    jsonb_build_object('electronic_consent_version', null)),
    '23514', 'signing requires electronic consent terms', 'signing_review_terms_purpose');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms ||
    jsonb_build_object('private_evidence_retention_version', null)),
    '23514', 'signing requires retention terms', 'signing_review_terms_purpose');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(viewer_terms ||
    jsonb_build_object('electronic_consent_version', 1)),
    '23514', 'secure send excludes signing consent terms', 'signing_review_terms_purpose');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(viewer_terms ||
    jsonb_build_object('private_evidence_retention_version', 1)),
    '23514', 'secure send excludes signing evidence retention', 'signing_review_terms_purpose');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(viewer_terms ||
    jsonb_build_object('mode', 'sealed', 'assembler_id', away_grant.user_id,
      'assembler_membership_id', away_grant.id, 'assembler_membership_updated_at', away_grant.updated_at)),
    '23514', 'secure send requires standard mode', 'signing_review_terms_purpose');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(sealed_terms ||
    jsonb_build_object('assembler_id', null)), '23514', 'sealed signing requires complete assembler authority',
    'signing_review_terms_assembler');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms ||
    jsonb_build_object('assembler_id', assembler, 'assembler_membership_id', assembler_grant.id,
      'assembler_membership_updated_at', assembler_grant.updated_at)),
    '23514', 'standard signing cannot designate an assembler', 'signing_review_terms_assembler');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms ||
    jsonb_build_object('disclosure_version', 2)), '23503', 'unknown disclosure version', 'signing_review_terms_disclosure_fkey');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms ||
    jsonb_build_object('access_logging_version', 2)),
    '23503', 'unknown access logging version', 'signing_review_terms_access_logging_fkey');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms ||
    jsonb_build_object('electronic_consent_version', 2)),
    '23503', 'unknown consent version', 'signing_review_terms_electronic_consent_fkey');

  insert into opencharter_private.signing_review_policy_versions (company_id, purpose, mode, kind, version, retention_days)
  values (away, 'signing', 'standard', 'private-evidence-retention', 2, 180),
    (home, 'signing', 'sealed', 'private-evidence-retention', 2, 180);
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms ||
    jsonb_build_object('private_evidence_retention_version', 2)),
    '23503', 'policy version from another tenant or profile', 'signing_review_terms_private_retention_fkey');
  perform pg_temp.deny_review_terms(format('insert into %s (company_id, purpose, mode, kind, version, retention_days)
    values (%L, %L, %L, %L, 3, 0)', policy_table, home, 'signing', 'standard', 'private-evidence-retention'),
    '23514', 'retention version requires a positive period', 'signing_review_policy_definition');
  perform pg_temp.deny_review_terms(format('insert into %s (company_id, purpose, mode, kind, version)
    values (%L, %L, %L, %L, 1)', policy_table, away, 'secure-send', 'standard', 'electronic-consent'),
    '23514', 'policy catalog excludes signing consent for secure send', 'signing_review_policy_definition');

  execute pg_temp.review_terms_insert(standard_terms);
  execute pg_temp.review_terms_insert(sealed_terms);
  execute pg_temp.review_terms_insert(viewer_terms);
  perform pg_temp.assert_review_terms(pg_temp.review_terms_current(standard_terms)
    and pg_temp.review_terms_current(sealed_terms) and pg_temp.review_terms_current(viewer_terms),
    'all three supported profiles resolve and three independent reviews are eligible');
  perform pg_temp.assert_review_terms(pg_temp.review_terms_current(standard_terms, expiry - interval '1 microsecond')
    and not pg_temp.review_terms_current(standard_terms, expiry)
    and not pg_temp.review_terms_current(standard_terms, expiry + interval '1 microsecond')
    and not pg_temp.review_terms_current(standard_terms, null)
    and not pg_temp.review_terms_current(standard_terms, '-infinity'),
    'strict expiry at a finite trusted operation instant');
  perform pg_temp.assert_review_terms((select reviewer_membership_updated_at =
      timestamptz '2026-01-05 02:08:09.123456-05:00'
    from opencharter_private.signing_review_terms where (company_id, envelope_id) = (home, home_envelope)),
    'historical membership version retains exact UTC instant');
  perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(standard_terms), '23505', 'review terms cannot be repeated');

  begin
    update public.memberships set workspace_scopes = workspace_scopes where id = assembler_grant.id;
    perform pg_temp.assert_review_terms(not pg_temp.review_terms_current(sealed_terms)
      and pg_temp.review_terms_current(standard_terms), 'a same-role assembler edit invalidates only sealed terms');
    probe_terms := pg_temp.review_terms_fixture(home, home_grant, 'signing', 'sealed', assembler_grant);
    perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(probe_terms), '23514', 'assembler edit blocks insert', binding_check);
    raise exception 'Roll back assembler edit' using errcode = 'OC771';
  exception when sqlstate 'OC771' then
    null;
  end;
  begin
    update public.memberships set workspace_scopes = workspace_scopes where id = home_grant.id;
    perform pg_temp.assert_review_terms(not pg_temp.review_terms_current(standard_terms)
      and not pg_temp.review_terms_current(sealed_terms) and pg_temp.review_terms_current(viewer_terms),
      'a same-role reviewer edit invalidates only terms that depend on the grant');
    probe_terms := pg_temp.review_terms_fixture(home, home_grant, 'signing', 'standard');
    perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(probe_terms), '23514', 'reviewer edit blocks insert', binding_check);
    raise exception 'Roll back reviewer edit' using errcode = 'OC772';
  exception when sqlstate 'OC772' then
    null;
  end;
  begin
    delete from public.memberships where id = assembler_grant.id;
    insert into public.memberships (company_id, user_id, role, updated_at)
    values (home, assembler, 'admin', assembler_grant.updated_at) returning * into replacement_grant;
    perform pg_temp.assert_review_terms(not pg_temp.review_terms_current(sealed_terms)
      and replacement_grant.id <> assembler_grant.id
      and exists (select 1 from opencharter_private.signing_review_terms
        where company_id = home and assembler_membership_id = assembler_grant.id),
      'assembler replacement cannot reuse the historical authority');
    probe_terms := pg_temp.review_terms_fixture(home, home_grant, 'signing', 'sealed', assembler_grant);
    perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(probe_terms), '23514', 'removed assembler blocks insert', binding_check);
    raise exception 'Roll back assembler removal' using errcode = 'OC773';
  exception when sqlstate 'OC773' then
    null;
  end;
  begin
    delete from public.memberships where id = home_grant.id;
    perform pg_temp.assert_review_terms(not pg_temp.review_terms_current(standard_terms)
      and exists (select 1 from opencharter_private.signing_review_terms
        where (company_id, envelope_id, reviewer_membership_id) = (home, home_envelope, home_grant.id)),
      'reviewer removal leaves historical terms in place');
    probe_terms := pg_temp.review_terms_fixture(home, home_grant, 'signing', 'standard');
    perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(probe_terms), '23514', 'removed reviewer blocks insert', binding_check);
    raise exception 'Roll back reviewer removal' using errcode = 'OC774';
  exception when sqlstate 'OC774' then
    null;
  end;

  begin
    successor := pg_temp.review_terms_fixture(home, home_grant, 'signing', 'standard', null, home_envelope, 2);
    perform pg_temp.assert_review_terms(not pg_temp.review_terms_current(standard_terms)
      and not pg_temp.review_terms_current(successor), 'successor without terms still retires prior terms');
    update opencharter_private.signing_envelopes
    set current_review_revision_id = home_revision, current_review_revision_number = 1
    where (company_id, id) = (home, home_envelope);
    perform pg_temp.assert_review_terms(not pg_temp.review_terms_current(standard_terms),
      'reselecting a replaced review does not restore eligibility');
    perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(successor),
      '23514', 'a noncurrent or retired review cannot acquire terms', binding_check);
    raise exception 'Roll back review replacement' using errcode = 'OC775';
  exception when sqlstate 'OC775' then
    null;
  end;
  foreach terminal_state in array array['declined', 'revoked', 'expired', 'completed'] loop
    begin
      update opencharter_private.signing_envelopes set state = terminal_state
      where (company_id, id) = (home, home_envelope);
      perform pg_temp.assert_review_terms(pg_temp.review_terms_current(standard_terms) = (terminal_state = 'completed'),
        terminal_state || ' has the T56 structural eligibility rule');
      update opencharter_private.signing_envelopes set state = 'reviewed', retired_consent_review_revision_number = 0
      where (company_id, id) = (home, home_envelope);
      perform pg_temp.assert_review_terms(not pg_temp.review_terms_current(standard_terms),
        terminal_state || ' cannot be reversed into active eligibility');
      raise exception 'Roll back terminal state' using errcode = 'OC776';
    exception when sqlstate 'OC776' then
      null;
    end;
  end loop;
  begin
    update opencharter_private.signing_envelopes
    set state = 'draft', current_review_revision_id = null, current_review_revision_number = null
    where (company_id, id) = (home, home_envelope);
    update opencharter_private.signing_envelopes
    set state = 'reviewed', current_review_revision_id = home_revision, current_review_revision_number = 1
    where (company_id, id) = (home, home_envelope);
    perform pg_temp.assert_review_terms(not pg_temp.review_terms_current(standard_terms),
      'clearing and restoring the pointer cannot revive a review');
    raise exception 'Roll back pointer reset' using errcode = 'OC777';
  exception when sqlstate 'OC777' then
    null;
  end;

  -- Populate both tables and use valid owner inserts as controls for ACL/RLS probes.
  probe_terms := pg_temp.review_terms_fixture(home, home_grant, 'signing', 'standard');
  begin
    update opencharter_private.signing_envelopes set state = 'sent'
    where (company_id, id) = (home, (probe_terms ->> 'envelope_id')::uuid);
    perform pg_temp.deny_review_terms(pg_temp.review_terms_insert(probe_terms),
      '23514', 'terms cannot be added after send', binding_check);
    raise exception 'Roll back sent state' using errcode = 'OC778';
  exception when sqlstate 'OC778' then
    null;
  end;
  probe_lookup := format('select * from opencharter_private.current_signing_review_terms(%L, %L, %L, 1, clock_timestamp())',
    home, probe_terms ->> 'envelope_id', probe_terms ->> 'review_revision_id');
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;

  foreach target_table in array array[terms_table, policy_table] loop
    table_name := split_part(target_table, '.', 2);
    column_name := case when target_table = terms_table then 'disclosure_version' else 'version' end;
    probe_insert := case when target_table = terms_table then pg_temp.review_terms_insert(probe_terms)
      else format('insert into %s (company_id, purpose, mode, kind, version, retention_days)
        values (%L, %L, %L, %L, 2, 180)', target_table, home, 'signing', 'standard', 'private-evidence-retention')
      end;
    perform pg_temp.deny_review_terms(format('update %s set %I = 1', target_table, column_name),
      '55000', table_name || ' owner cannot update history');
    perform pg_temp.deny_review_terms(format('delete from %s', target_table),
      '55000', table_name || ' owner cannot delete history');
    perform pg_temp.assert_review_terms((select count(*) = 2 from pg_catalog.pg_trigger
      where tgrelid = target_table::regclass and not tgisinternal and tgenabled = 'A' and tgqual is null and tgnargs = 0
        and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
        and ((tgname = table_name || '_keep_history' and tgtype = 1 + 2 + 8 + 16)
          or (tgname = table_name || '_keep_history_on_truncate' and tgtype = 2 + 32))),
      table_name || ' immutable history trigger metadata');
    perform pg_temp.assert_review_terms((select relrowsecurity
      and not exists (select 1 from aclexplode(relacl) where grantee = 0)
      from pg_catalog.pg_class where oid = target_table::regclass), table_name || ' RLS and PUBLIC ACL');
    perform pg_temp.assert_review_terms((select array_agg(polcmd::text order by polcmd::text) = array['a','d','r','w']
      from pg_catalog.pg_policy where polrelid = target_table::regclass and polpermissive and polroles = array[0::oid]
        and case polcmd when 'a' then polqual is null else pg_get_expr(polqual, polrelid) = 'false' end
        and case when polcmd in ('a','w') then pg_get_expr(polwithcheck, polrelid) = 'false' else polwithcheck is null end),
      table_name || ' four explicit denying policies');
    execute format('select count(*) from %s where company_id = %L', target_table, home) into affected;
    perform pg_temp.assert_review_terms(affected > 0, table_name || ' populated owner home control');
    execute format('select count(*) from %s where company_id = %L', target_table, away) into affected;
    perform pg_temp.assert_review_terms(affected > 0, table_name || ' populated owner away control');

    foreach rls_phase in array array[false, true] loop
      if rls_phase then
        for db_role in select rolname from pg_catalog.pg_roles
          where rolname in ('anon', 'authenticated', 'service_role', 'authenticator') and not rolbypassrls
        loop
          execute format('grant select, insert, update, delete on %s to %I', target_table, db_role);
        end loop;
      end if;
      for db_role in select rolname from pg_catalog.pg_roles
        where rolname in ('anon', 'authenticated', 'service_role', 'authenticator')
          and (not rls_phase or not rolbypassrls)
      loop
        if not rls_phase then
          perform pg_temp.assert_review_terms(not has_table_privilege(db_role, target_table,
            'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
            and not has_any_column_privilege(db_role, target_table, 'SELECT, INSERT, UPDATE, REFERENCES')
            and not has_function_privilege(db_role, lookup_sig, 'EXECUTE')
            and not has_function_privilege(db_role, insert_sig, 'EXECUTE'),
            table_name || ' explicit private ACLs for ' || db_role);
        end if;
        for app_role in select unnest(case when db_role = 'authenticated'
          then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array[db_role] end)
        loop
          if db_role = 'authenticated' then
            if app_role = 'nonmember' then
              delete from public.memberships where (company_id, user_id) = (home, caller);
            else
              insert into public.memberships (company_id, user_id, role) values (home, caller, app_role)
              on conflict (company_id, user_id) do update set role = excluded.role;
            end if;
          end if;
          perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', caller)::text, true);
          execute format('set local role %I', db_role);
          if db_role = 'authenticated' then
            perform pg_temp.assert_review_terms(opencharter_private.has_role(home, array[app_role]) = (app_role <> 'nonmember')
              and not opencharter_private.has_role(away, array[app_role]), app_role || ' tenant membership control');
          end if;
          if rls_phase then
            execute format('select count(*) from %s where company_id in (%L, %L)', target_table, home, away) into affected;
            perform pg_temp.assert_review_terms(affected = 0, app_role || ' same- and other-tenant RLS reads');
            perform pg_temp.deny_review_terms(probe_insert, '42501', app_role || ' RLS insert', null,
              'new row violates row-level security policy');
            execute format('update %s set %I = 1', target_table, column_name);
            get diagnostics affected = row_count;
            perform pg_temp.assert_review_terms(affected = 0, app_role || ' RLS update');
            execute format('delete from %s', target_table);
            get diagnostics affected = row_count;
            perform pg_temp.assert_review_terms(affected = 0, app_role || ' RLS delete');
            set local row_security = off;
            perform pg_temp.deny_review_terms(format('select * from %s', target_table),
              '42501', app_role || ' cannot disable RLS', null, 'query would be affected by row-level security policy');
          else
            perform pg_temp.deny_review_terms(format('select * from %s where company_id = %L', target_table, home),
              '42501', app_role || ' home ACL read', null, 'permission denied for table');
            perform pg_temp.deny_review_terms(format('select * from %s where company_id = %L', target_table, away),
              '42501', app_role || ' away ACL read', null, 'permission denied for table');
            perform pg_temp.deny_review_terms(probe_insert, '42501', app_role || ' ACL insert', null, 'permission denied for table');
            perform pg_temp.deny_review_terms(format('update %s set %I = 1', target_table, column_name),
              '42501', app_role || ' ACL update', null, 'permission denied for table');
            perform pg_temp.deny_review_terms(format('delete from %s', target_table),
              '42501', app_role || ' ACL delete', null, 'permission denied for table');
            perform pg_temp.deny_review_terms(probe_lookup, '42501', app_role || ' private lookup ACL', null,
              'permission denied for function');
          end if;
          set local row_security = on;
          reset role;
        end loop;
      end loop;
    end loop;
    execute probe_insert;
  end loop;

  perform pg_temp.assert_review_terms(pg_temp.review_terms_current(probe_terms),
    'owner can insert and resolve the exact terms that were denied to callers');
  perform pg_temp.assert_review_terms((
    select p.retention_days = 90 from opencharter_private.signing_review_terms as t
    join opencharter_private.signing_review_policy_versions as p
      on (p.company_id, p.purpose, p.mode, p.kind, p.version) =
        (t.company_id, t.purpose, t.mode, t.private_evidence_retention_kind, t.private_evidence_retention_version)
    where (t.company_id, t.envelope_id, t.review_revision_id) = (home, home_envelope, home_revision)
  ), 'adding a retention version preserves the historical terms and resolution');
  perform pg_temp.deny_review_terms(format('insert into %s (company_id, purpose, mode, kind, version, retention_days)
    values (%L, %L, %L, %L, 1, 180)', policy_table, home, 'signing', 'standard', 'private-evidence-retention'),
    '23505', 'existing policy version cannot be reused');
  perform pg_temp.assert_review_terms((select count(*) = 4 and bool_and(state = 'reviewed')
    from opencharter_private.signing_envelopes where company_id in (home, away))
    and not exists (select 1 from opencharter_private.signing_events where company_id in (home, away))
    and not exists (select 1 from opencharter_private.signing_guest_invitations where company_id in (home, away))
    and (select count(*) = 2 and bool_and(not prosecdef) from pg_catalog.pg_proc
      where oid in (lookup_sig::regprocedure, insert_sig::regprocedure)),
    'terms uses private invoker code and creates no decision, state transition, event or guest authority');

  raise exception 'Roll back signing review terms fixtures' using errcode = 'OC779';
exception when sqlstate 'OC779' then
  null;
end;
$$;
