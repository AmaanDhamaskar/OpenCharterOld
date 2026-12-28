-- Run only on the network-free disposable database after the T147 fixture.
create function pg_temp.signing_observation_args(
  p_closure opencharter_private.signing_invitation_closures, p_dispatch uuid,
  p_command uuid, p_principal uuid, p_outcome text, p_evidence uuid, p_receipt uuid, p_generation integer default 1
)
returns text language sql as $$
  select format('%L, %L, %L, %L, %s, %s, %L, %L, %L, %L, %L',
    p_closure.company_id, p_closure.intent_operation_id, p_dispatch, p_closure.worker_instance_id,
    p_closure.fence, p_generation, p_command, p_principal, p_outcome, p_evidence, p_receipt)
$$;

create procedure pg_temp.verify_signing_invitation_settlement()
language plpgsql
as $settlement$
declare
  home constant uuid := 'c1480000-0000-4000-8000-000000000001';
  away constant uuid := 'c1480000-0000-4000-8000-000000000002';
  home_user uuid := gen_random_uuid();
  away_user uuid := gen_random_uuid();
  browser uuid := gen_random_uuid();
  home_admin public.memberships;
  away_admin public.memberships;
  signing_work uuid[];
  viewer_work uuid[];
  signing_closure opencharter_private.signing_invitation_closures;
  viewer_closure opencharter_private.signing_invitation_closures;
  crossed opencharter_private.signing_invitation_closures;
  signing_dispatch uuid := gen_random_uuid();
  viewer_dispatch uuid := gen_random_uuid();
  signing_at timestamptz;
  viewer_at timestamptz;
  principal uuid := gen_random_uuid();
  command uuid := gen_random_uuid();
  evidence uuid := gen_random_uuid();
  receipt uuid := gen_random_uuid();
  accepted_args text;
  failed_args text;
  unknown_args text;
  probe_args text;
  raw_insert constant text := 'insert into opencharter_private.signing_invitation_observations
    (company_id, intent_operation_id, dispatch_id, worker_instance_id, fence, generation, command_id,
      service_principal_id, outcome, evidence_id, handoff_receipt_id) values (';
  record_call constant text := 'select opencharter_private.record_initial_signing_invitation_observation(';
  find_call constant text := 'select opencharter_private.find_initial_signing_invitation_observation(';
  table_name constant text := 'opencharter_private.signing_invitation_observations';
  invalid constant text := 'Invalid signing invitation observation';
  duplicate constant text := 'Signing invitation observation identity already used';
  rls_denial constant text := 'new row violates row-level security policy for table "signing_invitation_observations"';
  observed_at timestamptz;
  recovered_at timestamptz;
  db_role text;
  conflict_column text;
  app_role text;
  affected integer;
  signing_envelope uuid;
  initial_head bytea;
begin
  set local row_security = on;
  insert into public.companies (id, name) values (home, 'Fictional settlement home'), (away, 'Fictional settlement away');
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', clock_timestamp(), false
  from unnest(array[home_user, away_user, browser]) as users(id);
  insert into public.memberships (company_id, user_id, role) values (home, home_user, 'admin')
    returning * into home_admin;
  insert into public.memberships (company_id, user_id, role) values (away, away_user, 'admin')
    returning * into away_admin;
  insert into public.company_keys (company_id, wrapped_key, created_by)
  select tenant, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)), actor
  from (values (home, home_user), (away, away_user)) as keys(tenant, actor);
  signing_work := pg_temp.signing_claim_fixture(home_admin, home_admin, null, 'signing', 'parallel',
    clock_timestamp() + interval '1 hour', 'approve_send');
  viewer_work := pg_temp.signing_claim_fixture(away_admin, away_admin, null, 'secure-send', 'parallel',
    clock_timestamp() + interval '1 hour', 'approve_share');
  commit;

  signing_closure := pg_temp.signing_dispatch_fixture(home, signing_work[1], repeat('J', 42) || 'A');
  viewer_closure := pg_temp.signing_dispatch_fixture(away, viewer_work[1], repeat('K', 42) || 'A');
  commit;

  accepted_args := pg_temp.signing_observation_args(signing_closure, signing_dispatch,
    command, principal, 'accepted', evidence, receipt);
  unknown_args := pg_temp.signing_observation_args(signing_closure, signing_dispatch,
    gen_random_uuid(), principal, 'unknown', gen_random_uuid(), null);
  failed_args := pg_temp.signing_observation_args(viewer_closure, viewer_dispatch,
    gen_random_uuid(), principal, 'failed', gen_random_uuid(), null);

  perform pg_temp.deny_signing_claim(record_call || unknown_args || ')',
    '23514', 'settlement denies missing dispatch', invalid);
  execute 'select opencharter_private.record_initial_signing_invitation_dispatch(' ||
    pg_temp.signing_dispatch_args(signing_closure, signing_dispatch) || ')' into strict signing_at;
  begin
    execute 'select opencharter_private.record_initial_signing_invitation_dispatch(' ||
      pg_temp.signing_dispatch_args(viewer_closure, viewer_dispatch) || ')' into strict viewer_at;
  exception when others then
    raise;
  end;
  perform pg_temp.assert_signing_claim((select count(*) = 2
    from opencharter_private.signing_invitation_dispatch_attempts
    where company_id in (home, away) and dispatch_transaction_id = pg_current_xact_id()),
    'both dispatch stamps use the top-level transaction ID');
  perform pg_temp.deny_signing_claim(record_call || unknown_args || ')',
    '23514', 'settlement requires dispatch from a prior transaction', invalid);
  perform pg_temp.deny_signing_claim(record_call || failed_args || ')',
    '23514', 'settlement rejects dispatch from a released subtransaction', invalid);
  perform pg_temp.deny_signing_claim(raw_insert || failed_args || ')',
    '23514', 'direct observation insert also checks prior commit');
  commit;

  for probe in 1..4 loop
    crossed := signing_closure;
    case probe
      when 1 then crossed.company_id := away;
      when 2 then crossed.intent_operation_id := viewer_closure.intent_operation_id;
      when 3 then crossed.worker_instance_id := viewer_closure.worker_instance_id;
      when 4 then crossed.fence := crossed.fence + 1;
    end case;
    probe_args := pg_temp.signing_observation_args(crossed, signing_dispatch,
      command, principal, 'accepted', evidence, receipt);
    perform pg_temp.deny_signing_claim(record_call || probe_args || ')',
      '23514', 'settlement rejects changed scope, worker or fence', invalid);
  end loop;
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_observation_args(signing_closure,
    viewer_dispatch, command, principal, 'accepted', evidence, receipt) || ')',
    '23514', 'settlement rejects a crossed dispatch id', invalid);
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_observation_args(signing_closure,
    signing_dispatch, command, principal, 'accepted', evidence, receipt, 2) || ')',
    '23514', 'settlement rejects a changed generation', invalid);
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_observation_args(signing_closure,
    signing_dispatch, command, principal, 'accepted', evidence, null) || ')',
    '23514', 'acceptance requires its own receipt', invalid);
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_observation_args(signing_closure,
    signing_dispatch, command, principal, 'unknown', evidence, receipt) || ')',
    '23514', 'unknown cannot carry a receipt', invalid);
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_observation_args(signing_closure,
    signing_dispatch, command, principal, 'delivered', evidence, null) || ')',
    '23514', 'settlement admits only transport observations', invalid);

  select i.envelope_id, e.journal_head_digest into strict signing_envelope, initial_head
  from opencharter_private.signing_invitation_intents as i
  join opencharter_private.signing_envelopes as e on (e.company_id, e.id) = (i.company_id, i.envelope_id)
  where (i.company_id, i.operation_id) = (home, signing_work[1]);
  begin
    execute record_call || accepted_args || ')' into strict observed_at;
    perform pg_temp.assert_signing_claim(observed_at >= date_trunc('milliseconds', signing_at, 'UTC'),
      'rollback trial appended a database-stamped observation');
    execute find_call || accepted_args || ')' into recovered_at;
    perform pg_temp.assert_signing_claim(recovered_at is null, 'recovery does not confirm its own tentative write');
    raise exception 'Roll back observation' using errcode = 'OC148';
  exception when sqlstate 'OC148' then null;
  end;
  perform pg_temp.assert_signing_claim(not exists (
    select 1 from opencharter_private.signing_invitation_observations where company_id = home
  ) and not exists (
    select 1 from opencharter_private.signing_events where company_id = home and evidence_id = evidence
  ) and exists (
    select 1 from opencharter_private.signing_envelopes where (company_id, id) = (home, signing_envelope)
      and journal_head_sequence = 1 and journal_head_digest = initial_head
  ), 'rollback removes observation, event, receipt and head advance');
  execute record_call || unknown_args || ')' into strict observed_at;
  perform pg_temp.deny_signing_claim(record_call || unknown_args || ')',
    '23505', 'an exact unknown replay is rejected', duplicate);
  commit;

  update opencharter_private.signing_guest_invitations set revoked_at = clock_timestamp()
  where (company_id, issuance_id) = (home, signing_closure.issuance_id);
  update opencharter_private.signing_guest_invitations set superseded_at = clock_timestamp()
  where (company_id, issuance_id) = (away, viewer_closure.issuance_id);
  commit;
  perform pg_sleep_until(signing_closure.dispatch_deadline);
  execute record_call || accepted_args || ')' into strict observed_at;
  perform pg_temp.assert_signing_claim(observed_at >= date_trunc('milliseconds', signing_closure.dispatch_deadline, 'UTC')
    and observed_at >= date_trunc('milliseconds', signing_at, 'UTC')
    and clock_timestamp() >= signing_closure.dispatch_deadline,
    'late acceptance records history after revocation and dispatch expiry');
  perform pg_temp.deny_signing_claim(record_call || accepted_args || ')',
    '23505', 'an exact acceptance replay is rejected', duplicate);
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_observation_args(signing_closure, signing_dispatch,
    gen_random_uuid(), principal, 'failed', gen_random_uuid(), null) || ')',
    '23505', 'contradictory refusal after acceptance is rejected', duplicate);
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_observation_args(viewer_closure, viewer_dispatch,
    gen_random_uuid(), principal, 'accepted', gen_random_uuid(), receipt) || ')',
    '23505', 'a different dispatch cannot reuse the receipt', duplicate);
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_observation_args(viewer_closure, viewer_dispatch,
    command, principal, 'failed', gen_random_uuid(), null) || ')',
    '23505', 'a different dispatch cannot reuse the command', duplicate);
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_observation_args(viewer_closure, viewer_dispatch,
    gen_random_uuid(), principal, 'failed', evidence, null) || ')',
    '23505', 'a different dispatch cannot reuse the evidence reference', duplicate);
  execute record_call || failed_args || ')' into strict recovered_at;
  perform pg_temp.assert_signing_claim(recovered_at >= date_trunc('milliseconds', viewer_at, 'UTC'),
    'secure send records definitive refusal after supersession');
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_observation_args(viewer_closure, viewer_dispatch,
    gen_random_uuid(), principal, 'unknown', gen_random_uuid(), null) || ')',
    '23505', 'unknown after a conclusive outcome is rejected', duplicate);
  commit;

  execute find_call || accepted_args || ')' into strict recovered_at;
  perform pg_temp.assert_signing_claim(recovered_at = observed_at, 'exact receipt is recoverable after commit');
  for probe in 1..5 loop
    probe_args := pg_temp.signing_observation_args(signing_closure, signing_dispatch,
      case when probe = 1 then gen_random_uuid() else command end,
      case when probe = 2 then gen_random_uuid() else principal end,
      case when probe = 3 then 'failed' else 'accepted' end,
      case when probe = 4 then gen_random_uuid() else evidence end,
      case when probe = 5 then gen_random_uuid() else receipt end);
    execute find_call || probe_args || ')' into recovered_at;
    perform pg_temp.assert_signing_claim(recovered_at is null, 'recovery requires exact command and input identities');
  end loop;

  -- The owner can target a unique index in a plain table insert. Even when
  -- the insert guard runs and the row is skipped, no journal write survives.
  foreach conflict_column in array array['command_id', 'handoff_receipt_id', 'evidence_id'] loop
    execute format('insert into %s (
        company_id, intent_operation_id, dispatch_id, worker_instance_id, fence, generation,
        command_id, service_principal_id, outcome, evidence_id, handoff_receipt_id,
        envelope_id, event_sequence, event_digest
      )
      select company_id, intent_operation_id, dispatch_id, worker_instance_id, fence, generation,
        command_id, service_principal_id, outcome, evidence_id, handoff_receipt_id,
        envelope_id, event_sequence, event_digest
      from %s where command_id = %L
      on conflict (%I) do nothing', table_name, table_name, command, conflict_column);
    get diagnostics affected = row_count;
    perform pg_temp.assert_signing_claim(affected = 0, 'owner conflict no-op skips the observation');
  end loop;

  perform pg_temp.assert_signing_claim((select count(*) = 3
    and count(*) filter (where o.handoff_receipt_id is not null) = 1
    and count(*) filter (where o.company_id = home and o.outcome = 'unknown' and o.event_sequence = 2) = 1
    and count(*) filter (where o.company_id = home and o.outcome = 'accepted' and o.event_sequence = 3) = 1
    and count(*) filter (where o.company_id = away and o.outcome = 'failed' and o.event_sequence = 2) = 1
    from opencharter_private.signing_invitation_observations as o
    join opencharter_private.signing_invitation_intents as i
      on (i.company_id, i.operation_id) = (o.company_id, o.intent_operation_id)
    join opencharter_private.signing_delivery_decisions as d
      on (d.company_id, d.operation_id) = (i.company_id, i.decision_operation_id)
    join opencharter_private.signing_events as e
      on (e.company_id, e.envelope_id, e.sequence, e.event_digest) =
        (o.company_id, o.envelope_id, o.event_sequence, o.event_digest)
    where o.company_id in (home, away)
      and (e.envelope_id, e.review_revision_id, e.source_commitment) =
        (i.envelope_id, i.review_revision_id, d.review_commitment)
      and (e.principal_kind, e.principal_id, e.event_type, e.occurred_at, e.evidence_id) =
        ('service', principal, 'delivery_' || o.outcome, o.observed_at, o.evidence_id)
  ) and (select count(*) = 5 from opencharter_private.signing_events where company_id in (home, away))
    and (select count(*) = 2 from opencharter_private.signing_envelopes as e
      join opencharter_private.signing_invitation_observations as o
        on (o.company_id, o.envelope_id, o.event_sequence, o.event_digest) =
          (e.company_id, e.id, e.journal_head_sequence, e.journal_head_digest)
      where e.company_id in (home, away) and e.state = 'reviewed')
    and (select count(*) = 2 from opencharter_private.signing_guest_invitations
      where company_id in (home, away) and num_nonnulls(revoked_at, superseded_at) = 1),
    'exact journal linkage, one receipt and no stage or credential effect');

  perform pg_temp.deny_signing_claim(format('update %s set outcome = %L', table_name, 'failed'),
    '55000', 'owner cannot update populated observation history');
  perform pg_temp.deny_signing_claim(format('delete from %s', table_name),
    '55000', 'owner cannot delete populated observation history');

  begin
    grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
    foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
      perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', home_user)::text, true);
      execute format('set local role %I', db_role);
      perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', table_name, home),
        '42501', db_role || ' same-tenant observation ACL read');
      perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', table_name, away),
        '42501', db_role || ' other-tenant observation ACL read');
      perform pg_temp.deny_signing_claim(raw_insert || accepted_args || ')', '42501', db_role || ' observation ACL insert');
      perform pg_temp.deny_signing_claim(format('update %s set outcome = %L', table_name, 'failed'),
        '42501', db_role || ' observation ACL change');
      perform pg_temp.deny_signing_claim(format('delete from %s', table_name), '42501', db_role || ' observation ACL delete');
      perform pg_temp.deny_signing_claim(record_call || accepted_args || ')', '42501', db_role || ' private observation ACL');
      perform pg_temp.deny_signing_claim(find_call || accepted_args || ')', '42501', db_role || ' private recovery ACL');
      set local role none;
    end loop;

    grant select, insert, update, delete on opencharter_private.signing_invitation_observations
      to anon, authenticated, authenticator;
    foreach db_role in array array['anon', 'authenticated', 'authenticator'] loop
      for app_role in select unnest(case when db_role = 'authenticated'
        then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array[db_role] end)
      loop
        if db_role = 'authenticated' and app_role <> 'nonmember' then
          insert into public.memberships (company_id, user_id, role) values (home, browser, app_role)
          on conflict (company_id, user_id) do update set role = excluded.role;
        elsif app_role = 'nonmember' then
          delete from public.memberships where (company_id, user_id) = (home, browser);
        end if;
        perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', browser)::text, true);
        execute format('set local role %I', db_role);
        perform pg_temp.assert_signing_claim(row_security_active(table_name::regclass)
          and has_table_privilege(table_name, 'SELECT') and has_table_privilege(table_name, 'INSERT')
          and has_table_privilege(table_name, 'UPDATE') and has_table_privilege(table_name, 'DELETE'),
          app_role || ' has temporary observation grants under active RLS');
        if db_role = 'authenticated' then
          perform pg_temp.assert_signing_claim(opencharter_private.has_role(home, array[app_role]) = (app_role <> 'nonmember')
            and not exists (select 1 from public.companies where id = away), app_role || ' observation membership control');
        end if;
        execute format('select count(*) from %s where company_id in (%L, %L)', table_name, home, away) into affected;
        perform pg_temp.assert_signing_claim(affected = 0, app_role || ' RLS hides both observation tenants');
        perform pg_temp.deny_signing_claim(raw_insert || accepted_args || ')',
          '42501', app_role || ' RLS observation insert same tenant', rls_denial);
        perform pg_temp.deny_signing_claim(raw_insert || failed_args || ')',
          '42501', app_role || ' RLS observation insert other tenant', rls_denial);
        execute format('update %s set outcome = %L', table_name, 'failed');
        get diagnostics affected = row_count;
        perform pg_temp.assert_signing_claim(affected = 0, app_role || ' constant RLS observation update');
        execute format('delete from %s', table_name);
        get diagnostics affected = row_count;
        perform pg_temp.assert_signing_claim(affected = 0, app_role || ' unconditional RLS observation delete');
        set local role none;
      end loop;
    end loop;
    raise exception 'Roll back observation role fixtures' using errcode = 'OC148';
  exception when sqlstate 'OC148' then null;
  end;

  perform pg_temp.assert_signing_claim((select count(*) = 3 from opencharter_private.signing_invitation_observations
      where company_id in (home, away))
    and not exists (select 1 from public.memberships where user_id = browser)
    and not has_table_privilege('anon', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('authenticated', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('service_role', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('authenticator', table_name, 'SELECT, INSERT, UPDATE, DELETE'),
    'temporary role fixtures rolled back independently of observations');
end;
$settlement$;

call pg_temp.verify_signing_invitation_settlement();
