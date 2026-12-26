-- The database runner rolls back this suite with the rest of its fixtures.
create function pg_temp.agent_registration_denied(p_sql text, p_case text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Run registration check unexpectedly succeeded: %', p_case;
exception when insufficient_privilege then
  null;
end;
$$;

create function pg_temp.agent_registration_sql(
  p_grant public.memberships, p_request uuid, p_run uuid,
  p_scope text default 'compliance', p_task text default 'vault_read'
)
returns text language sql as $$
  select format('select * from public.verify_agent_run_registration(%L, %L, %L, %L, %L, %L, %L, %L)',
    p_grant.company_id, p_grant.user_id, p_grant.id, p_grant.updated_at,
    p_scope, p_task, p_request, p_run);
$$;

do $$
declare
  v_company uuid := gen_random_uuid();
  v_other_company uuid := gen_random_uuid();
  v_actor uuid := gen_random_uuid();
  v_counsel uuid := gen_random_uuid();
  v_session uuid := gen_random_uuid();
  v_second_session uuid := gen_random_uuid();
  v_counsel_session uuid := gen_random_uuid();
  v_request uuid := gen_random_uuid();
  v_other_request uuid := gen_random_uuid();
  v_rolled_back_request uuid := gen_random_uuid();
  v_rolled_back_run uuid;
  v_other_run uuid;
  v_grant public.memberships;
  v_tenant_grant public.memberships;
  v_counsel_grant public.memberships;
  v_restored public.memberships;
  v_saved record;
  v_receipt record;
  v_fixture opencharter_private.agent_runs;
  v_case record;
  v_original_sql text;
  v_role text;
  v_claims jsonb := jsonb_build_object('role', 'authenticated', 'is_anonymous', false,
    'sub', v_actor, 'session_id', v_session);
  v_counsel_claims jsonb := v_claims || jsonb_build_object('sub', v_counsel, 'session_id', v_counsel_session);
begin
  insert into public.companies (id, name) values
    (v_company, 'Fictional Registration Company'), (v_other_company, 'Fictional Alternate Company');
  insert into auth.users (id, email, email_confirmed_at, is_anonymous) values
    (v_actor, v_actor::text || '@example.test', now(), false),
    (v_counsel, v_counsel::text || '@example.test', now(), false);
  insert into auth.sessions (id, user_id, not_after) values
    (v_session, v_actor, clock_timestamp() + interval '1 hour'),
    (v_second_session, v_actor, clock_timestamp() + interval '1 hour'),
    (v_counsel_session, v_counsel, clock_timestamp() + interval '1 hour');

  insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
    values (v_company, v_actor, 'member', array['compliance', 'equity'], '2026-12-01 12:00:00.123456+00')
    returning * into strict v_grant;
  insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
    values (v_other_company, v_actor, 'member', v_grant.workspace_scopes, v_grant.updated_at)
    returning * into strict v_tenant_grant;
  insert into public.memberships (company_id, user_id, role, workspace_scopes)
    values (v_company, v_counsel, 'counsel', array['equity'])
    returning * into strict v_counsel_grant;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim', '', true);
  perform set_config('request.jwt.claims', v_claims::text, true);
  set local role authenticated;
  select * into strict v_saved from public.create_agent_run(
    v_company, v_actor, v_grant.id, v_grant.updated_at, 'compliance', 'vault_read', v_request);
  select run_id into strict v_other_run from public.create_agent_run(
    v_company, v_actor, v_grant.id, v_grant.updated_at, 'compliance', 'vault_read', v_other_request);
  begin
    select run_id into strict v_rolled_back_run from public.create_agent_run(
      v_company, v_actor, v_grant.id, v_grant.updated_at, 'compliance', 'vault_read', v_rolled_back_request);
    raise sqlstate 'P0098';
  exception when sqlstate 'P0098' then
    null;
  end;
  reset role;

  -- Catch any attempt to submit, modify or remove a row, even a conflicting insert.
  -- A subtransaction removes these guards before any other SQL suite runs.
  begin
    create function opencharter_private.agent_registration_reject_write()
    returns trigger language plpgsql as $guard$
    begin
      raise exception 'Run registration check attempted to write to %', tg_table_name;
    end;
    $guard$;
    create trigger agent_registration_guard before insert or update or delete
      on opencharter_private.agent_runs for each statement
      execute function opencharter_private.agent_registration_reject_write();
    create trigger agent_registration_guard before insert or update or delete
      on opencharter_private.agent_run_invocations for each statement
      execute function opencharter_private.agent_registration_reject_write();
    create trigger agent_registration_guard before insert or update or delete
      on opencharter_private.agent_run_events for each statement
      execute function opencharter_private.agent_registration_reject_write();

    v_original_sql := pg_temp.agent_registration_sql(v_grant, v_request, v_saved.run_id);
    set local role authenticated;
    execute v_original_sql into strict v_receipt;
    if to_jsonb(v_receipt) is distinct from to_jsonb(v_saved) then
      raise exception 'Run registration check must return exactly the T07 receipt';
    end if;
    perform pg_temp.agent_registration_denied(
      pg_temp.agent_registration_sql(v_grant, gen_random_uuid(), v_saved.run_id), 'fresh request with valid run');
    perform pg_temp.agent_registration_denied(
      pg_temp.agent_registration_sql(v_grant, v_other_request, v_saved.run_id), 'another registered request');
    perform pg_temp.agent_registration_denied(
      pg_temp.agent_registration_sql(v_grant, v_request, v_other_run), 'another registered run');
    perform pg_temp.agent_registration_denied(
      pg_temp.agent_registration_sql(v_grant, v_request, null), 'missing run');
    perform pg_temp.agent_registration_denied(
      pg_temp.agent_registration_sql(v_grant, null, v_saved.run_id), 'missing request');
    perform pg_temp.agent_registration_denied(
      pg_temp.agent_registration_sql(v_grant, v_request, v_saved.run_id, 'equity'), 'another allowed workspace');
    perform pg_temp.agent_registration_denied(
      pg_temp.agent_registration_sql(v_grant, v_request, v_saved.run_id, 'compliance', 'compliance_close'),
      'another allowed task');
    perform pg_temp.agent_registration_denied(
      pg_temp.agent_registration_sql(v_tenant_grant, v_request, v_saved.run_id), 'same actor with a live grant in another tenant');
    perform pg_temp.agent_registration_denied(
      pg_temp.agent_registration_sql(v_grant, v_rolled_back_request, v_rolled_back_run), 'rolled-back registration');
    perform pg_temp.agent_registration_denied('select * from opencharter_private.agent_runs', 'direct registry read');
    perform pg_temp.agent_registration_denied('insert into opencharter_private.agent_runs default values', 'direct registry insert');
    perform pg_temp.agent_registration_denied('update opencharter_private.agent_runs set status = ''running''', 'direct registry update');
    perform pg_temp.agent_registration_denied('delete from opencharter_private.agent_runs', 'direct registry delete');
    reset role;

    foreach v_role in array array['anon', 'service_role'] loop
      execute format('set local role %I', v_role);
      perform pg_temp.agent_registration_denied(v_original_sql, v_role || ' even with original claims');
      reset role;
    end loop;

    perform set_config('request.jwt.claims', (v_claims || jsonb_build_object('session_id', v_second_session))::text, true);
    set local role authenticated;
    perform pg_temp.agent_registration_denied(v_original_sql, 'second live session for the same actor');
    reset role;
    perform set_config('request.jwt.claims', (v_claims - 'session_id')::text, true);
    set local role authenticated;
    perform pg_temp.agent_registration_denied(v_original_sql, 'missing Auth session claim');
    reset role;
    perform set_config('request.jwt.claims', v_counsel_claims::text, true);
    set local role authenticated;
    perform pg_temp.agent_registration_denied(v_original_sql, 'other actor cannot impersonate the original actor');
    reset role;
    perform set_config('request.jwt.claims', v_claims::text, true);

    update auth.sessions set not_after = clock_timestamp() - interval '1 second' where id = v_session;
    set local role authenticated;
    perform pg_temp.agent_registration_denied(v_original_sql, 'expired original session');
    reset role;
    delete from auth.sessions where id = v_session;
    set local role authenticated;
    perform pg_temp.agent_registration_denied(v_original_sql, 'removed original session');
    reset role;
    -- Roll back the temporary guards and fixture session edits after the assertions.
    raise sqlstate 'P0098';
  exception when sqlstate 'P0098' then
    null;
  end;

  -- Seed cases that do not depend on the current T07 registration behavior.
  for v_case in select * from (values
    ('active running registration', 'running', interval '1 minute', v_session, true),
    ('registration inside the retry window', 'queued', interval '14 minutes', v_session, true),
    ('registration at the retry boundary', 'queued', interval '15 minutes', v_session, false),
    ('registration past the retry window', 'running', interval '16 minutes', v_session, false),
    ('pre-T77 registration without session provenance', 'queued', interval '1 minute', null, false),
    ('failed run', 'failed', interval '1 minute', v_session, false),
    ('successful terminal run', 'succeeded', interval '1 minute', v_session, false),
    ('cancelled terminal run', 'cancelled', interval '1 minute', v_session, false)
  ) as cases(label, status, age, session_id, allowed) loop
    insert into opencharter_private.agent_runs (
      company_id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind, task,
      request_id, invocation_session_id, created_at, status
    ) values (
      v_company, v_actor, v_grant.id, v_grant.updated_at, 'compliance', 'interactive', 'vault_read',
      gen_random_uuid(), v_case.session_id, clock_timestamp() - v_case.age, v_case.status
    ) returning * into strict v_fixture;
    set local role authenticated;
    if v_case.allowed then
      execute pg_temp.agent_registration_sql(v_grant, v_fixture.request_id, v_fixture.id) into strict v_receipt;
      if (v_receipt.run_id, v_receipt.status, v_receipt.created_at) is distinct from
        (v_fixture.id, v_fixture.status, v_fixture.created_at) then
        raise exception 'Incorrect run registration receipt: %', v_case.label;
      end if;
    else
      perform pg_temp.agent_registration_denied(
        pg_temp.agent_registration_sql(v_grant, v_fixture.request_id, v_fixture.id), v_case.label);
    end if;
    reset role;
    if not exists (
      select 1 from opencharter_private.agent_runs as r
      where r.company_id = v_company and r.id = v_fixture.id and to_jsonb(r) = to_jsonb(v_fixture)
    ) then
      raise exception 'Run registration check changed the registry row: %', v_case.label;
    end if;
  end loop;

  -- Seed a row matching the provided binding so only the live role ceiling can reject it.
  insert into opencharter_private.agent_runs (
    company_id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind, task,
    request_id, invocation_session_id
  ) values (
    v_company, v_counsel, v_counsel_grant.id, v_counsel_grant.updated_at, 'equity', 'interactive',
    'equity_simulation', gen_random_uuid(), v_counsel_session
  ) returning * into strict v_fixture;
  perform set_config('request.jwt.claims', v_counsel_claims::text, true);
  set local role authenticated;
  perform pg_temp.agent_registration_denied(
    pg_temp.agent_registration_sql(v_counsel_grant, v_fixture.request_id, v_fixture.id, 'equity', 'equity_simulation'),
    'workspace member outside the task role ceiling');
  reset role;
  perform set_config('request.jwt.claims', v_claims::text, true);

  update public.memberships set workspace_scopes = array['equity'] where id = v_grant.id;
  set local role authenticated;
  perform pg_temp.agent_registration_denied(v_original_sql, 'revoked workspace grant');
  reset role;
  update public.memberships set workspace_scopes = v_grant.workspace_scopes
    where id = v_grant.id returning * into strict v_restored;
  set local role authenticated;
  perform pg_temp.agent_registration_denied(v_original_sql, 'restoring the scope does not restore its original version');
  perform pg_temp.agent_registration_denied(
    pg_temp.agent_registration_sql(v_restored, v_request, v_saved.run_id), 'live version cannot substitute for saved version');
  reset role;

  delete from public.memberships where id = v_grant.id;
  set local role authenticated;
  perform pg_temp.agent_registration_denied(v_original_sql, 'revoked membership');
  reset role;
  insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
    values (v_company, v_actor, v_grant.role, v_grant.workspace_scopes, v_grant.updated_at)
    returning * into strict v_restored;
  set local role authenticated;
  perform pg_temp.agent_registration_denied(
    pg_temp.agent_registration_sql(v_restored, v_request, v_saved.run_id), 'replacement grant with the original timestamp');
  reset role;
  raise sqlstate 'P0098';
exception when sqlstate 'P0098' then
  null;
end;
$$;
