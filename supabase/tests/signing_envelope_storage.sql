-- The database runner rolls back this suite and all its fixtures.
create function pg_temp.assert_envelope(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing storage assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_envelope(p_sql text, p_code text, p_case text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Signing storage unexpectedly accepted the operation' using errcode = 'OC404';
exception when others then
  if sqlstate <> p_code then
    raise exception 'Signing storage assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  envelope uuid := gen_random_uuid();
  sealed uuid := gen_random_uuid();
  first_review uuid := gen_random_uuid();
  next_review uuid := gen_random_uuid();
  away_review uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  wrap jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  params jsonb := jsonb_build_object('version', 1, 'iterations', 600000, 'salt', repeat('a', 32));
  commitment bytea := decode(repeat('ab', 32), 'hex');
  relation text;
  history_trigger record;
  db_role text;
  app_role text;
  mutation text;
  bad jsonb;
  affected integer;
  insert_header text := 'insert into opencharter_private.signing_envelopes
    (company_id, purpose, mode, key_version, wrapped_envelope_key) values ';
  insert_review text := 'insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters) values ';
begin
  insert into public.companies (id, name)
  values (home, 'Fictional Signing Company'), (away, 'Fictional Separate Company');
  insert into public.company_keys (company_id, wrapped_key)
  values (home, wrap || '{"masterKeyVersion": 1}'::jsonb);

  -- Key presence and references are enforced before the owner can persist a row.
  perform pg_temp.deny_envelope(insert_header || format('(%L,%L,%L,1,%L)', away, 'signing', 'standard', wrap),
    '23503', 'standard requires the same company key');
  perform pg_temp.deny_envelope(insert_header || format('(%L,%L,%L,1,null)', home, 'signing', 'standard'),
    '23514', 'standard requires a wrap');
  perform pg_temp.deny_envelope(insert_header || format('(%L,%L,%L,null,%L)', home, 'signing', 'standard', wrap),
    '23514', 'standard requires a separate key version');
  perform pg_temp.deny_envelope(insert_header || format('(%L,%L,%L,0,%L)', home, 'signing', 'standard', wrap),
    '23514', 'zero key version');
  perform pg_temp.deny_envelope(insert_header || format('(%L,%L,%L,9007199254740992,%L)', home, 'signing', 'standard', wrap),
    '23514', 'unsafe key version');
  perform pg_temp.deny_envelope(insert_header || format('(%L,%L,%L,1,null)', home, 'signing', 'sealed'),
    '23514', 'sealed key version');
  perform pg_temp.deny_envelope(insert_header || format('(%L,%L,%L,null,%L)', home, 'signing', 'sealed', wrap),
    '23514', 'sealed wrap');
  perform pg_temp.deny_envelope(insert_header || format('(%L,%L,%L,null,null)', home, 'signing', 'mixed'),
    '23514', 'unknown mode');
  perform pg_temp.deny_envelope(insert_header || format('(%L,%L,%L,null,null)', home, 'other', 'sealed'),
    '23514', 'unknown purpose');

  foreach bad in array array[
    'null'::jsonb, '[]'::jsonb, wrap - 'tag', wrap || '{"other":""}'::jsonb,
    wrap || '{"formatVersion":"1"}'::jsonb, wrap || '{"formatVersion":2}'::jsonb,
    wrap || '{"nonce":123}'::jsonb, wrap || '{"ciphertext":"AA"}'::jsonb,
    wrap || jsonb_build_object('nonce', repeat('A', 15) || '='),
    wrap || jsonb_build_object('tag', repeat('A', 21) || 'B'),
    wrap || jsonb_build_object('ciphertext', repeat('A', 42) || 'B'),
    wrap || jsonb_build_object('ciphertext', repeat('A', 43) || '=')
  ] loop
    perform pg_temp.deny_envelope(insert_header || format('(%L,%L,%L,1,%L)', home, 'signing', 'standard', bad),
      '23514', 'malformed standard wrap');
  end loop;

  insert into opencharter_private.signing_envelopes
    (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  values
    (home, envelope, 'signing', 'standard', 9007199254740991, wrap),
    (home, sealed, 'secure-send', 'sealed', null, null),
    (away, envelope, 'signing', 'sealed', null, null);
  perform pg_temp.assert_envelope((select count(*) = 3
    from opencharter_private.signing_envelopes), 'only synthetic headers are present');

  foreach bad in array array[
    null::jsonb, 'null'::jsonb, '[]'::jsonb, params - 'salt', params - 'iterations',
    params || '{"extra":""}'::jsonb, params || '{"version":2}'::jsonb,
    params || '{"version":"1"}'::jsonb, params || '{"iterations":600001}'::jsonb,
    params || '{"iterations":"600000"}'::jsonb, params || '{"salt":null}'::jsonb,
    params || jsonb_build_object('salt', repeat('A', 32)),
    params || jsonb_build_object('salt', repeat('a', 31))
  ] loop
    perform pg_temp.deny_envelope(insert_review ||
      format('(%L,%L,%L,1,%L,%L,%L)', home, sealed, first_review, 'sealed', commitment, bad),
      '23514', 'malformed sealed parameters');
  end loop;

  perform pg_temp.deny_envelope(insert_review ||
    format('(%L,%L,%L,1,%L,%L,%L)', home, envelope, first_review, 'standard', commitment, params),
    '23514', 'standard review cannot store sealed parameters');
  perform pg_temp.deny_envelope(insert_review ||
    format('(%L,%L,%L,1,%L,%L,null)', home, sealed, first_review, 'standard', commitment),
    '23503', 'review mode must match the header');
  perform pg_temp.deny_envelope(insert_review ||
    format('(%L,%L,%L,1,%L,%L,%L)', away, sealed, first_review, 'sealed', commitment, params),
    '23503', 'a review cannot reference another company envelope');
  perform pg_temp.deny_envelope(insert_review ||
    format('(%L,%L,%L,0,%L,%L,null)', home, envelope, first_review, 'standard', commitment),
    '23514', 'zero review revision');
  perform pg_temp.deny_envelope(insert_review ||
    format('(%L,%L,%L,2147483648,%L,%L,null)', home, envelope, first_review, 'standard', commitment),
    '22003', 'out of range review revision');
  perform pg_temp.deny_envelope(insert_review ||
    format('(%L,%L,%L,1,%L,%L,null)', home, envelope, envelope, 'standard', commitment),
    '23514', 'review and envelope GUIDs must differ');
  perform pg_temp.deny_envelope(insert_review ||
    format('(%L,%L,%L,1,%L,%L,null)', home, envelope, first_review, 'standard', '\x00'::bytea),
    '23514', 'wrong commitment length');

  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters)
  values
    (home, envelope, first_review, 1, 'standard', commitment, null),
    (home, envelope, next_review, 2147483647, 'standard', commitment, null),
    (home, sealed, next_review, 1, 'sealed', commitment, params),
    (away, envelope, away_review, 1, 'sealed', commitment, params);
  perform pg_temp.assert_envelope((select count(*) = 4
    from opencharter_private.signing_envelope_reviews), 'only synthetic reviews are present');
  perform pg_temp.deny_envelope(insert_review ||
    format('(%L,%L,%L,2,%L,%L,null)', home, envelope, first_review, 'standard', commitment),
    '23505', 'one number per review GUID within an envelope');
  perform pg_temp.deny_envelope(insert_review ||
    format('(%L,%L,%L,1,%L,%L,null)', home, envelope, gen_random_uuid(), 'standard', commitment),
    '23505', 'one GUID per review number within an envelope');

  update opencharter_private.signing_envelopes
  set state = 'reviewed', current_review_revision_id = first_review, current_review_revision_number = 1
  where company_id = home and id = envelope;
  update opencharter_private.signing_envelopes
  set state = 'reviewed', current_review_revision_id = next_review, current_review_revision_number = 1
  where company_id = home and id = sealed;
  perform pg_temp.assert_envelope((select current_review_revision_id = first_review
    from opencharter_private.signing_envelopes where company_id = home and id = envelope), 'owner binds an exact review');
  perform pg_temp.deny_envelope(format(
    'update opencharter_private.signing_envelopes set current_review_revision_id = %L where company_id = %L and id = %L',
    away_review, home, envelope), '23503', 'cross-company current review');
  perform pg_temp.deny_envelope(format(
    'update opencharter_private.signing_envelopes set current_review_revision_id = %L where company_id = %L and id = %L',
    first_review, home, sealed), '23503', 'cross-envelope current review');
  perform pg_temp.deny_envelope(format(
    'update opencharter_private.signing_envelopes set current_review_revision_id = %L where company_id = %L and id = %L',
    next_review, home, envelope), '23503', 'mismatched GUID and number despite valid individual references');
  perform pg_temp.deny_envelope(format(
    'update opencharter_private.signing_envelopes set state = %L where company_id = %L and id = %L',
    'declined', home, sealed), '23514', 'viewer-only delivery cannot record a signer decline');

  foreach mutation in array array[
    format('company_id = %L', away), 'id = gen_random_uuid()', 'purpose = ''secure-send''',
    'mode = ''sealed'', key_version = null, wrapped_envelope_key = null', 'key_version = 1',
    format('wrapped_envelope_key = %L', wrap || jsonb_build_object('nonce', repeat('B', 16))),
    'created_at = created_at - interval ''1 second''', 'state = ''unknown''', 'state = ''draft''',
    'current_review_revision_number = null', 'current_review_revision_id = null'
  ] loop
    perform pg_temp.deny_envelope(format(
      'update opencharter_private.signing_envelopes set %s where company_id = %L and id = %L',
      mutation, home, envelope), '23514', 'immutable identity or malformed state');
  end loop;

  -- Match pg_trigger.tgtype exactly. Statement = 0, row = 1, before = 2,
  -- delete = 8, update = 16, truncate = 32.
  -- Verify that the row triggers below exercise the same function as both statement triggers.
  for history_trigger in
    select * from (values
      ('opencharter_private.signing_envelopes'::regclass, 'signing_envelopes_keep_history', 1 + 2 + 8),
      ('opencharter_private.signing_envelopes'::regclass, 'signing_envelopes_keep_history_on_truncate', 2 + 32),
      ('opencharter_private.signing_envelope_reviews'::regclass, 'signing_envelope_reviews_keep_history', 1 + 2 + 8 + 16),
      ('opencharter_private.signing_envelope_reviews'::regclass, 'signing_envelope_reviews_keep_history_on_truncate', 2 + 32)
    ) as expected(table_id, trigger_name, trigger_type)
  loop
    perform pg_temp.assert_envelope(exists (
      select 1 from pg_catalog.pg_trigger
      where tgrelid = history_trigger.table_id
        and tgname = history_trigger.trigger_name
        and tgtype = history_trigger.trigger_type
        and tgenabled = 'O'
        and not tgisinternal
        and tgqual is null
        and tgnargs = 0
        and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
    ), 'enabled unconditional history trigger ' || history_trigger.trigger_name);
  end loop;

  perform pg_temp.deny_envelope(format(
    'delete from opencharter_private.signing_envelopes where company_id = %L and id = %L',
    home, envelope), '55000', 'owner cannot delete headers');
  perform pg_temp.deny_envelope(format(
    'delete from opencharter_private.signing_envelope_reviews where company_id = %L and envelope_id = %L and id = %L',
    home, envelope, first_review), '55000', 'owner cannot delete reviews');
  foreach mutation in array array[
    format('company_id = %L', away), 'id = gen_random_uuid()', 'envelope_id = gen_random_uuid()',
    'revision_number = 2', 'review_commitment = review_commitment', 'sealed_key_parameters = null'
  ] loop
    perform pg_temp.deny_envelope(format(
      'update opencharter_private.signing_envelope_reviews set %s where company_id = %L and envelope_id = %L and id = %L',
      mutation, home, envelope, first_review), '55000', 'owner cannot mutate immutable reviews');
  end loop;

  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', now(), false);

  foreach relation in array array[
    'opencharter_private.signing_envelopes', 'opencharter_private.signing_envelope_reviews'
  ] loop
    foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
      perform pg_temp.assert_envelope(not has_table_privilege(db_role, relation,
        'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'), 'direct table ACL for ' || db_role);
      perform pg_temp.assert_envelope(not has_any_column_privilege(db_role, relation,
        'SELECT, INSERT, UPDATE, REFERENCES'), 'direct column ACL for ' || db_role);
    end loop;

    -- These are the guest and worker DB roles. Worker privileges bypass RLS on
    -- other tables, so test the ACL here with row_security disabled.
    foreach db_role in array array['anon', 'service_role'] loop
      perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', actor)::text, true);
      set local row_security = off;
      execute format('set local role %I', db_role);
      perform pg_temp.deny_envelope(format('select * from %s where company_id = %L', relation, home),
        '42501', db_role || ' same-tenant read');
      perform pg_temp.deny_envelope(format('select * from %s where company_id = %L', relation, away),
        '42501', db_role || ' other-tenant read');
      perform pg_temp.deny_envelope(format('insert into %s default values', relation),
        '42501', db_role || ' direct insert');
      perform pg_temp.deny_envelope(format('update %s set id = id', relation), '42501', db_role || ' direct update');
      perform pg_temp.deny_envelope(format('delete from %s', relation), '42501', db_role || ' direct delete');
      reset role;
      set local row_security = on;
    end loop;

    foreach app_role in array array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] loop
      if app_role <> 'nonmember' then
        insert into public.memberships (company_id, user_id, role) values (home, actor, app_role)
        on conflict (company_id, user_id) do update set role = excluded.role;
      else
        delete from public.memberships where company_id = home and user_id = actor;
      end if;
      perform set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', actor)::text, true);
      set local role authenticated;
      perform pg_temp.assert_envelope(exists (select 1 from public.companies where id = home) = (app_role <> 'nonmember')
        and not exists (select 1 from public.companies where id = away), app_role || ' company visibility control');
      perform pg_temp.assert_envelope(opencharter_private.has_role(home, array[app_role]) = (app_role <> 'nonmember'),
        app_role || ' real role control');
      perform pg_temp.deny_envelope(format('select * from %s where company_id = %L', relation, home),
        '42501', app_role || ' same-tenant read');
      perform pg_temp.deny_envelope(format('select * from %s where company_id = %L', relation, away),
        '42501', app_role || ' other-tenant read');
      perform pg_temp.deny_envelope(format('insert into %s default values', relation),
        '42501', app_role || ' direct insert');
      perform pg_temp.deny_envelope(format('update %s set id = id', relation), '42501', app_role || ' direct update');
      perform pg_temp.deny_envelope(format('delete from %s', relation), '42501', app_role || ' direct delete');
      reset role;
    end loop;

    -- Grant DML inside the rollback-only test to exercise the policies independent of ACLs.
    execute format('grant select, insert, update, delete on %s to authenticated', relation);
    perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', actor)::text, true);
    set local role authenticated;
    execute format('select count(*) from %s where company_id in (%L,%L)', relation, home, away) into affected;
    perform pg_temp.assert_envelope(affected = 0, 'RLS denies reads with a forged worker claim');
    perform pg_temp.deny_envelope(format('insert into %s default values', relation), '42501', 'RLS denies insert');
    -- Avoid reading target columns so the SELECT policy cannot mask either write policy.
    execute format('update %s set id = %L', relation, actor);
    get diagnostics affected = row_count;
    perform pg_temp.assert_envelope(affected = 0, 'RLS denies update on ' || relation);
    execute format('delete from %s', relation);
    get diagnostics affected = row_count;
    perform pg_temp.assert_envelope(affected = 0, 'RLS denies delete on ' || relation);
    set local row_security = off;
    perform pg_temp.deny_envelope(format('select * from %s', relation), '42501', 'row_security off cannot bypass RLS');
    set local row_security = on;
    reset role;
    execute format('revoke select, insert, update, delete on %s from authenticated', relation);
  end loop;

  perform set_config('request.jwt.claims', '', true);
end;
$$;
