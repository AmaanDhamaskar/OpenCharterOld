-- The runner rolls back the suite. The fixture block also rolls back independently.
create function pg_temp.assert_signing_session(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing guest session assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_signing_session(p_sql text, p_code text, p_case text,
  p_constraint text default null, p_message_prefix text default null)
returns void language plpgsql as $$
declare
  failed_constraint text;
  failure_message text;
begin
  execute p_sql;
  raise exception 'Signing guest session unexpectedly accepted the operation' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failed_constraint = constraint_name, failure_message = message_text;
  if sqlstate <> p_code
    or (p_constraint is not null and failed_constraint is distinct from p_constraint)
    or (p_message_prefix is not null and not starts_with(failure_message, p_message_prefix)) then
    raise exception 'Signing guest session assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.insert_signing_session(p_row jsonb)
returns text language sql as $$
  select format(
    'insert into opencharter_private.signing_guest_sessions
      (company_id, id, challenge_id, verifier, issued_at, expires_at, revoked_at)
     values (%L,%L,%L,%L,%L,%L,%L)',
    p_row ->> 'company_id', p_row ->> 'id', p_row ->> 'challenge_id', p_row ->> 'verifier',
    p_row ->> 'issued_at', p_row ->> 'expires_at', p_row ->> 'revoked_at'
  );
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  envelope uuid := gen_random_uuid();
  review uuid := gen_random_uuid();
  assignment uuid := gen_random_uuid();
  sealed_envelope uuid := gen_random_uuid();
  sealed_review uuid := gen_random_uuid();
  sealed_assignment uuid := gen_random_uuid();
  attempt uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  key_wrap jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  contact_wrap jsonb := key_wrap || jsonb_build_object('ciphertext', repeat('A', 64));
  sealed_parameters jsonb := jsonb_build_object('version', 1, 'iterations', 600000, 'salt', repeat('a', 32));
  home_challenge uuid := gen_random_uuid();
  away_challenge uuid := gen_random_uuid();
  final_challenge uuid := gen_random_uuid();
  pending_challenge uuid := gen_random_uuid();
  revoked_challenge uuid := gen_random_uuid();
  revoked_invitation_challenge uuid := gen_random_uuid();
  superseded_invitation_challenge uuid := gen_random_uuid();
  stale_challenge uuid := gen_random_uuid();
  short_session_challenge uuid := gen_random_uuid();
  home_session uuid := gen_random_uuid();
  short_session uuid := gen_random_uuid();
  home_verifier text := repeat('X', 42) || 'A';
  away_verifier text := repeat('Y', 42) || 'E';
  probe_verifier text := repeat('Z', 42) || 'I';
  short_expiry timestamptz;
  probe jsonb;
  access_probe_sql text;
  owner_filter text;
  issued timestamptz;
  consumed timestamptz;
  invalidated timestamptz;
  test_case record;
  db_role text;
  app_role text;
  affected integer;
  failed_constraint text;
  sessions constant text := 'opencharter_private.signing_guest_sessions';
begin
  insert into public.companies (id, name)
  values (home, 'Fictional Session Company'), (away, 'Fictional Separate Session Company');
  insert into public.company_keys (company_id, wrapped_key)
  select id, key_wrap || '{"masterKeyVersion":1}'::jsonb from public.companies where id in (home, away);

  insert into opencharter_private.signing_envelopes
    (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  values
    (home, envelope, 'signing', 'standard', 1, key_wrap),
    (away, envelope, 'secure-send', 'standard', 1, key_wrap),
    (home, sealed_envelope, 'signing', 'sealed', null, null);

  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters, recipient_routing)
  select e.company_id, e.id, fixture.review_id, 1, e.mode, decode(repeat('ab', 32), 'hex'),
    case e.mode when 'sealed' then sealed_parameters end, 'parallel'
  from (values (home, envelope, review), (away, envelope, review), (home, sealed_envelope, sealed_review))
    as fixture(company_id, envelope_id, review_id)
  join opencharter_private.signing_envelopes e on e.company_id = fixture.company_id and e.id = fixture.envelope_id;

  insert into opencharter_private.signing_envelope_recipients
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
     contact_version_id, purpose, mode, role, routing, wrapped_delivery_contact)
  select r.company_id, r.envelope_id, r.id, r.revision_number, fixture.assignment_id,
    gen_random_uuid(), gen_random_uuid(), fixture.purpose, r.mode, fixture.role, r.recipient_routing, contact_wrap
  from (values
    (home, review, assignment, 'signing', 'signer'),
    (away, review, assignment, 'secure-send', 'viewer'),
    (home, sealed_review, sealed_assignment, 'signing', 'signer')
  ) as fixture(company_id, review_id, assignment_id, purpose, role)
  join opencharter_private.signing_envelope_reviews r on r.company_id = fixture.company_id and r.id = fixture.review_id;

  -- Use distinct invitation and challenge fixtures for each lifecycle case.
  for test_case in select * from (values
    (home, assignment, 'sign', null, home_challenge),
    (away, assignment, 'view', null, away_challenge),
    (home, sealed_assignment, 'final-confirmation', attempt, final_challenge),
    (home, assignment, 'sign', null, pending_challenge),
    (home, assignment, 'sign', null, revoked_challenge),
    (home, assignment, 'sign', null, revoked_invitation_challenge),
    (home, assignment, 'sign', null, superseded_invitation_challenge),
    (home, assignment, 'sign', null, stale_challenge),
    (home, assignment, 'sign', null, short_session_challenge)
  ) as fixture(company_id, assignment_id, purpose, attempt_id, challenge_id) loop
    insert into opencharter_private.signing_guest_invitations
      (company_id, envelope_id, review_revision_id, assignment_id, envelope_purpose, mode, recipient_role,
       purpose, attempt_id, verifier, key_version, expires_at)
    select r.company_id, r.envelope_id, r.review_revision_id, r.assignment_id, r.purpose, r.mode, r.role,
      test_case.purpose, test_case.attempt_id, replace(test_case.challenge_id::text, '-', '') || repeat('I', 11), 1,
      date_trunc('milliseconds', clock_timestamp()) +
        case when test_case.challenge_id = short_session_challenge then interval '2 seconds' else interval '10 minutes' end
    from opencharter_private.signing_envelope_recipients r
    where r.company_id = test_case.company_id and r.assignment_id = test_case.assignment_id;

    update opencharter_private.signing_guest_invitations set consumed_at = clock_timestamp()
      where company_id = test_case.company_id and verifier = replace(test_case.challenge_id::text, '-', '') || repeat('I', 11);
    insert into opencharter_private.signing_guest_challenges (company_id, id, invitation_verifier, verifier, expires_at)
    values (test_case.company_id, test_case.challenge_id, replace(test_case.challenge_id::text, '-', '') || repeat('I', 11),
      replace(test_case.challenge_id::text, '-', '') || repeat('C', 10) || 'A',
      date_trunc('milliseconds', clock_timestamp()) +
        case when test_case.challenge_id = stale_challenge then interval '2 seconds' else interval '10 minutes' end);
  end loop;

  update opencharter_private.signing_guest_challenges set consumed_at = clock_timestamp()
    where company_id in (home, away) and id in (
      home_challenge, away_challenge, final_challenge, revoked_challenge, revoked_invitation_challenge,
      superseded_invitation_challenge, stale_challenge, short_session_challenge
    );
  update opencharter_private.signing_guest_challenges set revoked_at = clock_timestamp()
    where company_id = home and id = revoked_challenge;
  update opencharter_private.signing_guest_invitations set revoked_at = clock_timestamp()
    where company_id = home and verifier = replace(revoked_invitation_challenge::text, '-', '') || repeat('I', 11);
  update opencharter_private.signing_guest_invitations set superseded_at = clock_timestamp()
    where company_id = home and verifier = replace(superseded_invitation_challenge::text, '-', '') || repeat('I', 11);

  probe := jsonb_build_object('company_id', home, 'id', gen_random_uuid(), 'challenge_id', final_challenge,
    'verifier', probe_verifier, 'expires_at', date_trunc('milliseconds', clock_timestamp()) + interval '15 minutes');
  access_probe_sql := pg_temp.insert_signing_session(probe);
  owner_filter := format(' where company_id = %L and id = %L', home, home_session);

  for test_case in select * from (values
    (jsonb_build_object('company_id', away), 'wrong tenant for the challenge'),
    (jsonb_build_object('challenge_id', away_challenge), 'other tenant challenge in the home tenant'),
    (jsonb_build_object('challenge_id', gen_random_uuid()), 'missing challenge')
  ) as cases(patch, label) loop
    perform pg_temp.deny_signing_session(pg_temp.insert_signing_session(probe || test_case.patch),
      '23503', test_case.label, 'signing_guest_sessions_challenge_fkey');
  end loop;

  for test_case in select * from (values
    (pending_challenge, 'unverified challenge'),
    (revoked_challenge, 'revoked successful challenge'),
    (revoked_invitation_challenge, 'successful challenge on revoked invitation'),
    (superseded_invitation_challenge, 'successful challenge on superseded invitation')
  ) as cases(challenge_id, label) loop
    perform pg_temp.deny_signing_session(pg_temp.insert_signing_session(
      probe || jsonb_build_object('challenge_id', test_case.challenge_id)), '23514', test_case.label);
  end loop;

  -- Model a failed session insert in the same transaction scope as consumption.
  begin
    update opencharter_private.signing_guest_challenges set consumed_at = clock_timestamp()
      where company_id = home and id = pending_challenge;
    execute pg_temp.insert_signing_session(probe || jsonb_build_object('challenge_id', pending_challenge,
      'expires_at', date_trunc('milliseconds', clock_timestamp()) + interval '16 minutes'));
    raise exception 'Signing guest session unexpectedly accepted the oversized lifetime' using errcode = 'OC404';
  exception when check_violation then
    get stacked diagnostics failed_constraint = constraint_name;
    perform pg_temp.assert_signing_session(failed_constraint = 'signing_guest_sessions_expiry',
      'atomic write probe failed on the session lifetime check');
    perform pg_temp.assert_signing_session((select consumed_at is null
      from opencharter_private.signing_guest_challenges where company_id = home and id = pending_challenge),
      'failed session insertion rolls back challenge consumption');
  end;

  for test_case in select * from (values
    (jsonb_build_object('verifier', repeat('A', 42)), '23514', 'signing_guest_sessions_verifier_encoding', 'short verifier'),
    (jsonb_build_object('verifier', repeat('A', 43) || '='), '23514', 'signing_guest_sessions_verifier_encoding', 'padded verifier'),
    (jsonb_build_object('verifier', repeat('A', 42) || 'B'), '23514', 'signing_guest_sessions_verifier_encoding', 'nonzero pad bits'),
    (jsonb_build_object('verifier', '+' || repeat('A', 42)), '23514', 'signing_guest_sessions_verifier_encoding', 'standard Base64 character'),
    (jsonb_build_object('verifier', repeat('A', 43) || chr(10)), '23514', 'signing_guest_sessions_verifier_encoding', 'verifier with newline'),
    ('{"verifier":null}'::jsonb, '23502', null, 'missing verifier'),
    ('{"id":null}'::jsonb, '23502', null, 'missing locator'),
    ('{"challenge_id":null}'::jsonb, '23502', null, 'missing challenge reference'),
    ('{"expires_at":null}'::jsonb, '23502', null, 'missing expiry'),
    (jsonb_build_object('issued_at', clock_timestamp()), '23514', null, 'caller-controlled issuance timestamp'),
    (jsonb_build_object('revoked_at', clock_timestamp()), '23514', null, 'prerevoked session'),
    ('{"expires_at":"infinity"}'::jsonb, '23514', 'signing_guest_sessions_expiry', 'infinite expiry'),
    (jsonb_build_object('expires_at', date_trunc('milliseconds', clock_timestamp())), '23514',
      'signing_guest_sessions_expiry', 'expiry at or before issuance'),
    (jsonb_build_object('expires_at', date_trunc('milliseconds', clock_timestamp()) + interval '16 minutes'), '23514',
      'signing_guest_sessions_expiry', 'lifetime exceeds fifteen minutes'),
    (jsonb_build_object('expires_at', date_trunc('milliseconds', clock_timestamp()) + interval '1 minute 1 microsecond'), '23514',
      'signing_guest_sessions_expiry', 'expiry with submillisecond precision')
  ) as cases(patch, code, constraint_name, label) loop
    perform pg_temp.deny_signing_session(pg_temp.insert_signing_session(probe || test_case.patch),
      test_case.code, test_case.label, test_case.constraint_name);
  end loop;

  execute pg_temp.insert_signing_session(probe || jsonb_build_object('id', home_session,
    'challenge_id', home_challenge, 'verifier', home_verifier));
  execute pg_temp.insert_signing_session(probe || jsonb_build_object('company_id', away, 'id', home_session,
    'challenge_id', away_challenge, 'verifier', away_verifier));
  select s.issued_at, c.consumed_at into strict issued, consumed
    from opencharter_private.signing_guest_sessions s
    join opencharter_private.signing_guest_challenges c on (s.company_id, s.challenge_id) = (c.company_id, c.id)
    where s.company_id = home and s.id = home_session;
  perform pg_temp.assert_signing_session((select count(*) = 2 and bool_and(
    c.consumed_at <= s.issued_at and s.issued_at <= clock_timestamp() and s.issued_at < s.expires_at
    and s.expires_at - s.issued_at <= interval '15 minutes' and s.revoked_at is null
    and i.envelope_id = envelope and i.review_revision_id = review and i.assignment_id = assignment
    and (i.company_id = home and i.purpose = 'sign' and i.recipient_role = 'signer'
      or i.company_id = away and i.purpose = 'view' and i.recipient_role = 'viewer'))
    from opencharter_private.signing_guest_sessions s
    join opencharter_private.signing_guest_challenges c on (s.company_id, s.challenge_id) = (c.company_id, c.id)
    join opencharter_private.signing_guest_invitations i on (c.company_id, c.invitation_verifier) = (i.company_id, i.verifier)
    where s.company_id in (home, away) and s.id = home_session),
    'owner reads the same opaque locator under two exact tenant and purpose scopes with trusted issuance');

  perform pg_temp.deny_signing_session(pg_temp.insert_signing_session(probe || jsonb_build_object('id', home_session)),
    '23505', 'locator cannot be reused in the same company', 'signing_guest_sessions_pkey');
  perform pg_temp.deny_signing_session(pg_temp.insert_signing_session(probe || jsonb_build_object('verifier', away_verifier)),
    '23505', 'verifier cannot be reused across tenants or scopes', 'signing_guest_sessions_verifier_key');
  perform pg_temp.deny_signing_session(pg_temp.insert_signing_session(probe || jsonb_build_object('challenge_id', home_challenge)),
    '23505', 'successful challenge cannot issue two sessions', 'signing_guest_sessions_challenge_key');

  for test_case in select * from (values
    ('company_id', away::text), ('id', gen_random_uuid()::text), ('challenge_id', final_challenge::text),
    ('verifier', probe_verifier), ('issued_at', (issued - interval '1 microsecond')::text),
    ('expires_at', (date_trunc('milliseconds', clock_timestamp()) + interval '2 minutes')::text)
  ) as cases(column_name, value) loop
    perform pg_temp.deny_signing_session(format('update %s set %I = %L%s',
      sessions, test_case.column_name, test_case.value, owner_filter), '23514', 'immutable ' || test_case.column_name);
  end loop;

  perform pg_temp.deny_signing_session(format('update %s set revoked_at = %L%s',
    sessions, issued - interval '1 microsecond', owner_filter),
    '23514', 'revocation before issuance', 'signing_guest_sessions_revocation');
  perform pg_temp.deny_signing_session(format('update %s set revoked_at = clock_timestamp() + interval ''1 minute''%s',
    sessions, owner_filter), '23514', 'future revocation');
  execute format('update %s set revoked_at = clock_timestamp()%s returning revoked_at', sessions, owner_filter)
    into strict invalidated;
  perform pg_temp.deny_signing_session(format('update %s set revoked_at = null%s', sessions, owner_filter),
    '23514', 'revocation cannot be undone');
  perform pg_temp.deny_signing_session(format('update %s set revoked_at = %L%s',
    sessions, invalidated - interval '1 microsecond', owner_filter), '23514', 'revocation cannot be rewritten');
  perform pg_temp.deny_signing_session(pg_temp.insert_signing_session(probe || jsonb_build_object('challenge_id', home_challenge)),
    '23505', 'revoked session still reserves its successful challenge', 'signing_guest_sessions_challenge_key');
  perform pg_temp.assert_signing_session((select s.revoked_at = invalidated and c.consumed_at = consumed
    from opencharter_private.signing_guest_sessions s
    join opencharter_private.signing_guest_challenges c on (s.company_id, s.challenge_id) = (c.company_id, c.id)
    where s.company_id = home and s.id = home_session), 'revocation preserves the session and original challenge consumption');

  select expires_at into strict short_expiry from opencharter_private.signing_guest_challenges
    where company_id = home and id = stale_challenge;
  perform pg_sleep_until(short_expiry);
  perform pg_temp.deny_signing_session(pg_temp.insert_signing_session(probe || jsonb_build_object('challenge_id', stale_challenge)),
    '23514', 'stale consumed challenge cannot issue a session', null,
    'Signing guest session requires a current successful challenge');

  -- Invitation expiry limits redemption. It does not expire a successful active challenge.
  perform pg_sleep_until((select expires_at from opencharter_private.signing_guest_invitations
    where company_id = home and verifier = replace(short_session_challenge::text, '-', '') || repeat('I', 11)));
  short_expiry := date_trunc('milliseconds', clock_timestamp()) + interval '2 seconds';
  execute pg_temp.insert_signing_session(probe || jsonb_build_object('id', short_session,
    'challenge_id', short_session_challenge, 'verifier', repeat('W', 42) || 'A', 'expires_at', short_expiry));
  perform pg_temp.assert_signing_session((select i.expires_at <= s.issued_at and s.issued_at < c.expires_at
    from opencharter_private.signing_guest_sessions s
    join opencharter_private.signing_guest_challenges c on (s.company_id, s.challenge_id) = (c.company_id, c.id)
    join opencharter_private.signing_guest_invitations i on (c.company_id, c.invitation_verifier) = (i.company_id, i.verifier)
    where s.company_id = home and s.id = short_session), 'redeemed invitation expiry is independent of session issuance');
  perform pg_sleep_until(short_expiry);
  update opencharter_private.signing_guest_sessions set revoked_at = clock_timestamp()
    where company_id = home and id = short_session returning revoked_at into strict invalidated;
  perform pg_temp.assert_signing_session(invalidated >= short_expiry, 'owner retains and can revoke an expired session');

  perform pg_temp.deny_signing_session(format('delete from %s', sessions),
    '55000', 'owner cannot delete populated history');
  perform pg_temp.assert_signing_session((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = sessions::regclass
      and ((tgname = 'signing_guest_sessions_keep_history' and tgtype = 1 + 2 + 8)
        or (tgname = 'signing_guest_sessions_keep_history_on_truncate' and tgtype = 2 + 32))
      and tgenabled = 'O' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure),
    'retention guards are unconditional');
  perform pg_temp.assert_signing_session((select relrowsecurity from pg_catalog.pg_class
    where oid = sessions::regclass), 'session RLS is enabled');
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_signing_session(not has_table_privilege(db_role, sessions,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
      and not has_any_column_privilege(db_role, sessions, 'SELECT, INSERT, UPDATE, REFERENCES'),
      db_role || ' has no session ACLs');
    perform pg_temp.assert_signing_session(not has_function_privilege(db_role,
      'opencharter_private.guard_signing_guest_session()', 'EXECUTE')
      and not has_function_privilege(db_role,
        'opencharter_private.check_signing_guest_session_challenge()', 'EXECUTE'),
      db_role || ' has no trigger function ACLs');
  end loop;

  -- Grant schema usage here so that the first checks exercise table ACLs.
  grant usage on schema opencharter_private to anon;
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', now(), false);
  foreach db_role in array array['anon', 'authenticated', 'service_role'] loop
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
        perform pg_temp.assert_signing_session(opencharter_private.has_role(home, array[app_role]) =
          (app_role <> 'nonmember'), app_role || ' membership control');
        perform pg_temp.assert_signing_session(
          exists (select 1 from public.companies where id = home) = (app_role <> 'nonmember')
          and not exists (select 1 from public.companies where id = away), app_role || ' tenant control');
      end if;
      set local row_security = off;
      perform pg_temp.deny_signing_session(format('select * from %s where company_id = %L', sessions, home),
        '42501', app_role || ' same-tenant ACL read');
      perform pg_temp.deny_signing_session(format('select * from %s where company_id = %L', sessions, away),
        '42501', app_role || ' cross-tenant ACL read');
      perform pg_temp.deny_signing_session(access_probe_sql, '42501', app_role || ' ACL insert');
      perform pg_temp.deny_signing_session(format('update %s set revoked_at = ''2000-01-01 00:00:00+00''', sessions),
        '42501', app_role || ' ACL update');
      perform pg_temp.deny_signing_session(format('delete from %s', sessions), '42501', app_role || ' ACL delete');
      set local row_security = on;
      set local role none;
    end loop;
  end loop;

  -- The table grants are scoped to this fixture block and isolate RLS for non-bypass roles.
  grant select, insert, update, delete on opencharter_private.signing_guest_sessions to anon, authenticated;
  insert into public.memberships (company_id, user_id, role) values (home, actor, 'admin');
  foreach db_role in array array['anon', 'authenticated'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', actor)::text, true);
    execute format('set local role %I', db_role);
    if db_role = 'authenticated' then
      perform pg_temp.assert_signing_session(opencharter_private.has_role(home, array['admin']), 'RLS admin control');
    end if;
    execute format('select count(*) from %s where company_id in (%L,%L)', sessions, home, away) into affected;
    perform pg_temp.assert_signing_session(affected = 0, db_role || ' RLS read');
    perform pg_temp.deny_signing_session(access_probe_sql, '42501', db_role || ' RLS insert', null,
      'new row violates row-level security policy');
    -- No target columns are read, so SELECT RLS cannot hide a broken write policy.
    execute format('update %s set revoked_at = ''2000-01-01 00:00:00+00''', sessions);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_session(affected = 0, db_role || ' RLS update');
    execute format('delete from %s', sessions);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_session(affected = 0, db_role || ' RLS delete');
    perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', actor)::text, true);
    execute format('select count(*) from %s', sessions) into affected;
    perform pg_temp.assert_signing_session(affected = 0, db_role || ' RLS read with forged worker claim');
    set local row_security = off;
    perform pg_temp.deny_signing_session(format('select * from %s', sessions),
      '42501', db_role || ' row_security off cannot bypass RLS');
    set local row_security = on;
    set local role none;
  end loop;

  execute access_probe_sql;
  perform pg_temp.assert_signing_session((select i.attempt_id = attempt and i.purpose = 'final-confirmation'
    and i.envelope_id = sealed_envelope and i.review_revision_id = sealed_review and i.assignment_id = sealed_assignment
    and c.id = final_challenge and c.consumed_at is not null and s.revoked_at is null
    from opencharter_private.signing_guest_sessions s
    join opencharter_private.signing_guest_challenges c on (s.company_id, s.challenge_id) = (c.company_id, c.id)
    join opencharter_private.signing_guest_invitations i on (c.company_id, c.invitation_verifier) = (i.company_id, i.verifier)
    where s.company_id = home and s.verifier = probe_verifier),
    'owner inserts the denied session for the exact sealed confirmation attempt');
  perform pg_temp.assert_signing_session((select count(*) = 4 and count(*) filter (where company_id = away) = 1
    from opencharter_private.signing_guest_sessions where company_id in (home, away)),
    'owner can read intact session history in both tenants');

  raise exception 'Roll back signing guest session fixtures' using errcode = 'OC200';
exception when sqlstate 'OC200' then
  null;
end;
$$;
