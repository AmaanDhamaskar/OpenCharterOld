-- Roll back this fixture block independently of the surrounding suite.
create function pg_temp.assert_director_contact(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Director contact assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_director_contact(
  p_sql text, p_code text, p_case text, p_constraint text default null, p_message_prefix text default null
)
returns void language plpgsql as $$
declare
  failed_constraint text;
  failure_message text;
begin
  execute p_sql;
  raise exception 'Director contact unexpectedly accepted the operation' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failed_constraint = constraint_name, failure_message = message_text;
  if sqlstate <> p_code
    or (p_constraint is not null and failed_constraint is distinct from p_constraint)
    or (p_message_prefix is not null and not starts_with(failure_message, p_message_prefix)) then
    raise exception 'Director contact assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.director_contact_insert(p_row jsonb)
returns text language sql as $$
  select format(
    'insert into opencharter_private.signing_director_contact_revisions
       (company_id, person_id, contact_record_id, id, revision_number, predecessor_id, actor_id,
        actor_membership_id, actor_membership_updated_at, recorded_at, evidence_version_id, state,
        key_version, wrapped_mailbox)
     values (%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)',
    p_row ->> 'company_id', p_row ->> 'person_id', p_row ->> 'contact_record_id', p_row ->> 'id',
    p_row ->> 'revision_number', p_row ->> 'predecessor_id', p_row ->> 'actor_id',
    p_row ->> 'actor_membership_id', p_row ->> 'actor_membership_updated_at', p_row ->> 'recorded_at',
    p_row ->> 'evidence_version_id', p_row ->> 'state', p_row ->> 'key_version', (p_row -> 'wrapped_mailbox')::text
  );
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  person uuid := gen_random_uuid();
  other_person uuid := gen_random_uuid();
  unused_person uuid := gen_random_uuid();
  away_person uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  next_actor uuid := gen_random_uuid();
  away_actor uuid := gen_random_uuid();
  caller uuid := gen_random_uuid();
  membership public.memberships;
  next_membership public.memberships;
  away_membership public.memberships;
  doc uuid := gen_random_uuid();
  away_doc uuid := gen_random_uuid();
  evidence uuid := gen_random_uuid();
  later_evidence uuid := gen_random_uuid();
  away_evidence uuid := gen_random_uuid();
  contact uuid := gen_random_uuid();
  other_contact uuid := gen_random_uuid();
  first_revision uuid := gen_random_uuid();
  second_revision uuid := gen_random_uuid();
  withdrawn_revision uuid := gen_random_uuid();
  active_again_revision uuid := gen_random_uuid();
  other_revision uuid := gen_random_uuid();
  away_revision uuid := gen_random_uuid();
  recorded timestamptz := clock_timestamp();
  key_wrap jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  mailbox_wrap jsonb := key_wrap || jsonb_build_object('ciphertext', repeat('B', 28));
  max_mailbox_wrap jsonb := key_wrap || jsonb_build_object('ciphertext', repeat('E', 339));
  contact_table constant text := 'opencharter_private.signing_director_contact_revisions';
  payload_check constant text := 'director_contact_revision_payload';
  chain_check constant text := 'director_contact_revision_chain';
  predecessor_fk constant text := 'director_contact_predecessor_fkey';
  grant_check constant text := 'director_contact_current_admin';
  root jsonb;
  replacement jsonb;
  withdrawal jsonb;
  restored jsonb;
  candidate jsonb;
  role_probe text;
  fixture record;
  rls_phase boolean;
  db_role text;
  app_role text;
  affected integer;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', recorded, false
  from unnest(array[actor, next_actor, away_actor, caller]) as users(id);

  insert into public.companies (id, name)
  values (home, 'Fictional Contact Company'), (away, 'Fictional Separate Contact Company');
  insert into public.memberships (company_id, user_id, role)
  values (home, actor, 'admin') returning * into membership;
  insert into public.memberships (company_id, user_id, role)
  values (home, next_actor, 'admin') returning * into next_membership;
  insert into public.memberships (company_id, user_id, role)
  values (away, away_actor, 'admin') returning * into away_membership;
  insert into public.people (company_id, id, name, created_at, updated_at, created_by)
  values (home, person, 'Fictional Director', recorded, recorded, actor),
    (home, other_person, 'Fictional Other Director', recorded, recorded, actor),
    (home, unused_person, 'Fictional Unbound Director', recorded, recorded, actor),
    (away, away_person, 'Fictional Director', recorded, recorded, away_actor);

  insert into public.roles_held (company_id, person_id, kind, title, starts_on, created_at, updated_at, created_by)
  values (home, person, 'director', 'Director', date '2020-01-01', recorded, recorded, actor);

  insert into public.company_keys (company_id, wrapped_key)
  values (home, key_wrap || '{"masterKeyVersion":1}'::jsonb),
    (away, key_wrap || '{"masterKeyVersion":1}'::jsonb);
  insert into public.documents (company_id, id, title, folder, workspace_scope, created_by)
  values (home, doc, 'Fictional Contact Verification', 'governance', 'governance', actor),
    (away, away_doc, 'Fictional Contact Verification', 'governance', 'governance', away_actor);
  insert into public.document_versions
    (company_id, document_id, id, version_number, media_type, size_bytes, content_sha256, encrypted_payload, created_by)
  select f.company_id, f.document_id, f.id, f.version_number, 'application/pdf', 0, repeat('0', 64),
    key_wrap || '{"ciphertext":""}'::jsonb, f.actor_id
  from (values (home, doc, evidence, 1, actor), (home, doc, later_evidence, 2, actor),
    (away, away_doc, away_evidence, 1, away_actor)) as f(company_id, document_id, id, version_number, actor_id);

  root := jsonb_build_object('company_id', home, 'person_id', person, 'contact_record_id', contact,
    'id', first_revision, 'revision_number', 1, 'actor_id', actor,
    'actor_membership_id', membership.id, 'actor_membership_updated_at', membership.updated_at, 'recorded_at', recorded,
    'evidence_version_id', evidence, 'state', 'active', 'key_version', 1, 'wrapped_mailbox', mailbox_wrap);
  execute pg_temp.director_contact_insert(root);
  execute pg_temp.director_contact_insert(root || jsonb_build_object(
    'person_id', other_person, 'contact_record_id', other_contact, 'id', other_revision));
  execute pg_temp.director_contact_insert(root || jsonb_build_object(
    'company_id', away, 'person_id', away_person, 'id', away_revision,
    'actor_id', away_actor, 'actor_membership_id', away_membership.id,
    'actor_membership_updated_at', away_membership.updated_at, 'evidence_version_id', away_evidence));

  for fixture in select * from (values
    ('second root for the same person', jsonb_build_object('contact_record_id', gen_random_uuid()),
      '23505', 'director_contact_person_position_key'),
    ('record root reserved for the original person', jsonb_build_object('person_id', unused_person),
      '23505', 'director_contact_record_root_key'),
    ('a tenant cannot use another tenant person', jsonb_build_object('person_id', away_person,
      'contact_record_id', gen_random_uuid()), '23503', 'director_contact_person_fkey'),
    ('withdrawal cannot start a record', jsonb_build_object('person_id', unused_person,
      'contact_record_id', gen_random_uuid(), 'state', 'withdrawn'), '23514', chain_check),
    ('root cannot name a predecessor', jsonb_build_object('person_id', unused_person,
      'contact_record_id', gen_random_uuid(), 'predecessor_id', first_revision), '23514', chain_check)
  ) as f(label, patch, code, constraint_name) loop
    candidate := root || jsonb_build_object('id', gen_random_uuid()) || fixture.patch;
    if candidate ->> 'state' = 'withdrawn' then
      candidate := candidate - array['key_version', 'wrapped_mailbox'];
    end if;
    perform pg_temp.deny_director_contact(pg_temp.director_contact_insert(candidate),
      fixture.code, fixture.label, fixture.constraint_name);
  end loop;

  replacement := root || jsonb_build_object('id', second_revision, 'revision_number', 2,
    'predecessor_id', first_revision, 'recorded_at', recorded + interval '1 second',
    'evidence_version_id', later_evidence, 'wrapped_mailbox', max_mailbox_wrap,
    'key_version', 9007199254740991::bigint);
  for fixture in select * from (values
    ('a successor needs a predecessor', '{"predecessor_id":null}'::jsonb, '23514', chain_check),
    ('unknown predecessor', jsonb_build_object('predecessor_id', gen_random_uuid()), '23503', predecessor_fk),
    ('cannot skip a number', '{"revision_number":3}'::jsonb, '23503', predecessor_fk),
    ('cannot use a different record', jsonb_build_object('contact_record_id', gen_random_uuid()), '23503', predecessor_fk),
    ('cannot use a different person predecessor', jsonb_build_object('predecessor_id', other_revision), '23503', predecessor_fk),
    ('cannot use another tenant predecessor', jsonb_build_object('predecessor_id', away_revision), '23503', predecessor_fk),
    ('wrong evidence tenant', jsonb_build_object('evidence_version_id', away_evidence), '23503', 'director_contact_evidence_fkey'),
    ('unknown evidence version', jsonb_build_object('evidence_version_id', gen_random_uuid()), '23503', 'director_contact_evidence_fkey'),
    ('document ID is not a version ID', jsonb_build_object('evidence_version_id', doc), '23503', 'director_contact_evidence_fkey'),
    ('missing source', '{"evidence_version_id":null}'::jsonb, '23502', null),
    ('wrong grant tenant', jsonb_build_object('actor_id', away_actor,
      'actor_membership_id', away_membership.id, 'actor_membership_updated_at', away_membership.updated_at),
      '23503', 'director_contact_membership_fkey'),
    ('grant cannot stand in for a different actor', jsonb_build_object('actor_id', next_actor), '23503', grant_check),
    ('stale grant version', jsonb_build_object('actor_membership_updated_at', membership.updated_at - interval '1 microsecond'),
      '23503', grant_check),
    ('infinite timestamp', '{"recorded_at":"infinity"}'::jsonb, '23514', 'director_contact_revision_time'),
    ('effective time moves backwards', jsonb_build_object('recorded_at', recorded - interval '1 microsecond'),
      '23514', 'director_contact_revision_transition'),
    ('missing key version', '{"key_version":null}'::jsonb, '23514', payload_check),
    ('zero key version', '{"key_version":0}'::jsonb, '23514', payload_check),
    ('unsafe key version', '{"key_version":9007199254740992}'::jsonb, '23514', payload_check),
    ('unknown state', '{"state":"old"}'::jsonb, '23514', payload_check)
  ) as f(label, patch, code, constraint_name) loop
    perform pg_temp.deny_director_contact(pg_temp.director_contact_insert(replacement || fixture.patch),
      fixture.code, fixture.label, fixture.constraint_name);
  end loop;

  for fixture in select * from (values
    ('JSON null wrapper', 'null'::jsonb),
    ('non-object wrapper', '[]'::jsonb),
    ('missing wrapper field', mailbox_wrap - 'tag'),
    ('extra wrapper field', mailbox_wrap || '{"extra":true}'::jsonb),
    ('wrong wrapper version', mailbox_wrap || '{"formatVersion":2}'::jsonb),
    ('mistyped wrapper version', mailbox_wrap || '{"formatVersion":"1"}'::jsonb),
    ('non-string ciphertext', mailbox_wrap || '{"ciphertext":12}'::jsonb),
    ('empty ciphertext', mailbox_wrap || '{"ciphertext":""}'::jsonb),
    ('impossible ciphertext length', mailbox_wrap || '{"ciphertext":"A"}'::jsonb),
    ('noncanonical ciphertext bits', mailbox_wrap || '{"ciphertext":"AB"}'::jsonb),
    ('padded ciphertext', mailbox_wrap || '{"ciphertext":"AA=="}'::jsonb),
    ('ciphertext exceeds 254 bytes', mailbox_wrap || jsonb_build_object('ciphertext', repeat('A', 340))),
    ('nonce has wrong length', mailbox_wrap || '{"nonce":"AA"}'::jsonb),
    ('nonce uses non-Base64url alphabet', mailbox_wrap || '{"nonce":"AAAAAAAAAAAAAAA/"}'::jsonb),
    ('tag has noncanonical bits', mailbox_wrap || jsonb_build_object('tag', repeat('A', 21) || 'B'))
  ) as f(label, wrapped) loop
    perform pg_temp.deny_director_contact(pg_temp.director_contact_insert(
      replacement || jsonb_build_object('wrapped_mailbox', fixture.wrapped)),
      '23514', fixture.label, payload_check);
  end loop;
  perform pg_temp.deny_director_contact(pg_temp.director_contact_insert(replacement - 'wrapped_mailbox'),
    '23514', 'SQL null wrapper on active record', payload_check);

  execute pg_temp.director_contact_insert(replacement);
  perform pg_temp.deny_director_contact(pg_temp.director_contact_insert(replacement || jsonb_build_object('id', gen_random_uuid())),
    '23505', 'competing replacements cannot occupy the same position', 'director_contact_person_position_key');

  withdrawal := (replacement - array['key_version', 'wrapped_mailbox']) || jsonb_build_object(
    'id', withdrawn_revision, 'revision_number', 3, 'predecessor_id', second_revision,
    'recorded_at', recorded + interval '2 seconds', 'state', 'withdrawn');
  perform pg_temp.deny_director_contact(pg_temp.director_contact_insert(withdrawal || '{"key_version":1}'::jsonb),
    '23514', 'withdrawal cannot carry a key version', payload_check);
  perform pg_temp.deny_director_contact(pg_temp.director_contact_insert(
      withdrawal || jsonb_build_object('wrapped_mailbox', mailbox_wrap)),
    '23514', 'withdrawal cannot carry a wrapper', payload_check);
  perform pg_temp.deny_director_contact(pg_temp.director_contact_insert(withdrawal || '{"wrapped_mailbox":null}'::jsonb),
    '23514', 'withdrawal uses SQL null for absent ciphertext', payload_check);
  execute pg_temp.director_contact_insert(withdrawal);
  perform pg_temp.assert_director_contact((select
    r.id = withdrawn_revision and r.state = 'withdrawn' and r.wrapped_mailbox is null and r.key_version is null
    from opencharter_private.signing_director_contact_revisions as r
    where (r.company_id, r.person_id) = (home, person) order by r.revision_number desc limit 1),
    'the current revision withdraws the reviewed mailbox without falling back');

  restored := root || jsonb_build_object('id', active_again_revision, 'revision_number', 4,
    'predecessor_id', withdrawn_revision, 'recorded_at', recorded + interval '3 seconds');
  perform pg_temp.deny_director_contact(pg_temp.director_contact_insert(
      restored || jsonb_build_object('predecessor_id', first_revision)),
    '23503', 'a stale predecessor cannot skip the withdrawal', predecessor_fk);
  perform pg_temp.deny_director_contact(pg_temp.director_contact_insert(
      restored || jsonb_build_object('id', first_revision)),
    '23505', 'cannot reuse the old identity on establishment', 'director_contact_revision_pkey');
  perform pg_temp.deny_director_contact(pg_temp.director_contact_insert(
      (restored - array['key_version', 'wrapped_mailbox']) || '{"state":"withdrawn"}'::jsonb),
    '23514', 'an already withdrawn contact cannot be withdrawn again', 'director_contact_revision_transition');
  -- Structurally identical synthetic bytes still need a fresh scoped revision ID.
  execute pg_temp.director_contact_insert(restored);
  perform pg_temp.assert_director_contact((select r.id = active_again_revision and r.state = 'active'
    from opencharter_private.signing_director_contact_revisions as r
    where (r.company_id, r.person_id) = (home, person) order by r.revision_number desc limit 1),
    're-establishment has a live binding distinct from both former active revisions');
  perform pg_temp.deny_director_contact(format(
      'update %s set state = ''active'', key_version = 1, wrapped_mailbox = %L where company_id = %L and id = %L',
      contact_table, mailbox_wrap, home, withdrawn_revision),
    '55000', 'withdrawal cannot be reactivated in place');
  perform pg_temp.deny_director_contact(format(
      'update %s set evidence_version_id = %L where company_id = %L and id = %L',
      contact_table, later_evidence, home, first_revision),
    '55000', 'historical evidence is immutable');
  perform pg_temp.deny_director_contact(format('delete from %s where company_id = %L and id = %L',
      contact_table, home, second_revision),
    '55000', 'superseded history cannot be removed');

  candidate := restored || jsonb_build_object('id', gen_random_uuid(), 'revision_number', 5,
    'predecessor_id', active_again_revision, 'recorded_at', recorded + interval '4 seconds');
  update public.roles_held set ends_on = date '2020-12-31'
    where (company_id, person_id, kind) = (home, person, 'director');
  update public.memberships set role = 'member' where (company_id, id) = (home, membership.id);
  perform pg_temp.deny_director_contact(pg_temp.director_contact_insert(candidate || jsonb_build_object(
      'actor_membership_updated_at', (select updated_at from public.memberships where id = membership.id))),
    '23503', 'the current grant must be an administrator grant', grant_check);
  delete from public.memberships where (company_id, id) = (home, membership.id);
  perform pg_temp.deny_director_contact(pg_temp.director_contact_insert(candidate),
    '23503', 'a revoked but reserved administrator grant cannot author new history', grant_check);
  perform pg_temp.assert_director_contact((select count(*) = 4
    and count(*) filter (where r.actor_id = actor and r.actor_membership_id = membership.id
      and r.actor_membership_updated_at = membership.updated_at) = 4
    and count(*) filter (where r.id = first_revision and r.recorded_at = recorded
      and r.evidence_version_id = evidence and r.wrapped_mailbox = mailbox_wrap) = 1
    and count(*) filter (where r.id = second_revision and r.evidence_version_id = later_evidence
      and r.wrapped_mailbox = max_mailbox_wrap) = 1
    from opencharter_private.signing_director_contact_revisions as r
    where (r.company_id, r.person_id) = (home, person)),
    'grant revocation and the ended appointment preserve the exact historical snapshots');

  perform pg_temp.assert_director_contact((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = contact_table::regclass
      and ((tgname = 'director_contact_revision_keep_history' and tgtype = 1 + 2 + 8 + 16)
        or (tgname = 'director_contact_revision_keep_history_on_truncate' and tgtype = 2 + 32))
      and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure),
    'history triggers cover row mutations and destructive statements and are always enabled');
  perform pg_temp.assert_director_contact((select relrowsecurity
    and not exists (select 1 from aclexplode(relacl) where grantee = 0)
    from pg_catalog.pg_class where oid = contact_table::regclass), 'RLS enabled and no PUBLIC ACL');
  perform pg_temp.assert_director_contact((select array_agg(polcmd::text order by polcmd::text) = array['a','d','r','w']
    from pg_catalog.pg_policy where polrelid = contact_table::regclass and polpermissive
      and polroles = array[0::oid]
      and case polcmd when 'a' then polqual is null
        else pg_get_expr(polqual, polrelid) = 'false' end
      and case when polcmd in ('a','w') then pg_get_expr(polwithcheck, polrelid) = 'false'
        else polwithcheck is null end), 'each of the four policies explicitly denies its operation');

  role_probe := pg_temp.director_contact_insert(candidate || jsonb_build_object(
    'actor_id', next_actor, 'actor_membership_id', next_membership.id,
    'actor_membership_updated_at', next_membership.updated_at));
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach rls_phase in array array[false, true] loop
    if rls_phase then
      -- Isolate RLS with temporary grants. The shared worker bypasses RLS.
      grant select, insert, update, delete on opencharter_private.signing_director_contact_revisions
        to anon, authenticated, authenticator;
    end if;

    for db_role in select rolname from pg_catalog.pg_roles
      where rolname in ('anon', 'authenticated', 'service_role', 'authenticator')
        and (not rls_phase or not rolbypassrls)
    loop
      if not rls_phase then
        perform pg_temp.assert_director_contact(not has_table_privilege(db_role, contact_table,
          'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
          and not has_any_column_privilege(db_role, contact_table, 'SELECT, INSERT, UPDATE, REFERENCES')
          and not has_function_privilege(db_role, 'opencharter_private.check_director_contact_revision()', 'EXECUTE'),
          db_role || ' has no table, column or trigger function ACLs');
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
          perform pg_temp.assert_director_contact(opencharter_private.has_role(home, array[app_role]) =
            (app_role <> 'nonmember')
            and exists (select 1 from public.companies where id = home) = (app_role <> 'nonmember')
            and not exists (select 1 from public.companies where id = away), app_role || ' membership control');
        end if;

        if rls_phase then
          perform pg_temp.assert_director_contact(not exists (
            select 1 from opencharter_private.signing_director_contact_revisions where company_id = home)
            and not exists (
            select 1 from opencharter_private.signing_director_contact_revisions where company_id = away),
            app_role || ' same- and other-tenant RLS read');
          perform pg_temp.deny_director_contact(role_probe, '42501', app_role || ' RLS insert', null,
            'new row violates row-level security policy');
          -- Constant update and unconditional delete exercise their own RLS policies.
          update opencharter_private.signing_director_contact_revisions set state = 'withdrawn';
          get diagnostics affected = row_count;
          perform pg_temp.assert_director_contact(affected = 0, app_role || ' RLS update');
          delete from opencharter_private.signing_director_contact_revisions;
          get diagnostics affected = row_count;
          perform pg_temp.assert_director_contact(affected = 0, app_role || ' RLS delete');
          perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', caller)::text, true);
          perform pg_temp.assert_director_contact(not exists (
            select 1 from opencharter_private.signing_director_contact_revisions), app_role || ' forged worker claim');
          set local row_security = off;
          perform pg_temp.deny_director_contact(format('select * from %s', contact_table),
            '42501', app_role || ' cannot disable RLS', null, 'query would be affected by row-level security policy');
        else
          perform pg_temp.deny_director_contact(format('select * from %s where company_id = %L', contact_table, home),
            '42501', app_role || ' same-tenant ACL read', null, 'permission denied for table');
          perform pg_temp.deny_director_contact(format('select * from %s where company_id = %L', contact_table, away),
            '42501', app_role || ' other-tenant ACL read', null, 'permission denied for table');
          perform pg_temp.deny_director_contact(role_probe, '42501', app_role || ' ACL insert', null,
            'permission denied for table');
          perform pg_temp.deny_director_contact(format('update %s set state = ''withdrawn''', contact_table),
            '42501', app_role || ' ACL update', null, 'permission denied for table');
          perform pg_temp.deny_director_contact(format('delete from %s', contact_table),
            '42501', app_role || ' ACL delete', null, 'permission denied for table');
        end if;
        set local row_security = on;
        reset role;
      end loop;
    end loop;
  end loop;

  execute role_probe;
  perform pg_temp.assert_director_contact((select count(*) = 7 and count(*) filter (where r.company_id = away) = 1
    and count(*) filter (where r.company_id = home and r.person_id = other_person) = 1
    and count(*) filter (where r.company_id = home and r.person_id = person and r.revision_number = 5
      and r.actor_id = next_actor and r.predecessor_id = active_again_revision) = 1
    from opencharter_private.signing_director_contact_revisions r where r.company_id in (home, away)),
    'owner inserts the valid probe and reads the intact two-tenant history');

  raise exception 'Roll back director contact fixtures' using errcode = 'OC204';
exception when sqlstate 'OC204' then
  null;
end;
$$;
