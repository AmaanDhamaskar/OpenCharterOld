-- The database runner rolls back the synthetic enrollments, queue work and test trigger.
create function pg_temp.sweep_tick_assert(ok boolean, label text)
returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Sweep tick test failed: %', label; end if;
end;
$$;

create function pg_temp.sweep_tick_deny(statement text, label text)
returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Sweep tick operation unexpectedly succeeded: %', label;
exception when insufficient_privilege then
  null;
end;
$$;

create function pg_temp.sweep_tick_change(
  grant_row public.memberships, scope text, detector text, operation text, version bigint, cadence integer
)
returns uuid language sql as $$
  select s.schedule_id from public.change_sweep_schedule(
    grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at,
    scope, detector, operation, version, cadence, true
  ) as s;
$$;

create function pg_temp.fail_sweep_tick_enqueue()
returns trigger language plpgsql as $$
begin
  if new.company_id::text = current_setting('opencharter.sweep_tick_test_failure', true) then
    raise exception 'Synthetic enqueue failure' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger sweep_tick_test_fail_enqueue before insert on opencharter_private.agent_jobs
for each row execute function pg_temp.fail_sweep_tick_enqueue();

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  failing uuid := gen_random_uuid();
  revoked uuid := gen_random_uuid();
  suspended uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  banned_actor uuid := gen_random_uuid();
  actor_session uuid := gen_random_uuid();
  banned_session uuid := gen_random_uuid();
  claims text := jsonb_build_object(
    'role', 'authenticated', 'sub', actor, 'is_anonymous', false, 'session_id', actor_session)::text;
  home_grant public.memberships;
  away_grant public.memberships;
  failing_grant public.memberships;
  revoked_grant public.memberships;
  banned_grant public.memberships;
  equity_id uuid;
  paused_id uuid;
  away_id uuid;
  failing_id uuid;
  first_change timestamptz := clock_timestamp() - interval '121 minutes';
  retry_at timestamptz;
  role_name text;
  statement text;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', now(), false),
    (banned_actor, banned_actor::text || '@example.test', now(), false);
  insert into auth.sessions (id, user_id) values (actor_session, actor), (banned_session, banned_actor);
  insert into public.companies (id, name)
  values (home, 'Fictional Tick Home'), (away, 'Fictional Tick Away'), (failing, 'Fictional Tick Retry'),
    (revoked, 'Fictional Tick Revoked'), (suspended, 'Fictional Tick Suspended');
  insert into public.memberships (company_id, user_id, role)
  values (home, actor, 'admin') returning * into home_grant;
  insert into public.memberships (company_id, user_id, role)
  values (away, actor, 'admin') returning * into away_grant;
  insert into public.memberships (company_id, user_id, role)
  values (failing, actor, 'admin') returning * into failing_grant;
  insert into public.memberships (company_id, user_id, role)
  values (revoked, actor, 'admin') returning * into revoked_grant;
  insert into public.memberships (company_id, user_id, role)
  values (suspended, banned_actor, 'admin') returning * into banned_grant;

  perform set_config('request.jwt.claims', claims, true);
  set local role authenticated;
  equity_id := pg_temp.sweep_tick_change(home_grant, 'equity', 'record_integrity', 'enroll', 0, 10);
  paused_id := pg_temp.sweep_tick_change(home_grant, 'compliance', 'compliance_deadlines', 'enroll', 0, 10);
  away_id := pg_temp.sweep_tick_change(away_grant, 'compliance', 'compliance_deadlines', 'enroll', 0, 10);
  failing_id := pg_temp.sweep_tick_change(failing_grant, 'equity', 'record_integrity', 'enroll', 0, 10);
  perform pg_temp.sweep_tick_change(revoked_grant, 'equity', 'record_integrity', 'enroll', 0, 10);
  perform pg_temp.sweep_tick_change(home_grant, 'compliance', 'compliance_deadlines', 'pause', 1, null);
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object(
    'role', 'authenticated', 'sub', banned_actor, 'is_anonymous', false, 'session_id', banned_session)::text, true);
  set local role authenticated;
  perform pg_temp.sweep_tick_change(banned_grant, 'compliance', 'compliance_deadlines', 'enroll', 0, 10);
  reset role;

  perform pg_temp.sweep_tick_assert(opencharter_private.dispatch_due_sweeps() = 0,
    'first dispatch waits for one full cadence');

  -- Age the exact enrolled versions to simulate missed cron ticks without waiting.
  update opencharter_private.sweep_schedules set updated_at = first_change
  where company_id in (home, away, failing, revoked, suspended);
  delete from public.memberships where company_id = revoked and id = revoked_grant.id;
  update auth.users set banned_until = clock_timestamp() + interval '1 hour' where id = banned_actor;
  update auth.sessions set not_after = clock_timestamp() - interval '1 minute' where id = actor_session;
  perform set_config('request.jwt.claims', '{}', true);
  perform set_config('opencharter.sweep_tick_test_failure', failing::text, true);

  set local time zone 'Pacific/Auckland';
  perform pg_temp.sweep_tick_assert(opencharter_private.dispatch_due_sweeps() = 2,
    'both eligible tenants dispatch despite a failing enqueue');
  set local time zone 'UTC';
  perform pg_temp.sweep_tick_assert(opencharter_private.dispatch_due_sweeps() = 0,
    'another tick at the same instant cannot duplicate work in another timezone');
  perform pg_temp.sweep_tick_assert((select count(*) = 2
    from opencharter_private.agent_runs as r
    join opencharter_private.agent_jobs as j on j.company_id = r.company_id and j.run_id = r.id
    join opencharter_private.sweep_tick_state as t on t.company_id = r.company_id
      and t.schedule_id = r.sweep_schedule_id and t.schedule_version = r.sweep_schedule_version
    where r.actor_id = actor and j.status = 'queued' and j.attempt = 0 and r.sweep_schedule_version = 1
      and t.next_attempt_at = first_change + interval '130 minutes'
      and ((r.company_id, r.sweep_schedule_id, r.membership_id, r.membership_updated_at,
        r.workspace_scope, r.task, r.run_kind, j.kind) in (
        (home, equity_id, home_grant.id, home_grant.updated_at,
          'equity', 'record_integrity', 'record_integrity_sweep', 'record_integrity_sweep'),
        (away, away_id, away_grant.id, away_grant.updated_at,
          'compliance', 'compliance_deadlines', 'compliance_sweep', 'compliance_sweep')
      ))), 'missed slots coalesce and exact queue bindings survive session expiry');
  perform pg_temp.sweep_tick_assert(not exists (
    select 1 from opencharter_private.agent_runs as r where r.company_id in (failing, revoked, suspended)
      or (r.company_id = home and r.sweep_schedule_id = paused_id)
  ), 'failed enqueue leaves no partial run and denied schedules do not dispatch');
  perform pg_temp.sweep_tick_assert(not exists (
    select 1 from opencharter_private.sweep_tick_state as t where t.company_id in (revoked, suspended)
      or (t.company_id = home and t.schedule_id = paused_id)
  ), 'denied schedules do not receive a cursor');

  perform set_config('opencharter.sweep_tick_test_failure', '', true);
  perform pg_temp.sweep_tick_assert((select schedule_version = 1 and next_attempt_at > clock_timestamp()
    from opencharter_private.sweep_tick_state where company_id = failing and schedule_id = failing_id)
    and opencharter_private.dispatch_due_sweeps() = 0, 'failed enrollment receives a retry delay');
  retry_at := clock_timestamp() - interval '1 minute';
  update opencharter_private.sweep_tick_state set next_attempt_at = retry_at
  where company_id = failing and schedule_id = failing_id;
  begin
    perform pg_temp.sweep_tick_assert(opencharter_private.dispatch_due_sweeps() = 1, 'retry enqueues once');
    raise sqlstate 'OC132';
  exception when sqlstate 'OC132' then
    null;
  end;
  perform pg_temp.sweep_tick_assert(not exists (
    select 1 from opencharter_private.agent_runs where company_id = failing
  ) and not exists (
    select 1 from opencharter_private.agent_jobs where company_id = failing
  ) and (select next_attempt_at = retry_at from opencharter_private.sweep_tick_state
    where company_id = failing and schedule_id = failing_id), 'transaction rollback preserves retry eligibility');
  perform pg_temp.sweep_tick_assert(opencharter_private.dispatch_due_sweeps() = 1,
    'rolled-back retry can be delivered');
  perform pg_temp.sweep_tick_assert(opencharter_private.dispatch_due_sweeps() = 0,
    'committed retry cannot be duplicated');

  update opencharter_private.sweep_tick_state set next_attempt_at = retry_at
  where company_id = home and schedule_id = equity_id;
  update auth.sessions set not_after = null where id = actor_session;
  perform set_config('request.jwt.claims', claims, true);
  set local role authenticated;
  perform pg_temp.sweep_tick_change(home_grant, 'equity', 'record_integrity', 'reschedule', 1, 30);
  perform pg_temp.sweep_tick_assert((select not (to_jsonb(s) ? 'next_attempt_at')
    from public.read_sweep_schedule(home, actor, home_grant.id, home_grant.updated_at, 'equity', 'record_integrity') as s),
    'admin schedule receipt keeps the private cursor out');
  reset role;
  perform pg_temp.sweep_tick_assert(opencharter_private.dispatch_due_sweeps() = 0,
    'a previous version cursor cannot make a rescheduled enrollment due');
  update opencharter_private.sweep_schedules set updated_at = first_change
  where company_id = home and id = equity_id;
  perform pg_temp.sweep_tick_assert(opencharter_private.dispatch_due_sweeps() = 1,
    'a due replacement enrollment can dispatch independently');
  perform pg_temp.sweep_tick_assert((select schedule_version = 2 and next_attempt_at = first_change + interval '150 minutes'
    from opencharter_private.sweep_tick_state where company_id = home and schedule_id = equity_id)
    and (select array_agg(sweep_schedule_version order by sweep_schedule_version) = array[1, 2]::bigint[]
      from opencharter_private.agent_runs where company_id = home and sweep_schedule_id = equity_id),
    'replacement tick advances its own version and retains earlier history');

  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    execute format('set local role %I', role_name);
    foreach statement in array array[
      'select next_attempt_at from opencharter_private.sweep_tick_state',
      'insert into opencharter_private.sweep_tick_state default values',
      'update opencharter_private.sweep_tick_state set next_attempt_at = clock_timestamp()',
      'delete from opencharter_private.sweep_tick_state',
      'select opencharter_private.dispatch_due_sweeps()',
      'select opencharter_private.register_sweep_tick()'
    ] loop
      perform pg_temp.sweep_tick_deny(statement, role_name);
    end loop;
    reset role;
  end loop;

  -- Check RLS separately from the ACL. service_role bypasses RLS and relies on the ACL.
  grant usage on schema opencharter_private to anon;
  grant select, insert, update, delete on opencharter_private.sweep_tick_state to anon, authenticated;
  foreach role_name in array array['anon', 'authenticated'] loop
    execute format('set local role %I', role_name);
    perform pg_temp.sweep_tick_assert(row_security_active('opencharter_private.sweep_tick_state')
      and not exists (select 1 from opencharter_private.sweep_tick_state), role_name || ' RLS select');
    perform pg_temp.sweep_tick_deny(format('insert into opencharter_private.sweep_tick_state
      values (%L, %L, 2, clock_timestamp())', home, paused_id), role_name || ' RLS insert');
    update opencharter_private.sweep_tick_state set next_attempt_at = clock_timestamp();
    perform pg_temp.sweep_tick_assert(not found, role_name || ' RLS update');
    delete from opencharter_private.sweep_tick_state;
    perform pg_temp.sweep_tick_assert(not found, role_name || ' RLS delete');
    reset role;
  end loop;
  revoke select, insert, update, delete on opencharter_private.sweep_tick_state from anon, authenticated;
  revoke usage on schema opencharter_private from anon;
end;
$$;

do $$
declare
  admin_actor uuid := gen_random_uuid();
  stale_actor uuid := gen_random_uuid();
  fixture_name text := 'Fictional Tick Batch ' || gen_random_uuid()::text;
  enrollment_time timestamptz := clock_timestamp() - interval '61 minutes';
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (admin_actor, admin_actor::text || '@example.test', now(), false),
    (stale_actor, stale_actor::text || '@example.test', now(), false);
  insert into public.companies (name)
  select fixture_name from generate_series(1, 33);

  -- Trusted fixtures model a populated queue with an older but entirely revoked pair per tenant.
  insert into public.memberships (company_id, user_id, role)
  select c.id, a.actor, 'admin'
  from public.companies as c cross join (values (admin_actor), (stale_actor)) as a(actor)
  where c.name = fixture_name;
  insert into opencharter_private.sweep_schedules (
    company_id, workspace_scope, task, actor_id, membership_id, membership_updated_at,
    enabled, cadence_minutes, updated_at
  )
  select m.company_id,
    case when m.user_id = admin_actor then 'equity' else 'compliance' end,
    case when m.user_id = admin_actor then 'record_integrity' else 'compliance_deadlines' end,
    m.user_id, m.id, m.updated_at, true, 60,
    case when m.user_id = admin_actor then enrollment_time else enrollment_time - interval '1 hour' end
  from public.memberships as m where m.user_id in (admin_actor, stale_actor);
  delete from public.memberships where user_id = stale_actor;

  perform pg_temp.sweep_tick_assert(opencharter_private.dispatch_due_sweeps() = 32,
    'bounded batch does not spend slots on already invalid grants');
  perform pg_temp.sweep_tick_assert(opencharter_private.dispatch_due_sweeps() = 1,
    'overflow makes progress on the next call');
  perform pg_temp.sweep_tick_assert(opencharter_private.dispatch_due_sweeps() = 0,
    'fully drained batch does not duplicate');
  perform pg_temp.sweep_tick_assert((select count(*) = 33 and count(distinct company_id) = 33
    from opencharter_private.agent_runs where actor_id = admin_actor)
    and not exists (select 1 from opencharter_private.agent_runs where actor_id = stale_actor),
    'one run per eligible tenant across bounded batches');
end;
$$;

do $$
begin
  if current_setting('cron.database_name', true) = current_database()
    and exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform pg_temp.sweep_tick_assert((select count(*) = 1 from cron.job
      where jobname = 'opencharter-sweep-tick' and username = current_user
        and database = current_database() and schedule = '* * * * *'
        and command = 'select opencharter_private.dispatch_due_sweeps();' and active),
      'migration registers the minute job as the migration role');
    perform pg_temp.sweep_tick_assert(opencharter_private.register_sweep_tick()
      and (select count(*) = 1 from cron.job
        where jobname = 'opencharter-sweep-tick' and username = current_user),
      'named pg_cron registration can be repeated');
  else
    perform pg_temp.sweep_tick_assert(not opencharter_private.register_sweep_tick(),
      'without configured pg_cron the SQL dispatcher remains usable');
  end if;
end;
$$;
