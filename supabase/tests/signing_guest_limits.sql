-- The runner rolls back the suite. This block also rolls back its fixtures and grants.
create function pg_temp.assert_signing_guest_limit(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing guest limit assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_signing_guest_limit(p_sql text, p_code text, p_case text,
  p_message_prefix text default null)
returns void language plpgsql as $$
declare
  failure_message text;
begin
  execute p_sql;
  raise exception 'Signing guest limit unexpectedly accepted the operation' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failure_message = message_text;
  if sqlstate <> p_code
    or (p_message_prefix is not null and not starts_with(failure_message, p_message_prefix)) then
    raise exception 'Signing guest limit assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.store_metered_challenge(p_company uuid, p_invitation text, p_id uuid, p_verifier text)
returns void language plpgsql as $$
begin
  update opencharter_private.signing_guest_invitations set consumed_at = clock_timestamp()
    where company_id = p_company and verifier = p_invitation and consumed_at is null;
  insert into opencharter_private.signing_guest_challenges (company_id, id, invitation_verifier, verifier, expires_at)
  values (p_company, p_id, p_invitation, p_verifier,
    date_trunc('milliseconds', clock_timestamp()) + interval '10 minutes');
end;
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  envelope uuid := gen_random_uuid();
  review uuid := gen_random_uuid();
  newer_review uuid := gen_random_uuid();
  assignment uuid := gen_random_uuid();
  attempt_a uuid := gen_random_uuid();
  attempt_b uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  key_wrap jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
  contact_wrap jsonb := key_wrap || jsonb_build_object('ciphertext', repeat('A', 64));
  sealed_parameters jsonb := jsonb_build_object('version', 1, 'iterations', 600000, 'salt', repeat('a', 32));
  sign_invite text := repeat('A', 43);
  replacement_invite text := repeat('B', 42) || 'A';
  final_a_invite text := repeat('C', 42) || 'A';
  final_b_invite text := repeat('D', 42) || 'A';
  active_invite text;
  previous_invite text;
  challenge uuid;
  previous_challenge uuid;
  challenge_verifier text;
  first_issue_id uuid;
  first_failure_id uuid;
  failure_id uuid;
  stage record;
  window_events timestamptz[];
  before_call timestamptz;
  savepoint_rolled_back boolean := false;
  db_role text;
  app_role text;
  affected integer;
  table_name constant text := 'opencharter_private.signing_guest_limits';
  meter_name constant text := 'opencharter_private.meter_signing_guest_limit';
  meter_signature constant text := meter_name || '(uuid,uuid,uuid,uuid,text,uuid)';
  probe_sql text;
  probe_call text;
begin
  insert into public.companies (id, name)
  values (home, 'Fictional Signing Limit Company'), (away, 'Fictional Separate Signing Limit Company');
  insert into public.company_keys (company_id, wrapped_key)
  select id, key_wrap || '{"masterKeyVersion":1}'::jsonb from public.companies where id in (home, away);

  insert into opencharter_private.signing_envelopes (company_id, id, purpose, mode)
  values (home, envelope, 'signing', 'sealed'), (away, envelope, 'signing', 'sealed');
  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters, recipient_routing)
  select f.company_id, envelope, f.review_id, f.revision_number, 'sealed', decode(repeat('ab', 32), 'hex'),
    sealed_parameters, 'parallel'
  from (values (home, review, 1), (home, newer_review, 2), (away, review, 1))
    as f(company_id, review_id, revision_number);
  insert into opencharter_private.signing_envelope_recipients
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
     contact_version_id, purpose, mode, role, routing, wrapped_delivery_contact)
  select r.company_id, r.envelope_id, r.id, r.revision_number, assignment, gen_random_uuid(),
    gen_random_uuid(), 'signing', r.mode, 'signer', r.recipient_routing, contact_wrap
  from opencharter_private.signing_envelope_reviews r
  where r.company_id in (home, away) and r.envelope_id = envelope;

  insert into opencharter_private.signing_guest_invitations
    (company_id, envelope_id, review_revision_id, assignment_id, envelope_purpose, mode, recipient_role,
     purpose, attempt_id, verifier, key_version, expires_at)
  select home, envelope, review, assignment, 'signing', 'sealed', 'signer', f.purpose, f.attempt_id,
    f.verifier, 1, date_trunc('milliseconds', clock_timestamp()) + interval '10 minutes'
  from (values
    ('sign', null::uuid, sign_invite), ('sign', null::uuid, replacement_invite),
    ('final-confirmation', attempt_a, final_a_invite), ('final-confirmation', attempt_b, final_b_invite)
  ) as f(purpose, attempt_id, verifier);

  -- Invalid input and unknown scope never create a meter row.
  perform pg_temp.assert_signing_guest_limit(
    opencharter_private.meter_signing_guest_limit(null, envelope, review, assignment, 'issue', gen_random_uuid()) = 'invalid'
    and opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment, null) = 'invalid'
    and opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment, 'Issue', gen_random_uuid()) = 'invalid'
    and opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment, 'issue') = 'invalid'
    and opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment, 'record_failure') = 'invalid'
    and opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment,
      'check_verification', gen_random_uuid()) = 'invalid'
    and opencharter_private.meter_signing_guest_limit(away, envelope, newer_review, assignment,
      'issue', gen_random_uuid()) = 'invalid'
    and opencharter_private.meter_signing_guest_limit(home, gen_random_uuid(), review, assignment,
      'issue', gen_random_uuid()) = 'invalid'
    and opencharter_private.meter_signing_guest_limit(home, envelope, review, gen_random_uuid(),
      'issue', gen_random_uuid()) = 'invalid',
    'malformed operation and scope checks');
  perform pg_temp.assert_signing_guest_limit(not exists (
    select 1 from opencharter_private.signing_guest_limits where company_id in (home, away)
  ), 'invalid operations leave no state');

  for stage in select * from (values
    (1, sign_invite, 5), (2, sign_invite, 2), (3, replacement_invite, 1),
    (4, final_a_invite, 1), (5, final_b_invite, 1)
  ) as s(number, invitation, failures) order by number loop
    active_invite := stage.invitation;
    challenge := gen_random_uuid();
    challenge_verifier := repeat(chr(69 + stage.number), 42) || 'A';

    if stage.number = 1 then
      first_issue_id := challenge;
      begin
        perform pg_temp.assert_signing_guest_limit(
          opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment, 'issue', challenge)
            = 'allowed', 'first issuance can be reserved in a transaction');
        perform pg_temp.store_metered_challenge(home, active_invite, challenge, challenge_verifier);
        raise exception 'Roll back metered challenge issuance' using errcode = 'OC201';
      exception when sqlstate 'OC201' then
        savepoint_rolled_back := true;
      end;
      perform pg_temp.assert_signing_guest_limit(savepoint_rolled_back
        and not exists (select 1 from opencharter_private.signing_guest_limits where company_id = home)
        and not exists (select 1 from opencharter_private.signing_guest_challenges
          where company_id = home and id = challenge)
        and (select consumed_at is null from opencharter_private.signing_guest_invitations
          where company_id = home and verifier = active_invite), 'issuance rollback restores both transitions');
    elsif stage.number <= 3 then
      -- Place the latest accepted issue at the cooldown boundary using the database clock.
      update opencharter_private.signing_guest_limits
      set event_times[stage.number - 1] = clock_timestamp() - interval '1 minute'
      where company_id = home and budget = 'issuance';
    else
      update opencharter_private.signing_guest_limits
      set event_times = array[
        clock_timestamp() - interval '14 minutes 50 seconds', clock_timestamp() - interval '4 minutes',
        clock_timestamp() - interval '2 minutes'
      ]
      where company_id = home and budget = 'issuance'
      returning event_times into window_events;
      perform pg_temp.assert_signing_guest_limit(
        opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment, 'issue', challenge)
          = 'limited', 'a fresh sealed attempt shares the full issuance window after cooldown');
      perform pg_temp.assert_signing_guest_limit((select event_times = window_events
        from opencharter_private.signing_guest_limits where company_id = home and budget = 'issuance'),
        'issuance denial leaves timestamps intact');
      update opencharter_private.signing_guest_limits
      set event_times[1] = clock_timestamp() - interval '15 minutes'
      where company_id = home and budget = 'issuance';
    end if;

    before_call := clock_timestamp();
    perform pg_temp.assert_signing_guest_limit(
      opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment, 'issue', challenge)
        = 'allowed', 'issuance allowed when cooldown and rolling window permit');
    perform pg_temp.assert_signing_guest_limit((select event_times[cardinality(event_times)]
        between before_call and clock_timestamp()
      from opencharter_private.signing_guest_limits where company_id = home and budget = 'issuance'),
      'issuance records trusted database time');

    if previous_challenge is not null then
      update opencharter_private.signing_guest_challenges set revoked_at = clock_timestamp()
        where company_id = home and id = previous_challenge;
    end if;
    if previous_invite is distinct from active_invite and previous_invite is not null then
      update opencharter_private.signing_guest_invitations set superseded_at = clock_timestamp()
        where company_id = home and verifier = previous_invite;
    end if;
    perform pg_temp.store_metered_challenge(home, active_invite, challenge, challenge_verifier);
    previous_challenge := challenge;
    previous_invite := active_invite;

    if stage.number = 1 then
      perform pg_temp.assert_signing_guest_limit(
        opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment, 'issue', challenge)
          = 'duplicate'
        and opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment, 'issue', gen_random_uuid())
          = 'limited', 'issuance duplicate and same-transaction cooldown');
      perform pg_temp.assert_signing_guest_limit((select cardinality(event_ids) = 1
        from opencharter_private.signing_guest_limits where company_id = home and budget = 'issuance'),
        'duplicate and cooldown consume no issuance slots');

      perform pg_temp.assert_signing_guest_limit(
        opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment, 'check_verification')
          = 'allowed', 'eligible verification preflight');
      begin
        perform pg_temp.assert_signing_guest_limit(
          opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment,
            'record_failure', gen_random_uuid()) = 'allowed', 'eligible failure can be reserved in a transaction');
        update opencharter_private.signing_guest_challenges set failed_attempts = 1
          where company_id = home and id = challenge;
        raise exception 'Roll back metered challenge failure' using errcode = 'OC202';
      exception when sqlstate 'OC202' then
        null;
      end;
      perform pg_temp.assert_signing_guest_limit((select cardinality(event_ids) = 0
          from opencharter_private.signing_guest_limits where company_id = home and budget = 'failure')
        and (select failed_attempts = 0 from opencharter_private.signing_guest_challenges
          where company_id = home and id = challenge), 'failure rollback restores both counters');
    end if;

    for failure_number in 1..stage.failures loop
      failure_id := gen_random_uuid();
      first_failure_id := coalesce(first_failure_id, failure_id);
      perform pg_temp.assert_signing_guest_limit(
        opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment, 'check_verification')
          = 'allowed', 'preflight permits an eligible code comparison');
      perform pg_temp.assert_signing_guest_limit(
        opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment,
          'record_failure', failure_id) = 'allowed', 'eligible failure under shared budget');
      update opencharter_private.signing_guest_challenges set failed_attempts = failure_number
        where company_id = home and id = challenge;
      perform pg_temp.assert_signing_guest_limit(
        opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment,
          'record_failure', failure_id) = 'duplicate', 'same failure event is counted once');
    end loop;
  end loop;

  perform pg_temp.assert_signing_guest_limit((select cardinality(event_ids) = 3 and not first_issue_id = any(event_ids)
    from opencharter_private.signing_guest_limits where company_id = home and budget = 'issuance'),
    'recovered issuance room keeps only three current events');
  perform pg_temp.assert_signing_guest_limit((select count(*) = 5
    and array_agg(c.failed_attempts order by c.failed_attempts) = array[1, 1, 1, 2, 5]::smallint[]
    and count(*) filter (where c.revoked_at is not null) = 4
    and count(distinct i.attempt_id) = 2
    from opencharter_private.signing_guest_challenges c
    join opencharter_private.signing_guest_invitations i
      on (i.company_id, i.verifier) = (c.company_id, c.invitation_verifier)
    where c.company_id = home and i.assignment_id = assignment),
    'one assignment metered replacement invitations, resend and both pinned attempt scopes');

  update opencharter_private.signing_guest_limits
    set event_times[1] = clock_timestamp() - interval '29 minutes 50 seconds'
    where company_id = home and budget = 'failure'
    returning event_times into window_events;
  perform pg_temp.assert_signing_guest_limit(
    opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment, 'check_verification') = 'limited'
    and opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment,
      'record_failure', gen_random_uuid()) = 'limited', 'tenth committed failure closes shared verification');
  perform pg_temp.assert_signing_guest_limit((select cardinality(event_ids) = 10 and event_times = window_events
    from opencharter_private.signing_guest_limits where company_id = home and budget = 'failure'),
    'preflight and failed charges cannot extend a full window');
  perform pg_temp.assert_signing_guest_limit((select failed_attempts = 1
    from opencharter_private.signing_guest_challenges where company_id = home and id = challenge),
    'the latest challenge has independent capacity at the shared limit');

  perform pg_temp.assert_signing_guest_limit(
    opencharter_private.meter_signing_guest_limit(away, envelope, review, assignment, 'issue', gen_random_uuid()) = 'allowed'
    and opencharter_private.meter_signing_guest_limit(away, envelope, review, assignment, 'check_verification') = 'allowed'
    and opencharter_private.meter_signing_guest_limit(away, envelope, review, assignment,
      'record_failure', failure_id) = 'allowed',
    'identical assignment and event IDs in another company have independent limits');

  update opencharter_private.signing_guest_limits
    set event_times[1] = clock_timestamp() - interval '30 minutes'
    where company_id = home and budget = 'failure';
  perform pg_temp.assert_signing_guest_limit(
    opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment, 'check_verification') = 'allowed',
    'verification recovers when the oldest failure leaves the rolling window');
  perform pg_temp.assert_signing_guest_limit((select first_failure_id = any(event_ids)
    from opencharter_private.signing_guest_limits where company_id = home and budget = 'failure'),
    'preflight does not mutate existing meter rows');
  perform pg_temp.assert_signing_guest_limit(
    opencharter_private.meter_signing_guest_limit(home, envelope, review, assignment,
      'record_failure', gen_random_uuid()) = 'allowed', 'recovered verification can record one more failure');
  update opencharter_private.signing_guest_challenges set failed_attempts = 2
    where company_id = home and id = challenge;
  perform pg_temp.assert_signing_guest_limit((select cardinality(event_ids) = 10
    and not first_failure_id = any(event_ids)
    from opencharter_private.signing_guest_limits where company_id = home and budget = 'failure'),
    'recovered failure room prunes expired events and keeps the same bound');

  probe_sql := format('insert into %s (company_id, envelope_id, review_revision_id, assignment_id, budget)
    values (%L,%L,%L,%L,%L)', table_name, home, envelope, newer_review, assignment, 'issuance');
  probe_call := format('select %s(%L,%L,%L,%L,%L)', meter_name, home, envelope, review, assignment, 'check_verification');
  perform pg_temp.deny_signing_guest_limit(format(
    'insert into %s (company_id, envelope_id, review_revision_id, assignment_id, budget)
    values (%L,%L,%L,%L,%L)', table_name, away, envelope, newer_review, assignment, 'issuance'),
    '23503', 'meter FK requires the review and assignment in the same company');
  perform pg_temp.deny_signing_guest_limit(format('update %s set review_revision_id = %L where company_id = %L',
    table_name, newer_review, home), '55000', 'meter scope is immutable');
  perform pg_temp.deny_signing_guest_limit(format('update %s set event_ids = %L where company_id = %L',
    table_name, '{}'::uuid[], home), '23514', 'timestamps require matching event IDs');
  perform pg_temp.deny_signing_guest_limit(format('delete from %s', table_name), '55000', 'owner cannot delete meter rows');

  perform pg_temp.assert_signing_guest_limit((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = table_name::regclass
      and ((tgname = 'signing_guest_limits_keep_history' and tgtype = 1 + 2 + 8)
        or (tgname = 'signing_guest_limits_keep_history_on_truncate' and tgtype = 2 + 32))
      and tgenabled = 'O' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure),
    'meter retention guards are unconditional');
  perform pg_temp.assert_signing_guest_limit((select relrowsecurity from pg_catalog.pg_class
    where oid = table_name::regclass), 'guest limit RLS is enabled');

  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_signing_guest_limit(not has_table_privilege(db_role, table_name,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
      and not has_any_column_privilege(db_role, table_name, 'SELECT, INSERT, UPDATE, REFERENCES')
      and not has_function_privilege(db_role, meter_signature, 'EXECUTE'), db_role || ' has no guest limit ACLs');
  end loop;
  grant usage on schema opencharter_private to anon, authenticated, service_role;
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
        perform pg_temp.assert_signing_guest_limit(
          exists (select 1 from public.companies where id = home) = (app_role <> 'nonmember')
          and not exists (select 1 from public.companies where id = away), app_role || ' tenant control');
      end if;
      set local row_security = off;
      perform pg_temp.deny_signing_guest_limit(format('select * from %s where company_id = %L', table_name, home),
        '42501', app_role || ' same-tenant ACL read');
      perform pg_temp.deny_signing_guest_limit(format('select * from %s where company_id = %L', table_name, away),
        '42501', app_role || ' cross-tenant ACL read');
      perform pg_temp.deny_signing_guest_limit(probe_sql, '42501', app_role || ' ACL insert');
      perform pg_temp.deny_signing_guest_limit(format('update %s set event_ids = %L, event_times = %L',
        table_name, '{}', '{}'), '42501', app_role || ' ACL update');
      perform pg_temp.deny_signing_guest_limit(format('delete from %s', table_name), '42501', app_role || ' ACL delete');
      perform pg_temp.deny_signing_guest_limit(probe_call, '42501', app_role || ' meter execute');
      set local row_security = on;
      set local role none;
    end loop;
  end loop;

  grant select, insert, update, delete on opencharter_private.signing_guest_limits to anon, authenticated;
  insert into public.memberships (company_id, user_id, role) values (home, actor, 'admin');
  foreach db_role in array array['anon', 'authenticated'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', actor)::text, true);
    execute format('set local role %I', db_role);
    if db_role = 'authenticated' then
      perform pg_temp.assert_signing_guest_limit(opencharter_private.has_role(home, array['admin']), 'RLS admin control');
    end if;
    execute format('select count(*) from %s', table_name) into affected;
    perform pg_temp.assert_signing_guest_limit(affected = 0, db_role || ' same- and other-tenant RLS reads');
    perform pg_temp.deny_signing_guest_limit(probe_sql, '42501', db_role || ' RLS insert',
      'new row violates row-level security policy');
    -- Use constant assignments and no predicates so SELECT RLS cannot mask write policies.
    execute format('update %s set event_ids = %L, event_times = %L', table_name, '{}', '{}');
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_guest_limit(affected = 0, db_role || ' RLS update');
    execute format('delete from %s', table_name);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_guest_limit(affected = 0, db_role || ' RLS delete');
    set local row_security = off;
    perform pg_temp.deny_signing_guest_limit(format('select * from %s', table_name),
      '42501', db_role || ' row_security off cannot bypass RLS');
    set local row_security = on;
    set local role none;
  end loop;

  execute probe_sql;
  perform pg_temp.assert_signing_guest_limit(
    opencharter_private.meter_signing_guest_limit(home, envelope, newer_review, assignment,
      'issue', gen_random_uuid()) = 'allowed', 'another exact reviewed assignment has independent issuance');
  perform pg_temp.assert_signing_guest_limit((select count(*) = 5 and count(*) filter (where company_id = away) = 2
    and sum(cardinality(event_ids)) = 16
    from opencharter_private.signing_guest_limits where company_id in (home, away)),
    'owner reads the populated meters in both companies and the separate review');

  raise exception 'Roll back signing guest limit fixtures' using errcode = 'OC200';
exception when sqlstate 'OC200' then
  null;
end;
$$;
