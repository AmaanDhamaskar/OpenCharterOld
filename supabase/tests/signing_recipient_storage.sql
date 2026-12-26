-- The database runner rolls back this suite and all its fixtures.
create function pg_temp.assert_signing_recipient(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Recipient storage assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_signing_recipient(p_sql text, p_code text, p_case text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Recipient storage unexpectedly accepted the operation' using errcode = 'OC404';
exception when others then
  if sqlstate <> p_code then
    raise exception 'Recipient storage assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

-- Build fixture INSERTs with only the known recipient columns.
create function pg_temp.insert_signing_recipient(p_row jsonb)
returns text language sql as $$
  select format(
    'insert into opencharter_private.signing_envelope_recipients
      (company_id, envelope_id, review_revision_id, review_revision_number,
       assignment_id, principal_id, contact_version_id, purpose, mode, role,
       routing, serial_slot, wrapped_delivery_contact)
     values (%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)',
    p_row ->> 'company_id', p_row ->> 'envelope_id', p_row ->> 'review_revision_id',
    p_row ->> 'review_revision_number', p_row ->> 'assignment_id', p_row ->> 'principal_id',
    p_row ->> 'contact_version_id', p_row ->> 'purpose', p_row ->> 'mode', p_row ->> 'role',
    p_row ->> 'routing', p_row ->> 'serial_slot', p_row -> 'wrapped_delivery_contact'
  );
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  standard_envelope uuid := gen_random_uuid();
  sealed_envelope uuid := gen_random_uuid();
  share_envelope uuid := gen_random_uuid();
  serial_review uuid := gen_random_uuid();
  parallel_review uuid := gen_random_uuid();
  legacy_review uuid := gen_random_uuid();
  home_sealed_review uuid := gen_random_uuid();
  away_sealed_review uuid := gen_random_uuid();
  share_review uuid := gen_random_uuid();
  director_one uuid := gen_random_uuid();
  director_two uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  key_wrap jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  contact_wrap jsonb := key_wrap || jsonb_build_object('ciphertext', repeat('A', 64));
  sealed_parameters jsonb := jsonb_build_object('version', 1, 'iterations', 600000, 'salt', repeat('a', 32));
  review_commitment bytea := decode(repeat('ab', 32), 'hex');
  first_director jsonb;
  second_director jsonb;
  next_review_recipient jsonb;
  sealed_recipient jsonb;
  share_recipient jsonb;
  candidate jsonb;
  bad jsonb;
  mutation text;
  filter_row text;
  valid_insert text;
  relation constant text := 'opencharter_private.signing_envelope_recipients';
  anon_had_usage boolean := has_schema_privilege('anon', 'opencharter_private', 'USAGE');
  db_role text;
  app_role text;
  affected integer;
begin
  insert into public.companies (id, name)
  values (home, 'Fictional Recipient Company'), (away, 'Fictional Separate Recipient Company');
  insert into public.company_keys (company_id, wrapped_key)
  values (home, key_wrap || '{"masterKeyVersion":1}'::jsonb);

  insert into opencharter_private.signing_envelopes
    (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  values
    (home, standard_envelope, 'signing', 'standard', 1, key_wrap),
    (home, sealed_envelope, 'signing', 'sealed', null, null),
    (home, share_envelope, 'secure-send', 'standard', 1, key_wrap),
    (away, sealed_envelope, 'signing', 'sealed', null, null);
  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters, recipient_routing)
  values
    (home, standard_envelope, serial_review, 1, 'standard', review_commitment, null, 'serial'),
    (home, standard_envelope, parallel_review, 2, 'standard', review_commitment, null, 'parallel'),
    (home, standard_envelope, legacy_review, 3, 'standard', review_commitment, null, null),
    (home, sealed_envelope, home_sealed_review, 1, 'sealed', review_commitment, sealed_parameters, 'parallel'),
    (home, share_envelope, share_review, 1, 'standard', review_commitment, null, 'parallel'),
    (away, sealed_envelope, away_sealed_review, 1, 'sealed', review_commitment, sealed_parameters, 'parallel');

  first_director := jsonb_build_object(
    'company_id', home, 'envelope_id', standard_envelope, 'review_revision_id', serial_review,
    'review_revision_number', 1, 'assignment_id', gen_random_uuid(), 'principal_id', director_one,
    'contact_version_id', gen_random_uuid(), 'purpose', 'signing', 'mode', 'standard', 'role', 'signer',
    'routing', 'serial', 'serial_slot', 1, 'wrapped_delivery_contact', contact_wrap);
  second_director := first_director || jsonb_build_object(
    'assignment_id', gen_random_uuid(), 'principal_id', director_two,
    'contact_version_id', gen_random_uuid(), 'serial_slot', 2);
  next_review_recipient := first_director || jsonb_build_object(
    'review_revision_id', parallel_review, 'review_revision_number', 2, 'routing', 'parallel', 'serial_slot', null,
    'assignment_id', gen_random_uuid(), 'contact_version_id', gen_random_uuid());
  sealed_recipient := next_review_recipient || jsonb_build_object(
    'envelope_id', sealed_envelope, 'review_revision_id', home_sealed_review, 'review_revision_number', 1,
    'mode', 'sealed', 'assignment_id', gen_random_uuid(), 'contact_version_id', gen_random_uuid(),
    'wrapped_delivery_contact', contact_wrap || jsonb_build_object('ciphertext', repeat('A', 512)));
  share_recipient := next_review_recipient || jsonb_build_object(
    'envelope_id', share_envelope, 'review_revision_id', share_review, 'review_revision_number', 1,
    'purpose', 'secure-send', 'role', 'viewer', 'assignment_id', gen_random_uuid(),
    'contact_version_id', gen_random_uuid());

  execute pg_temp.insert_signing_recipient(first_director);
  execute pg_temp.insert_signing_recipient(second_director);
  execute pg_temp.insert_signing_recipient(next_review_recipient);
  execute pg_temp.insert_signing_recipient(next_review_recipient || jsonb_build_object(
    'assignment_id', gen_random_uuid(), 'principal_id', director_two, 'contact_version_id', gen_random_uuid()));
  execute pg_temp.insert_signing_recipient(sealed_recipient);
  execute pg_temp.insert_signing_recipient(share_recipient);

  candidate := sealed_recipient || jsonb_build_object('company_id', away, 'review_revision_id', away_sealed_review);
  perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(candidate), '23503',
    'sealed recipients need their own company key');
  insert into public.company_keys (company_id, wrapped_key)
  values (away, key_wrap || '{"masterKeyVersion":1}'::jsonb);
  execute pg_temp.insert_signing_recipient(candidate);
  perform pg_temp.assert_signing_recipient((select count(*) = 7
    from opencharter_private.signing_envelope_recipients where company_id in (home, away)), 'owner reads both tenants');
  perform pg_temp.assert_signing_recipient((select array_agg(principal_id order by serial_slot) =
    array[director_one, director_two] from opencharter_private.signing_envelope_recipients
    where company_id = home and envelope_id = standard_envelope and review_revision_id = serial_review),
    'owner reads the two directors in serial order');

  candidate := first_director || jsonb_build_object(
    'assignment_id', gen_random_uuid(), 'principal_id', gen_random_uuid(),
    'contact_version_id', gen_random_uuid(), 'serial_slot', 3);
  valid_insert := pg_temp.insert_signing_recipient(candidate || '{"serial_slot":64}');
  foreach bad in array array[
    jsonb_build_object('assignment_id', first_director ->> 'assignment_id'),
    jsonb_build_object('principal_id', director_one),
    jsonb_build_object('contact_version_id', first_director ->> 'contact_version_id'),
    jsonb_build_object('serial_slot', 2)
  ] loop
    perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(candidate || bad),
      '23505', 'duplicate assignment, principal, contact version or serial slot in the same review');
  end loop;

  foreach bad in array array[
    jsonb_build_object('serial_slot', null), jsonb_build_object('serial_slot', 0),
    jsonb_build_object('serial_slot', 65), jsonb_build_object('routing', 'unknown'),
    jsonb_build_object('principal_id', candidate ->> 'assignment_id'),
    jsonb_build_object('contact_version_id', candidate ->> 'assignment_id'),
    jsonb_build_object('contact_version_id', candidate ->> 'principal_id'),
    '{"role":"viewer"}'::jsonb, '{"role":"other"}'::jsonb
  ] loop
    perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(candidate || bad),
      '23514', 'malformed slot, routing, identity or signing role');
  end loop;
  perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(candidate || '{"routing":"parallel","serial_slot":null}'),
    '23503', 'parallel recipient in a serial review');
  perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(candidate || jsonb_build_object(
    'review_revision_id', parallel_review, 'review_revision_number', 2)), '23503', 'serial recipient in a parallel review');
  perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(next_review_recipient || '{"serial_slot":1}'),
    '23514', 'parallel recipient has no serial slot');
  perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(share_recipient || '{"role":"signer"}'),
    '23514', 'secure-send cannot assign a signer');
  perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(share_recipient || '{"routing":"serial","serial_slot":1}'),
    '23514', 'secure-send cannot be serial');

  perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(sealed_recipient || jsonb_build_object(
    'company_id', away, 'assignment_id', gen_random_uuid())), '23503', 'review belongs to the other tenant with the same envelope GUID');
  perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(candidate || jsonb_build_object(
    'envelope_id', sealed_envelope, 'mode', 'sealed', 'routing', 'parallel', 'serial_slot', null)),
    '23503', 'review belongs to another envelope with the same purpose');
  perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(candidate || '{"review_revision_number":2}'),
    '23503', 'substituted revision number with a valid review GUID');
  perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(candidate || jsonb_build_object(
    'review_revision_id', parallel_review, 'routing', 'parallel', 'serial_slot', null)),
    '23503', 'substituted review GUID with a valid revision number');
  perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(candidate || jsonb_build_object(
    'review_revision_id', legacy_review, 'review_revision_number', 3)),
    '23503', 'legacy review has no explicit routing');
  perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(candidate || '{"mode":"sealed"}'),
    '23503', 'mode conflicts with the envelope');
  perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(next_review_recipient || jsonb_build_object(
    'assignment_id', gen_random_uuid(), 'principal_id', gen_random_uuid(), 'contact_version_id', gen_random_uuid(),
    'purpose', 'secure-send', 'role', 'viewer')), '23503', 'purpose conflicts with the envelope');

  foreach bad in array array[
    'null'::jsonb, '[]'::jsonb, to_jsonb(contact_wrap::text),
    contact_wrap - 'nonce', contact_wrap - 'ciphertext', contact_wrap - 'tag',
    contact_wrap || '{"extra":""}', contact_wrap || '{"formatVersion":"1"}', contact_wrap || '{"formatVersion":2}',
    contact_wrap || '{"nonce":123}', contact_wrap || '{"ciphertext":12345}', contact_wrap || '{"ciphertext":""}',
    contact_wrap || '{"ciphertext":"A"}', contact_wrap || '{"ciphertext":"AB"}',
    contact_wrap || '{"ciphertext":"AAB"}', contact_wrap || '{"ciphertext":"AAA="}',
    contact_wrap || jsonb_build_object('nonce', repeat('A', 15)),
    contact_wrap || jsonb_build_object('nonce', repeat('A', 15) || '+'),
    contact_wrap || jsonb_build_object('tag', repeat('A', 21)),
    contact_wrap || jsonb_build_object('tag', repeat('A', 21) || 'B'),
    contact_wrap || jsonb_build_object('ciphertext', repeat('A', 514))
  ] loop
    perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(
      candidate || jsonb_build_object('wrapped_delivery_contact', bad)), '23514', 'malformed contact wrapper');
  end loop;
  perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(candidate - 'wrapped_delivery_contact'),
    '23502', 'contact wrapper is required');
  perform pg_temp.deny_signing_recipient(pg_temp.insert_signing_recipient(sealed_recipient || jsonb_build_object(
    'wrapped_delivery_contact', contact_wrap - 'tag')), '23514', 'sealed contact uses the same wrapper');

  filter_row := format(' where company_id = %L and envelope_id = %L and review_revision_id = %L and assignment_id = %L',
    home, standard_envelope, serial_review, first_director ->> 'assignment_id');
  foreach mutation in array array[
    'principal_id = gen_random_uuid()', 'contact_version_id = gen_random_uuid()', 'serial_slot = 3',
    'wrapped_delivery_contact = wrapped_delivery_contact', 'created_at = created_at'
  ] loop
    perform pg_temp.deny_signing_recipient(format('update %s set %s%s', relation, mutation, filter_row),
      '55000', 'owner cannot update an immutable assignment');
  end loop;
  perform pg_temp.deny_signing_recipient(format('delete from %s%s', relation, filter_row), '55000',
    'owner cannot delete an immutable assignment');
  perform pg_temp.deny_signing_recipient(format(
    'update opencharter_private.signing_envelope_reviews set recipient_routing = %L
     where company_id = %L and envelope_id = %L and id = %L', 'parallel', home, standard_envelope, serial_review),
    '55000', 'owner cannot change the routing of an immutable review');

  -- Match the shared rejection function, event, timing and scope without running a destructive statement.
  perform pg_temp.assert_signing_recipient((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = relation::regclass
      and ((tgname = 'signing_recipients_keep_history' and tgtype = 1 + 2 + 8 + 16)
        or (tgname = 'signing_recipients_keep_history_on_truncate' and tgtype = 2 + 32))
      and tgenabled = 'O' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure),
    'enabled unconditional before-row and before-statement history triggers');

  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_signing_recipient(not has_table_privilege(db_role, relation,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'), db_role || ' table ACL');
    perform pg_temp.assert_signing_recipient(not has_any_column_privilege(db_role, relation,
      'SELECT, INSERT, UPDATE, REFERENCES'), db_role || ' column ACL');
  end loop;

  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', now(), false);
  -- Reach the table ACL even for the guest, whose schema usage is normally absent.
  if not anon_had_usage then
    grant usage on schema opencharter_private to anon;
  end if;

  foreach db_role in array array['anon', 'service_role', 'authenticated'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', actor)::text, true);
    for app_role in select unnest(case when db_role = 'authenticated'
      then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array[db_role] end)
    loop
      if db_role = 'authenticated' then
        if app_role = 'nonmember' then
          delete from public.memberships where company_id = home and user_id = actor;
        else
          insert into public.memberships (company_id, user_id, role) values (home, actor, app_role)
          on conflict (company_id, user_id) do update set role = excluded.role;
        end if;
      end if;
      execute format('set local role %I', db_role);
      if db_role = 'authenticated' then
        perform pg_temp.assert_signing_recipient(
          exists (select 1 from public.companies where id = home) = (app_role <> 'nonmember')
          and not exists (select 1 from public.companies where id = away), app_role || ' tenant visibility control');
        perform pg_temp.assert_signing_recipient(opencharter_private.has_role(home, array[app_role]) =
          (app_role <> 'nonmember'), app_role || ' real role control');
      end if;
      set local row_security = off;
      perform pg_temp.deny_signing_recipient(format('select * from %s where company_id = %L', relation, home),
        '42501', app_role || ' same-tenant ACL read');
      perform pg_temp.deny_signing_recipient(format('select * from %s where company_id = %L', relation, away),
        '42501', app_role || ' cross-tenant ACL read');
      perform pg_temp.deny_signing_recipient(valid_insert, '42501', app_role || ' ACL insert');
      perform pg_temp.deny_signing_recipient(format('update %s set assignment_id = %L', relation, actor),
        '42501', app_role || ' ACL update');
      perform pg_temp.deny_signing_recipient(format('delete from %s', relation), '42501', app_role || ' ACL delete');
      set local row_security = on;
      reset role;
    end loop;
  end loop;

  -- Exercise RLS with actual DML grants, for both non-bypass roles.
  insert into public.memberships (company_id, user_id, role) values (home, actor, 'admin');
  grant select, insert, update, delete on opencharter_private.signing_envelope_recipients to anon, authenticated;
  -- A denied CHECK helper also raises 42501. Allow it here so only RLS can deny the valid insert.
  grant execute on function opencharter_private.valid_agent_envelope(jsonb) to anon, authenticated;
  foreach db_role in array array['anon', 'authenticated'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', actor)::text, true);
    execute format('set local role %I', db_role);
    if db_role = 'authenticated' then
      perform pg_temp.assert_signing_recipient(opencharter_private.has_role(home, array['admin']),
        'admin membership control for the independent policy checks');
    end if;
    execute format('select count(*) from %s where company_id in (%L,%L)', relation, home, away) into affected;
    perform pg_temp.assert_signing_recipient(affected = 0, db_role || ' RLS read');
    perform pg_temp.deny_signing_recipient(valid_insert, '42501', db_role || ' RLS insert');
    -- Do not read target columns, so SELECT RLS cannot hide an unsafe write policy.
    execute format('update %s set assignment_id = %L', relation, actor);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_recipient(affected = 0, db_role || ' RLS update');
    execute format('delete from %s', relation);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_recipient(affected = 0, db_role || ' RLS delete');
    perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', actor)::text, true);
    execute format('select count(*) from %s', relation) into affected;
    perform pg_temp.assert_signing_recipient(affected = 0, db_role || ' RLS read with forged worker claim');
    set local row_security = off;
    perform pg_temp.deny_signing_recipient(format('select * from %s', relation), '42501',
      db_role || ' row_security off cannot bypass RLS');
    set local row_security = on;
    reset role;
  end loop;
  revoke execute on function opencharter_private.valid_agent_envelope(jsonb) from anon, authenticated;
  revoke select, insert, update, delete on opencharter_private.signing_envelope_recipients from anon, authenticated;
  if not anon_had_usage then
    revoke usage on schema opencharter_private from anon;
  end if;
  perform set_config('request.jwt.claims', '', true);

  execute valid_insert;
  perform pg_temp.assert_signing_recipient((select count(*) = 8
    from opencharter_private.signing_envelope_recipients where company_id in (home, away)),
    'owner inserts the same valid fixture and still reads both tenants');
end;
$$;
