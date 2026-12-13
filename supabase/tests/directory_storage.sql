-- The DB runner rolls back the fixtures and the injected event failure.
create temporary table directory_test_marker (unused boolean);
do $$ begin
  perform set_config('opencharter.directory_test', gen_random_uuid()::text, true);
  perform set_config('request.jwt.claims', '{}', true);
  perform set_config('request.jwt.claim.sub', '', true);
end; $$;

create function pg_temp.directory_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.directory_test') || p_label)::uuid;
$$;

create function pg_temp.directory_assert(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.directory_reject(p_query text, p_code text, p_label text)
returns void language plpgsql as $$
begin
  execute p_query;
  raise exception 'Failed: % (expected SQLSTATE %)', p_label, p_code;
exception when others then
  if sqlstate <> p_code then raise exception 'Failed: % (expected %, got %)', p_label, p_code, sqlstate; end if;
end;
$$;

create function pg_temp.directory_duplicate(
  p_rpc text, p_company uuid, p_name text, p_id uuid default null, p_version timestamptz default null
)
returns void language plpgsql as $$
declare
  message text;
  detail text;
  hint text;
  context text;
  failure_schema text;
  failure_table text;
  failure_column text;
  failure_constraint text;
  failure_type text;
begin
  execute format('select public.%I($1, $2, $3, $4)', p_rpc) using p_company, p_name, p_id, p_version;
  raise exception 'Expected a directory duplicate';
exception when unique_violation then
  get stacked diagnostics message = message_text, detail = pg_exception_detail, hint = pg_exception_hint,
    context = pg_exception_context, failure_schema = schema_name, failure_table = table_name,
    failure_column = column_name, failure_constraint = constraint_name, failure_type = pg_datatype_name;
  perform pg_temp.directory_assert(message = 'Directory name already exists', 'fixed directory duplicate message');
  perform pg_temp.directory_assert((detail, hint, failure_schema, failure_table, failure_column, failure_constraint, failure_type)
    = ('', '', '', '', '', '', ''), 'empty directory duplicate detail, hint and object fields');
  -- Outer frames can include literal fixture SQL from the rollback runner. Inspect the RPC frame.
  context := split_part(context, E'\n', 1);
  perform pg_temp.directory_assert(strpos(context, p_rpc) > 0 and strpos(context, p_name) = 0
    and strpos(context, 'Fictional Café') = 0 and strpos(context, 'Fictional Shared') = 0,
    'name-free directory duplicate context');
end;
$$;

insert into auth.users (id, email)
select pg_temp.directory_id(who), pg_temp.directory_id(who)::text || '@example.test'
from unnest(array['admin', 'member', 'no-record', 'counsel', 'finance', 'advisor', 'nonmember', 'foreign-admin']) as subjects(who);

insert into public.companies (id, name)
select pg_temp.directory_id(tenant), 'Fictional directory test company'
from unnest(array['home', 'foreign']) as companies(tenant);

insert into public.memberships (company_id, user_id, role, workspace_scopes)
select pg_temp.directory_id(tenant), pg_temp.directory_id(who), role, scopes
from (values
  ('home', 'admin', 'admin', array[]::text[]),
  ('home', 'member', 'member', array['record']),
  ('home', 'no-record', 'member', array['legal']),
  ('home', 'counsel', 'counsel', array['legal', 'governance']),
  ('home', 'finance', 'finance', array['compliance', 'equity']),
  ('home', 'advisor', 'advisor', array['fundraising']),
  ('foreign', 'foreign-admin', 'admin', array[]::text[])
) as subjects(tenant, who, role, scopes);

set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.directory_id('admin')::text, true);
select id from public.save_person(pg_temp.directory_id('home'), 'Fictional Shared');
select id from public.save_organization(pg_temp.directory_id('home'), 'Fictional Shared');
select set_config('request.jwt.claim.sub', pg_temp.directory_id('foreign-admin')::text, true);
select id from public.save_person(pg_temp.directory_id('foreign'), 'Fictional Shared');
select id from public.save_organization(pg_temp.directory_id('foreign'), 'Fictional Shared');
reset role;

do $$
declare
  home uuid := pg_temp.directory_id('home');
  foreign_company uuid := pg_temp.directory_id('foreign');
  subject record;
  target record;
  tenant uuid;
  visible boolean;
  actual integer;
begin
  foreach tenant in array array[home, foreign_company] loop
    for subject in select * from (values
      ('admin', 'authenticated', home), ('member', 'authenticated', home),
      ('foreign-admin', 'authenticated', foreign_company), ('no-record', 'authenticated', null),
      ('counsel', 'authenticated', null), ('finance', 'authenticated', null), ('advisor', 'authenticated', null),
      ('nonmember', 'authenticated', null), ('missing-subject', 'authenticated', null),
      ('guest', 'anon', null), ('admin', 'anon', null), ('admin', 'service_role', null)
    ) as subjects(who, db_role, visible_company) loop
      perform set_config('request.jwt.claim.sub', case when subject.who = 'missing-subject' then ''
        else pg_temp.directory_id(subject.who)::text end, true);
      execute format('set local role %I', subject.db_role);
      visible := tenant is not distinct from subject.visible_company;
      for target in select * from (values ('people', 'save_person', 'person'), ('organizations', 'save_organization', 'organization'))
        as targets(table_name, rpc, kind) loop
        if subject.db_role = 'authenticated' then
          execute format('select count(*) from public.%I where company_id = $1', target.table_name) into actual using tenant;
          perform pg_temp.directory_assert(actual = visible::integer, subject.who || ' directory visibility');
        else
          perform pg_temp.directory_reject(format('select * from public.%I', target.table_name), '42501', subject.db_role || ' select');
        end if;
        perform pg_temp.directory_reject(format('insert into public.%I default values', target.table_name), '42501', 'direct insert');
        perform pg_temp.directory_reject(format('update public.%I set company_id = company_id, created_by = created_by', target.table_name),
          '42501', 'direct update or actor/tenant assignment');
        perform pg_temp.directory_reject(format('delete from public.%I', target.table_name), '42501', 'direct delete');
        perform pg_temp.directory_reject(format('truncate public.%I', target.table_name), '42501', 'direct truncate');
        if not visible then
          perform pg_temp.directory_reject(format('select public.%I(%L, %L)', target.rpc, tenant, 'Fictional Shared'),
            '42501', 'denied create does not disclose an existing name');
          perform pg_temp.directory_reject(format('select public.%I(%L, %L, %L, now())', target.rpc,
            tenant, 'Fictional Denied', pg_temp.directory_id('unknown')), '42501', 'RPC update access');
        end if;
        perform pg_temp.directory_reject(format(
          'insert into public.events (company_id, kind, workspace_scope, created_by, payload) values (%L, %L, %L, %L, %L)',
          tenant, 'record.' || target.kind || '.created', 'record', pg_temp.directory_id('admin'),
          jsonb_build_object('record_type', target.kind, 'record_id', pg_temp.directory_id('unknown'),
            'source', null, 'before', null, 'after', jsonb_build_object('name', 'Fictional Forgery'))),
          '42501', subject.db_role || ' cannot forge a direct directory event');
      end loop;
      if subject.db_role = 'authenticated' then
        select count(*) into actual from public.events where company_id = tenant and workspace_scope = 'record';
        perform pg_temp.directory_assert(actual = 2 * visible::integer, subject.who || ' event visibility');
      else
        perform pg_temp.directory_reject(format('select payload from public.events where company_id = %L and workspace_scope = %L',
          tenant, 'record'), '42501', subject.db_role || ' cannot read directory history');
      end if;
      reset role;
    end loop;
  end loop;
end;
$$;

create function pg_temp.reject_directory_test_event()
returns trigger language plpgsql as $$
begin
  if new.payload -> 'after' ->> 'name' = 'Fictional Event Conflict' then
    -- Match the directory constraint name while identifying the failing relation as events.
    raise exception 'Injected event uniqueness failure' using errcode = '23505',
      schema = 'public', table = 'events',
      constraint = case new.payload ->> 'record_type'
        when 'person' then 'people_company_id_name_key' else 'organizations_company_id_name_key' end;
  end if;
  raise exception 'Injected directory event failure' using errcode = '23514';
end;
$$;
create trigger reject_directory_test_event before insert on public.events for each row
  when (new.payload -> 'after' ->> 'name' in ('Fictional Rollback', 'Fictional Event Conflict'))
  execute function pg_temp.reject_directory_test_event();

do $$
declare
  home uuid := pg_temp.directory_id('home');
  foreign_company uuid := pg_temp.directory_id('foreign');
  admin uuid := pg_temp.directory_id('admin');
  member uuid := pg_temp.directory_id('member');
  target record;
  initial record;
  changed record;
  latest record;
  result record;
  foreign_entry record;
  invalid text;
  saved_count integer;
  event_count integer;
  actual jsonb;
  expected jsonb;
begin
  for target in select * from (values ('people', 'save_person', 'person'), ('organizations', 'save_organization', 'organization'))
    as targets(table_name, rpc, kind) loop
    perform pg_temp.directory_assert((select relrowsecurity from pg_class where oid = ('public.' || target.table_name)::regclass),
      'RLS enabled on ' || target.table_name);
    perform pg_temp.directory_assert((select array_agg(cmd order by cmd) = array['DELETE', 'INSERT', 'SELECT', 'UPDATE']
      from pg_policies where schemaname = 'public' and tablename = target.table_name), 'four policies on ' || target.table_name);
    execute format('select id, updated_at from public.%I where company_id = $1', target.table_name) into strict foreign_entry using foreign_company;

    perform set_config('request.jwt.claim.sub', admin::text, true);
    set local role authenticated;
    execute format('select * from public.%I($1, $2)', target.rpc) into strict initial using home, U&'\FEFFFictional\0009\00A0Cafe\0301\202F';
    perform pg_temp.directory_assert(initial.name = 'Fictional Café' and initial.company_id = home
      and initial.created_by = admin and initial.created_at = initial.updated_at, 'canonical create and server audit fields');
    select count(*) into event_count from public.events where company_id = home and workspace_scope = 'record';
    perform pg_temp.directory_duplicate(target.rpc, home, U&' Fictional\3000Cafe\0301 ');
    perform pg_temp.directory_duplicate(target.rpc, home, 'Fictional Café');
    execute format('select count(*) from public.%I where company_id = $1', target.table_name) into saved_count using home;
    perform pg_temp.directory_assert(saved_count = 2 and event_count = (
      select count(*) from public.events where company_id = home and workspace_scope = 'record'
    ), 'duplicate creates leave no entry or event');
    execute format('select * from public.%I($1, $2)', target.rpc) into strict result using home, 'Fictional café';
    perform pg_temp.directory_assert(result.id <> initial.id, 'canonical spelling retains case');
    foreach invalid in array array[null, U&'\FEFF\2029', U&'Fictional\0085Name', repeat('x', 201), repeat(' ', 1024) || 'x',
      repeat(U&'\+01F680', 200) || repeat(' ', 625)] loop
      perform pg_temp.directory_reject(format('select public.%I(%L, %L)', target.rpc, home, invalid), '22023', 'invalid T03 name');
    end loop;
    -- Unicode 16 introduced the equivalent spellings U+105D2 U+0307 and U+105C9.
    foreach invalid in array array[U&'Fictional \+0105D2\0307', U&'Fictional \+0105C9'] loop
      perform pg_temp.directory_reject(format('select public.%I(%L, %L)', target.rpc, home, invalid),
        '22023', 'create rejects unsupported Unicode before normalization');
      perform pg_temp.directory_reject(format('select public.%I(%L, %L, %L, %L)', target.rpc,
        home, invalid, initial.id, initial.updated_at), '22023', 'edit rejects unsupported Unicode before normalization');
    end loop;
    execute format('select * from public.%I($1, $2)', target.rpc) into strict result
      using home, repeat(U&'\+01F680', 200) || repeat(' ', 624);
    perform pg_temp.directory_assert(result.name = repeat(U&'\+01F680', 200), 'UTF-16 input and Unicode output limits');
    perform pg_temp.directory_reject(format('select public.%I(%L, %L, null, now())', target.rpc, home, 'Fictional Wrong Version'),
      '22023', 'create rejects version');

    perform set_config('request.jwt.claim.sub', member::text, true);
    execute format('select * from public.%I($1, $2, $3, $4)', target.rpc) into strict changed
      using home, 'Fictional First Edit', initial.id, initial.updated_at;
    execute format('select * from public.%I($1, $2, $3, $4)', target.rpc) into strict latest
      using home, 'Fictional Second Edit', initial.id, changed.updated_at;
    perform pg_temp.directory_assert(latest.id = initial.id and latest.created_at = initial.created_at and latest.created_by = admin
      and initial.updated_at < changed.updated_at and changed.updated_at < latest.updated_at, 'update preserves creation and advances version');
    execute format('select * from public.%I($1, $2, $3, $4)', target.rpc) into strict result
      using home, '  Fictional Second Edit  ', initial.id, latest.updated_at;
    perform pg_temp.directory_assert(result.updated_at = latest.updated_at, 'unchanged canonical edit keeps version');

    perform pg_temp.directory_reject(format('select public.%I(%L, %L, %L, %L)', target.rpc,
      home, 'Fictional Stale', initial.id, initial.updated_at), 'P0002', 'stale write rejected');
    perform pg_temp.directory_reject(format('select public.%I(%L, %L, %L)', target.rpc,
      home, 'Fictional Without Version', initial.id), 'P0002', 'missing version rejected');
    perform pg_temp.directory_reject(format('select public.%I(%L, %L, %L, %L)', target.rpc,
      home, 'Fictional Wrong Tenant', foreign_entry.id, foreign_entry.updated_at), 'P0002', 'foreign UUID unavailable under own tenant');
    select count(*) into event_count from public.events where company_id = home and workspace_scope = 'record';
    perform pg_temp.directory_duplicate(target.rpc, home, '  Fictional   Shared ', initial.id, latest.updated_at);
    execute format('select * from public.%I where company_id = $1 and id = $2', target.table_name) into strict result using home, initial.id;
    perform pg_temp.directory_assert(to_jsonb(result) = to_jsonb(latest) and event_count = (
      select count(*) from public.events where company_id = home and workspace_scope = 'record'
    ), 'duplicate rename leaves the entry and its history intact');
    begin
      execute format('select public.%I($1, $2, $3, $4)', target.rpc)
        using home, 'Fictional Event Conflict', initial.id, latest.updated_at;
      raise exception 'Expected the injected event uniqueness failure';
    exception when unique_violation then
      perform pg_temp.directory_assert(sqlerrm = 'Injected event uniqueness failure',
        'an unrelated uniqueness failure keeps its own diagnostic');
    end;
    perform pg_temp.directory_reject(format('select public.%I(%L, %L)', target.rpc,
      home, 'Fictional Rollback'), '23514', 'failed append aborts create');
    perform pg_temp.directory_reject(format('select public.%I(%L, %L, %L, %L)', target.rpc,
      home, 'Fictional Rollback', initial.id, latest.updated_at), '23514', 'failed append aborts update');

    execute format('select * from public.%I where company_id = $1 and id = $2', target.table_name) into strict result using home, initial.id;
    perform pg_temp.directory_assert(result.name = latest.name and result.updated_at = latest.updated_at, 'failed update leaves row unchanged');
    execute format('select count(*) from public.%I where company_id = $1 and name = $2', target.table_name)
      into saved_count using home, 'Fictional Rollback';
    perform pg_temp.directory_assert(saved_count = 0, 'failed create left no row');

    select jsonb_agg(jsonb_build_array(kind, created_at, updated_at, created_by, payload) order by created_at, id) into actual
    from public.events where company_id = home and workspace_scope = 'record' and not privileged and payload ->> 'record_id' = initial.id::text;
    select jsonb_agg(jsonb_build_array('record.' || target.kind || '.' || action, event_at, event_at, actor,
      jsonb_build_object('record_type', target.kind, 'record_id', initial.id, 'source', null, 'before', before_state,
        'after', jsonb_build_object('name', after_name))) order by event_at) into expected
    from (values ('created', initial.created_at, admin, null::jsonb, initial.name),
      ('updated', changed.updated_at, member, jsonb_build_object('name', initial.name), changed.name),
      ('updated', latest.updated_at, member, jsonb_build_object('name', changed.name), latest.name)
    ) as snapshots(action, event_at, actor, before_state, after_name);
    perform pg_temp.directory_assert(actual = expected, 'ordered T03 event states, actor, source and timestamps');
    reset role;
  end loop;
  perform pg_temp.directory_reject(format('update public.events set kind = kind where company_id = %L', home), '55000', 'immutable event updates');
  perform pg_temp.directory_reject(format('delete from public.events where company_id = %L', home), '55000', 'immutable event deletion');
  perform pg_temp.directory_reject('truncate public.events', '55000', 'immutable event truncation');
end;
$$;

drop trigger reject_directory_test_event on public.events;

do $$
declare
  home uuid := pg_temp.directory_id('home');
  admin uuid := pg_temp.directory_id('admin');
  member uuid := pg_temp.directory_id('member');
  membership public.memberships;
begin
  select * into strict membership from public.memberships where company_id = home and user_id = member;
  perform set_config('request.jwt.claim.sub', admin::text, true);
  set local role authenticated;
  perform public.change_membership_access(home, membership.id, membership.updated_at, 'member', array['legal'], true);
  select * into strict membership from public.memberships where company_id = home and user_id = member;
  perform set_config('request.jwt.claim.sub', member::text, true);
  perform pg_temp.directory_assert(not exists (select 1 from public.people where company_id = home)
    and not exists (select 1 from public.organizations where company_id = home), 'same token loses data after Record scope removal');
  perform pg_temp.directory_reject(format('select public.save_person(%L, %L)', home, 'Fictional Denied'), '42501', 'scope removal denies person editor');
  perform pg_temp.directory_reject(format('select public.save_organization(%L, %L)', home, 'Fictional Denied'), '42501', 'scope removal denies organization editor');

  perform set_config('request.jwt.claim.sub', admin::text, true);
  perform public.change_membership_access(home, membership.id, membership.updated_at, 'member', array['record'], true);
  select * into strict membership from public.memberships where company_id = home and user_id = member;
  perform public.revoke_membership_access(home, membership.id, membership.updated_at, true);
  perform set_config('request.jwt.claim.sub', member::text, true);
  perform pg_temp.directory_assert(not exists (select 1 from public.people where company_id = home)
    and not exists (select 1 from public.organizations where company_id = home)
    and not exists (select 1 from public.events where company_id = home and workspace_scope = 'record'), 'same token loses data and history after revocation');
  perform pg_temp.directory_reject(format('select public.save_person(%L, %L)', home, 'Fictional Revoked'), '42501', 'revoked person editor');
  perform pg_temp.directory_reject(format('select public.save_organization(%L, %L)', home, 'Fictional Revoked'), '42501', 'revoked organization editor');
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;
