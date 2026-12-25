-- The normal database runner rolls back every fixture in this suite.
create function pg_temp.assert_history_access(p_condition boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then
    raise exception 'History access assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.expect_history_denied(p_sql text, p_case text, p_code text default '42501')
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'History access unexpectedly succeeded: %', p_case;
exception when others then
  if sqlstate <> p_code then
    raise;
  end if;
end;
$$;

create function pg_temp.history_access_arguments(
  p_grant public.memberships, p_workspace text, p_task text, p_run uuid, p_claims jsonb
)
returns text language sql as $$
  select format('%L, %L, %L, %L, %L, %L, %L, %L',
    p_grant.company_id, p_grant.user_id, p_grant.id, p_grant.updated_at,
    p_workspace, p_task, p_run, p_claims);
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  other_admin uuid := gen_random_uuid();
  other_session uuid := gen_random_uuid();
  original_session uuid;
  returning_session uuid := gen_random_uuid();
  original_request uuid := gen_random_uuid();
  terminal_run uuid;
  newer_run uuid;
  pending_run uuid;
  legacy_run uuid := gen_random_uuid();
  ordered_runs uuid[];
  tie_time timestamptz := date_trunc('hour', clock_timestamp()) - interval '1 hour' + interval '123456 microseconds';
  audit_id uuid := gen_random_uuid();
  dropped_id uuid := gen_random_uuid();
  prior_id uuid := gen_random_uuid();
  home_grant public.memberships;
  grant_row public.memberships;
  other_grant public.memberships;
  away_grant public.memberships;
  restored_grant public.memberships;
  fixture record;
  registered record;
  listed record;
  binding record;
  receipt record;
  retry record;
  actor uuid;
  session_id uuid;
  claims jsonb;
  original_claims jsonb;
  returning_claims jsonb;
  other_claims jsonb;
  list_args text;
  exact_args text;
  wrong_args text;
  verify_sql text;
  write_sql text;
  confirm_sql text;
  db_role text;
begin
  insert into public.companies (id, name) values
    (home, 'Fictional History Company'), (away, 'Fictional Away Company');
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
    values (other_admin, other_admin::text || '@example.test', now(), false);
  insert into auth.sessions (id, user_id) values (other_session, other_admin);
  insert into public.memberships (company_id, user_id, role, workspace_scopes)
    values (home, other_admin, 'admin', '{}'::text[]) returning * into strict other_grant;
  other_claims := jsonb_build_object('role', 'authenticated', 'is_anonymous', false,
    'sub', other_admin, 'session_id', other_session);

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim', '', true);
  for fixture in select * from (values
    ('admin', 'compliance', 'compliance_close'),
    ('member', 'equity', 'equity_simulation'),
    ('counsel', 'legal', 'vault_read'),
    ('finance', 'compliance', 'compliance_obligations'),
    ('advisor', 'fundraising', 'vault_read')
  ) as roles(role_name, workspace, task) loop
    actor := gen_random_uuid();
    session_id := gen_random_uuid();
    insert into auth.users (id, email, email_confirmed_at, is_anonymous)
      values (actor, actor::text || '@example.test', now(), false);
    insert into auth.sessions (id, user_id) values (session_id, actor);
    insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
      values (home, actor, fixture.role_name, array[fixture.workspace], tie_time)
      returning * into strict grant_row;
    claims := jsonb_build_object('role', 'authenticated', 'is_anonymous', false,
      'sub', actor, 'session_id', session_id);
    perform set_config('request.jwt.claims', claims::text, true);
    set local role authenticated;
    select * into strict registered from public.create_agent_run(
      home, actor, grant_row.id, grant_row.updated_at, fixture.workspace, fixture.task, original_request
    );
    select * into strict listed from public.list_agent_history_runs(
      home, actor, grant_row.id, grant_row.updated_at, fixture.workspace
    );
    perform pg_temp.assert_history_access(to_jsonb(registered) = to_jsonb(listed), fixture.role_name || ' list');
    perform pg_temp.assert_history_access((
      select array_agg(k order by k) from jsonb_object_keys(to_jsonb(listed)) as fields(k)
    ) = array['created_at', 'run_id', 'status', 'task', 'workspace_scope'], 'minimal reference');
    exact_args := pg_temp.history_access_arguments(grant_row, fixture.workspace, fixture.task, listed.run_id, claims);
    perform pg_temp.expect_history_denied(
      format('select * from public.verify_agent_history_binding(%s)', exact_args), 'private worker binding');
    perform pg_temp.expect_history_denied(
      format('select * from public.record_agent_history_read(%s, 0, %L)', exact_args, audit_id), 'private audit writer');
    perform pg_temp.expect_history_denied(
      format('select * from public.confirm_agent_history_read(%s, 0, %L)', exact_args, audit_id), 'private audit reader');
    perform pg_temp.expect_history_denied('select * from opencharter_private.agent_runs', 'registry ACL');
    perform pg_temp.expect_history_denied('select * from opencharter_private.agent_run_events', 'journal ACL');
    reset role;

    set local role service_role;
    execute format('select * from public.verify_agent_history_binding(%s)', exact_args) into strict binding;
    perform pg_temp.assert_history_access(binding.company_id = home and binding.actor_id = actor
      and binding.run_id = listed.run_id and binding.workspace_scope = fixture.workspace and binding.task = fixture.task
      and binding.membership_id = grant_row.id and binding.membership_updated_at = tie_time
      and binding.request_id = original_request and binding.invocation_session_id = session_id, fixture.role_name || ' binding');
    reset role;

    if fixture.role_name = 'admin' then
      home_grant := grant_row;
      original_claims := claims;
      original_session := session_id;
      terminal_run := listed.run_id;
    end if;
  end loop;

  actor := home_grant.user_id;
  insert into auth.sessions (id, user_id, not_after)
    values (returning_session, actor, clock_timestamp() + interval '1 hour');
  returning_claims := original_claims || jsonb_build_object('session_id', returning_session);
  insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
    values (away, actor, 'admin', '{}'::text[], tie_time) returning * into strict away_grant;

  perform opencharter_private.append_agent_history_event(home, terminal_run, 1, gen_random_uuid(), 'input',
    '{"formatVersion":1,"nonce":"AAAAAAAAAAAAAAAA","tag":"AAAAAAAAAAAAAAAAAAAAAA","ciphertext":"AA"}'::jsonb);
  update opencharter_private.agent_runs set status = 'running' where company_id = home and id = terminal_run;
  update opencharter_private.agent_runs set status = 'succeeded' where company_id = home and id = terminal_run;

  -- Exact timestamp ties exercise the UUID tiebreaker. Missing historical
  -- session provenance and scheduled runs cannot enter discovery.
  insert into opencharter_private.agent_runs (
    company_id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind,
    created_at, task, request_id, invocation_session_id
  ) values
    (home, actor, home_grant.id, tie_time, 'compliance', 'interactive',
      tie_time, 'vault_read', gen_random_uuid(), original_session),
    (home, actor, home_grant.id, tie_time, 'compliance', 'interactive',
      tie_time, 'compliance_obligations', gen_random_uuid(), original_session),
    (home, actor, home_grant.id, tie_time, 'equity', 'interactive',
      tie_time, 'equity_cap_table', gen_random_uuid(), original_session),
    (home, actor, home_grant.id, tie_time, 'compliance', 'compliance_sweep',
      tie_time, 'compliance_deadlines', null, null);
  insert into opencharter_private.agent_runs (
    company_id, id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind,
    task, request_id
  ) values (home, legacy_run, actor, home_grant.id, tie_time, 'compliance', 'interactive',
    'compliance_close', gen_random_uuid());
  select array_agg(r.id order by r.id desc) into ordered_runs
  from opencharter_private.agent_runs as r
  where r.company_id = home and r.actor_id = actor and r.created_at = tie_time
    and r.workspace_scope = 'compliance' and r.run_kind = 'interactive';
  newer_run := ordered_runs[1];
  pending_run := ordered_runs[2];

  exact_args := pg_temp.history_access_arguments(home_grant, 'compliance', 'compliance_close', terminal_run, returning_claims);
  verify_sql := format('select * from public.verify_agent_history_binding(%s)', exact_args);
  write_sql := format('select * from public.record_agent_history_read(%s, 1, %L)', exact_args, audit_id);
  confirm_sql := format('select * from public.confirm_agent_history_read(%s, 1, %L)', exact_args, audit_id);
  list_args := format('%L, %L, %L, %L, %L', home, actor, home_grant.id, tie_time, 'compliance');

  perform set_config('request.jwt.claims', returning_claims::text, true);
  set local role authenticated;
  select * into strict listed from public.list_agent_history_runs(home, actor, home_grant.id, tie_time, 'compliance',
    p_limit => 1);
  perform pg_temp.assert_history_access(listed.run_id = terminal_run and listed.status = 'succeeded', 'terminal discovery');
  select * into strict listed from public.list_agent_history_runs(home, actor, home_grant.id, tie_time, 'compliance',
    listed.created_at, listed.run_id, 1);
  perform pg_temp.assert_history_access(listed.run_id = newer_run, 'first tied row');
  select * into strict listed from public.list_agent_history_runs(home, actor, home_grant.id, tie_time, 'compliance',
    listed.created_at, listed.run_id, 1);
  perform pg_temp.assert_history_access(listed.run_id = pending_run, 'second tied row');
  perform pg_temp.assert_history_access(not exists (
    select 1 from public.list_agent_history_runs(home, actor, home_grant.id, tie_time, 'compliance',
      listed.created_at, listed.run_id, 1)
  ), 'empty last page');
  perform pg_temp.expect_history_denied(format('select * from public.list_agent_history_runs(%s, null, null, 51)',
    list_args), 'limit', '22023');
  perform pg_temp.expect_history_denied(format('select * from public.list_agent_history_runs(%s, %L, null, 1)',
    list_args, tie_time), 'incomplete cursor', '22023');
  perform pg_temp.expect_history_denied(format('select * from public.list_agent_history_runs(%s, %L, %L, 1)',
    list_args, tie_time, legacy_run), 'inaccessible cursor');
  perform pg_temp.assert_history_access(not exists (
    select 1 from public.list_agent_history_runs(away, actor, away_grant.id, tie_time, 'compliance')
  ), 'own grant in another tenant cannot discover home history');
  reset role;

  perform set_config('request.jwt.claims', other_claims::text, true);
  set local role authenticated;
  perform pg_temp.assert_history_access(not exists (
    select 1 from public.list_agent_history_runs(home, other_admin, other_grant.id, other_grant.updated_at, 'compliance')
  ), 'a different admin has no references');
  perform pg_temp.expect_history_denied(format('select * from public.list_agent_history_runs(%s)', list_args),
    'a different admin cannot claim the original identity');
  reset role;

  foreach db_role in array array['anon', 'service_role'] loop
    execute format('set local role %I', db_role);
    perform pg_temp.expect_history_denied(format('select * from public.list_agent_history_runs(%s)', list_args),
      db_role || ' cannot list with user claims');
    reset role;
  end loop;
  set local role anon;
  perform pg_temp.expect_history_denied(verify_sql, 'anon cannot verify');
  perform pg_temp.expect_history_denied(write_sql, 'anon cannot write audit');
  perform pg_temp.expect_history_denied(confirm_sql, 'anon cannot confirm audit');
  reset role;

  set local role service_role;
  perform pg_temp.expect_history_denied('select * from opencharter_private.agent_runs', 'worker registry ACL');
  perform pg_temp.expect_history_denied('select * from opencharter_private.agent_run_events', 'worker journal ACL');
  perform pg_temp.expect_history_denied('select * from public.audit_log', 'worker audit enumeration');
  perform pg_temp.expect_history_denied('insert into public.audit_log default values', 'worker audit insertion');
  execute verify_sql into strict binding;
  perform pg_temp.assert_history_access(binding.request_id = original_request
    and binding.invocation_session_id = original_session, 'fresh session receives original provenance');
  foreach wrong_args in array array[
    pg_temp.history_access_arguments(home_grant, 'compliance', 'vault_read', terminal_run, returning_claims),
    pg_temp.history_access_arguments(home_grant, 'compliance', 'compliance_close', legacy_run, returning_claims),
    pg_temp.history_access_arguments(home_grant, 'compliance', 'compliance_close', pending_run, returning_claims),
    pg_temp.history_access_arguments(other_grant, 'compliance', 'compliance_close', terminal_run, other_claims),
    pg_temp.history_access_arguments(away_grant, 'compliance', 'compliance_close', terminal_run, returning_claims)
  ] loop
    perform pg_temp.expect_history_denied(format('select * from public.verify_agent_history_binding(%s)', wrong_args),
      'exact tenant, actor, task and run');
  end loop;
  perform pg_temp.expect_history_denied(format('select public.acquire_agent_invocation(%L, %L, %L, %L)',
    home, terminal_run, gen_random_uuid(), original_claims), 'terminal history cannot dispatch', 'P0002');
  perform pg_temp.expect_history_denied(format('select * from public.record_agent_history_read(%s, 0, %L)',
    exact_args, audit_id), 'wrong history head');
  perform pg_temp.expect_history_denied(confirm_sql, 'no prior audit');
  execute write_sql into strict receipt;
  execute write_sql into strict retry;
  perform pg_temp.assert_history_access(to_jsonb(receipt) = to_jsonb(retry), 'lost reply idempotency');
  perform pg_temp.expect_history_denied(confirm_sql, 'write transaction cannot confirm itself');
  begin
    execute format('select * from public.record_agent_history_read(%s, 1, %L)', exact_args, dropped_id);
    raise sqlstate 'P0098';
  exception when sqlstate 'P0098' then
    null;
  end;
  perform pg_temp.expect_history_denied(format('select * from public.confirm_agent_history_read(%s, 1, %L)',
    exact_args, dropped_id), 'rolled-back audit unavailable');
  reset role;

  perform pg_temp.assert_history_access((
    select count(*) from public.audit_log as a where a.company_id = home and a.id = audit_id
      and a.resource_id = terminal_run and a.created_by = actor and a.action = 'agent.history.read'
  ) = 1, 'one attributed audit for exact retries');
  perform pg_temp.assert_history_access(not exists (
    select 1 from opencharter_private.agent_run_invocations as i where i.company_id = home
  ), 'history does not create any invocation');
  -- Model a visible audit from a prior transaction inside the rollback runner.
  -- The live writer's top-level transaction tag is exercised separately above.
  insert into public.audit_log (id, company_id, action, resource_type, resource_id, details, created_by)
    values (prior_id, home, 'agent.history.read', 'agent_run_history', terminal_run,
      jsonb_build_object('last_sequence', 1, 'viewer_session_id', returning_session, 'transaction_id', '1'), actor);
  perform set_config('request.jwt.claims', other_claims::text, true);
  set local role authenticated;
  perform pg_temp.assert_history_access(not exists (
    select 1 from public.audit_log as a where a.company_id = home and a.resource_type = 'agent_run_history'
  ), 'audit RLS hides private references from the tenant admin');
  reset role;

  confirm_sql := format('select * from public.confirm_agent_history_read(%s, 1, %L)', exact_args, prior_id);
  set local role service_role;
  execute confirm_sql into strict receipt;
  perform pg_temp.assert_history_access(receipt.audit_id = prior_id and receipt.last_sequence = 1,
    'separate confirmation matches exact receipt');
  wrong_args := pg_temp.history_access_arguments(home_grant, 'compliance', 'compliance_close', terminal_run, original_claims);
  perform pg_temp.expect_history_denied(format('select * from public.confirm_agent_history_read(%s, 1, %L)',
    wrong_args, prior_id), 'another viewer session cannot confirm audit');
  reset role;

  update auth.sessions set not_after = clock_timestamp() - interval '1 second' where id = returning_session;
  perform set_config('request.jwt.claims', returning_claims::text, true);
  set local role authenticated;
  perform pg_temp.expect_history_denied(format('select * from public.list_agent_history_runs(%s)', list_args), 'expired list session');
  reset role;
  set local role service_role;
  perform pg_temp.expect_history_denied(verify_sql, 'expired worker session');
  perform pg_temp.expect_history_denied(confirm_sql, 'expired audit session');
  reset role;

  update auth.sessions set not_after = clock_timestamp() + interval '1 hour' where id = returning_session;
  begin
    update public.memberships set workspace_scopes = array['equity'] where id = home_grant.id;
    set local role authenticated;
    perform pg_temp.expect_history_denied(format('select * from public.list_agent_history_runs(%s)', list_args),
      'stale list grant version');
    reset role;
    set local role service_role;
    perform pg_temp.expect_history_denied(verify_sql, 'stale detail grant version');
    reset role;
    raise sqlstate 'P0098';
  exception when sqlstate 'P0098' then
    null;
  end;
  delete from public.memberships where id = home_grant.id;
  set local role authenticated;
  perform pg_temp.expect_history_denied(format('select * from public.list_agent_history_runs(%s)', list_args), 'revoked list grant');
  reset role;
  set local role service_role;
  perform pg_temp.expect_history_denied(verify_sql, 'revoked detail grant');
  reset role;

  insert into public.memberships (company_id, user_id, role, workspace_scopes)
    values (home, actor, 'admin', '{}'::text[]) returning * into strict restored_grant;
  set local role authenticated;
  perform pg_temp.assert_history_access(not exists (
    select 1 from public.list_agent_history_runs(home, actor, restored_grant.id, restored_grant.updated_at, 'compliance')
  ), 'restored grant does not inherit old history');
  reset role;
  set local role service_role;
  wrong_args := pg_temp.history_access_arguments(restored_grant, 'compliance', 'compliance_close', terminal_run, returning_claims);
  perform pg_temp.expect_history_denied(format('select * from public.verify_agent_history_binding(%s)', wrong_args),
    'restored grant cannot open old history');
  perform pg_temp.expect_history_denied(confirm_sql, 'original audit cannot reopen revoked history');
  reset role;
end;
$$;
