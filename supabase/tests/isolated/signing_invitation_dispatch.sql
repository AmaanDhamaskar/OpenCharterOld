-- The race harness loads the rollback-only claim tests for their pg_temp helpers.
-- This procedure runs at top level on the disposable database so issuance
-- and dispatch can commit independently.
create procedure pg_temp.verify_signing_invitation_dispatch()
language plpgsql
as $dispatch_fixture$
declare
  home constant uuid := 'c1470000-0000-4000-8000-000000000001';
  away constant uuid := 'c1470000-0000-4000-8000-000000000002';
  home_user uuid := gen_random_uuid();
  away_user uuid := gen_random_uuid();
  browser uuid := gen_random_uuid();
  home_admin public.memberships;
  away_admin public.memberships;
  signing_work uuid[];
  viewer_work uuid[];
  signing_closure opencharter_private.signing_invitation_closures;
  viewer_closure opencharter_private.signing_invitation_closures;
  terminal_closure opencharter_private.signing_invitation_closures;
  undated_closure opencharter_private.signing_invitation_closures;
  legacy_closure opencharter_private.signing_invitation_closures;
  denied_closure opencharter_private.signing_invitation_closures;
  crossed opencharter_private.signing_invitation_closures;
  signing_dispatch uuid := gen_random_uuid();
  viewer_dispatch uuid := gen_random_uuid();
  signing_recorded_at timestamptz;
  viewer_recorded_at timestamptz;
  recovered_at timestamptz;
  journal_count bigint;
  probe integer;
  state_column text;
  table_name constant text := 'opencharter_private.signing_invitation_dispatch_attempts';
  record_call constant text := 'select opencharter_private.record_initial_signing_invitation_dispatch(';
  find_call constant text := 'select opencharter_private.find_initial_signing_invitation_dispatch(';
  find_signature constant text := 'opencharter_private.find_initial_signing_invitation_dispatch(
    uuid, uuid, uuid, uuid, uuid, uuid, bigint, integer, timestamptz, uuid)';
  record_signature constant text := 'opencharter_private.record_initial_signing_invitation_dispatch(
    uuid, uuid, uuid, uuid, uuid, uuid, bigint, integer, timestamptz, uuid)';
  raw_insert constant text := 'insert into opencharter_private.signing_invitation_dispatch_attempts
    (company_id, intent_operation_id, closure_command_id, issuance_id, dispatch_id) values (%L, %L, %L, %L, %L)';
  invalid constant text := 'Invalid signing invitation dispatch';
  duplicate constant text := 'Signing invitation dispatch identity already used';
  rls_denial constant text := 'new row violates row-level security policy for table "signing_invitation_dispatch_attempts"';
  same_tenant_insert text;
  other_tenant_insert text;
  signing_args text;
  viewer_args text;
  denied_call text;
  db_role text;
  app_role text;
  affected integer;
begin
  set local row_security = on;
  insert into public.companies (id, name) values (home, 'Fictional dispatch home'), (away, 'Fictional dispatch away');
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

  signing_closure := pg_temp.signing_dispatch_fixture(home, signing_work[1], repeat('D', 42) || 'A');
  begin
    viewer_closure := pg_temp.signing_dispatch_fixture(away, viewer_work[1], repeat('E', 42) || 'A');
  exception when others then
    raise;
  end;
  -- Leaving the successful exception block releases the child transaction.
  -- Both issued rows are live and visible but still belong to this transaction.
  signing_args := pg_temp.signing_dispatch_args(signing_closure, signing_dispatch);
  viewer_args := pg_temp.signing_dispatch_args(viewer_closure, viewer_dispatch);
  same_tenant_insert := format(raw_insert, home, signing_closure.intent_operation_id,
    signing_closure.closure_command_id, signing_closure.issuance_id, signing_dispatch);
  other_tenant_insert := format(raw_insert, away, viewer_closure.intent_operation_id,
    viewer_closure.closure_command_id, viewer_closure.issuance_id, viewer_dispatch);
  perform pg_temp.assert_signing_claim(signing_closure.issuance_transaction_id = pg_current_xact_id()
    and viewer_closure.issuance_transaction_id = pg_current_xact_id(),
    'issued closures use the top-level ID even after releasing a subtransaction');
  perform pg_temp.deny_signing_claim(record_call || signing_args || ')',
    '23514', 'record operation requires an earlier issuance commit', invalid);
  perform pg_temp.deny_signing_claim(record_call || viewer_args || ')',
    '23514', 'record operation rejects issuance from a released subtransaction', invalid);
  perform pg_temp.deny_signing_claim(same_tenant_insert,
    '23514', 'direct insert requires an earlier issuance commit');
  perform pg_temp.deny_signing_claim(other_tenant_insert,
    '23514', 'direct insert rejects issuance from a released subtransaction');
  perform pg_temp.assert_signing_claim(not exists (
    select 1 from opencharter_private.signing_invitation_dispatch_attempts where company_id in (home, away)
  ), 'uncommitted issuance leaves no attempt or reservation');
  commit;

  for probe in 1..8 loop
    crossed := signing_closure;
    case probe
      when 1 then crossed.company_id := away;
      when 2 then crossed.intent_operation_id := viewer_closure.intent_operation_id;
      when 3 then crossed.closure_command_id := viewer_closure.closure_command_id;
      when 4 then crossed.issuance_id := viewer_closure.issuance_id;
      when 5 then crossed.claim_command_id := viewer_closure.claim_command_id;
      when 6 then crossed.worker_instance_id := viewer_closure.worker_instance_id;
      when 7 then crossed.fence := 2;
      when 8 then crossed.dispatch_deadline := crossed.dispatch_deadline + interval '1 microsecond';
    end case;
    perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_dispatch_args(crossed, signing_dispatch) || ')',
      '23514', 'a changed dispatch coordinate is rejected', invalid);
  end loop;
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_dispatch_args(signing_closure, signing_dispatch, 2) || ')',
    '23514', 'only generation one can dispatch', invalid);

  select count(*) into journal_count from opencharter_private.signing_events where company_id in (home, away);
  begin
    execute record_call || signing_args || ')' into strict signing_recorded_at;
    perform pg_temp.assert_signing_claim(signing_recorded_at is not null, 'the rollback trial recorded an attempt');
    raise exception 'Roll back the recorded attempt' using errcode = 'OC147';
  exception when sqlstate 'OC147' then
    execute find_call || signing_args || ')' into signing_recorded_at;
    perform pg_temp.assert_signing_claim(signing_recorded_at is null, 'a rollback leaves no attempt or reservation');
  end;
  execute record_call || signing_args || ')' into strict signing_recorded_at;
  perform pg_temp.deny_signing_claim(record_call || signing_args || ')', '23505', 'exact replay cannot insert', duplicate);
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_dispatch_args(signing_closure, gen_random_uuid()) || ')',
    '23505', 'a new dispatch ID cannot reopen the same intent', duplicate);
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_dispatch_args(viewer_closure, signing_dispatch) || ')',
    '23505', 'the opaque dispatch ID is unique across tenants', duplicate);
  execute record_call || viewer_args || ')' into strict viewer_recorded_at;
  perform pg_temp.assert_signing_claim(signing_recorded_at >= signing_closure.closed_at
    and signing_recorded_at < signing_closure.dispatch_deadline
    and viewer_recorded_at >= viewer_closure.closed_at and viewer_recorded_at < viewer_closure.dispatch_deadline,
    'signing and secure send each record one attempt within the exact committed bounds');
  perform pg_temp.assert_signing_claim((select count(*) = journal_count from opencharter_private.signing_events
    where company_id in (home, away)), 'attempts emit no signing journal event');
  commit;

  update opencharter_private.signing_guest_invitations set revoked_at = clock_timestamp()
  where (company_id, issuance_id) = (home, signing_closure.issuance_id);
  execute find_call || signing_args || ')' into strict recovered_at;
  perform pg_temp.assert_signing_claim(recovered_at = signing_recorded_at,
    'exact recovery returns the original history after revocation');
  execute find_call || pg_temp.signing_dispatch_args(viewer_closure, signing_dispatch) || ')' into recovered_at;
  perform pg_temp.assert_signing_claim(recovered_at is null, 'recovery rejects crossed dispatch and tenant');
  crossed := signing_closure;
  crossed.worker_instance_id := viewer_closure.worker_instance_id;
  execute find_call || pg_temp.signing_dispatch_args(crossed, signing_dispatch) || ')' into recovered_at;
  perform pg_temp.assert_signing_claim(recovered_at is null, 'recovery rejects a changed worker instance');
  perform pg_temp.deny_signing_claim(record_call || signing_args || ')', '23514',
    'revocation prevents a repeated attempt', invalid);

  terminal_closure := pg_temp.signing_dispatch_fixture(home, signing_work[2], null, 'cancelled');
  undated_closure := pg_temp.signing_dispatch_fixture(away, viewer_work[2], repeat('F', 42) || 'A', 'issued', false);
  viewer_work := pg_temp.signing_claim_fixture(away_admin, away_admin, null, 'secure-send', 'parallel',
    clock_timestamp() + interval '1 hour', 'approve_share');

  -- Reproduce the nullable shape of a pre-05530 closure on the disposable server.
  alter table opencharter_private.signing_invitation_closures
    disable trigger signing_invitation_closures_stamp_transaction;
  legacy_closure := pg_temp.signing_dispatch_fixture(away, viewer_work[2], repeat('H', 42) || 'A');
  alter table opencharter_private.signing_invitation_closures
    enable always trigger signing_invitation_closures_stamp_transaction;

  denied_closure := pg_temp.signing_dispatch_fixture(away, viewer_work[1], repeat('G', 42) || 'A');
  commit;

  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_dispatch_args(terminal_closure, gen_random_uuid()) || ')',
    '23514', 'terminal closure has no attempt', invalid);
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_dispatch_args(undated_closure, gen_random_uuid()) || ')',
    '23514', 'issued closure without a deadline has no attempt', invalid);
  perform pg_temp.assert_signing_claim(legacy_closure.issuance_transaction_id is null
    and clock_timestamp() < legacy_closure.dispatch_deadline, 'legacy issuance is live and has no stamp');
  perform pg_temp.deny_signing_claim(record_call || pg_temp.signing_dispatch_args(legacy_closure, gen_random_uuid()) || ')',
    '23514', 'legacy issuance without transaction evidence cannot dispatch', invalid);

  denied_call := record_call || pg_temp.signing_dispatch_args(denied_closure, gen_random_uuid()) || ')';
  begin
    execute denied_call into strict recovered_at;
    perform pg_temp.assert_signing_claim(recovered_at < denied_closure.dispatch_deadline,
      'the unmodified denial fixture admits a live attempt');
    raise exception 'Roll back baseline attempt' using errcode = 'OC147';
  exception when sqlstate 'OC147' then null;
  end;
  foreach state_column in array array['consumed_at', 'revoked_at', 'superseded_at'] loop
    begin
      execute format('update opencharter_private.signing_guest_invitations set %I = clock_timestamp()
        where (company_id, issuance_id) = (%L, %L)', state_column, away, denied_closure.issuance_id);
      perform pg_temp.deny_signing_claim(denied_call, '23514', 'a retired credential cannot dispatch', invalid);
      raise exception 'Roll back credential change' using errcode = 'OC147';
    exception when sqlstate 'OC147' then null;
    end;
  end loop;
  begin
    update auth.users set banned_until = clock_timestamp() + interval '1 hour' where id = away_user;
    perform pg_temp.deny_signing_claim(denied_call, '23514', 'an inactive account invalidates eligibility', invalid);
    raise exception 'Roll back account change' using errcode = 'OC147';
  exception when sqlstate 'OC147' then null;
  end;
  begin
    update public.memberships set workspace_scopes = workspace_scopes where id = away_admin.id;
    perform pg_temp.deny_signing_claim(denied_call, '23514', 'same-role same-scope edits invalidate grant versions', invalid);
    raise exception 'Roll back authority change' using errcode = 'OC147';
  exception when sqlstate 'OC147' then null;
  end;
  begin
    update opencharter_private.signing_envelopes set state = 'completed'
    where (company_id, id) = (away, (select envelope_id from opencharter_private.signing_invitation_intents
      where (company_id, operation_id) = (away, viewer_work[1])));
    perform pg_temp.deny_signing_claim(denied_call, '23514', 'a changed envelope stage invalidates the attempt', invalid);
    raise exception 'Roll back stage change' using errcode = 'OC147';
  exception when sqlstate 'OC147' then null;
  end;
  perform pg_temp.assert_signing_claim(clock_timestamp() < denied_closure.dispatch_deadline,
    'the committed denial fixture stayed live while its state was checked');

  perform pg_temp.assert_signing_claim((select count(*) = 2 from opencharter_private.signing_invitation_dispatch_attempts
    where (company_id, intent_operation_id, dispatch_id, attempted_at) in (
      (home, signing_work[1], signing_dispatch, signing_recorded_at),
      (away, viewer_closure.intent_operation_id, viewer_dispatch, viewer_recorded_at)
    )), 'owner sees exactly one retained attempt per populated tenant');
  perform pg_temp.deny_signing_claim(format('update %s set dispatch_id = %L', table_name, gen_random_uuid()),
    '55000', 'owner cannot update attempt history');
  perform pg_temp.deny_signing_claim(format('delete from %s', table_name), '55000', 'owner cannot delete attempt history');

  same_tenant_insert := format(raw_insert, home, signing_work[1], signing_closure.closure_command_id,
    signing_closure.issuance_id, gen_random_uuid());
  other_tenant_insert := format(raw_insert, away, viewer_closure.intent_operation_id, viewer_closure.closure_command_id,
    viewer_closure.issuance_id, gen_random_uuid());
  begin
    grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
    foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
      perform pg_temp.assert_signing_claim(not has_table_privilege(db_role, table_name,
        'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
        and not has_any_column_privilege(db_role, table_name, 'SELECT, INSERT, UPDATE, REFERENCES')
        and not has_function_privilege(db_role, record_signature, 'EXECUTE')
        and not has_function_privilege(db_role, find_signature, 'EXECUTE')
        and not has_function_privilege(db_role, 'opencharter_private.prepare_signing_invitation_dispatch()', 'EXECUTE')
        and not has_function_privilege(db_role, 'opencharter_private.check_signing_invitation_dispatch_deadline()', 'EXECUTE'),
        db_role || ' has no effective dispatch table, column or function privileges');
      perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', home_user)::text, true);
      execute format('set local role %I', db_role);
      perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', table_name, home),
        '42501', db_role || ' same-tenant ACL read');
      perform pg_temp.deny_signing_claim(format('select * from %s where company_id = %L', table_name, away),
        '42501', db_role || ' other-tenant ACL read');
      perform pg_temp.deny_signing_claim(same_tenant_insert, '42501', db_role || ' ACL insert');
      perform pg_temp.deny_signing_claim(format('update %s set dispatch_id = %L', table_name, gen_random_uuid()),
        '42501', db_role || ' ACL update');
      perform pg_temp.deny_signing_claim(format('delete from %s', table_name), '42501', db_role || ' ACL delete');
      perform pg_temp.deny_signing_claim(record_call || signing_args || ')', '42501', db_role || ' private record ACL');
      perform pg_temp.deny_signing_claim(find_call || signing_args || ')', '42501', db_role || ' private recovery ACL');
      set local role none;
    end loop;

    grant insert on opencharter_private.signing_invitation_dispatch_attempts to service_role;
    set local role service_role;
    perform pg_temp.deny_signing_claim(same_tenant_insert, '23502', 'worker table grant cannot stamp an attempt');
    set local role none;

    grant select, insert, update, delete on opencharter_private.signing_invitation_dispatch_attempts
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
          app_role || ' has temporary dispatch grants under active RLS');
        if db_role = 'authenticated' then
          perform pg_temp.assert_signing_claim(opencharter_private.has_role(home, array[app_role]) = (app_role <> 'nonmember')
            and not exists (select 1 from public.companies where id = away), app_role || ' dispatch membership control');
        end if;
        execute format('select count(*) from %s where company_id in (%L, %L)', table_name, home, away) into affected;
        perform pg_temp.assert_signing_claim(affected = 0, app_role || ' RLS hides both tenants');
        perform pg_temp.deny_signing_claim(same_tenant_insert, '42501', app_role || ' RLS insert same tenant', rls_denial);
        perform pg_temp.deny_signing_claim(other_tenant_insert, '42501', app_role || ' RLS insert other tenant', rls_denial);
        execute format('update %s set dispatch_id = %L', table_name, gen_random_uuid());
        get diagnostics affected = row_count;
        perform pg_temp.assert_signing_claim(affected = 0, app_role || ' constant RLS update');
        execute format('delete from %s', table_name);
        get diagnostics affected = row_count;
        perform pg_temp.assert_signing_claim(affected = 0, app_role || ' unconditional RLS delete');
        set local role none;
      end loop;
    end loop;
    raise exception 'Roll back dispatch role fixtures' using errcode = 'OC147';
  exception when sqlstate 'OC147' then null;
  end;

  perform pg_temp.assert_signing_claim((select count(*) = 2 from opencharter_private.signing_invitation_dispatch_attempts
      where company_id in (home, away))
    and not exists (select 1 from public.memberships where user_id = browser)
    and not has_table_privilege('anon', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('authenticated', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('authenticator', table_name, 'SELECT, INSERT, UPDATE, DELETE')
    and not has_table_privilege('service_role', table_name, 'INSERT'),
    'temporary role fixtures rolled back independently of both retained attempts');
end;
$dispatch_fixture$;

call pg_temp.verify_signing_invitation_dispatch();
