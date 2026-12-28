-- Synthetic storage transitions only. This block also rolls back its fixtures and grants.
create function pg_temp.assert_signing_code_receipt(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing guest code receipt assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_signing_code_receipt(p_sql text, p_state text, p_case text, p_message text default null)
returns void language plpgsql as $$
declare
  failure_message text;
begin
  execute p_sql;
  raise exception 'Signing guest code receipt unexpectedly accepted the operation' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failure_message = message_text;
  if sqlstate <> p_state or (p_message is not null and failure_message <> p_message) then
    raise exception 'Signing guest code receipt assertion failed: % (expected %, got %)', p_case, p_state, sqlstate;
  end if;
end;
$$;

create function pg_temp.insert_signing_code_receipt(p_fields jsonb)
returns text language sql as $$
  select format('insert into opencharter_private.signing_guest_code_receipts
    select * from jsonb_populate_record(null::opencharter_private.signing_guest_code_receipts, %L)', p_fields);
$$;

create function pg_temp.signing_code_challenge(
  p_company uuid, p_envelope uuid, p_review uuid, p_assignment uuid, p_id uuid, p_fixture integer,
  p_purpose text, p_attempt uuid
)
returns void language plpgsql as $$
declare
  invitation text := repeat(chr(65 + p_fixture), 42) || 'A';
  challenge text := repeat(chr(75 + p_fixture), 42) || 'A';
  expiry timestamptz := date_trunc('milliseconds', clock_timestamp()) + interval '9 minutes';
begin
  insert into opencharter_private.signing_guest_invitations
    (company_id, envelope_id, review_revision_id, assignment_id, envelope_purpose, mode, recipient_role,
      purpose, attempt_id, verifier, key_version, expires_at)
  select company_id, envelope_id, review_revision_id, assignment_id, purpose, mode, role,
    p_purpose, p_attempt, invitation, 1, expiry
  from opencharter_private.signing_envelope_recipients
  where (company_id, envelope_id, review_revision_id, assignment_id) =
    (p_company, p_envelope, p_review, p_assignment);
  update opencharter_private.signing_guest_invitations set consumed_at = clock_timestamp()
  where (company_id, verifier) = (p_company, invitation);
  insert into opencharter_private.signing_guest_challenges (company_id, id, invitation_verifier, verifier, expires_at)
  values (p_company, p_id, invitation, challenge, expiry);
end;
$$;

do $fixture$
declare
  home constant uuid := 'c1120000-0000-4000-8000-000000000001';
  away constant uuid := 'c1120000-0000-4000-8000-000000000002';
  receipts constant text := 'opencharter_private.signing_guest_code_receipts';
  unavailable constant text := 'Signing guest code receipt unavailable';
  envelope uuid := gen_random_uuid();
  review uuid := gen_random_uuid();
  newer_review uuid := gen_random_uuid();
  assignment uuid := gen_random_uuid();
  other_assignment uuid := gen_random_uuid();
  challenge uuid := gen_random_uuid();
  replacement uuid := gen_random_uuid();
  final_challenge uuid := gen_random_uuid();
  attempt uuid := gen_random_uuid();
  session_id uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  operation uuid;
  success_op uuid := gen_random_uuid();
  saved_ids uuid[];
  saved_times timestamptz[];
  evidence jsonb;
  fifth jsonb;
  success jsonb;
  final_receipt jsonb;
  away_receipt jsonb;
  probe_sql text;
  away_probe_sql text;
  db_role text;
  app_role text;
  affected integer;
  key_wrap jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  sealed_parameters jsonb := jsonb_build_object('version', 1, 'iterations', 600000, 'salt', repeat('a', 32));
begin
  insert into public.companies (id, name)
  values (home, 'Fictional Code Receipt Company'), (away, 'Fictional Separate Code Receipt Company');
  insert into public.company_keys (company_id, wrapped_key)
  select id, key_wrap || '{"masterKeyVersion":1}'::jsonb from public.companies where id in (home, away);
  insert into opencharter_private.signing_envelopes
    (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  values (home, envelope, 'signing', 'sealed', null, null),
    (away, envelope, 'secure-send', 'standard', 1, key_wrap);
  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters, recipient_routing)
  select f.company_id, envelope, f.review_id, f.revision_number, e.mode, decode(repeat('ab', 32), 'hex'),
    case when e.mode = 'sealed' then sealed_parameters end, 'parallel'
  from (values (home, review, 1), (home, newer_review, 2), (away, review, 1)) as f(company_id, review_id, revision_number)
  join opencharter_private.signing_envelopes as e on (e.company_id, e.id) = (f.company_id, envelope);
  insert into opencharter_private.signing_envelope_recipients
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
     contact_version_id, purpose, mode, role, routing, wrapped_delivery_contact)
  select f.company_id, envelope, f.review_id, r.revision_number, f.assignment_id, gen_random_uuid(),
    gen_random_uuid(), e.purpose, e.mode, case when e.purpose = 'secure-send' then 'viewer' else 'signer' end,
    r.recipient_routing, key_wrap || jsonb_build_object('ciphertext', repeat('A', 64))
  from (values (home, review, assignment), (home, review, other_assignment),
    (home, newer_review, assignment), (away, review, assignment)) as f(company_id, review_id, assignment_id)
  join opencharter_private.signing_envelope_reviews as r
    on (r.company_id, r.envelope_id, r.id) = (f.company_id, envelope, f.review_id)
  join opencharter_private.signing_envelopes as e on (e.company_id, e.id) = (f.company_id, envelope);

  perform pg_temp.signing_code_challenge(home, envelope, review, assignment, challenge, 0, 'sign', null);
  perform pg_temp.signing_code_challenge(away, envelope, review, assignment, challenge, 1, 'view', null);
  perform pg_temp.signing_code_challenge(home, envelope, review, assignment, final_challenge, 2, 'final-confirmation', attempt);

  evidence := jsonb_build_object('company_id', home, 'envelope_id', envelope,
    'review_revision_id', review, 'assignment_id', assignment, 'purpose', 'sign',
    'challenge_id', challenge, 'command', 'verify_code', 'guest_login', session_user, 'outcome', 'metered_denial');
  perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(
    evidence || jsonb_build_object('operation_id', gen_random_uuid())), '42501', 'unmetered denial', unavailable);

  for failure_number in 1..5 loop
    operation := gen_random_uuid();
    fifth := evidence || jsonb_build_object('operation_id', operation);
    perform pg_temp.assert_signing_code_receipt(
      opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment, 'check_verification')
        = 'allowed', 'preflight allows the next code comparison');

    if failure_number = 5 then
      select event_ids, event_times into strict saved_ids, saved_times
      from opencharter_private.signing_guest_limits where company_id = home and budget = 'failure';
      begin
        perform pg_temp.assert_signing_code_receipt(opencharter_private.meter_signing_guest_limit(
          home, envelope, review, assignment, 'record_failure', operation) = 'allowed', 'tentative fifth charge');
        update opencharter_private.signing_guest_challenges set failed_attempts = 5
        where (company_id, id) = (home, challenge);
        execute pg_temp.insert_signing_code_receipt(fifth);
        raise exception 'Roll back the tentative denial' using errcode = 'OC501';
      exception when sqlstate 'OC501' then
        null;
      end;
      perform pg_temp.assert_signing_code_receipt(
        (select event_ids = saved_ids and event_times = saved_times
          from opencharter_private.signing_guest_limits where company_id = home and budget = 'failure')
        and (select failed_attempts = 4 from opencharter_private.signing_guest_challenges where (company_id, id) = (home, challenge))
        and not exists (select 1 from opencharter_private.signing_guest_code_receipts where company_id = home and operation_id = operation),
        'denial rollback restores both counters and removes the receipt');
    end if;

    perform pg_temp.assert_signing_code_receipt(opencharter_private.meter_signing_guest_limit(
      home, envelope, review, assignment, 'record_failure', operation) = 'allowed', 'T42 appends the exact operation');
    if failure_number = 1 then
      perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(fifth),
        '42501', 'meter alone does not prove a challenge increment', unavailable);
    end if;
    update opencharter_private.signing_guest_challenges set failed_attempts = failure_number
    where (company_id, id) = (home, challenge);
    if failure_number = 5 then
      perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(
        fifth || jsonb_build_object('challenge_id', final_challenge)), '42501', 'wrong challenge', unavailable);
      perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(
        fifth || jsonb_build_object('assignment_id', other_assignment)), '42501', 'wrong assignment', unavailable);
      perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(
        fifth || jsonb_build_object('review_revision_id', newer_review)), '42501', 'wrong review', unavailable);
      perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(
        fifth || jsonb_build_object('purpose', 'view')), '42501', 'incorrect purpose', unavailable);
      perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(
        fifth || jsonb_build_object('company_id', away, 'purpose', 'view')),
        '42501', 'an existing challenge in another tenant cannot use the charge', unavailable);
      perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(
        fifth || jsonb_build_object('outcome', 'session_created')), '42501', 'a failed challenge cannot create a session', unavailable);
    end if;
    execute pg_temp.insert_signing_code_receipt(fifth);
  end loop;
  perform pg_temp.assert_signing_code_receipt(
    (select failed_attempts = 5 and consumed_at is null
      from opencharter_private.signing_guest_challenges where (company_id, id) = (home, challenge))
    and (select cardinality(event_ids) = 5 and event_ids[5] = operation
      from opencharter_private.signing_guest_limits where company_id = home and budget = 'failure')
    and (select to_jsonb(r) = fifth || '{"attempt_id":null}'::jsonb
      from opencharter_private.signing_guest_code_receipts as r where (company_id, operation_id) = (home, operation)),
    'fifth failure leaves one exact receipt, five charges and five challenge failures');
  perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(fifth),
    '23505', 'exact duplicate must be recovered separately');
  perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(
    fifth || jsonb_build_object('challenge_id', final_challenge)), '23505', 'conflicting operation reuse');

  -- Age and prune the meter, supersede the invitation and replace the challenge.
  update opencharter_private.signing_guest_limits
  set event_times = array_fill(clock_timestamp() - interval '31 minutes', array[5])
  where company_id = home and budget = 'failure';
  update opencharter_private.signing_guest_challenges set revoked_at = clock_timestamp()
  where (company_id, id) = (home, challenge);
  update opencharter_private.signing_guest_invitations set superseded_at = clock_timestamp()
  where (company_id, verifier) = (home, repeat('A', 43));
  perform pg_temp.signing_code_challenge(home, envelope, review, assignment, replacement, 3, 'sign', null);

  -- Only the current operation can use the current failure evidence. The
  -- original challenge must stay unavailable even after a new charge.
  begin
    perform pg_temp.assert_signing_code_receipt(opencharter_private.meter_signing_guest_limit(
      home, envelope, review, assignment, 'record_failure', gen_random_uuid()) = 'allowed', 'aged events can be pruned');
    select event_ids into strict saved_ids from opencharter_private.signing_guest_limits
    where company_id = home and budget = 'failure';
    perform pg_temp.assert_signing_code_receipt(cardinality(saved_ids) = 1, 'aged events have been removed');
    perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(
      evidence || jsonb_build_object('operation_id', saved_ids[1])), '42501', 'superseded parent cannot support new history', unavailable);
    -- Keep the aged row for the success rollback and no-charge checks below.
    raise exception 'Roll back the pruning probe' using errcode = 'OC502';
  exception when sqlstate 'OC502' then
    null;
  end;
  perform pg_temp.assert_signing_code_receipt(
    (select to_jsonb(r) = fifth || '{"attempt_id":null}'::jsonb
      from opencharter_private.signing_guest_code_receipts as r where (company_id, operation_id) = (home, operation))
    and not exists (select 1 from opencharter_private.signing_guest_code_receipts
      where (company_id, operation_id, challenge_id) = (home, operation, replacement)),
    'exact denial survives aging, supersession and replacement');

  success := evidence || jsonb_build_object('operation_id', success_op,
    'challenge_id', replacement, 'outcome', 'session_created');
  perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(success),
    '42501', 'unconsumed challenge has no success evidence', unavailable);
  begin
    update opencharter_private.signing_guest_challenges set consumed_at = clock_timestamp()
    where (company_id, id) = (home, replacement);
    perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(success),
      '42501', 'consumed challenge without session', unavailable);
    insert into opencharter_private.signing_guest_sessions (company_id, id, challenge_id, verifier, expires_at)
    values (home, session_id, replacement, repeat('V', 42) || 'A',
      date_trunc('milliseconds', clock_timestamp()) + interval '14 minutes');
    begin
      perform pg_temp.assert_signing_code_receipt(opencharter_private.meter_signing_guest_limit(
        home, envelope, review, assignment, 'record_failure', success_op) = 'allowed', 'tentative conflicting charge');
      perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(success),
        '42501', 'a charged operation cannot also create a session', unavailable);
      raise exception 'Roll back the conflicting charge' using errcode = 'OC505';
    exception when sqlstate 'OC505' then
      null;
    end;
    execute pg_temp.insert_signing_code_receipt(success);
    raise exception 'Roll back the tentative session' using errcode = 'OC503';
  exception when sqlstate 'OC503' then
    null;
  end;
  perform pg_temp.assert_signing_code_receipt(
    (select consumed_at is null from opencharter_private.signing_guest_challenges where (company_id, id) = (home, replacement))
    and not exists (select 1 from opencharter_private.signing_guest_sessions where (company_id, id) = (home, session_id))
    and not exists (select 1 from opencharter_private.signing_guest_code_receipts where (company_id, operation_id) = (home, success_op)),
    'session rollback restores the challenge and removes the session and receipt');

  update opencharter_private.signing_guest_challenges set consumed_at = clock_timestamp()
  where (company_id, id) = (home, replacement);
  insert into opencharter_private.signing_guest_sessions (company_id, id, challenge_id, verifier, expires_at)
  values (home, session_id, replacement, repeat('V', 42) || 'A',
    date_trunc('milliseconds', clock_timestamp()) + interval '14 minutes');
  execute pg_temp.insert_signing_code_receipt(success);
  perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(
    success || jsonb_build_object('operation_id', gen_random_uuid())), '23505', 'one success receipt per challenge');
  update opencharter_private.signing_guest_sessions set revoked_at = clock_timestamp()
  where (company_id, id) = (home, session_id);
  update opencharter_private.signing_guest_challenges set revoked_at = clock_timestamp()
  where (company_id, id) = (home, replacement);
  perform pg_temp.assert_signing_code_receipt(
    (select count(*) = 1 from opencharter_private.signing_guest_sessions where (company_id, challenge_id) = (home, replacement))
    and (select to_jsonb(r) = success || '{"attempt_id":null}'::jsonb
      from opencharter_private.signing_guest_code_receipts as r where (company_id, operation_id) = (home, success_op))
    and (select cardinality(event_ids) = 5 and event_ids[5] = operation
      from opencharter_private.signing_guest_limits where company_id = home and budget = 'failure')
    and (select failed_attempts = 0 from opencharter_private.signing_guest_challenges where (company_id, id) = (home, replacement)),
    'one session and receipt, no success charge, immutable outcome after revocation');

  -- Create an admissible insert for each tenant and exercise scope checks.
  final_receipt := evidence || jsonb_build_object('challenge_id', final_challenge, 'operation_id', gen_random_uuid(),
    'purpose', 'final-confirmation', 'attempt_id', attempt, 'outcome', 'session_created');
  update opencharter_private.signing_guest_challenges set consumed_at = clock_timestamp()
  where (company_id, id) = (home, final_challenge);
  insert into opencharter_private.signing_guest_sessions (company_id, id, challenge_id, verifier, expires_at)
  values (home, gen_random_uuid(), final_challenge, repeat('W', 42) || 'A',
    date_trunc('milliseconds', clock_timestamp()) + interval '14 minutes');
  perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(
    final_receipt - 'attempt_id'), '23514', 'final confirmation requires a non-null attempt');
  perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(
    final_receipt || jsonb_build_object('attempt_id', gen_random_uuid())), '42501', 'wrong non-null attempt', unavailable);
  perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(
    final_receipt || '{"guest_login":"unbound_guest"}'::jsonb), '42501', 'guest login must match session_user', unavailable);

  away_receipt := fifth || jsonb_build_object('company_id', away, 'purpose', 'view');
  perform pg_temp.assert_signing_code_receipt(opencharter_private.meter_signing_guest_limit(
    away, envelope, review, assignment, 'record_failure', operation) = 'allowed', 'independent operation namespace');
  update opencharter_private.signing_guest_challenges set failed_attempts = 1
  where (company_id, id) = (away, challenge);
  begin
    update opencharter_private.signing_guest_limits
    set event_times[1] = clock_timestamp() - interval '31 minutes'
    where company_id = away and budget = 'failure';
    perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(away_receipt),
      '42501', 'the exact aged event cannot support a new receipt', unavailable);
    raise exception 'Restore the active failure evidence' using errcode = 'OC504';
  exception when sqlstate 'OC504' then
    null;
  end;
  perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(
    away_receipt || jsonb_build_object('attempt_id', attempt)), '23514', 'view requires a null attempt');
  perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(
    away_receipt || '{"command":"verify_session"}'::jsonb), '23514', 'fixed command only');
  perform pg_temp.deny_signing_code_receipt(pg_temp.insert_signing_code_receipt(
    away_receipt || '{"outcome":"unmetered_denial"}'::jsonb), '23514', 'closed outcome only');

  probe_sql := pg_temp.insert_signing_code_receipt(final_receipt);
  away_probe_sql := pg_temp.insert_signing_code_receipt(away_receipt);
  -- Populate both tenants before testing visibility. A later away insert
  -- cannot reuse the same charge for a second operation.
  execute away_probe_sql;
  perform pg_temp.assert_signing_code_receipt(
    (select count(*) = 2 from opencharter_private.signing_guest_code_receipts
      where company_id in (home, away) and operation_id = operation),
    'identical operation and challenge IDs are isolated between companies');

  perform pg_temp.deny_signing_code_receipt(format('update %s set outcome = %L', receipts, 'session_created'),
    '55000', 'populated owner update is forbidden');
  perform pg_temp.deny_signing_code_receipt(format('delete from %s', receipts), '55000', 'populated owner delete is forbidden');
  perform pg_temp.assert_signing_code_receipt((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = receipts::regclass
      and ((tgname = 'signing_guest_code_receipts_keep_history' and tgtype = 1 + 2 + 8 + 16)
        or (tgname = 'signing_guest_code_receipts_keep_history_on_truncate' and tgtype = 2 + 32))
      and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure),
    'both unconditional history guards are enabled');
  perform pg_temp.assert_signing_code_receipt((select relrowsecurity and relforcerowsecurity
    from pg_catalog.pg_class where oid = receipts::regclass), 'RLS is enabled and forced');
  perform pg_temp.assert_signing_code_receipt(not exists (
    select 1 from pg_catalog.pg_class as c
    cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) as acl
    where c.oid = receipts::regclass and acl.grantee = 0), 'PUBLIC has no receipt ACL');

  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_signing_code_receipt(not has_table_privilege(db_role, receipts,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      and not has_any_column_privilege(db_role, receipts, 'SELECT, INSERT, UPDATE, REFERENCES')
      and not has_function_privilege(db_role, 'opencharter_private.check_signing_guest_code_receipt()', 'EXECUTE'),
      db_role || ' has no effective receipt access');
    execute format('set local role %I', db_role);
    perform pg_temp.deny_signing_code_receipt(format('select * from %s where company_id = %L', receipts, home),
      '42501', db_role || ' same-tenant ACL read');
    perform pg_temp.deny_signing_code_receipt(format('select * from %s where company_id = %L', receipts, away),
      '42501', db_role || ' other-tenant ACL read');
    perform pg_temp.deny_signing_code_receipt(probe_sql, '42501', db_role || ' ACL insert');
    perform pg_temp.deny_signing_code_receipt(format('update %s set outcome = %L', receipts, 'session_created'),
      '42501', db_role || ' ACL update');
    perform pg_temp.deny_signing_code_receipt(format('delete from %s', receipts), '42501', db_role || ' ACL delete');
    set local role none;
  end loop;

  -- Temporary grants isolate RLS from ACLs for non-bypass browser roles.
  grant select, insert, update, delete on opencharter_private.signing_guest_code_receipts to anon, authenticated;
  insert into auth.users (id, email, is_anonymous) values (actor, actor::text || '@example.test', false);
  foreach db_role in array array['anon', 'authenticated'] loop
    for app_role in select unnest(case when db_role = 'authenticated'
      then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array['anon'] end)
    loop
      if db_role = 'authenticated' and app_role <> 'nonmember' then
        insert into public.memberships (company_id, user_id, role) values (home, actor, app_role)
        on conflict (company_id, user_id) do update set role = excluded.role;
      elsif app_role = 'nonmember' then
        delete from public.memberships where company_id = home and user_id = actor;
      end if;
      perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', actor)::text, true);
      execute format('set local role %I', db_role);
      perform pg_temp.assert_signing_code_receipt(row_security_active(receipts::regclass)
        and has_table_privilege(receipts, 'SELECT') and has_table_privilege(receipts, 'INSERT')
        and has_table_privilege(receipts, 'UPDATE') and has_table_privilege(receipts, 'DELETE'), app_role || ' RLS control');
      if db_role = 'authenticated' then
        perform pg_temp.assert_signing_code_receipt(
          opencharter_private.has_role(home, array[app_role]) = (app_role <> 'nonmember')
          and not exists (select 1 from public.companies where id = away), app_role || ' tenant membership control');
      end if;
      execute format('select count(*) from %s where company_id in (%L, %L)', receipts, home, away) into affected;
      perform pg_temp.assert_signing_code_receipt(affected = 0, app_role || ' same- and other-tenant RLS read');
      perform pg_temp.deny_signing_code_receipt(probe_sql, '42501', app_role || ' same-tenant RLS insert',
        'new row violates row-level security policy for table "signing_guest_code_receipts"');
      perform pg_temp.deny_signing_code_receipt(away_probe_sql, '42501', app_role || ' other-tenant RLS insert',
        'new row violates row-level security policy for table "signing_guest_code_receipts"');
      -- Avoid column reads or WHERE predicates so SELECT policies cannot hide broken writes.
      execute format('update %s set outcome = %L', receipts, 'session_created');
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_code_receipt(affected = 0, app_role || ' RLS update');
      execute format('delete from %s', receipts);
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_code_receipt(affected = 0, app_role || ' RLS delete');
      perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', actor)::text, true);
      execute format('select count(*) from %s', receipts) into affected;
      perform pg_temp.assert_signing_code_receipt(affected = 0, app_role || ' forged worker claim denied');
      set local role none;
    end loop;
  end loop;
  execute probe_sql;
  perform pg_temp.assert_signing_code_receipt((select count(*) = 8 and count(*) filter (where company_id = away) = 1
    from opencharter_private.signing_guest_code_receipts where company_id in (home, away)),
    'owner can insert exact final confirmation and read populated history for both tenants');

  raise exception 'Roll back signing guest code receipt fixtures' using errcode = 'OC112';
exception when sqlstate 'OC112' then
  null;
end;
$fixture$;

select pg_temp.assert_signing_code_receipt(
  not exists (select 1 from public.companies where id in (
    'c1120000-0000-4000-8000-000000000001', 'c1120000-0000-4000-8000-000000000002'
  ))
  and not exists (select 1 from opencharter_private.signing_guest_code_receipts where company_id in (
    'c1120000-0000-4000-8000-000000000001', 'c1120000-0000-4000-8000-000000000002'
  ))
  and not has_table_privilege('authenticated', 'opencharter_private.signing_guest_code_receipts', 'SELECT, INSERT, UPDATE, DELETE')
  and not has_table_privilege('anon', 'opencharter_private.signing_guest_code_receipts', 'SELECT, INSERT, UPDATE, DELETE'),
  'fixture history and temporary ACLs rolled back independently'
);
