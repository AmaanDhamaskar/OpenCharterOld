-- All rows and settings here live inside the database runner's rollback transaction.
select set_config('opencharter.agent_authority_test', gen_random_uuid()::text, true);

create function pg_temp.agent_authority_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.agent_authority_test') || p_label)::uuid;
$$;

create function pg_temp.agent_authority_claims(p_actor text, p_session text)
returns text language sql stable as $$
  select jsonb_build_object('role', 'authenticated', 'is_anonymous', false,
    'sub', pg_temp.agent_authority_id(p_actor), 'session_id', pg_temp.agent_authority_id(p_session))::text;
$$;

create function pg_temp.agent_authority_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then
    raise exception 'Agent run authority test failed: %', p_label;
  end if;
end;
$$;

create function pg_temp.agent_authority_denied(p_sql text, p_label text, p_code text default '42501')
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Agent run operation unexpectedly succeeded: %', p_label;
exception when others then
  if sqlstate <> p_code then
    raise exception 'Agent run authority test failed: % (expected %, got %)', p_label, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.agent_authority_sql(
  p_rpc text, p_grant public.memberships, p_workspace text, p_task text, p_key uuid,
  p_metadata boolean default false
)
returns text language sql as $$
  select format('select %s from public.%I(%L, %L, %L, %L, %L, %L, %L)',
    case when p_metadata then '*' else 'run_id' end,
    p_rpc, p_grant.company_id, p_grant.user_id, p_grant.id, p_grant.updated_at,
    p_workspace, p_task, p_key);
$$;

insert into auth.users (id, email, email_confirmed_at, is_anonymous)
select pg_temp.agent_authority_id(actor), pg_temp.agent_authority_id(actor)::text || '@example.test',
  now(), false
from unnest(array['admin', 'member', 'counsel', 'finance', 'advisor', 'guest', 'unassigned']) as a(actor);

insert into auth.sessions (id, user_id)
select pg_temp.agent_authority_id('session-' || actor), pg_temp.agent_authority_id(actor)
from unnest(array['admin', 'member', 'counsel', 'finance', 'advisor', 'guest', 'unassigned']) as a(actor);

insert into public.companies (id, name)
select pg_temp.agent_authority_id(tenant), 'Fictional Agent Authority Company'
from unnest(array['home', 'away']) as t(tenant);

insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
select pg_temp.agent_authority_id(tenant || '-' || actor), pg_temp.agent_authority_id(tenant),
  pg_temp.agent_authority_id(actor), role, scopes, '2026-12-01 12:00:00.123456+00'
from (values
  ('home', 'admin', 'admin', '{}'::text[]),
  ('home', 'member', 'member', array['equity', 'compliance']),
  ('home', 'counsel', 'counsel', array['equity', 'legal']),
  ('home', 'finance', 'finance', array['equity', 'compliance']),
  ('home', 'advisor', 'advisor', array['fundraising']),
  ('home', 'unassigned', 'finance', '{}'::text[]),
  ('away', 'admin', 'admin', '{}'::text[])
) as m(tenant, actor, role, scopes);

select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim', '', true);

do $$
declare
  expected record;
  grant_row public.memberships;
  request uuid;
  created record;
  recovered record;
  create_sql text;
  lookup_sql text;
begin
  -- The authority routines must resolve their qualified relations on an untrusted path.
  create temporary table pg_temp.memberships (id uuid);
  create temporary table pg_temp.users (id uuid);
  create temporary table pg_temp.sessions (id uuid);
  create temporary table pg_temp.agent_runs (id uuid);
  perform set_config('search_path', 'pg_temp, public', true);

  for expected in select * from (values
    ('admin', 'record', 'vault_read', true),
    ('admin', 'governance', 'vault_read', true),
    ('admin', 'equity', 'equity_cap_table', true),
    ('admin', 'equity', 'equity_simulation', true),
    ('admin', 'compliance', 'compliance_obligations', true),
    ('admin', 'compliance', 'compliance_close', true),
    ('admin', 'equity', 'record_integrity', false),
    ('admin', 'compliance', 'compliance_deadlines', false),
    ('admin', 'record', 'compliance_close', false),
    ('admin', 'equity', 'compliance_obligations', false),
    ('admin', 'legal', 'equity_cap_table', false),
    ('admin', 'fundraising', 'equity_simulation', false),
    ('admin', 'unknown', 'vault_read', false),
    ('admin', 'equity', 'unknown', false),
    ('admin', 'equity', null, false),
    ('member', 'equity', 'equity_cap_table', true),
    ('member', 'equity', 'equity_simulation', true),
    ('member', 'compliance', 'compliance_obligations', true),
    ('member', 'compliance', 'compliance_close', true),
    ('member', 'record', 'vault_read', false),
    ('counsel', 'legal', 'vault_read', true),
    ('counsel', 'equity', 'equity_cap_table', true),
    ('counsel', 'equity', 'equity_simulation', false),
    ('counsel', 'compliance', 'compliance_close', false),
    ('counsel', 'governance', 'vault_read', false),
    ('finance', 'equity', 'equity_cap_table', true),
    ('finance', 'equity', 'equity_simulation', false),
    ('finance', 'compliance', 'compliance_obligations', true),
    ('finance', 'compliance', 'compliance_close', true),
    ('finance', 'legal', 'vault_read', false),
    ('advisor', 'fundraising', 'vault_read', true),
    ('advisor', 'equity', 'equity_cap_table', false),
    ('advisor', 'record', 'vault_read', false),
    ('unassigned', 'compliance', 'vault_read', false),
    ('guest', 'record', 'vault_read', false)
  ) as cases(actor, workspace, task, allowed) loop
    select * into grant_row from public.memberships
    where id = pg_temp.agent_authority_id('home-' || expected.actor);
    if not found then
      grant_row.company_id := pg_temp.agent_authority_id('home');
      grant_row.user_id := pg_temp.agent_authority_id(expected.actor);
      grant_row.id := pg_temp.agent_authority_id('missing');
      grant_row.updated_at := '2026-12-01 12:00:00.123456+00';
    end if;

    request := gen_random_uuid();
    create_sql := pg_temp.agent_authority_sql(
      'create_agent_run', grant_row, expected.workspace, expected.task, request, true
    );
    perform set_config('request.jwt.claims',
      pg_temp.agent_authority_claims(expected.actor, 'session-' || expected.actor), true);
    set local role authenticated;
    if expected.allowed then
      execute create_sql into strict created;
      perform pg_temp.agent_authority_assert(created.run_id is not null and created.status = 'queued'
        and created.workspace_scope = expected.workspace and created.task = expected.task
        and isfinite(created.created_at), 'created exact requested task and workspace');
      perform pg_temp.agent_authority_assert((
        select array_agg(k order by k) from jsonb_object_keys(to_jsonb(created)) as keys(k)
      ) = array['created_at', 'run_id', 'status', 'task', 'workspace_scope'], 'minimal result fields');
      execute create_sql into strict recovered;
      perform pg_temp.agent_authority_assert(to_jsonb(recovered) = to_jsonb(created), 'exact request is idempotent');
      lookup_sql := pg_temp.agent_authority_sql(
        'read_agent_run', grant_row, expected.workspace, expected.task, created.run_id, true
      );
      execute lookup_sql into strict recovered;
      perform pg_temp.agent_authority_assert(to_jsonb(recovered) = to_jsonb(created), 'exact run is readable');
    else
      perform pg_temp.agent_authority_denied(create_sql, expected.actor || ' outside task or workspace grant');
    end if;
    reset role;
  end loop;
  -- Keep the shadow relations and matrix rows confined to this block.
  raise sqlstate 'P0098';
exception when sqlstate 'P0098' then
  null;
end;
$$;

do $$
declare
  grant_row public.memberships;
  other_grant public.memberships;
  request uuid := gen_random_uuid();
  rollback_request uuid := gen_random_uuid();
  expired_request uuid := gen_random_uuid();
  original uuid;
  rolled_back uuid;
  new_run uuid;
  db_role text;
  create_sql text;
  read_sql text;
  rollback_sql text;
  actor_claims text := pg_temp.agent_authority_claims('admin', 'session-admin');
begin
  select * into strict grant_row from public.memberships where id = pg_temp.agent_authority_id('home-admin');
  create_sql := pg_temp.agent_authority_sql('create_agent_run', grant_row, 'compliance', 'compliance_obligations', request);
  rollback_sql := pg_temp.agent_authority_sql('create_agent_run', grant_row, 'compliance', 'compliance_obligations', rollback_request);
  perform set_config('request.jwt.claims', actor_claims, true);
  set local role authenticated;
  execute create_sql into strict original;
  read_sql := pg_temp.agent_authority_sql('read_agent_run', grant_row, 'compliance', 'compliance_obligations', original);
  perform pg_temp.agent_authority_denied(pg_temp.agent_authority_sql(
    'create_agent_run', grant_row, 'compliance', 'compliance_close', request
  ), 'retry cannot turn a read into a proposal');
  perform pg_temp.agent_authority_denied(pg_temp.agent_authority_sql(
    'read_agent_run', grant_row, 'compliance', 'compliance_close', original
  ), 'lookup cannot turn a read into a proposal');
  perform pg_temp.agent_authority_denied(pg_temp.agent_authority_sql(
    'create_agent_run', grant_row, 'equity', 'vault_read', request
  ), 'retry rejects a different workspace even with access to both');
  perform pg_temp.agent_authority_denied(pg_temp.agent_authority_sql(
    'read_agent_run', grant_row, 'legal', 'vault_read', original
  ), 'lookup rejects a different workspace even with access to both');
  perform pg_temp.agent_authority_denied(pg_temp.agent_authority_sql(
    'create_agent_run', grant_row, 'compliance', 'compliance_obligations', null
  ), 'request ID is required', '22023');

  begin
    execute rollback_sql into strict rolled_back;
    raise sqlstate 'P0098';
  exception when sqlstate 'P0098' then
    null;
  end;
  execute rollback_sql into strict new_run;
  perform pg_temp.agent_authority_assert(new_run <> rolled_back, 'rolled-back run releases its request key');
  perform pg_temp.agent_authority_denied(pg_temp.agent_authority_sql(
    'read_agent_run', grant_row, 'compliance', 'compliance_obligations', rolled_back
  ), 'rolled-back handle is unavailable');
  reset role;

  foreach db_role in array array['anon', 'service_role'] loop
    execute format('set local role %I', db_role);
    perform pg_temp.agent_authority_denied(create_sql, 'role cannot call create with signed-in claims');
    perform pg_temp.agent_authority_denied(read_sql, 'role cannot call read with signed-in claims');
    reset role;
  end loop;
  perform pg_temp.agent_authority_assert(not has_function_privilege('authenticated',
    'opencharter_private.require_interactive_agent_grant(uuid,uuid,uuid,timestamptz,text,text,boolean)', 'execute'),
    'authority helper has no direct execute grant');

  select * into strict other_grant from public.memberships where id = pg_temp.agent_authority_id('away-admin');
  set local role authenticated;
  perform pg_temp.agent_authority_denied(pg_temp.agent_authority_sql(
    'read_agent_run', other_grant, 'compliance', 'compliance_obligations', original
  ), 'handle cannot cross companies even for an actor with matching role and version');
  reset role;

  select * into strict other_grant from public.memberships where id = pg_temp.agent_authority_id('home-member');
  perform set_config('request.jwt.claims', pg_temp.agent_authority_claims('member', 'session-member'), true);
  set local role authenticated;
  perform pg_temp.agent_authority_denied(read_sql, 'cannot impersonate the saved actor');
  perform pg_temp.agent_authority_denied(create_sql, 'cannot create for a different actor');
  perform pg_temp.agent_authority_denied(pg_temp.agent_authority_sql(
    'read_agent_run', other_grant, 'compliance', 'compliance_obligations', original
  ), 'a second actor with their own qualifying grant cannot use the handle');
  reset role;
  perform set_config('request.jwt.claims', actor_claims, true);

  insert into opencharter_private.agent_runs (
    company_id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind, task,
    request_id, created_at
  ) values (grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at, 'compliance',
    'interactive', 'compliance_obligations', expired_request, clock_timestamp() - interval '16 minutes')
  returning id into strict new_run;

  set local role authenticated;
  perform pg_temp.agent_authority_denied(pg_temp.agent_authority_sql(
    'create_agent_run', grant_row, 'compliance', 'compliance_obligations', expired_request
  ), 'request retry expires and cannot create a replacement');
  execute pg_temp.agent_authority_sql(
    'read_agent_run', grant_row, 'compliance', 'compliance_obligations', new_run
  ) into strict rolled_back;
  perform pg_temp.agent_authority_assert(rolled_back = new_run, 'handle lookup has its own live checks after retry expiry');
  reset role;

  perform pg_temp.agent_authority_assert((
    select count(*) = 1 and bool_and(run_kind = 'interactive' and task = 'compliance_obligations'
      and status = 'queued' and input_tokens = 0 and output_tokens = 0 and cost_usd_micros = 0)
    from opencharter_private.agent_runs
    where company_id = grant_row.company_id and actor_id = grant_row.user_id and request_id = request
  ), 'retry and denials leave one exact run with database-owned defaults');
  perform pg_temp.agent_authority_denied(format(
    'update opencharter_private.agent_runs set task = %L where company_id = %L and id = %L',
    'compliance_close', grant_row.company_id, original
  ), 'stored task is immutable', '23514');
  perform pg_temp.agent_authority_denied(format(
    'update opencharter_private.agent_runs set request_id = gen_random_uuid() where company_id = %L and id = %L',
    grant_row.company_id, original
  ), 'stored request key is immutable', '23514');
end;
$$;

do $$
declare
  grant_row public.memberships;
  edited public.memberships;
  request uuid := gen_random_uuid();
  original uuid;
  result uuid;
  create_sql text;
  read_sql text;
  actor_claims jsonb := pg_temp.agent_authority_claims('member', 'session-member')::jsonb;
  bad_claims jsonb;
  blocked_change text;
  account_restore text := 'update auth.users set banned_until = null, deleted_at = null,
    is_anonymous = false, email_confirmed_at = now() where id = $1';
begin
  select * into strict grant_row from public.memberships where id = pg_temp.agent_authority_id('home-member');
  create_sql := pg_temp.agent_authority_sql('create_agent_run', grant_row, 'compliance', 'compliance_obligations', request);
  perform set_config('request.jwt.claims', actor_claims::text, true);
  set local role authenticated;
  execute create_sql into strict original;
  read_sql := pg_temp.agent_authority_sql('read_agent_run', grant_row, 'compliance', 'compliance_obligations', original);
  reset role;

  foreach bad_claims in array array[
    '{}'::jsonb,
    actor_claims - 'is_anonymous',
    actor_claims || '{"is_anonymous":true}'::jsonb,
    actor_claims || '{"is_anonymous":"false"}'::jsonb,
    actor_claims || '{"role":"anon"}'::jsonb,
    actor_claims - 'session_id',
    actor_claims || '{"session_id":"invalid"}'::jsonb,
    actor_claims || jsonb_build_object('session_id', pg_temp.agent_authority_id('missing-session')),
    actor_claims || jsonb_build_object('session_id', pg_temp.agent_authority_id('session-admin'))
  ] loop
    perform set_config('request.jwt.claims', bad_claims::text, true);
    set local role authenticated;
    perform pg_temp.agent_authority_denied(create_sql, 'invalid session cannot recover by request');
    perform pg_temp.agent_authority_denied(read_sql, 'invalid session cannot recover by handle');
    reset role;
  end loop;
  perform set_config('request.jwt.claims', actor_claims::text, true);

  foreach blocked_change in array array[
    'banned_until = now() + interval ''1 hour''', 'deleted_at = now()',
    'is_anonymous = true', 'email_confirmed_at = null'
  ] loop
    execute 'update auth.users set ' || blocked_change || ' where id = $1' using grant_row.user_id;
    set local role authenticated;
    perform pg_temp.agent_authority_denied(create_sql, 'disabled account cannot recover by request');
    perform pg_temp.agent_authority_denied(read_sql, 'disabled account cannot recover by handle');
    reset role;
    execute account_restore using grant_row.user_id;
  end loop;

  update auth.sessions set not_after = clock_timestamp() - interval '1 second'
  where id = pg_temp.agent_authority_id('session-member');
  set local role authenticated;
  perform pg_temp.agent_authority_denied(create_sql, 'expired session cannot recover by request');
  perform pg_temp.agent_authority_denied(read_sql, 'expired session cannot recover by handle');
  reset role;
  update auth.sessions set not_after = null where id = pg_temp.agent_authority_id('session-member');

  begin
    delete from auth.sessions where id = pg_temp.agent_authority_id('session-member');
    set local role authenticated;
    perform pg_temp.agent_authority_denied(create_sql, 'signed-out session cannot recover by request');
    perform pg_temp.agent_authority_denied(read_sql, 'signed-out session cannot recover by handle');
    reset role;
    raise sqlstate 'P0098';
  exception when sqlstate 'P0098' then
    null;
  end;

  set local role authenticated;
  execute read_sql into strict result;
  perform pg_temp.agent_authority_assert(result = original, 'live session and restored active user can read');
  reset role;

  update public.memberships set workspace_scopes = array['equity'] where id = grant_row.id;
  update public.memberships set workspace_scopes = grant_row.workspace_scopes where id = grant_row.id
  returning * into strict edited;
  set local role authenticated;
  perform pg_temp.agent_authority_denied(create_sql, 'restoring scope does not restore the old version');
  perform pg_temp.agent_authority_denied(read_sql, 'stale version cannot use the handle after scope restoration');
  perform pg_temp.agent_authority_denied(pg_temp.agent_authority_sql(
    'read_agent_run', edited, 'compliance', 'compliance_obligations', original
  ), 'current version cannot replace the saved version');
  perform pg_temp.agent_authority_denied(pg_temp.agent_authority_sql(
    'create_agent_run', edited, 'compliance', 'compliance_obligations', request
  ), 'current version cannot reuse a request key bound to an older version');
  reset role;

  delete from public.memberships where id = grant_row.id;
  set local role authenticated;
  perform pg_temp.agent_authority_denied(create_sql, 'revoked membership cannot retry');
  perform pg_temp.agent_authority_denied(read_sql, 'revoked membership cannot look up the run');
  reset role;
  insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
  values (grant_row.company_id, grant_row.user_id, grant_row.role, grant_row.workspace_scopes, grant_row.updated_at)
  returning * into strict edited;

  set local role authenticated;
  perform pg_temp.agent_authority_denied(pg_temp.agent_authority_sql(
    'read_agent_run', edited, 'compliance', 'compliance_obligations', original
  ), 'replacement grant with the same version timestamp cannot revive the run');
  perform pg_temp.agent_authority_denied(pg_temp.agent_authority_sql(
    'create_agent_run', edited, 'compliance', 'compliance_obligations', request
  ), 'replacement grant cannot recycle a request');
  execute pg_temp.agent_authority_sql(
    'create_agent_run', edited, 'compliance', 'compliance_obligations', gen_random_uuid()
  ) into strict result;
  perform pg_temp.agent_authority_assert(result <> original, 'fresh grant can open a fresh run');
  reset role;
end;
$$;
