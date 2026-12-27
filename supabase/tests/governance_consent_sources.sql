-- Roll this fixture block back independently of the surrounding suite.
create function pg_temp.assert_consent_sources(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Consent sources assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_consent_sources(
  p_sql text, p_code text, p_case text, p_constraint text default null, p_message_prefix text default null
)
returns void language plpgsql as $$
declare
  failed_constraint text;
  failure_message text;
begin
  execute p_sql;
  raise exception 'Consent sources unexpectedly accepted the operation' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failed_constraint = constraint_name, failure_message = message_text;
  if sqlstate <> p_code
    or (p_constraint is not null and failed_constraint is distinct from p_constraint)
    or (p_message_prefix is not null and not starts_with(failure_message, p_message_prefix)) then
    raise exception 'Consent sources assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.consent_source_insert(p_row jsonb)
returns text language sql as $$
  select format(
    'insert into opencharter_private.governance_consent_sources
      (company_id, revision_id, source_slot, source_mode, document_id, document_version_id,
       sealed_upload_id, sealed_artifact_version_id, sealed_content_binding)
     values (%L,%L,%L,%L,%L,%L,%L,%L,%L)',
    p_row ->> 'company', p_row ->> 'revision', p_row ->> 'slot', p_row ->> 'mode',
    p_row ->> 'document', p_row ->> 'version', p_row ->> 'upload',
    p_row ->> 'artifact', p_row ->> 'binding'
  );
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  away_actor uuid := gen_random_uuid();
  caller uuid := gen_random_uuid();
  standard_approval uuid := gen_random_uuid();
  standard_subject uuid := gen_random_uuid();
  sealed_approval uuid := gen_random_uuid();
  sealed_subject uuid := gen_random_uuid();
  standard_revision uuid := gen_random_uuid();
  sealed_revision uuid := gen_random_uuid();
  away_standard_revision uuid := gen_random_uuid();
  away_sealed_revision uuid := gen_random_uuid();
  replacement uuid := gen_random_uuid();
  withdrawal uuid := gen_random_uuid();
  new_sealed_revision uuid := gen_random_uuid();
  home_grant public.memberships;
  term_version constant timestamptz := '2026-01-05 07:08:09.123456+00';
  key_wrap jsonb := jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  payload jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', '', 'tag', repeat('A', 22));
  standard_docs uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  standard_versions uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  later_version uuid := gen_random_uuid();
  sealed_document uuid := gen_random_uuid();
  sealed_version uuid := gen_random_uuid();
  sealed_upload uuid := gen_random_uuid();
  sealed_artifact uuid := gen_random_uuid();
  sealed_binding bytea := decode(repeat('ab', 32), 'hex');
  sources_table constant text := 'opencharter_private.governance_consent_sources';
  lookup_sig constant text :=
    'opencharter_private.current_governance_consent_sources(uuid, uuid, uuid, integer, uuid)';
  vault_fkey constant text := 'governance_consent_sources_vault_fkey';
  declared_set constant text := 'governance_consent_sources_declared_set';
  shape_check constant text := 'governance_consent_sources_shape';
  first_standard jsonb;
  second_standard jsonb;
  first_sealed jsonb;
  second_sealed jsonb;
  standard_probe text;
  sealed_probe text;
  lookup_probe text;
  changed_binding record;
  rls_phase boolean;
  db_role text;
  app_role text;
  affected integer;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', clock_timestamp(), false
  from unnest(array[actor, away_actor, caller]) as users(id);
  insert into public.companies (id, name)
  values (home, 'Fictional Consent Sources'), (away, 'Fictional Other Consent Sources');
  insert into public.memberships (company_id, user_id, role)
  values (home, actor, 'admin') returning * into home_grant;
  insert into public.memberships (company_id, user_id, role) values (away, away_actor, 'admin');

  insert into public.company_keys (company_id, wrapped_key, created_by)
  values (home, key_wrap, actor), (away, key_wrap, away_actor);
  insert into public.documents (company_id, id, title, folder, workspace_scope, created_by)
  select case when i = 4 then away else home end, standard_docs[i],
    'Fictional Source', 'governance', 'governance', case when i = 4 then away_actor else actor end
  from generate_subscripts(standard_docs, 1) as slots(i);
  insert into public.document_versions
    (company_id, document_id, id, version_number, media_type, size_bytes, content_sha256, encrypted_payload, created_by)
  select d.company_id, d.id, standard_versions[i], 1, 'application/pdf', 0, repeat('0', 64), payload, d.created_by
  from generate_subscripts(standard_docs, 1) as slots(i)
  join public.documents as d on d.id = standard_docs[i];

  with directors as (
    insert into public.people (company_id, name, created_at, updated_at, created_by)
    select m.company_id, 'Fictional Director ' || n, term_version, term_version, m.user_id
    from public.memberships as m cross join generate_series(1, 2) as pair(n)
    where m.company_id in (home, away)
    returning company_id, id, created_by
  )
  insert into public.roles_held (company_id, person_id, kind, title, starts_on, created_at, updated_at, created_by)
  select company_id, id, 'director', 'Fictional Appointment', date '2020-01-01', term_version, term_version, created_by
  from directors;

  insert into opencharter_private.governance_consent_approval_revisions
    (company_id, approval_id, subject_id, id, revision_number, state, content_commitment,
     actor_id, actor_membership_id, actor_membership_updated_at)
  select f.company_id, f.approval_id, f.subject_id, f.revision_id, 1, 'pending', sealed_binding,
    m.user_id, m.id, m.updated_at
  from (values (home, standard_approval, standard_subject, standard_revision),
    (home, sealed_approval, sealed_subject, sealed_revision),
    (away, standard_approval, standard_subject, away_standard_revision),
    (away, sealed_approval, sealed_subject, away_sealed_revision)) as f(company_id, approval_id, subject_id, revision_id)
  join public.memberships as m on m.company_id = f.company_id;

  insert into opencharter_private.governance_consent_requirements
    (company_id, approval_id, subject_id, revision_number, revision_id,
     first_person_id, first_appointment_id, first_appointment_updated_at,
     second_person_id, second_appointment_id, second_appointment_updated_at, source_mode, source_count)
  select r.company_id, r.approval_id, r.subject_id, 1, r.id,
    a.person_id, a.id, a.updated_at, b.person_id, b.id, b.updated_at,
    case when r.approval_id = standard_approval then 'standard' else 'sealed' end,
    case when r.company_id = home then 2 else 1 end
  from opencharter_private.governance_consent_approval_revisions as r
  join public.roles_held as a on a.company_id = r.company_id
  join public.roles_held as b on b.company_id = r.company_id and a.id < b.id
  where r.id in (standard_revision, sealed_revision, away_standard_revision, away_sealed_revision);

  first_standard := jsonb_build_object('company', home, 'revision', standard_revision, 'slot', 1,
    'mode', 'standard', 'document', standard_docs[1], 'version', standard_versions[1]);
  second_standard := first_standard || jsonb_build_object('slot', 2,
    'document', standard_docs[2], 'version', standard_versions[2]);
  first_sealed := jsonb_build_object('company', home, 'revision', sealed_revision, 'slot', 1,
    'mode', 'sealed', 'document', sealed_document, 'version', sealed_version, 'upload', sealed_upload,
    'artifact', sealed_artifact, 'binding', sealed_binding);
  second_sealed := first_sealed || jsonb_build_object('slot', 2, 'document', gen_random_uuid(),
    'version', gen_random_uuid(), 'upload', gen_random_uuid(), 'artifact', gen_random_uuid(),
    'binding', decode(repeat('ac', 32), 'hex'));

  perform pg_temp.assert_consent_sources(not exists (
    select 1 from opencharter_private.current_governance_consent_sources(
      home, standard_approval, standard_subject, 1, standard_revision)), 'empty set is unavailable');
  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(first_standard ||
    jsonb_build_object('version', gen_random_uuid())), '23503', 'unknown Vault version', vault_fkey);
  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(first_standard ||
    jsonb_build_object('version', standard_versions[2])), '23503', 'version of another document', vault_fkey);
  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(first_standard ||
    jsonb_build_object('document', standard_docs[4], 'version', standard_versions[4])),
    '23503', 'real Vault pair in another company', vault_fkey);
  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(first_standard ||
    jsonb_build_object('revision', away_standard_revision)), '23503', 'real declaration in another company',
    'governance_consent_sources_declaration_fkey');
  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(first_standard ||
    jsonb_build_object('revision', sealed_revision)), '23514', 'Vault row cannot satisfy sealed declaration', declared_set);
  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(first_sealed ||
    jsonb_build_object('revision', standard_revision)), '23514', 'sealed row cannot satisfy Vault declaration', declared_set);
  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(first_standard ||
    jsonb_build_object('revision', sealed_revision, 'mode', 'sealed')),
    '23514', 'Vault reference cannot masquerade as a sealed upload', shape_check);
  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(first_sealed ||
    jsonb_build_object('mode', 'standard')), '23514', 'standard rows cannot carry sealed bindings', shape_check);
  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(first_sealed ||
    jsonb_build_object('upload', sealed_version)), '23514', 'upload and source version are separate identities', shape_check);
  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(first_sealed ||
    jsonb_build_object('artifact', null::uuid)), '23514', 'ciphertext version required', shape_check);
  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(first_sealed ||
    jsonb_build_object('binding', decode('ab', 'hex'))), '23514', 'invalid protected binding length', shape_check);

  execute pg_temp.consent_source_insert(first_standard);
  execute pg_temp.consent_source_insert(first_sealed);
  perform pg_temp.assert_consent_sources(not exists (
    select 1 from opencharter_private.current_governance_consent_sources(
      home, standard_approval, standard_subject, 1, standard_revision)) and not exists (
    select 1 from opencharter_private.current_governance_consent_sources(
      home, sealed_approval, sealed_subject, 1, sealed_revision)), 'partial sets are unavailable in both modes');

  insert into public.document_versions
    (company_id, document_id, id, version_number, media_type, size_bytes, content_sha256, encrypted_payload, created_by)
  values (home, standard_docs[1], later_version, 2, 'application/pdf', 0, repeat('1', 64), payload, actor);
  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(first_standard ||
    jsonb_build_object('slot', 2, 'version', later_version)),
    '23505', 'another version of an already bound document is a duplicate', 'governance_consent_sources_pkey');
  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(second_standard || jsonb_build_object('slot', 1)),
    '23505', 'different documents cannot occupy the same slot', 'governance_consent_sources_slot_key');
  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(second_sealed ||
    jsonb_build_object('document', sealed_document)), '23505', 'duplicate sealed document identity',
    'governance_consent_sources_pkey');
  for changed_binding in select * from (values
    ('upload', to_jsonb(sealed_upload), 'governance_consent_sources_upload_key'),
    ('version', to_jsonb(sealed_version), 'governance_consent_sources_sealed_version_key'),
    ('artifact', to_jsonb(sealed_artifact), 'governance_consent_sources_artifact_key'),
    ('binding', to_jsonb(sealed_binding), 'governance_consent_sources_binding_key')
  ) as bindings(field, value, constraint_name)
  loop
    perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(second_sealed ||
      jsonb_build_object(changed_binding.field, changed_binding.value)), '23505', 'reused sealed binding',
      changed_binding.constraint_name);
  end loop;

  execute pg_temp.consent_source_insert(second_standard);
  execute pg_temp.consent_source_insert(second_sealed);
  execute pg_temp.consent_source_insert(first_standard || jsonb_build_object('company', away,
    'revision', away_standard_revision, 'document', standard_docs[4], 'version', standard_versions[4]));
  execute pg_temp.consent_source_insert(first_sealed ||
    jsonb_build_object('company', away, 'revision', away_sealed_revision));

  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(second_standard ||
    jsonb_build_object('slot', 3, 'document', standard_docs[3], 'version', standard_versions[3])),
    '23514', 'cannot add a source beyond the declared count', declared_set);
  perform pg_temp.assert_consent_sources((select count(*) = 2 and count(*) filter (
      where s.document_id = standard_docs[1] and s.document_version_id = standard_versions[1]
        and s.source_mode = 'standard' and s.sealed_upload_id is null) = 1
    from opencharter_private.current_governance_consent_sources(
      home, standard_approval, standard_subject, 1, standard_revision) as s),
    'complete Vault lookup keeps the selected historical version after a newer upload');
  perform pg_temp.assert_consent_sources((select count(*) = 2 and count(*) filter (
      where (s.document_id, s.document_version_id, s.sealed_upload_id, s.sealed_artifact_version_id, s.sealed_content_binding) =
        (sealed_document, sealed_version, sealed_upload, sealed_artifact, sealed_binding) and s.source_mode = 'sealed') = 1
    from opencharter_private.current_governance_consent_sources(
      home, sealed_approval, sealed_subject, 1, sealed_revision) as s),
    'complete sealed lookup pins the upload, source, artifact and content together');
  perform pg_temp.assert_consent_sources(not exists (
    select 1 from opencharter_private.current_governance_consent_sources(
      away, standard_approval, standard_subject, 1, standard_revision)) and not exists (
    select 1 from opencharter_private.current_governance_consent_sources(
      home, sealed_approval, standard_subject, 1, sealed_revision)) and not exists (
    select 1 from opencharter_private.current_governance_consent_sources(
      home, sealed_approval, sealed_subject, 2, sealed_revision)), 'lookup requires exact tenant, subject and revision');
  perform pg_temp.deny_consent_sources(format('update %s set document_version_id = %L', sources_table, later_version),
    '55000', 'owner cannot replace pinned versions');
  perform pg_temp.deny_consent_sources(format('delete from %s', sources_table), '55000', 'owner cannot erase history');

  -- Create pending successors with no sources as valid ACL/RLS insert probes.
  insert into opencharter_private.governance_consent_approval_revisions
    (company_id, approval_id, subject_id, id, revision_number, predecessor_id, state, content_commitment,
     actor_id, actor_membership_id, actor_membership_updated_at)
  values (home, standard_approval, standard_subject, replacement, 2, standard_revision, 'pending', sealed_binding,
      actor, home_grant.id, home_grant.updated_at),
    (home, sealed_approval, sealed_subject, withdrawal, 2, sealed_revision, 'withdrawn', null,
      actor, home_grant.id, home_grant.updated_at);

  perform pg_temp.assert_consent_sources(not exists (
    select 1 from opencharter_private.current_governance_consent_sources(
      home, standard_approval, standard_subject, 1, standard_revision)) and not exists (
    select 1 from opencharter_private.current_governance_consent_sources(
      home, sealed_approval, sealed_subject, 1, sealed_revision)), 'supersession and withdrawal retire complete sets');

  -- An unused source on a retired revision must fail the pending check
  -- before the slot limit check.
  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(second_standard ||
    jsonb_build_object('slot', 3, 'document', standard_docs[3], 'version', standard_versions[3])),
    '23514', 'cannot append to a superseded revision', 'governance_consent_sources_pending');
  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(second_sealed ||
    jsonb_build_object('slot', 3, 'document', gen_random_uuid(), 'version', gen_random_uuid(),
      'upload', gen_random_uuid(), 'artifact', gen_random_uuid(), 'binding', decode(repeat('ad', 32), 'hex'))),
    '23514', 'cannot append to a withdrawn approval', 'governance_consent_sources_pending');

  insert into opencharter_private.governance_consent_approval_revisions
    (company_id, approval_id, subject_id, id, revision_number, predecessor_id, state, content_commitment,
     actor_id, actor_membership_id, actor_membership_updated_at)
  values (home, sealed_approval, sealed_subject, new_sealed_revision, 3, withdrawal, 'pending', sealed_binding,
    actor, home_grant.id, home_grant.updated_at);
  insert into opencharter_private.governance_consent_requirements
    (company_id, approval_id, subject_id, revision_number, revision_id,
     first_person_id, first_appointment_id, first_appointment_updated_at,
     second_person_id, second_appointment_id, second_appointment_updated_at, source_mode, source_count)
  select d.company_id, d.approval_id, d.subject_id, f.revision_number, f.revision_id,
    d.first_person_id, d.first_appointment_id, d.first_appointment_updated_at,
    d.second_person_id, d.second_appointment_id, d.second_appointment_updated_at, d.source_mode, 1
  from opencharter_private.governance_consent_requirements as d
  join (values (standard_revision, 2, replacement), (sealed_revision, 3, new_sealed_revision))
    as f(prior_id, revision_number, revision_id) on f.prior_id = d.revision_id
  where d.company_id = home;

  standard_probe := pg_temp.consent_source_insert(first_standard ||
    jsonb_build_object('revision', replacement, 'version', later_version));
  sealed_probe := pg_temp.consent_source_insert(first_sealed ||
    jsonb_build_object('revision', new_sealed_revision, 'version', gen_random_uuid(), 'upload', gen_random_uuid(),
      'artifact', gen_random_uuid(), 'binding', decode(repeat('ae', 32), 'hex')));
  lookup_probe := format('select * from opencharter_private.current_governance_consent_sources(%L,%L,%L,1,%L)',
    away, sealed_approval, sealed_subject, away_sealed_revision);

  perform pg_temp.deny_consent_sources(pg_temp.consent_source_insert(first_sealed ||
    jsonb_build_object('revision', new_sealed_revision)), '23505', 'renewal cannot reuse a historical sealed upload');
  perform pg_temp.assert_consent_sources((select count(*) = 3 from pg_catalog.pg_trigger
    where tgrelid = sources_table::regclass and tgenabled = 'A' and not tgisinternal
      and tgqual is null and tgnargs = 0
      and ((tgname = 'governance_consent_sources_check' and tgtype = 1 + 4
          and tgfoid = 'opencharter_private.check_governance_consent_source()'::regprocedure)
        or (tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure and (
          (tgname = 'governance_consent_sources_keep_history' and tgtype = 1 + 2 + 8 + 16)
          or (tgname = 'governance_consent_sources_keep_history_on_truncate' and tgtype = 2 + 32))))),
    'insert and history guards are always enabled');
  perform pg_temp.assert_consent_sources((select relrowsecurity
    and not exists (select 1 from aclexplode(relacl) where grantee = 0)
    from pg_catalog.pg_class where oid = sources_table::regclass), 'RLS enabled and no PUBLIC ACL');
  perform pg_temp.assert_consent_sources((select array_agg(polcmd::text order by polcmd::text) = array['a','d','r','w']
    from pg_catalog.pg_policy where polrelid = sources_table::regclass and polpermissive
      and polroles = array[0::oid]
      and case polcmd when 'a' then polqual is null else pg_get_expr(polqual, polrelid) = 'false' end
      and case when polcmd in ('a','w') then pg_get_expr(polwithcheck, polrelid) = 'false' else polwithcheck is null end),
    'four explicit denying policies');

  perform pg_temp.assert_consent_sources((select count(*) = 6 and count(*) filter (where source_mode = 'sealed') = 3
    from opencharter_private.governance_consent_sources where company_id in (home, away)),
    'populated owner control has both modes in both tenants');

  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach rls_phase in array array[false, true] loop
    if rls_phase then
      grant select, insert, update, delete on opencharter_private.governance_consent_sources
        to anon, authenticated, authenticator;
    end if;

    for db_role in select rolname from pg_catalog.pg_roles
      where rolname in ('anon', 'authenticated', 'service_role', 'authenticator')
        and (not rls_phase or not rolbypassrls)
    loop
      if not rls_phase then
        perform pg_temp.assert_consent_sources(not has_table_privilege(db_role, sources_table,
          'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
          and not has_any_column_privilege(db_role, sources_table, 'SELECT, INSERT, UPDATE, REFERENCES')
          and not has_function_privilege(db_role, 'opencharter_private.check_governance_consent_source()', 'EXECUTE')
          and not has_function_privilege(db_role, lookup_sig, 'EXECUTE'), db_role || ' has no private ACLs');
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
          perform pg_temp.assert_consent_sources(opencharter_private.has_role(home, array[app_role]) =
            (app_role <> 'nonmember') and exists (select 1 from public.companies where id = home) = (app_role <> 'nonmember')
            and not exists (select 1 from public.companies where id = away), app_role || ' membership control');
        end if;

        if rls_phase then
          perform pg_temp.assert_consent_sources(not exists (
            select 1 from opencharter_private.governance_consent_sources where company_id = home)
            and not exists (select 1 from opencharter_private.governance_consent_sources where company_id = away),
            app_role || ' same- and other-tenant RLS reads in both modes');
          perform pg_temp.deny_consent_sources(standard_probe, '42501', app_role || ' standard RLS insert', null,
            'new row violates row-level security policy');
          perform pg_temp.deny_consent_sources(sealed_probe, '42501', app_role || ' sealed RLS insert', null,
            'new row violates row-level security policy');
          update opencharter_private.governance_consent_sources set source_slot = 8;
          get diagnostics affected = row_count;
          perform pg_temp.assert_consent_sources(affected = 0, app_role || ' RLS update');
          delete from opencharter_private.governance_consent_sources;
          get diagnostics affected = row_count;
          perform pg_temp.assert_consent_sources(affected = 0, app_role || ' RLS delete');
          perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', caller)::text, true);
          perform pg_temp.assert_consent_sources(not exists (
            select 1 from opencharter_private.governance_consent_sources), app_role || ' forged worker claim');
          set local row_security = off;
          perform pg_temp.deny_consent_sources(format('select * from %s', sources_table),
            '42501', app_role || ' cannot disable RLS', null, 'query would be affected by row-level security policy');
        else
          perform pg_temp.deny_consent_sources(format('select * from %s where company_id = %L', sources_table, home),
            '42501', app_role || ' same-tenant ACL read', null, 'permission denied for table');
          perform pg_temp.deny_consent_sources(format('select * from %s where company_id = %L', sources_table, away),
            '42501', app_role || ' other-tenant ACL read', null, 'permission denied for table');
          perform pg_temp.deny_consent_sources(lookup_probe, '42501', app_role || ' private lookup ACL', null,
            'permission denied for function');
          perform pg_temp.deny_consent_sources(standard_probe, '42501', app_role || ' standard ACL insert', null,
            'permission denied for table');
          perform pg_temp.deny_consent_sources(sealed_probe, '42501', app_role || ' sealed ACL insert', null,
            'permission denied for table');
          perform pg_temp.deny_consent_sources(format('update %s set source_slot = 8', sources_table),
            '42501', app_role || ' ACL update', null, 'permission denied for table');
          perform pg_temp.deny_consent_sources(format('delete from %s', sources_table),
            '42501', app_role || ' ACL delete', null, 'permission denied for table');
        end if;
        set local row_security = on;
        reset role;
      end loop;
    end loop;
  end loop;

  execute standard_probe;
  update public.memberships set workspace_scopes = workspace_scopes where company_id = home and id = home_grant.id;
  perform pg_temp.deny_consent_sources(sealed_probe, '23503', 'unchanged roles and scopes still require the exact grant version',
    'governance_consent_sources_admin');
  perform pg_temp.assert_consent_sources((select count(*) = 7 and count(*) filter (
      where revision_id = standard_revision and document_version_id = standard_versions[1]) = 1
    and count(*) filter (where revision_id = sealed_revision and sealed_content_binding = sealed_binding) = 1
    from opencharter_private.governance_consent_sources where company_id in (home, away)),
    'existing historical source bindings survive replacement, withdrawal and grant changes');

  raise exception 'Roll back consent sources fixtures' using errcode = 'OC204';
exception when sqlstate 'OC204' then
  null;
end;
$$;
