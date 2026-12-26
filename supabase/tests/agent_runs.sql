-- The database runner rolls back these fixtures and the temporary policy-test grants.
select set_config('opencharter.agent_runs_test', gen_random_uuid()::text, true);

create function pg_temp.agent_run_test_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.agent_runs_test') || p_label)::uuid;
$$;

create function pg_temp.agent_run_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then
    raise exception 'Agent run test failed: %', p_label;
  end if;
end;
$$;

create function pg_temp.agent_run_denied(p_sql text, p_code text, p_label text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Agent run operation unexpectedly succeeded: %', p_label;
exception when others then
  if sqlstate <> p_code then
    raise exception 'Agent run test failed: % (expected SQLSTATE %, got %)', p_label, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.agent_run_insert_sql(
  p_company uuid, p_actor uuid, p_grant uuid, p_version timestamptz,
  p_workspace text default 'equity', p_kind text default 'interactive'
)
returns text language sql as $$
  select format(
    'insert into opencharter_private.agent_runs
      (company_id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind, task, request_id)
      values (%L, %L, %L, %L, %L, %L, %L, %L)',
    p_company, p_actor, p_grant, p_version, p_workspace, p_kind,
    case p_kind
      when 'record_integrity_sweep' then 'record_integrity'
      when 'compliance_sweep' then 'compliance_deadlines'
      else 'vault_read'
    end, case when p_kind = 'interactive' then gen_random_uuid() end
  );
$$;

insert into auth.users (id, email, email_confirmed_at, is_anonymous)
select pg_temp.agent_run_test_id(actor), pg_temp.agent_run_test_id(actor)::text || '@example.test',
  now(), false
from unnest(array['admin', 'member', 'counsel', 'finance', 'advisor']) as a(actor);

insert into public.companies (id, name)
select pg_temp.agent_run_test_id(tenant), 'Fictional Agent Run Company'
from unnest(array['home', 'away']) as t(tenant);

insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
select pg_temp.agent_run_test_id(tenant || '-' || actor), pg_temp.agent_run_test_id(tenant),
  pg_temp.agent_run_test_id(actor), actor, scopes, '2026-12-01 12:00:00.123456+00'
from (values
  ('home', 'admin', '{}'::text[]),
  ('home', 'member', array['equity']),
  ('home', 'counsel', array['legal']),
  ('home', 'finance', array['compliance']),
  ('home', 'advisor', array['fundraising']),
  ('away', 'admin', '{}'::text[])
) as m(tenant, actor, scopes);

do $$
declare
  home public.memberships;
  away public.memberships;
  member_grant public.memberships;
  fixture opencharter_private.agent_runs;
  updated opencharter_private.agent_runs;
  candidate text;
  target text;
  assignment text;
  metric record;
begin
  select * into strict home from public.memberships where id = pg_temp.agent_run_test_id('home-admin');
  select * into strict away from public.memberships where id = pg_temp.agent_run_test_id('away-admin');
  select * into strict member_grant from public.memberships where id = pg_temp.agent_run_test_id('home-member');

  perform pg_temp.agent_run_assert(exists (
    select 1 from pg_catalog.pg_class as c
    where c.oid = 'opencharter_private.agent_runs'::regclass
      and c.relowner = current_user::regrole and c.relrowsecurity
  ) and not row_security_active('opencharter_private.agent_runs'::regclass),
    'positive setup runs as the table owner with RLS enabled');

  foreach candidate in array array['record', 'equity', 'legal', 'compliance', 'governance', 'fundraising'] loop
    execute pg_temp.agent_run_insert_sql(home.company_id, home.user_id, home.id, home.updated_at, candidate);
  end loop;
  execute pg_temp.agent_run_insert_sql(
    home.company_id, home.user_id, home.id, home.updated_at, 'equity', 'record_integrity_sweep'
  );
  execute pg_temp.agent_run_insert_sql(
    away.company_id, away.user_id, away.id, away.updated_at, 'compliance', 'compliance_sweep'
  );
  execute pg_temp.agent_run_insert_sql(
    member_grant.company_id, member_grant.user_id, member_grant.id, member_grant.updated_at
  ) || ' returning *' into strict fixture;
  perform pg_temp.agent_run_assert(fixture.id is not null and isfinite(fixture.created_at)
    and fixture.actor_id = member_grant.user_id and fixture.membership_id = member_grant.id
    and fixture.membership_updated_at = member_grant.updated_at and fixture.status = 'queued'
    and fixture.invocation_session_id is null
    and fixture.sweep_schedule_id is null and fixture.sweep_schedule_version is null
    and fixture.input_tokens = 0 and fixture.output_tokens = 0 and fixture.cost_usd_micros = 0,
    'database issues the identity, creation time and zeroed usage counters');
  perform pg_temp.agent_run_assert(fixture.reserved_input_tokens = 0 and fixture.reserved_output_tokens = 0
    and fixture.reserved_cost_usd_micros = 0 and not fixture.model_budget_halted
    and num_nonnulls(fixture.input_token_limit, fixture.output_token_limit, fixture.cost_limit_usd_micros) = 0,
    'new runs have no outstanding usage or frozen budget limits');

  perform pg_temp.agent_run_assert((
    select array_agg(a.attname::text order by a.attnum) from pg_catalog.pg_attribute as a
    where a.attrelid = 'opencharter_private.agent_runs'::regclass and a.attnum > 0 and not a.attisdropped
  ) = array['company_id', 'id', 'workspace_scope', 'run_kind', 'actor_id', 'membership_id',
    'membership_updated_at', 'created_at', 'status', 'input_tokens', 'output_tokens', 'cost_usd_micros',
    'task', 'request_id', 'reserved_input_tokens', 'reserved_output_tokens', 'reserved_cost_usd_micros',
    'input_token_limit', 'output_token_limit', 'cost_limit_usd_micros', 'model_budget_halted',
    'invocation_session_id', 'sweep_schedule_id', 'sweep_schedule_version'],
    'registry contains only the declared metadata');

  perform pg_temp.agent_run_denied(pg_temp.agent_run_insert_sql(
    home.company_id, home.user_id, away.id, away.updated_at
  ), '23503', 'cannot pair a company with another grant of the same actor');
  perform pg_temp.agent_run_denied(pg_temp.agent_run_insert_sql(
    pg_temp.agent_run_test_id('missing-company'), home.user_id, home.id, home.updated_at
  ), '23503', 'company must exist');
  perform pg_temp.agent_run_denied(pg_temp.agent_run_insert_sql(
    home.company_id, home.user_id, pg_temp.agent_run_test_id('missing-grant'), home.updated_at
  ), '23503', 'membership ID must exist');
  perform pg_temp.agent_run_denied(pg_temp.agent_run_insert_sql(
    home.company_id, member_grant.user_id, home.id, home.updated_at
  ), '23503', 'grant belongs to a different actor in the same company');
  perform pg_temp.agent_run_denied(pg_temp.agent_run_insert_sql(
    home.company_id, home.user_id, home.id, home.updated_at - interval '1 microsecond'
  ), '23503', 'grant version must match at microsecond precision');
  perform pg_temp.agent_run_denied(pg_temp.agent_run_insert_sql(
    home.company_id, home.user_id, home.id, 'infinity'
  ), '23514', 'version must be finite');
  perform pg_temp.agent_run_denied(format(
    'insert into opencharter_private.agent_runs
      (company_id, id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind, created_at, task, request_id)
      values (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
    fixture.company_id, fixture.id, fixture.actor_id, fixture.membership_id, fixture.membership_updated_at,
    fixture.workspace_scope, fixture.run_kind, fixture.created_at, fixture.task, gen_random_uuid()
  ), '23505', 'run ID cannot be reused within a company');
  perform pg_temp.agent_run_denied(pg_temp.agent_run_insert_sql(
    home.company_id, null, home.id, home.updated_at
  ), '23502', 'actor is required');
  perform pg_temp.agent_run_denied(pg_temp.agent_run_insert_sql(
    member_grant.company_id, member_grant.user_id, member_grant.id, member_grant.updated_at, 'legal'
  ), '23503', 'actor must have the chosen workspace');
  perform pg_temp.agent_run_denied(pg_temp.agent_run_insert_sql(
    home.company_id, home.user_id, home.id, home.updated_at, 'other'
  ), '23514', 'unknown workspace');
  perform pg_temp.agent_run_denied(pg_temp.agent_run_insert_sql(
    home.company_id, home.user_id, home.id, home.updated_at, 'equity', 'other'
  ), '23514', 'unknown run kind');
  perform pg_temp.agent_run_denied(pg_temp.agent_run_insert_sql(
    home.company_id, home.user_id, home.id, home.updated_at, 'record', 'record_integrity_sweep'
  ), '23514', 'record-integrity sweep is bound to Equity');
  perform pg_temp.agent_run_denied(pg_temp.agent_run_insert_sql(
    home.company_id, home.user_id, home.id, home.updated_at, 'equity', 'compliance_sweep'
  ), '23514', 'compliance sweep is bound to Compliance');

  target := format(' where company_id = %L and id = %L', fixture.company_id, fixture.id);
  foreach assignment in array array[
    format('company_id = %L, membership_id = %L', away.company_id, away.id),
    'id = gen_random_uuid()', 'workspace_scope = ''record''', 'run_kind = ''record_integrity_sweep''',
    format('actor_id = %L', home.user_id), format('membership_id = %L', home.id),
    'membership_updated_at = membership_updated_at + interval ''1 microsecond''',
    'created_at = created_at + interval ''1 second''', 'invocation_session_id = gen_random_uuid()',
    'status = ''unbounded'''
  ] loop
    perform pg_temp.agent_run_denied('update opencharter_private.agent_runs set ' || assignment || target,
      '23514', 'immutable snapshot or invalid status');
  end loop;

  update opencharter_private.agent_runs
  set status = 'running', input_tokens = 1000000000, output_tokens = 1000000000, cost_usd_micros = 1000000000000
  where company_id = fixture.company_id and id = fixture.id
  returning * into strict updated;
  perform pg_temp.agent_run_assert(updated.status = 'running' and updated.input_tokens = 1000000000
    and updated.output_tokens = 1000000000 and updated.cost_usd_micros = 1000000000000,
    'owner can change status and store exact usage at the inclusive bounds');

  for metric in select * from (values
    ('input_tokens', 1000000001::bigint), ('output_tokens', 1000000001), ('cost_usd_micros', 1000000000001)
  ) as bounds(column_name, too_high) loop
    foreach candidate in array array['-1', '0', metric.too_high::text] loop
      perform pg_temp.agent_run_denied(format('update opencharter_private.agent_runs set %I = %L',
        metric.column_name, candidate) || target, '23514', 'counter cannot decrease or exceed its bound');
    end loop;
  end loop;

  perform pg_temp.agent_run_denied('delete from opencharter_private.agent_runs' || target,
    '55000', 'table owner cannot delete a run');
  -- pg_trigger uses bit 1 for BEFORE and bit 5 for TRUNCATE. A statement trigger has no row bit.
  perform pg_temp.agent_run_assert(exists (
    select 1 from pg_catalog.pg_trigger as t
    where t.tgrelid = 'opencharter_private.agent_runs'::regclass
      and t.tgname = 'agent_runs_keep_history_on_truncate'
      and t.tgtype = 34 and t.tgenabled = 'O' and not t.tgisinternal
      and t.tgqual is null and t.tgnargs = 0
      and t.tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
  ), 'registry has an enabled unconditional BEFORE TRUNCATE statement guard');

  -- Exercise the same function at statement level on a temporary fixture.
  create temporary table pg_temp.agent_run_history_probe (id integer primary key);
  insert into pg_temp.agent_run_history_probe (id) values (1);
  create trigger agent_run_history_probe_guard before update on pg_temp.agent_run_history_probe
    for each statement execute function opencharter_private.reject_history_mutation();
  perform pg_temp.agent_run_denied('update pg_temp.agent_run_history_probe set id = 2 where false',
    '55000', 'statement guard rejects an update even when no rows match');
  perform pg_temp.agent_run_assert((select array_agg(id) = array[1] from pg_temp.agent_run_history_probe),
    'statement guard leaves the temporary fixture intact');

  perform pg_temp.agent_run_assert((select count(*) = 9 from opencharter_private.agent_runs
    where company_id in (home.company_id, away.company_id)), 'failed operations leave the fixtures intact');
end;
$$;

do $$
declare
  client record;
  grant_row public.memberships;
  target text;
  statements text[];
  operation text;
  checked_privilege text;
  has_columns boolean;
  test_rls boolean;
  affected bigint;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim', '', true);
  perform pg_temp.agent_run_assert(not exists (
    select 1 from pg_catalog.pg_class as c,
      lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) as p
    where c.oid = 'opencharter_private.agent_runs'::regclass and p.grantee = 0
  ), 'PUBLIC has no table grants');

  foreach test_rls in array array[false, true] loop
    if test_rls then
      grant usage on schema opencharter_private to anon;
      grant select, insert, update, delete on opencharter_private.agent_runs to anon, authenticated;
    end if;

    for client in select * from (values
      ('anon', null), ('authenticated', 'guest'), ('authenticated', 'admin'),
      ('authenticated', 'member'), ('authenticated', 'counsel'), ('authenticated', 'finance'),
      ('authenticated', 'advisor'), ('service_role', null)
    ) as clients(db_role, actor) loop
      if test_rls and client.db_role = 'service_role' then
        -- This role bypasses RLS. The production ACL is its defense.
        continue;
      end if;

      foreach checked_privilege in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] loop
        perform pg_temp.agent_run_assert(
          has_table_privilege(client.db_role, 'opencharter_private.agent_runs', checked_privilege) = test_rls,
          'direct table privilege has the expected value'
        );
        if checked_privilege <> 'DELETE' then
          has_columns := has_any_column_privilege(client.db_role, 'opencharter_private.agent_runs', checked_privilege);
          perform pg_temp.agent_run_assert(has_columns = test_rls, 'direct column privilege has the expected value');
        end if;
      end loop;

      perform set_config('request.jwt.claims', case when client.actor is null then '{}' else
        jsonb_build_object('sub', pg_temp.agent_run_test_id(client.actor), 'is_anonymous', false)::text end, true);

      -- Most actors belong only to home. The admin has an independent grant in each tenant.
      for grant_row in select * from public.memberships
        where id in (pg_temp.agent_run_test_id('home-admin'), pg_temp.agent_run_test_id('away-admin'))
      loop
        target := format(' where company_id = %L', grant_row.company_id);
        statements := array[
          'select count(*) from opencharter_private.agent_runs' || target,
          pg_temp.agent_run_insert_sql(grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at),
          'update opencharter_private.agent_runs set status = ''cancelled''' || target,
          'delete from opencharter_private.agent_runs' || target
        ];

        execute format('set local role %I', client.db_role);
        if current_user <> client.db_role then raise exception 'Agent run test role did not change'; end if;
        if test_rls then
          perform pg_temp.agent_run_assert(row_security_active('opencharter_private.agent_runs'::regclass),
            'test role uses RLS after the temporary grants');
        end if;

        foreach operation in array statements loop
          if not test_rls or operation like 'insert%' then
            perform pg_temp.agent_run_denied(operation, '42501', 'direct operation denied');
          elsif operation like 'select%' then
            execute operation into strict affected;
            perform pg_temp.agent_run_assert(affected = 0, 'RLS returns no rows');
          else
            execute operation;
            get diagnostics affected = row_count;
            perform pg_temp.agent_run_assert(affected = 0, 'RLS prevents changes to all rows');
          end if;
        end loop;
        reset role;
      end loop;
    end loop;
  end loop;

  -- Roll back temporary grants and claim settings within the runner's transaction.
  raise sqlstate 'P0098';
exception when sqlstate 'P0098' then
  null;
end;
$$;

do $$
declare
  original opencharter_private.agent_runs;
  after_change opencharter_private.agent_runs;
begin
  select * into strict original from opencharter_private.agent_runs
  where membership_id = pg_temp.agent_run_test_id('home-member');

  update public.memberships set workspace_scopes = '{}'
  where id = original.membership_id;
  perform pg_temp.agent_run_denied(pg_temp.agent_run_insert_sql(
    original.company_id, original.actor_id, original.membership_id, original.membership_updated_at
  ), '23503', 'edited grant invalidates its old version for new runs');
  delete from public.memberships where id = original.membership_id;
  perform pg_temp.agent_run_denied(pg_temp.agent_run_insert_sql(
    original.company_id, original.actor_id, original.membership_id, original.membership_updated_at
  ), '23503', 'revoked grant cannot start a new run');

  insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
  values (original.company_id, original.actor_id, 'member', array['equity'], original.membership_updated_at);
  perform pg_temp.agent_run_denied(pg_temp.agent_run_insert_sql(
    original.company_id, original.actor_id, original.membership_id, original.membership_updated_at
  ), '23503', 'a replacement grant cannot revive the revoked grant');

  select * into strict after_change from opencharter_private.agent_runs
  where company_id = original.company_id and id = original.id;
  perform pg_temp.agent_run_assert(after_change is not distinct from original,
    'grant edit, revocation and replacement preserve the historical row');
end;
$$;
