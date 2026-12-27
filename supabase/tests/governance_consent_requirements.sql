-- Roll back this fixture block independently of the surrounding suite.
create function pg_temp.assert_consent_requirements(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Consent requirements assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_consent_requirements(
  p_sql text, p_code text, p_case text, p_constraint text default null, p_message_prefix text default null
)
returns void language plpgsql as $$
declare
  failed_constraint text;
  failure_message text;
begin
  execute p_sql;
  raise exception 'Consent requirements unexpectedly accepted the operation' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failed_constraint = constraint_name, failure_message = message_text;
  if sqlstate <> p_code
    or (p_constraint is not null and failed_constraint is distinct from p_constraint)
    or (p_message_prefix is not null and not starts_with(failure_message, p_message_prefix)) then
    raise exception 'Consent requirements assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.consent_requirements_insert(p_row jsonb)
returns text language sql as $$
  select format(
    'insert into opencharter_private.governance_consent_requirements
       (company_id, approval_id, subject_id, revision_number, revision_id,
        first_person_id, first_appointment_id, first_appointment_updated_at,
        second_person_id, second_appointment_id, second_appointment_updated_at, source_mode, source_count)
     values (%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)',
    p_row ->> 'company_id', p_row ->> 'approval_id', p_row ->> 'subject_id', p_row ->> 'revision_number',
    p_row ->> 'revision_id', p_row ->> 'first_person_id', p_row ->> 'first_appointment_id',
    p_row ->> 'first_appointment_updated_at', p_row ->> 'second_person_id', p_row ->> 'second_appointment_id',
    p_row ->> 'second_appointment_updated_at', p_row ->> 'source_mode', p_row ->> 'source_count'
  );
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  away_actor uuid := gen_random_uuid();
  caller uuid := gen_random_uuid();
  membership public.memberships;
  away_membership public.memberships;
  first_person uuid := gen_random_uuid();
  second_person uuid := gen_random_uuid();
  third_person uuid := gen_random_uuid();
  away_first_person uuid := gen_random_uuid();
  away_second_person uuid := gen_random_uuid();
  first_appointment uuid := gen_random_uuid();
  second_appointment uuid := gen_random_uuid();
  third_appointment uuid := gen_random_uuid();
  repeat_appointment uuid := gen_random_uuid();
  officer_appointment uuid := gen_random_uuid();
  away_first_appointment uuid := gen_random_uuid();
  away_second_appointment uuid := gen_random_uuid();
  version constant timestamptz := '2026-01-05 07:08:09.123456+00';
  next_version constant timestamptz := version + interval '1 microsecond';
  approval uuid := gen_random_uuid();
  subject uuid := gen_random_uuid();
  first_revision uuid := gen_random_uuid();
  second_revision uuid := gen_random_uuid();
  withdrawn_revision uuid := gen_random_uuid();
  new_revision uuid := gen_random_uuid();
  away_revision uuid := gen_random_uuid();
  commitment constant bytea := decode(repeat('ab', 32), 'hex');
  document_id uuid := gen_random_uuid();
  evidence_id uuid := gen_random_uuid();
  contact_id uuid := gen_random_uuid();
  contact_revision uuid := gen_random_uuid();
  key_wrap jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  requirements_table constant text := 'opencharter_private.governance_consent_requirements';
  declaration_sig constant text :=
    'opencharter_private.current_governance_consent_declaration(uuid, uuid, uuid, integer, uuid)';
  revision_fk constant text := 'governance_consent_requirements_revision_fkey';
  director_check constant text := 'governance_consent_requirements_directors';
  distinct_check constant text := 'governance_consent_requirements_distinct';
  count_check constant text := 'governance_consent_requirements_count';
  admin_check constant text := 'governance_consent_requirements_admin';
  pending_check constant text := 'governance_consent_requirements_pending';
  standard jsonb;
  sealed jsonb;
  candidate jsonb;
  role_probe text;
  read_probe text;
  fixture record;
  rls_phase boolean;
  db_role text;
  app_role text;
  affected integer;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', clock_timestamp(), false
  from unnest(array[actor, away_actor, caller]) as users(id);
  insert into public.companies (id, name)
  values (home, 'Fictional Consent Requirements'), (away, 'Fictional Other Requirements');
  insert into public.memberships (company_id, user_id, role)
  values (home, actor, 'admin') returning * into membership;
  insert into public.memberships (company_id, user_id, role)
  values (away, away_actor, 'admin') returning * into away_membership;

  insert into public.people (company_id, id, name, created_at, updated_at, created_by)
  values (home, first_person, 'Fictional First Director', version, version, actor),
    (home, second_person, 'Fictional Second Director', version, version, actor),
    (home, third_person, 'Fictional Third Director', version, version, actor),
    (away, away_first_person, 'Fictional First Director', version, version, away_actor),
    (away, away_second_person, 'Fictional Second Director', version, version, away_actor);

  insert into public.roles_held (company_id, id, person_id, kind, title, starts_on, created_at, updated_at, created_by)
  select f.company_id, f.id, f.person_id, f.kind, 'Fictional Appointment',
    date '2020-01-01', version, version, f.actor_id
  from (values (home, first_appointment, first_person, 'director', actor),
    (home, second_appointment, second_person, 'director', actor),
    (home, third_appointment, third_person, 'director', actor),
    (home, repeat_appointment, first_person, 'director', actor),
    (home, officer_appointment, first_person, 'officer', actor),
    (away, away_first_appointment, away_first_person, 'director', away_actor),
    (away, away_second_appointment, away_second_person, 'director', away_actor)
  ) as f(company_id, id, person_id, kind, actor_id);

  insert into opencharter_private.governance_consent_approval_revisions
    (company_id, approval_id, subject_id, id, revision_number, state, content_commitment,
     actor_id, actor_membership_id, actor_membership_updated_at)
  values (home, approval, subject, first_revision, 1, 'pending', commitment, actor, membership.id, membership.updated_at),
    (away, approval, subject, away_revision, 1, 'pending', commitment, away_actor, away_membership.id, away_membership.updated_at);

  standard := jsonb_build_object('company_id', home, 'approval_id', approval, 'subject_id', subject,
    'revision_number', 1, 'revision_id', first_revision, 'first_person_id', first_person,
    'first_appointment_id', first_appointment, 'first_appointment_updated_at', version,
    'second_person_id', second_person, 'second_appointment_id', second_appointment,
    'second_appointment_updated_at', version, 'source_mode', 'standard', 'source_count', 1);
  sealed := standard || jsonb_build_object('company_id', away, 'revision_id', away_revision,
    'first_person_id', away_first_person, 'first_appointment_id', away_first_appointment,
    'second_person_id', away_second_person, 'second_appointment_id', away_second_appointment,
    'source_mode', 'sealed', 'source_count', 8);

  perform pg_temp.assert_consent_requirements(not exists (
    select 1 from opencharter_private.current_governance_consent_declaration(home, approval, subject, 1, first_revision)),
    'pending revision without a declaration provides no director pair');

  for fixture in select * from (values
    ('mode must be recognized', '{"source_mode":"vault"}'::jsonb, '23514', 'governance_consent_requirements_mode'),
    ('source count cannot be zero', '{"source_count":0}'::jsonb, '23514', count_check),
    ('source count cannot exceed eight', '{"source_count":9}'::jsonb, '23514', count_check),
    ('source mode is required', '{"source_mode":null}'::jsonb, '23502', null),
    ('source count is required', '{"source_count":null}'::jsonb, '23502', null),
    ('person is required', '{"second_person_id":null}'::jsonb, '23502', null),
    ('appointment is required', '{"second_appointment_id":null}'::jsonb, '23502', null),
    ('appointment version is required', '{"second_appointment_updated_at":null}'::jsonb, '23502', null),
    ('appointment version must be finite', '{"first_appointment_updated_at":"infinity"}'::jsonb, '23514',
      'governance_consent_requirements_finite_versions'),
    ('appointment version differing by a microsecond', jsonb_build_object('first_appointment_updated_at', next_version),
      '23503', director_check),
    ('different appointment and same person', jsonb_build_object('second_person_id', first_person,
      'second_appointment_id', repeat_appointment), '23514', distinct_check),
    ('same appointment and different people', jsonb_build_object('second_appointment_id', first_appointment),
      '23514', distinct_check),
    ('officer appointment', jsonb_build_object('first_appointment_id', officer_appointment), '23503', director_check),
    ('appointment belongs to another person', jsonb_build_object('first_appointment_id', third_appointment),
      '23503', director_check),
    ('person belongs to another tenant', jsonb_build_object('second_person_id', away_second_person), '23503',
      'governance_consent_requirements_second_person_fkey'),
    ('appointment belongs to another tenant', jsonb_build_object('first_appointment_id', away_first_appointment), '23503',
      'governance_consent_requirements_first_appointment_fkey'),
    ('revision belongs to another tenant', jsonb_build_object('revision_id', away_revision), '23503', revision_fk),
    ('approval must match the revision', jsonb_build_object('approval_id', gen_random_uuid()), '23503', revision_fk),
    ('subject must match the revision', jsonb_build_object('subject_id', gen_random_uuid()), '23503', revision_fk),
    ('number must match the revision', '{"revision_number":2}'::jsonb, '23503', revision_fk)
  ) as f(label, patch, code, constraint_name) loop
    perform pg_temp.deny_consent_requirements(pg_temp.consent_requirements_insert(standard || fixture.patch),
      fixture.code, fixture.label, fixture.constraint_name);
  end loop;

  -- Different offsets for the same instant preserve the microsecond version.
  execute pg_temp.consent_requirements_insert(
    standard || '{"first_appointment_updated_at":"2026-01-05 09:08:09.123456+02"}'::jsonb);
  execute pg_temp.consent_requirements_insert(sealed);
  perform pg_temp.assert_consent_requirements((select to_jsonb(d) = standard
    from opencharter_private.current_governance_consent_declaration(home, approval, subject, 1, first_revision) as d),
    'standard declaration projects exactly the two named director bindings and count one');
  perform pg_temp.assert_consent_requirements((select to_jsonb(d) = sealed
    from opencharter_private.current_governance_consent_declaration(away, approval, subject, 1, away_revision) as d),
    'sealed declaration projects the other tenant pair and count eight');
  perform pg_temp.assert_consent_requirements(not exists (
    select 1 from opencharter_private.current_governance_consent_declaration(away, approval, subject, 1, first_revision))
    and not exists (
    select 1 from opencharter_private.current_governance_consent_declaration(home, approval, gen_random_uuid(), 1, first_revision))
    and not exists (
    select 1 from opencharter_private.current_governance_consent_declaration(home, approval, subject, 2, first_revision)),
    'read requires the exact tenant, subject, and position');

  perform pg_temp.deny_consent_requirements(pg_temp.consent_requirements_insert(standard ||
    jsonb_build_object('first_person_id', third_person, 'first_appointment_id', third_appointment, 'source_count', 2)),
    '23505', 'additional declaration cannot add a third director', 'governance_consent_requirements_pkey');
  perform pg_temp.deny_consent_requirements(format('update %s set source_count = 3 where company_id = %L',
    requirements_table, home), '55000', 'owner cannot edit requirements');
  perform pg_temp.deny_consent_requirements(format('delete from %s where company_id = %L',
    requirements_table, home), '55000', 'owner cannot delete requirements');

  -- This fixture supplies synthetic evidence for a T51 contact only.
  insert into public.company_keys (company_id, wrapped_key)
  values (home, key_wrap || '{"masterKeyVersion":1}'::jsonb);
  insert into public.documents (company_id, id, title, folder, workspace_scope, created_by)
  values (home, document_id, 'Fictional Contact Evidence', 'governance', 'governance', actor);
  insert into public.document_versions
    (company_id, document_id, id, version_number, media_type, size_bytes, content_sha256, encrypted_payload, created_by)
  values (home, document_id, evidence_id, 1, 'application/pdf', 0, repeat('0', 64),
    key_wrap || '{"ciphertext":""}'::jsonb, actor);
  insert into opencharter_private.signing_director_contact_revisions
    (company_id, person_id, contact_record_id, id, revision_number, actor_id, actor_membership_id,
     actor_membership_updated_at, recorded_at, evidence_version_id, state, key_version, wrapped_mailbox)
  values (home, first_person, contact_id, contact_revision, 1, actor, membership.id,
    membership.updated_at, clock_timestamp(), evidence_id, 'active', 1, key_wrap || '{"ciphertext":"AA"}'::jsonb);
  insert into opencharter_private.signing_director_contact_revisions
    (company_id, person_id, contact_record_id, id, revision_number, predecessor_id, actor_id,
     actor_membership_id, actor_membership_updated_at, recorded_at, evidence_version_id, state)
  values (home, first_person, contact_id, gen_random_uuid(), 2, contact_revision, actor,
    membership.id, membership.updated_at, clock_timestamp(), evidence_id, 'withdrawn');
  perform pg_temp.assert_consent_requirements((select to_jsonb(d) = standard
    from opencharter_private.current_governance_consent_declaration(home, approval, subject, 1, first_revision) as d),
    'contact withdrawal leaves the director declaration untouched');

  update public.roles_held set ends_on = date '2026-01-06', updated_at = next_version
    where company_id = home and id = first_appointment;
  perform pg_temp.assert_consent_requirements(not exists (
    select 1 from opencharter_private.current_governance_consent_declaration(home, approval, subject, 1, first_revision)),
    'stale live term cannot produce a current declaration');

  insert into opencharter_private.governance_consent_approval_revisions
    (company_id, approval_id, subject_id, id, revision_number, predecessor_id, state, content_commitment,
     actor_id, actor_membership_id, actor_membership_updated_at)
  values (home, approval, subject, second_revision, 2, first_revision, 'pending', commitment,
    actor, membership.id, membership.updated_at);

  candidate := standard || jsonb_build_object('revision_id', second_revision, 'revision_number', 2);
  perform pg_temp.deny_consent_requirements(pg_temp.consent_requirements_insert(candidate),
    '23503', 'stale appointment version fails on a new revision', director_check);
  candidate := candidate || jsonb_build_object('first_appointment_updated_at', next_version);
  perform pg_temp.assert_consent_requirements(not exists (
    select 1 from opencharter_private.current_governance_consent_declaration(home, approval, subject, 2, second_revision))
    and not exists (
    select 1 from opencharter_private.current_governance_consent_declaration(home, approval, subject, 1, first_revision)),
    'a new pending head with missing requirements cannot fall back to history');

  update public.memberships set workspace_scopes = workspace_scopes where company_id = home and id = membership.id;
  perform pg_temp.deny_consent_requirements(pg_temp.consent_requirements_insert(candidate),
    '23503', 'unchanged grant permissions with a stale exact version fail', admin_check);
  delete from public.memberships where company_id = home and id = membership.id;
  perform pg_temp.deny_consent_requirements(pg_temp.consent_requirements_insert(candidate),
    '23503', 'a revoked author grant cannot establish a declaration', admin_check);
  insert into public.memberships (company_id, user_id, role)
  values (home, actor, 'admin') returning * into membership;
  perform pg_temp.deny_consent_requirements(pg_temp.consent_requirements_insert(candidate),
    '23503', 'a replacement grant cannot supply the author snapshot', admin_check);

  insert into opencharter_private.governance_consent_approval_revisions
    (company_id, approval_id, subject_id, id, revision_number, predecessor_id, state, content_commitment,
     actor_id, actor_membership_id, actor_membership_updated_at)
  values (home, approval, subject, withdrawn_revision, 3, second_revision, 'withdrawn', null,
    actor, membership.id, membership.updated_at);
  perform pg_temp.deny_consent_requirements(pg_temp.consent_requirements_insert(candidate),
    '23514', 'cannot establish a declaration for a superseded revision', pending_check);
  perform pg_temp.deny_consent_requirements(pg_temp.consent_requirements_insert(candidate ||
    jsonb_build_object('revision_id', withdrawn_revision, 'revision_number', 3)),
    '23514', 'cannot establish a declaration for a withdrawal', pending_check);

  insert into opencharter_private.governance_consent_approval_revisions
    (company_id, approval_id, subject_id, id, revision_number, predecessor_id, state, content_commitment,
     actor_id, actor_membership_id, actor_membership_updated_at)
  values (home, approval, subject, new_revision, 4, withdrawn_revision, 'pending', commitment,
    actor, membership.id, membership.updated_at);
  candidate := candidate || jsonb_build_object('revision_id', new_revision, 'revision_number', 4, 'source_count', 4);
  role_probe := pg_temp.consent_requirements_insert(candidate);
  read_probe := format('select * from opencharter_private.current_governance_consent_declaration(%L,%L,%L,1,%L)',
    home, approval, subject, first_revision);

  perform pg_temp.assert_consent_requirements((select count(*) = 3 from pg_catalog.pg_trigger
    where tgrelid = requirements_table::regclass and tgenabled = 'A' and not tgisinternal
      and tgqual is null and tgnargs = 0
      and ((tgname = 'governance_consent_requirements_check' and tgtype = 1 + 4
          and tgfoid = 'opencharter_private.check_governance_consent_requirements()'::regprocedure)
        or (tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure and (
          (tgname = 'governance_consent_requirements_keep_history' and tgtype = 1 + 2 + 8 + 16)
          or (tgname = 'governance_consent_requirements_keep_history_on_truncate' and tgtype = 2 + 32))))),
    'insert guard and history protections are always enabled');
  perform pg_temp.assert_consent_requirements((select relrowsecurity
    and not exists (select 1 from aclexplode(relacl) where grantee = 0)
    from pg_catalog.pg_class where oid = requirements_table::regclass), 'RLS enabled and no PUBLIC ACL');
  perform pg_temp.assert_consent_requirements((select array_agg(polcmd::text order by polcmd::text) = array['a','d','r','w']
    from pg_catalog.pg_policy where polrelid = requirements_table::regclass and polpermissive
      and polroles = array[0::oid]
      and case polcmd when 'a' then polqual is null
        else pg_get_expr(polqual, polrelid) = 'false' end
      and case when polcmd in ('a','w') then pg_get_expr(polwithcheck, polrelid) = 'false'
        else polwithcheck is null end), 'each of the four policies explicitly denies its operation');

  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach rls_phase in array array[false, true] loop
    if rls_phase then
      -- Temporary grants isolate RLS. The shared worker bypasses RLS.
      grant select, insert, update, delete on opencharter_private.governance_consent_requirements
        to anon, authenticated, authenticator;
    end if;

    for db_role in select rolname from pg_catalog.pg_roles
      where rolname in ('anon', 'authenticated', 'service_role', 'authenticator')
        and (not rls_phase or not rolbypassrls)
    loop
      if not rls_phase then
        perform pg_temp.assert_consent_requirements(not has_table_privilege(db_role, requirements_table,
          'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
          and not has_any_column_privilege(db_role, requirements_table, 'SELECT, INSERT, UPDATE, REFERENCES')
          and not has_function_privilege(db_role, 'opencharter_private.check_governance_consent_requirements()', 'EXECUTE')
          and not has_function_privilege(db_role, declaration_sig, 'EXECUTE'),
          db_role || ' has no table, column or private function ACLs');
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
          perform pg_temp.assert_consent_requirements(opencharter_private.has_role(home, array[app_role]) =
            (app_role <> 'nonmember')
            and exists (select 1 from public.companies where id = home) = (app_role <> 'nonmember')
            and not exists (select 1 from public.companies where id = away), app_role || ' membership control');
        end if;

        if rls_phase then
          perform pg_temp.assert_consent_requirements(not exists (
            select 1 from opencharter_private.governance_consent_requirements where company_id = home)
            and not exists (
            select 1 from opencharter_private.governance_consent_requirements where company_id = away),
            app_role || ' same- and other-tenant RLS read');
          perform pg_temp.deny_consent_requirements(role_probe, '42501', app_role || ' RLS insert', null,
            'new row violates row-level security policy');
          -- Constant update and unconditional delete isolate their write policies.
          update opencharter_private.governance_consent_requirements set source_count = 3;
          get diagnostics affected = row_count;
          perform pg_temp.assert_consent_requirements(affected = 0, app_role || ' RLS update');
          delete from opencharter_private.governance_consent_requirements;
          get diagnostics affected = row_count;
          perform pg_temp.assert_consent_requirements(affected = 0, app_role || ' RLS delete');
          perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', caller)::text, true);
          perform pg_temp.assert_consent_requirements(not exists (
            select 1 from opencharter_private.governance_consent_requirements), app_role || ' forged worker claim');
          set local row_security = off;
          perform pg_temp.deny_consent_requirements(format('select * from %s', requirements_table),
            '42501', app_role || ' cannot disable RLS', null, 'query would be affected by row-level security policy');
        else
          perform pg_temp.deny_consent_requirements(format('select * from %s where company_id = %L', requirements_table, home),
            '42501', app_role || ' same-tenant ACL read', null, 'permission denied for table');
          perform pg_temp.deny_consent_requirements(format('select * from %s where company_id = %L', requirements_table, away),
            '42501', app_role || ' other-tenant ACL read', null, 'permission denied for table');
          perform pg_temp.deny_consent_requirements(read_probe, '42501', app_role || ' declaration function ACL', null,
            'permission denied for function');
          perform pg_temp.deny_consent_requirements(role_probe, '42501', app_role || ' ACL insert', null,
            'permission denied for table');
          perform pg_temp.deny_consent_requirements(format('update %s set source_count = 3', requirements_table),
            '42501', app_role || ' ACL update', null, 'permission denied for table');
          perform pg_temp.deny_consent_requirements(format('delete from %s', requirements_table),
            '42501', app_role || ' ACL delete', null, 'permission denied for table');
        end if;
        set local row_security = on;
        reset role;
      end loop;
    end loop;
  end loop;

  execute role_probe;
  perform pg_temp.assert_consent_requirements((select count(*) = 3
    and count(*) filter (where to_jsonb(d) = standard) = 1
    and count(*) filter (where to_jsonb(d) = sealed) = 1
    and count(*) filter (where to_jsonb(d) = candidate) = 1
    from opencharter_private.governance_consent_requirements as d where d.company_id in (home, away)),
    'owner sees the two original declarations and can insert a new declaration after renewal');
  perform pg_temp.assert_consent_requirements((select to_jsonb(d) = candidate
    from opencharter_private.current_governance_consent_declaration(home, approval, subject, 4, new_revision) as d),
    'renewal resolves its exact current declaration');
  perform pg_temp.assert_consent_requirements((select r.content_commitment = commitment
    from opencharter_private.governance_consent_approval_revisions as r
    where r.company_id = home and r.id = first_revision),
    'subsequent term and contact changes leave the original declaration and T52 commitment intact');

  raise exception 'Roll back consent requirements fixtures' using errcode = 'OC204';
exception when sqlstate 'OC204' then
  null;
end;
$$;
