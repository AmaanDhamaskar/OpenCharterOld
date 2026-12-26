-- The runner rolls back the suite. The fixture block also rolls back independently.
create function pg_temp.assert_signing_challenge(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing guest challenge assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_signing_challenge(p_sql text, p_code text, p_case text,
  p_constraint text default null, p_message_prefix text default null)
returns void language plpgsql as $$
declare
  failed_constraint text;
  failure_message text;
begin
  execute p_sql;
  raise exception 'Signing guest challenge unexpectedly accepted the operation' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failed_constraint = constraint_name, failure_message = message_text;
  if sqlstate <> p_code
    or (p_constraint is not null and failed_constraint is distinct from p_constraint)
    or (p_message_prefix is not null and not starts_with(failure_message, p_message_prefix)) then
    raise exception 'Signing guest challenge assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.insert_signing_challenge(p_row jsonb)
returns text language sql as $$
  select format(
    'insert into opencharter_private.signing_guest_challenges
      (company_id, id, invitation_verifier, verifier, issued_at, expires_at, failed_attempts, consumed_at, revoked_at)
     values (%L,%L,%L,%L,%L,%L,%L,%L,%L)',
    p_row ->> 'company_id', p_row ->> 'id', p_row ->> 'invitation_verifier', p_row ->> 'verifier',
    p_row ->> 'issued_at', p_row ->> 'expires_at', p_row ->> 'failed_attempts',
    p_row ->> 'consumed_at', p_row ->> 'revoked_at'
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
  home_invitation text := repeat('A', 43);
  away_invitation text := repeat('B', 42) || 'E';
  final_invitation text := repeat('C', 42) || 'I';
  unused_invitation text := repeat('D', 42) || 'M';
  revoked_invitation text := repeat('E', 42) || 'Q';
  superseded_invitation text := repeat('F', 42) || 'U';
  home_id uuid := gen_random_uuid();
  away_id uuid := gen_random_uuid();
  replacement_id uuid := gen_random_uuid();
  short_id uuid := gen_random_uuid();
  home_verifier text := repeat('G', 42) || 'Y';
  away_verifier text := repeat('H', 42) || 'c';
  replacement_verifier text := repeat('I', 42) || 'g';
  short_verifier text := repeat('J', 42) || 'k';
  probe_verifier text := repeat('K', 42) || 'o';
  short_expiry timestamptz;
  short_invitation_expiry timestamptz;
  short_invitation text := repeat('L', 42) || 's';
  probe jsonb;
  access_probe_sql text;
  test_case record;
  owner_filter text;
  replacement_filter text;
  short_filter text;
  issued timestamptz;
  consumed timestamptz;
  invalidated timestamptz;
  db_role text;
  app_role text;
  affected integer;
  challenges constant text := 'opencharter_private.signing_guest_challenges';
begin
  insert into public.companies (id, name)
  values (home, 'Fictional Challenge Company'), (away, 'Fictional Separate Challenge Company');
  insert into public.company_keys (company_id, wrapped_key)
  select id, key_wrap || '{"masterKeyVersion":1}'::jsonb from public.companies where id in (home, away);

  insert into opencharter_private.signing_envelopes
    (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  values
    (home, envelope, 'signing', 'standard', 1, key_wrap),
    (away, envelope, 'signing', 'standard', 1, key_wrap),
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
    gen_random_uuid(), gen_random_uuid(), 'signing', r.mode, 'signer', r.recipient_routing, contact_wrap
  from (values (home, review, assignment), (away, review, assignment), (home, sealed_review, sealed_assignment))
    as fixture(company_id, review_id, assignment_id)
  join opencharter_private.signing_envelope_reviews r on r.company_id = fixture.company_id and r.id = fixture.review_id;

  insert into opencharter_private.signing_guest_invitations
    (company_id, envelope_id, review_revision_id, assignment_id, envelope_purpose, mode, recipient_role,
     purpose, attempt_id, verifier, key_version, expires_at)
  select r.company_id, r.envelope_id, r.review_revision_id, r.assignment_id, r.purpose, r.mode, r.role,
    fixture.purpose, fixture.attempt_id, fixture.verifier, 1, date_trunc('milliseconds', clock_timestamp()) + interval '10 minutes'
  from (values
    (home, assignment, 'sign', null, home_invitation),
    (away, assignment, 'sign', null, away_invitation),
    (home, sealed_assignment, 'final-confirmation', attempt, final_invitation),
    (home, assignment, 'sign', null, unused_invitation),
    (home, assignment, 'sign', null, revoked_invitation),
    (home, assignment, 'sign', null, superseded_invitation)
  ) as fixture(company_id, assignment_id, purpose, attempt_id, verifier)
  join opencharter_private.signing_envelope_recipients r
    on r.company_id = fixture.company_id and r.assignment_id = fixture.assignment_id;

  update opencharter_private.signing_guest_invitations set consumed_at = clock_timestamp()
    where verifier in (home_invitation, away_invitation, final_invitation, revoked_invitation, superseded_invitation);
  update opencharter_private.signing_guest_invitations set revoked_at = clock_timestamp()
    where verifier = revoked_invitation;
  update opencharter_private.signing_guest_invitations set superseded_at = clock_timestamp()
    where verifier = superseded_invitation;

  insert into opencharter_private.signing_guest_challenges (company_id, id, invitation_verifier, verifier, expires_at)
  values
    (home, home_id, home_invitation, home_verifier, date_trunc('milliseconds', clock_timestamp()) + interval '10 minutes'),
    (away, away_id, away_invitation, away_verifier, date_trunc('milliseconds', clock_timestamp()) + interval '10 minutes');
  perform pg_temp.assert_signing_challenge((select count(*) = 2 and bool_and(
    c.issued_at >= i.consumed_at and c.issued_at <= clock_timestamp()
    and c.issued_at < c.expires_at and c.expires_at - c.issued_at <= interval '10 minutes'
    and c.failed_attempts = 0 and num_nonnulls(c.consumed_at, c.revoked_at) = 0
    and i.envelope_id = envelope and i.review_revision_id = review and i.assignment_id = assignment)
    from opencharter_private.signing_guest_challenges c
    join opencharter_private.signing_guest_invitations i
      on (c.company_id, c.invitation_verifier) = (i.company_id, i.verifier)
    where c.company_id in (home, away)), 'owner issues fresh tenant-bound challenges');

  probe := jsonb_build_object('company_id', home, 'id', gen_random_uuid(), 'invitation_verifier', final_invitation,
    'verifier', probe_verifier, 'expires_at', date_trunc('milliseconds', clock_timestamp()) + interval '5 minutes',
    'failed_attempts', 0);
  access_probe_sql := pg_temp.insert_signing_challenge(probe);
  owner_filter := format(' where company_id = %L and id = %L', home, home_id);
  replacement_filter := format(' where company_id = %L and id = %L', home, replacement_id);
  short_filter := format(' where company_id = %L and id = %L', home, short_id);

  for test_case in select * from (values
    (jsonb_build_object('company_id', away), 'wrong tenant for confirmation invitation'),
    (jsonb_build_object('invitation_verifier', away_invitation), 'other tenant invitation in the home tenant'),
    (jsonb_build_object('invitation_verifier', repeat('X', 42) || 's'), 'missing invitation')
  ) as cases(patch, label) loop
    perform pg_temp.deny_signing_challenge(pg_temp.insert_signing_challenge(probe || test_case.patch),
      '23503', test_case.label, 'signing_guest_challenges_invitation_fkey');
  end loop;

  for test_case in select * from (values
    (unused_invitation, 'unredeemed invitation'),
    (revoked_invitation, 'revoked invitation'),
    (superseded_invitation, 'superseded invitation')
  ) as cases(parent_verifier, label) loop
    perform pg_temp.deny_signing_challenge(pg_temp.insert_signing_challenge(
      probe || jsonb_build_object('invitation_verifier', test_case.parent_verifier)), '23514', test_case.label);
  end loop;

  perform pg_temp.deny_signing_challenge(pg_temp.insert_signing_challenge(
    probe || jsonb_build_object('id', home_id)), '23505', 'challenge ID cannot identify a different invitation');
  perform pg_temp.deny_signing_challenge(pg_temp.insert_signing_challenge(
    probe || jsonb_build_object('verifier', away_verifier)), '23505',
    'challenge verifier cannot be copied across tenants or invitations', 'signing_guest_challenges_verifier_key');
  perform pg_temp.deny_signing_challenge(pg_temp.insert_signing_challenge(
    probe || jsonb_build_object('invitation_verifier', home_invitation)), '23505',
    'one open challenge per invitation', 'signing_guest_challenges_open_key');

  for test_case in select * from (values
    (jsonb_build_object('verifier', repeat('A', 42)), '23514', 'signing_guest_challenges_verifier_encoding', 'short verifier'),
    (jsonb_build_object('verifier', repeat('A', 43) || '='), '23514', 'signing_guest_challenges_verifier_encoding', 'padded verifier'),
    (jsonb_build_object('verifier', repeat('A', 42) || 'B'), '23514', 'signing_guest_challenges_verifier_encoding', 'nonzero pad bits'),
    (jsonb_build_object('verifier', '+' || repeat('A', 42)), '23514', 'signing_guest_challenges_verifier_encoding', 'standard Base64 character'),
    (jsonb_build_object('verifier', repeat('A', 43) || chr(10)), '23514', 'signing_guest_challenges_verifier_encoding', 'verifier with newline'),
    ('{"verifier":null}'::jsonb, '23502', null, 'missing verifier'),
    ('{"id":null}'::jsonb, '23502', null, 'missing challenge ID'),
    ('{"invitation_verifier":null}'::jsonb, '23502', null, 'missing invitation reference'),
    ('{"failed_attempts":null}'::jsonb, '23502', null, 'missing failure count'),
    ('{"failed_attempts":-1}'::jsonb, '23514', null, 'negative initial failure count'),
    ('{"failed_attempts":1}'::jsonb, '23514', null, 'nonzero initial failure count'),
    (jsonb_build_object('issued_at', clock_timestamp()), '23514', null, 'caller-controlled issuance timestamp'),
    (jsonb_build_object('consumed_at', clock_timestamp()), '23514', null, 'preconsumed challenge'),
    (jsonb_build_object('revoked_at', clock_timestamp()), '23514', null, 'prerevoked challenge'),
    ('{"expires_at":"infinity"}'::jsonb, '23514', 'signing_guest_challenges_expiry', 'infinite expiry'),
    ('{"expires_at":null}'::jsonb, '23502', null, 'missing expiry'),
    (jsonb_build_object('expires_at', clock_timestamp() - interval '1 minute'),
      '23514', 'signing_guest_challenges_expiry', 'expired on issue'),
    (jsonb_build_object('expires_at', clock_timestamp() + interval '11 minutes'),
      '23514', 'signing_guest_challenges_expiry', 'lifetime exceeds ten minutes'),
    (jsonb_build_object('expires_at', date_trunc('milliseconds', clock_timestamp()) + interval '1 minute 1 microsecond'),
      '23514', 'signing_guest_challenges_expiry', 'expiry with submillisecond precision')
  ) as cases(patch, code, constraint_name, label) loop
    perform pg_temp.deny_signing_challenge(pg_temp.insert_signing_challenge(probe || test_case.patch),
      test_case.code, test_case.label, test_case.constraint_name);
  end loop;

  for test_case in select * from (values
    ('company_id', away::text), ('id', gen_random_uuid()::text), ('invitation_verifier', final_invitation),
    ('verifier', probe_verifier), ('issued_at', clock_timestamp()::text),
    ('expires_at', (date_trunc('milliseconds', clock_timestamp()) + interval '2 minutes')::text)
  ) as cases(column_name, value) loop
    perform pg_temp.deny_signing_challenge(format('update %s set %I = %L%s',
      challenges, test_case.column_name, test_case.value, owner_filter), '23514', 'immutable ' || test_case.column_name);
  end loop;

  execute format('select issued_at from %s%s', challenges, owner_filter) into strict issued;
  perform pg_temp.deny_signing_challenge(format('update %s set consumed_at = %L%s',
    challenges, issued - interval '1 microsecond', owner_filter),
    '23514', 'consumption before issuance', 'signing_guest_challenges_consumption');
  perform pg_temp.deny_signing_challenge(format('update %s set consumed_at = clock_timestamp() + interval ''1 minute''%s',
    challenges, owner_filter), '23514', 'future consumption');
  perform pg_temp.deny_signing_challenge(format('update %s set revoked_at = %L%s',
    challenges, issued - interval '1 microsecond', owner_filter),
    '23514', 'revocation before issuance', 'signing_guest_challenges_revocation');
  perform pg_temp.deny_signing_challenge(format('update %s set revoked_at = clock_timestamp() + interval ''1 minute''%s',
    challenges, owner_filter), '23514', 'future revocation');
  perform pg_temp.deny_signing_challenge(format(
    'update %s set consumed_at = clock_timestamp(), revoked_at = clock_timestamp()%s', challenges, owner_filter),
    '23514', 'consuming and revoking in the same transition');
  perform pg_temp.deny_signing_challenge(format(
    'update %s set failed_attempts = 1, consumed_at = clock_timestamp()%s', challenges, owner_filter),
    '23514', 'consuming and counting a failure in the same transition');
  perform pg_temp.deny_signing_challenge(format(
    'update %s set failed_attempts = 1, revoked_at = clock_timestamp()%s', challenges, owner_filter),
    '23514', 'revoking and counting a failure in the same transition');
  perform pg_temp.deny_signing_challenge(format('update %s set failed_attempts = 2%s', challenges, owner_filter),
    '23514', 'skipping a failure count');

  for attempt_number in 1..5 loop
    execute format('update %s set failed_attempts = %s%s returning failed_attempts', challenges, attempt_number, owner_filter)
      into strict affected;
    perform pg_temp.assert_signing_challenge(affected = attempt_number, 'owner counts each failure once');
  end loop;
  perform pg_temp.deny_signing_challenge(format('update %s set failed_attempts = 6%s', challenges, owner_filter),
    '23514', 'sixth failure');
  perform pg_temp.deny_signing_challenge(format('update %s set failed_attempts = 4%s', challenges, owner_filter),
    '23514', 'failure count reversal');
  perform pg_temp.deny_signing_challenge(format('update %s set consumed_at = clock_timestamp()%s', challenges, owner_filter),
    '23514', 'exhausted challenge cannot succeed');

  perform pg_temp.deny_signing_challenge(pg_temp.insert_signing_challenge(
    probe || jsonb_build_object('invitation_verifier', home_invitation)), '23505',
    'exhausted challenge must be explicitly revoked before resend', 'signing_guest_challenges_open_key');
  execute format('update %s set revoked_at = clock_timestamp()%s returning revoked_at', challenges, owner_filter)
    into strict invalidated;
  perform pg_temp.deny_signing_challenge(pg_temp.insert_signing_challenge(
    probe || jsonb_build_object('id', home_id, 'invitation_verifier', home_invitation)), '23505',
    'resend cannot reuse the revoked challenge ID');
  perform pg_temp.deny_signing_challenge(pg_temp.insert_signing_challenge(
    probe || jsonb_build_object('invitation_verifier', home_invitation, 'verifier', home_verifier)), '23505',
    'resend cannot reuse the revoked verifier', 'signing_guest_challenges_verifier_key');
  execute pg_temp.insert_signing_challenge(probe || jsonb_build_object('id', replacement_id,
    'invitation_verifier', home_invitation, 'verifier', replacement_verifier));
  perform pg_temp.deny_signing_challenge(format('update %s set revoked_at = null%s', challenges, owner_filter),
    '23514', 'revocation cannot be undone after resend');
  perform pg_temp.assert_signing_challenge((select failed_attempts = 5 and revoked_at = invalidated and consumed_at is null
    from opencharter_private.signing_guest_challenges where company_id = home and id = home_id),
    'resend preserves the exhausted revocation history');

  for attempt_number in 1..4 loop
    execute format('update %s set failed_attempts = %s%s', challenges, attempt_number, replacement_filter);
  end loop;
  perform pg_temp.deny_signing_challenge(format('update %s set failed_attempts = 3%s', challenges, replacement_filter),
    '23514', 'failure count reversal while challenge is eligible');
  execute format('update %s set consumed_at = clock_timestamp()%s returning consumed_at', challenges, replacement_filter)
    into strict consumed;
  perform pg_temp.deny_signing_challenge(format('update %s set consumed_at = null%s', challenges, replacement_filter),
    '23514', 'successful consumption cannot be undone');
  perform pg_temp.deny_signing_challenge(format('update %s set consumed_at = %L%s',
    challenges, consumed - interval '1 microsecond', replacement_filter), '23514', 'successful consumption cannot be repeated');
  perform pg_temp.deny_signing_challenge(format('update %s set failed_attempts = 5%s', challenges, replacement_filter),
    '23514', 'failures cannot be counted after success');
  perform pg_temp.deny_signing_challenge(format('update %s set revoked_at = %L%s',
    challenges, consumed - interval '1 microsecond', replacement_filter),
    '23514', 'revocation before success', 'signing_guest_challenges_revocation');
  execute format('update %s set revoked_at = clock_timestamp()%s returning revoked_at', challenges, replacement_filter)
    into strict invalidated;
  perform pg_temp.deny_signing_challenge(format('update %s set revoked_at = null%s', challenges, replacement_filter),
    '23514', 'revocation of a consumed challenge is terminal');
  perform pg_temp.assert_signing_challenge((select consumed_at = consumed and revoked_at = invalidated and failed_attempts = 4
    from opencharter_private.signing_guest_challenges where company_id = home and id = replacement_id),
    'revocation preserves original consumption and failure count');

  -- An expired invitation can still have a challenge governed by its own expiry.
  short_invitation_expiry := date_trunc('milliseconds', clock_timestamp()) + interval '2 seconds';
  insert into opencharter_private.signing_guest_invitations
    (company_id, envelope_id, review_revision_id, assignment_id, envelope_purpose, mode, recipient_role,
     purpose, verifier, key_version, expires_at)
  values (home, envelope, review, assignment, 'signing', 'standard', 'signer', 'sign', short_invitation,
    1, short_invitation_expiry);
  update opencharter_private.signing_guest_invitations set consumed_at = clock_timestamp()
    where company_id = home and verifier = short_invitation;
  short_expiry := short_invitation_expiry + interval '1 millisecond';
  execute pg_temp.insert_signing_challenge(probe || jsonb_build_object('id', short_id,
    'invitation_verifier', short_invitation, 'verifier', short_verifier, 'expires_at', short_expiry));
  perform pg_sleep_until(short_expiry);
  perform pg_temp.deny_signing_challenge(format('update %s set consumed_at = %L%s',
    challenges, short_expiry - interval '1 millisecond', short_filter), '23514', 'backdated consumption after expiry');
  perform pg_temp.deny_signing_challenge(format('update %s set consumed_at = %L%s',
    challenges, short_expiry, short_filter), '23514', 'consumption at exclusive expiry');
  perform pg_temp.deny_signing_challenge(format('update %s set failed_attempts = 1%s', challenges, short_filter),
    '23514', 'failures cannot be counted after expiry');
  perform pg_temp.deny_signing_challenge(pg_temp.insert_signing_challenge(
    probe || jsonb_build_object('invitation_verifier', short_invitation)), '23505',
    'expired challenge must be explicitly revoked before resend', 'signing_guest_challenges_open_key');
  execute format('update %s set revoked_at = clock_timestamp()%s', challenges, short_filter);
  perform pg_temp.assert_signing_challenge((select c.revoked_at >= c.expires_at and i.expires_at < c.expires_at
    from opencharter_private.signing_guest_challenges c
    join opencharter_private.signing_guest_invitations i
      on (c.company_id, c.invitation_verifier) = (i.company_id, i.verifier)
    where c.company_id = home and c.id = short_id), 'expiry preserves history for the exact invitation');

  perform pg_temp.deny_signing_challenge(format('delete from %s', challenges),
    '55000', 'owner cannot delete populated history');
  perform pg_temp.assert_signing_challenge((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = challenges::regclass
      and ((tgname = 'signing_guest_challenges_keep_history' and tgtype = 1 + 2 + 8)
        or (tgname = 'signing_guest_challenges_keep_history_on_truncate' and tgtype = 2 + 32))
      and tgenabled = 'O' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure),
    'retention guards are unconditional');
  perform pg_temp.assert_signing_challenge((select relrowsecurity from pg_catalog.pg_class
    where oid = challenges::regclass), 'challenge RLS is enabled');
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_signing_challenge(not has_table_privilege(db_role, challenges,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
      and not has_any_column_privilege(db_role, challenges, 'SELECT, INSERT, UPDATE, REFERENCES'),
      db_role || ' has no challenge ACLs');
    perform pg_temp.assert_signing_challenge(not has_function_privilege(db_role,
      'opencharter_private.guard_signing_guest_challenge()', 'EXECUTE')
      and not has_function_privilege(db_role,
        'opencharter_private.check_signing_guest_challenge_invitation()', 'EXECUTE'),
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
        perform pg_temp.assert_signing_challenge(opencharter_private.has_role(home, array[app_role]) =
          (app_role <> 'nonmember'), app_role || ' membership control');
        perform pg_temp.assert_signing_challenge(
          exists (select 1 from public.companies where id = home) = (app_role <> 'nonmember')
          and not exists (select 1 from public.companies where id = away), app_role || ' tenant control');
      end if;
      set local row_security = off;
      perform pg_temp.deny_signing_challenge(format('select * from %s where company_id = %L', challenges, home),
        '42501', app_role || ' same-tenant ACL read');
      perform pg_temp.deny_signing_challenge(format('select * from %s where company_id = %L', challenges, away),
        '42501', app_role || ' cross-tenant ACL read');
      perform pg_temp.deny_signing_challenge(access_probe_sql, '42501', app_role || ' ACL insert');
      perform pg_temp.deny_signing_challenge(format('update %s set failed_attempts = 1', challenges),
        '42501', app_role || ' ACL update');
      perform pg_temp.deny_signing_challenge(format('delete from %s', challenges), '42501', app_role || ' ACL delete');
      set local row_security = on;
      set local role none;
    end loop;
  end loop;

  -- The table grants are scoped to this fixture block and isolate RLS for non-bypass roles.
  grant select, insert, update, delete on opencharter_private.signing_guest_challenges to anon, authenticated;
  insert into public.memberships (company_id, user_id, role) values (home, actor, 'admin');
  foreach db_role in array array['anon', 'authenticated'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', actor)::text, true);
    execute format('set local role %I', db_role);
    if db_role = 'authenticated' then
      perform pg_temp.assert_signing_challenge(opencharter_private.has_role(home, array['admin']), 'RLS admin control');
    end if;
    execute format('select count(*) from %s where company_id in (%L,%L)', challenges, home, away) into affected;
    perform pg_temp.assert_signing_challenge(affected = 0, db_role || ' RLS read');
    perform pg_temp.deny_signing_challenge(access_probe_sql, '42501', db_role || ' RLS insert', null,
      'new row violates row-level security policy');
    -- No target columns are read, so SELECT RLS cannot hide a broken write policy.
    execute format('update %s set failed_attempts = 1', challenges);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_challenge(affected = 0, db_role || ' RLS update');
    execute format('delete from %s', challenges);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_challenge(affected = 0, db_role || ' RLS delete');
    perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', actor)::text, true);
    execute format('select count(*) from %s', challenges) into affected;
    perform pg_temp.assert_signing_challenge(affected = 0, db_role || ' RLS read with forged worker claim');
    set local row_security = off;
    perform pg_temp.deny_signing_challenge(format('select * from %s', challenges),
      '42501', db_role || ' row_security off cannot bypass RLS');
    set local row_security = on;
    set local role none;
  end loop;

  execute access_probe_sql;
  perform pg_temp.assert_signing_challenge((select i.attempt_id = attempt and i.purpose = 'final-confirmation'
    and i.assignment_id = sealed_assignment and c.failed_attempts = 0 and c.revoked_at is null
    from opencharter_private.signing_guest_challenges c
    join opencharter_private.signing_guest_invitations i
      on (c.company_id, c.invitation_verifier) = (i.company_id, i.verifier)
    where c.company_id = home and c.verifier = probe_verifier),
    'owner inserts the denied challenge with the exact sealed confirmation scope');
  update opencharter_private.signing_guest_challenges set revoked_at = clock_timestamp()
    where company_id = home and verifier = probe_verifier;
  perform pg_temp.deny_signing_challenge(format('update %s set consumed_at = clock_timestamp() where verifier = %L',
    challenges, probe_verifier), '23514', 'revoked unconsumed challenge cannot succeed');
  perform pg_temp.deny_signing_challenge(format('update %s set failed_attempts = 1 where verifier = %L',
    challenges, probe_verifier), '23514', 'failure cannot be counted on revoked unconsumed challenge');
  perform pg_temp.assert_signing_challenge((select count(*) = 5 and count(*) filter (where company_id = away) = 1
    from opencharter_private.signing_guest_challenges where company_id in (home, away)),
    'owner can read intact challenge history in both tenants');

  raise exception 'Roll back signing guest challenge fixtures' using errcode = 'OC200';
exception when sqlstate 'OC200' then
  null;
end;
$$;
