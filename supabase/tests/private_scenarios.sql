-- The database runner wraps all fixtures and test-only triggers in a rollback.
select set_config('opencharter.scenario_test', gen_random_uuid()::text, true);
-- The test runner shares a transaction with suites that set legacy Auth GUCs.
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim', '', true);

create function pg_temp.scenario_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.scenario_test') || p_label)::uuid;
$$;

create function pg_temp.scenario_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.scenario_audit_count()
returns bigint language sql stable as $$
  select count(*) from public.audit_log
  where company_id in (pg_temp.scenario_id('home'), pg_temp.scenario_id('away'))
    and action like 'equity.scenario.%';
$$;

create function pg_temp.scenario_denied(p_sql text, p_code text, p_label text)
returns void language plpgsql as $$
declare
  before_count bigint := pg_temp.scenario_audit_count();
begin
  begin
    execute p_sql;
    raise exception 'Unexpected success' using errcode = 'P0099';
  exception when others then
    if sqlstate <> p_code then
      raise exception 'Failed: % (expected SQLSTATE %, got %)', p_label, p_code, sqlstate;
    end if;
  end;
  perform pg_temp.scenario_assert(pg_temp.scenario_audit_count() = before_count, 'denial did not add audit');
end;
$$;

insert into auth.users (id, email, email_confirmed_at, is_anonymous)
select pg_temp.scenario_id(actor), pg_temp.scenario_id(actor)::text || '@example.test',
  case when actor <> 'unconfirmed' then now() end, actor = 'anonymous-user'
from unnest(array['admin', 'member', 'counsel', 'finance', 'advisor', 'unscoped', 'guest',
  'unconfirmed', 'anonymous-user']) as a(actor);

insert into public.companies (id, name)
select pg_temp.scenario_id(tenant), 'Fictional Scenario Company'
from unnest(array['home', 'away']) as t(tenant);

create temporary table scenario_grants (
  label text primary key, company_id uuid, user_id uuid, id uuid, updated_at timestamptz
);

with fixtures as (
  select * from (values
    ('admin', 'home', 'admin', 'admin', '{}'::text[]),
    ('member', 'home', 'member', 'member', array['equity']),
    ('counsel', 'home', 'counsel', 'counsel', array['equity']),
    ('finance', 'home', 'finance', 'finance', array['equity']),
    ('advisor', 'home', 'advisor', 'advisor', array['fundraising']),
    ('unscoped', 'home', 'unscoped', 'member', array['record']),
    ('unconfirmed', 'home', 'unconfirmed', 'admin', '{}'::text[]),
    ('anonymous-user', 'home', 'anonymous-user', 'admin', '{}'::text[]),
    ('away-admin', 'away', 'admin', 'admin', '{}'::text[])
  ) as grants(label, tenant, actor, role, scopes)
), inserted as (
  insert into public.memberships (id, company_id, user_id, role, workspace_scopes)
  select pg_temp.scenario_id(label || '-grant'), pg_temp.scenario_id(tenant), pg_temp.scenario_id(actor), role, scopes
  from fixtures
  returning company_id, user_id, id, updated_at
)
insert into scenario_grants
select f.label, m.* from inserted as m join fixtures as f on m.id = pg_temp.scenario_id(f.label || '-grant');

insert into scenario_grants values
  ('guest', pg_temp.scenario_id('home'), pg_temp.scenario_id('guest'), pg_temp.scenario_id('guest-grant'), now());

create function pg_temp.scenario_call(p_op text, p_grant text, p_overrides jsonb default '{}')
returns jsonb language plpgsql as $$
declare
  grant_row scenario_grants;
  args jsonb;
  db_role text;
  result jsonb;
begin
  select * into strict grant_row from scenario_grants where label = p_grant;
  args := jsonb_build_object(
    'company', grant_row.company_id, 'actor', grant_row.user_id, 'grant', grant_row.id,
    'updated_at', grant_row.updated_at, 'claims', jsonb_build_object('sub', grant_row.user_id, 'is_anonymous', false),
    'submission', pg_temp.scenario_id('submission'), 'name', 'Fictional Plan', 'revision', '0',
    'envelope', '{"version":1,"engine_version":"fixture-v1","inputs":{"price":"1.25"}}'::jsonb
  ) || p_overrides;
  db_role := coalesce(args ->> 'db_role', case when p_op = 'save' then 'service_role' else 'authenticated' end);
  perform set_config('request.jwt.claims', (args -> 'claims')::text, true);
  execute format('set local role %I', db_role);
  case p_op
    when 'save' then
      result := to_jsonb(public.save_private_scenario(
        (args ->> 'company')::uuid, (args ->> 'actor')::uuid, (args ->> 'grant')::uuid,
        (args ->> 'updated_at')::timestamptz, args -> 'claims', (args ->> 'submission')::uuid,
        args ->> 'name', (args ->> 'revision')::bigint, args -> 'envelope'
      ));
    when 'open' then
      result := public.open_private_scenario((args ->> 'company')::uuid, (args ->> 'grant')::uuid,
        (args ->> 'updated_at')::timestamptz, (args ->> 'id')::uuid);
    when 'list' then
      result := public.list_private_scenarios((args ->> 'company')::uuid, (args ->> 'grant')::uuid,
        (args ->> 'updated_at')::timestamptz, (args ->> 'after')::uuid);
  end case;
  reset role;
  return result;
end;
$$;

create function pg_temp.scenario_direct(p_role text, p_sql text)
returns void language plpgsql as $$
begin
  execute format('set local role %I', p_role);
  execute p_sql;
  reset role;
end;
$$;

do $$
declare
  actor text;
  op text;
  db_role text;
  direct_sql text;
  anonymous_flag jsonb;
  claims jsonb;
  envelope jsonb;
  changed jsonb;
begin
  foreach actor in array array['counsel', 'finance', 'advisor', 'unscoped', 'guest', 'unconfirmed', 'anonymous-user'] loop
    foreach op in array array['save', 'open', 'list'] loop
      perform pg_temp.scenario_denied(format('select pg_temp.scenario_call(%L, %L)', op, actor),
        '42501', actor || ' cannot ' || op);
    end loop;
  end loop;

  foreach db_role in array array['anon', 'authenticated', 'service_role'] loop
    foreach direct_sql in array array['select * from public.scenarios', 'insert into public.scenarios default values',
      'update public.scenarios set name = name', 'delete from public.scenarios'] loop
      perform pg_temp.scenario_denied(format('select pg_temp.scenario_direct(%L, %L)', db_role, direct_sql),
        '42501', db_role || ' has no direct scenario access');
    end loop;
  end loop;
  perform pg_temp.scenario_denied(
    $sql$select pg_temp.scenario_call('save', 'admin', '{"db_role":"authenticated"}')$sql$, '42501', 'worker-only save');
  foreach op in array array['save', 'open', 'list'] loop
    perform pg_temp.scenario_denied(format(
      $sql$select pg_temp.scenario_call(%L, 'admin', '{"db_role":"anon"}')$sql$, op), '42501', 'anon RPC');
    if op <> 'save' then
      perform pg_temp.scenario_denied(format(
        $sql$select pg_temp.scenario_call(%L, 'admin', '{"db_role":"service_role"}')$sql$, op), '42501', 'service read');
    end if;
    foreach anonymous_flag in array array[null::jsonb, 'null', 'true', '"false"', '0', '[]', '{}'] loop
      claims := jsonb_build_object('sub', pg_temp.scenario_id('admin'));
      if anonymous_flag is not null then
        claims := claims || jsonb_build_object('is_anonymous', anonymous_flag);
      end if;
      perform pg_temp.scenario_denied(format('select pg_temp.scenario_call(%L, %L, %L)', op, 'admin',
        jsonb_build_object('claims', claims)), '42501', 'non-boolean-false claim denied');
    end loop;
    foreach claims in array array[
      '{"is_anonymous":false}'::jsonb, jsonb_build_object('sub', pg_temp.scenario_id('member'), 'is_anonymous', false)
    ] loop
      perform pg_temp.scenario_denied(format('select pg_temp.scenario_call(%L, %L, %L)', op, 'admin',
        jsonb_build_object('claims', claims)), '42501', 'missing or mismatched subject');
    end loop;
  end loop;

  foreach envelope in array array['null'::jsonb, '[]', '{}', '{"version":2,"engine_version":"v1","inputs":{}}',
    '{"version":"1","engine_version":"v1","inputs":{}}', '{"version":1,"engine_version":10,"inputs":{}}',
    '{"version":1,"engine_version":"","inputs":{}}', '{"version":1,"engine_version":"v1","inputs":null}',
    '{"version":1,"engine_version":"v1","inputs":[]}', '{"version":1,"engine_version":"v1","inputs":{},"ledger":[]}',
    '{"version":1,"engine_version":"v1","inputs":{},"outputs":{}}',
    jsonb_build_object('version', 1, 'engine_version', 'v1', 'inputs', jsonb_build_object('size', repeat('x', 65536)))
  ] loop
    perform pg_temp.scenario_denied(format('select pg_temp.scenario_call(%L, %L, %L)', 'save', 'admin',
      jsonb_build_object('envelope', envelope)), '22023', 'malformed or oversized envelope');
  end loop;
  foreach changed in array array['{"submission":null}'::jsonb, '{"name":""}', '{"name":"  "}', '{"name":" padded"}',
    '{"name":"line\nbreak"}', jsonb_build_object('name', repeat('x', 121)), '{"revision":null}', '{"revision":-1}'] loop
    perform pg_temp.scenario_denied(format('select pg_temp.scenario_call(%L, %L, %L)', 'save', 'admin', changed),
      '22023', 'malformed save arguments');
  end loop;
end;
$$;

-- Add a fictional, approved posting through the existing APIs.
create function pg_temp.scenario_post(p_revision integer)
returns void language plpgsql as $$
declare
  grant_row scenario_grants;
  objects jsonb := jsonb_build_array(jsonb_build_object('id', 'fixture-' || p_revision, 'object_type', 'STAKEHOLDER'));
  proposal jsonb;
  decision jsonb;
begin
  select * into strict grant_row from scenario_grants where label = 'admin';
  set local role service_role;
  proposal := public.record_equity_proposal(
    grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at,
    pg_temp.scenario_id('post-' || p_revision), 'post_native', p_revision - 1, objects, '[]', null
  );
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', grant_row.user_id)::text, true);
  set local role authenticated;
  decision := public.record_equity_decision(grant_row.company_id, (proposal ->> 'request_id')::uuid,
    proposal ->> 'review_sha256', 'approve', grant_row.id, grant_row.updated_at);
  reset role;
  set local role service_role;
  perform public.commit_equity_posting(grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at,
    (proposal ->> 'request_id')::uuid, (decision ->> 'decision_id')::uuid, p_revision - 1, 'post_native',
    proposal ->> 'review_sha256', proposal ->> 'batch_sha256', objects);
  reset role;
end;
$$;

create function pg_temp.scenario_skip_audit()
returns trigger language plpgsql as $$
begin
  if current_setting('opencharter.scenario_audit_failure', true) = 'on' then return null; end if;
  return new;
end;
$$;

create trigger scenario_test_skip_audit before insert on public.audit_log
for each row when (new.action like 'equity.scenario.%') execute function pg_temp.scenario_skip_audit();

do $$
declare
  empty_id jsonb;
  owner_id jsonb;
  duplicate_id jsonb;
  away_id jsonb;
  op text;
  page jsonb;
  opened jsonb;
  updated_version timestamptz;
  changed jsonb;
begin
  empty_id := pg_temp.scenario_call('save', 'admin');
  perform pg_temp.scenario_assert(pg_temp.scenario_call('save', 'admin') = empty_id
    and pg_temp.scenario_audit_count() = 1, 'exact retry returns one immutable snapshot and one save audit');

  foreach changed in array array['{"name":"Other Plan"}'::jsonb,
    '{"envelope":{"version":1,"engine_version":"fixture-v1","inputs":{"price":"2.25"}}}',
    '{"envelope":{"version":1,"engine_version":"fixture-v2","inputs":{"price":"1.25"}}}'
  ] loop
    perform pg_temp.scenario_denied(format('select pg_temp.scenario_call(%L, %L, %L)', 'save', 'admin', changed),
      '23505', 'changed request under one submission key');
  end loop;

  perform pg_temp.scenario_post(1);
  perform pg_temp.scenario_denied(
    $sql$insert into public.scenarios (
      company_id, owner_id, owner_membership_id, owner_membership_updated_at, submission_id,
      name, ledger_revision, envelope
    )
    select company_id, user_id, id, updated_at, pg_temp.scenario_id('foreign-source'),
      'Fictional Plan', 1, '{"version":1,"engine_version":"fixture-v1","inputs":{}}'
    from scenario_grants where label = 'away-admin'$sql$, '23503', 'positive source must exist in the same company');
  perform pg_temp.scenario_denied('select pg_temp.scenario_call(''save'', ''admin'')', 'P0002', 'stale exact retry');
  perform pg_temp.scenario_denied(format('select pg_temp.scenario_call(%L, %L, %L)', 'save', 'member',
    jsonb_build_object('submission', pg_temp.scenario_id('stale-new'))), 'P0002', 'stale new save');
  perform pg_temp.scenario_denied(
    $sql$select pg_temp.scenario_call('save', 'member', '{"revision":2}')$sql$, 'P0002', 'future revision');

  owner_id := pg_temp.scenario_call('save', 'member', '{"revision":1}');
  duplicate_id := pg_temp.scenario_call('save', 'member',
    jsonb_build_object('submission', pg_temp.scenario_id('duplicate'), 'revision', 1));
  away_id := pg_temp.scenario_call('save', 'away-admin');
  perform pg_temp.scenario_assert(owner_id <> duplicate_id, 'distinct submissions can save identical inputs and names');
  perform pg_temp.scenario_post(2);
  perform pg_temp.scenario_assert(pg_temp.scenario_call('open', 'admin',
    jsonb_build_object('id', empty_id)) ->> 'ledger_revision' = '0', 'empty prefix survives postings');
  opened := pg_temp.scenario_call('open', 'member', jsonb_build_object('id', owner_id));
  perform pg_temp.scenario_assert(opened ->> 'ledger_revision' = '1' and opened ->> 'name' = 'Fictional Plan'
    and opened -> 'envelope' = '{"version":1,"engine_version":"fixture-v1","inputs":{"price":"1.25"}}'::jsonb,
    'exact saved inputs and nonempty revision survive later posting');
  page := pg_temp.scenario_call('list', 'member');
  perform pg_temp.scenario_assert(jsonb_array_length(page) = 2 and (page -> 0 ->> 'id') < (page -> 1 ->> 'id')
    and (page -> 0 -> 'envelope') is null, 'private list orders metadata and omits input contents');
  perform pg_temp.scenario_assert(pg_temp.scenario_call('list', 'member',
    jsonb_build_object('after', page -> 0 -> 'id')) = jsonb_build_array(page -> 1), 'list cursor excludes earlier IDs');
  perform pg_temp.scenario_assert(pg_temp.scenario_call('list', 'admin') -> 0 -> 'id' = empty_id
    and jsonb_array_length(pg_temp.scenario_call('list', 'away-admin')) = 1, 'same actor list stays in tenant');
  perform pg_temp.scenario_denied(format('select pg_temp.scenario_call(%L, %L, %L)', 'open', 'admin',
    jsonb_build_object('id', owner_id)), 'P0002', 'admin cannot open another owner copy');
  perform pg_temp.scenario_denied(format('select pg_temp.scenario_call(%L, %L, %L)', 'open', 'admin',
    jsonb_build_object('id', away_id)), 'P0002', 'same actor cannot open across tenants');
  perform pg_temp.scenario_denied(format('select pg_temp.scenario_call(%L, %L, %L)', 'open', 'member',
    jsonb_build_object('id', owner_id, 'grant', pg_temp.scenario_id('admin-grant'))), '42501', 'foreign grant');

  perform set_config('opencharter.scenario_audit_failure', 'on', true);
  foreach op in array array['save', 'open', 'list'] loop
    perform pg_temp.scenario_denied(format('select pg_temp.scenario_call(%L, %L, %L)', op, 'member',
      jsonb_build_object('id', owner_id, 'submission', pg_temp.scenario_id('failed-audit'), 'revision', 2)),
      'P0001', 'operation fails closed when audit does not write');
  end loop;
  perform set_config('opencharter.scenario_audit_failure', 'off', true);
  perform pg_temp.scenario_assert(not exists (select 1 from public.scenarios
    where company_id = pg_temp.scenario_id('home') and submission_id = pg_temp.scenario_id('failed-audit')),
    'failed audit rolls back creation');

  update auth.users set banned_until = now() + interval '1 hour' where id = pg_temp.scenario_id('member');
  perform pg_temp.scenario_denied('select pg_temp.scenario_call(''list'', ''member'')', '42501', 'banned actor');
  update auth.users set banned_until = null where id = pg_temp.scenario_id('member');

  update public.memberships set workspace_scopes = '{}' where id = pg_temp.scenario_id('member-grant')
  returning updated_at into updated_version;
  perform pg_temp.scenario_denied(format('select pg_temp.scenario_call(%L, %L, %L)', 'open', 'member',
    jsonb_build_object('id', owner_id, 'updated_at', updated_version)), '42501', 'current grant without scope');
  update public.memberships set workspace_scopes = array['equity'] where id = pg_temp.scenario_id('member-grant')
  returning updated_at into updated_version;
  foreach op in array array['save', 'open', 'list'] loop
    perform pg_temp.scenario_denied(format('select pg_temp.scenario_call(%L, %L, %L)', op, 'member',
      jsonb_build_object('id', owner_id, 'revision', 2)), '42501', 'stale grant version');
  end loop;
  perform pg_temp.scenario_assert(pg_temp.scenario_call('open', 'member',
    jsonb_build_object('id', owner_id, 'updated_at', updated_version)) = opened, 'same grant with restored scope');

  delete from public.memberships where id = pg_temp.scenario_id('member-grant');
  perform pg_temp.scenario_denied('select pg_temp.scenario_call(''list'', ''member'')', '42501', 'revoked grant');
  insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
  select pg_temp.scenario_id('replacement-grant'), company_id, user_id, 'member', array['equity'], updated_at
  from scenario_grants where label = 'member';
  update scenario_grants set id = pg_temp.scenario_id('replacement-grant') where label = 'member';
  perform pg_temp.scenario_assert(pg_temp.scenario_call('list', 'member') = '[]'::jsonb, 'replacement grant has no copies');
  perform pg_temp.scenario_denied(format('select pg_temp.scenario_call(%L, %L, %L)', 'open', 'member',
    jsonb_build_object('id', owner_id)), 'P0002', 'replacement grant cannot reopen old copy');

  perform pg_temp.scenario_assert((select count(*) = 4 from public.audit_log
    where company_id in (pg_temp.scenario_id('home'), pg_temp.scenario_id('away'))
      and action = 'equity.scenario.saved' and created_by in (pg_temp.scenario_id('admin'), pg_temp.scenario_id('member'))),
    'one audit for each distinct save');
  perform pg_temp.scenario_assert((select count(*) = 3 from public.audit_log
    where company_id = pg_temp.scenario_id('home') and action = 'equity.scenario.opened'
      and resource_id in ((empty_id #>> '{}')::uuid, (owner_id #>> '{}')::uuid)), 'every open has a resource audit');
  perform pg_temp.scenario_assert((select count(*) = 5 from public.audit_log
    where company_id in (pg_temp.scenario_id('home'), pg_temp.scenario_id('away'))
      and action = 'equity.scenario.listed' and resource_id = company_id), 'every list has a collection audit');
  perform pg_temp.scenario_assert(not exists (select 1 from public.audit_log
    where company_id in (pg_temp.scenario_id('home'), pg_temp.scenario_id('away'))
      and action like 'equity.scenario.%' and details <> '{}'), 'audits omit private contents');
  perform pg_temp.scenario_assert((select count(*) = 2 and max(ledger_revision) = 2 from public.equity_postings
    where company_id = pg_temp.scenario_id('home'))
    and (select array_agg(ocf_id order by ledger_revision) = array['fixture-1', 'fixture-2'] from public.ocf_objects
      where company_id = pg_temp.scenario_id('home'))
    and not exists (select 1 from public.equity_postings where company_id = pg_temp.scenario_id('away')),
    'only the two approved fixture postings changed the ledger');
end;
$$;

set constraints public.equity_postings_complete immediate;
set constraints public.equity_postings_complete deferred;
