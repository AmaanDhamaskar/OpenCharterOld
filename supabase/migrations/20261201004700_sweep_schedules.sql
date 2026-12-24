-- One private cursor per enrollment ID. A version change starts a new cadence.
create table opencharter_private.sweep_tick_state (
  company_id uuid not null,
  schedule_id uuid not null,
  schedule_version bigint not null check (schedule_version > 0),
  next_attempt_at timestamptz not null check (isfinite(next_attempt_at)),
  primary key (company_id, schedule_id),
  foreign key (company_id, schedule_id)
    references opencharter_private.sweep_schedules (company_id, id)
);

alter table opencharter_private.sweep_tick_state enable row level security;
revoke all on opencharter_private.sweep_tick_state from public, anon, authenticated, service_role;
create policy sweep_tick_state_read on opencharter_private.sweep_tick_state for select using (false);
create policy sweep_tick_state_create on opencharter_private.sweep_tick_state for insert with check (false);
create policy sweep_tick_state_change on opencharter_private.sweep_tick_state
  for update using (false) with check (false);
create policy sweep_tick_state_remove on opencharter_private.sweep_tick_state for delete using (false);

create function opencharter_private.dispatch_due_sweeps()
returns integer
language plpgsql
set search_path = pg_catalog, pg_temp
set lock_timeout = '250ms'
as $$
declare
  tick_at constant timestamptz := clock_timestamp();
  candidate opencharter_private.sweep_schedules;
  cadence interval;
  next_attempt timestamptz;
  dispatched integer := 0;
  enqueued boolean;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Sweep dispatch requires read committed isolation' using errcode = '25000';
  end if;

  -- This snapshot is only a polling hint. Filter stale authority before applying the
  -- limit so an older invalid enrollment cannot hide eligible work in another company.
  for candidate in
    select s.*
    from opencharter_private.sweep_schedules as s
    join public.memberships as m
      on m.company_id = s.company_id and m.user_id = s.actor_id
      and m.id = s.membership_id and m.updated_at = s.membership_updated_at and m.role = 'admin'
    join auth.users as u on u.id = s.actor_id
    left join opencharter_private.sweep_tick_state as t
      on t.company_id = s.company_id and t.schedule_id = s.id and t.schedule_version = s.version
    where s.enabled and u.email_confirmed_at is not null and u.is_anonymous is false
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= tick_at)
      and coalesce(t.next_attempt_at, s.updated_at + make_interval(mins => s.cadence_minutes)) <= tick_at
    order by coalesce(t.next_attempt_at, s.updated_at + make_interval(mins => s.cadence_minutes)),
      s.company_id, s.id
    limit 32
  loop
    begin
      -- Serialize against schedule changes and other producers in T71 lock order.
      if not opencharter_private.lock_sweep_enrollment(
        candidate.company_id, candidate.id, candidate.version, candidate.actor_id,
        candidate.membership_id, candidate.membership_updated_at, candidate.workspace_scope, candidate.task
      ) then
        raise sqlstate 'OC031';
      end if;

      cadence := make_interval(mins => candidate.cadence_minutes);
      select t.next_attempt_at into next_attempt from opencharter_private.sweep_tick_state as t
      where t.company_id = candidate.company_id and t.schedule_id = candidate.id
        and t.schedule_version = candidate.version;
      if coalesce(next_attempt, candidate.updated_at + cadence) > tick_at then
        raise sqlstate 'OC031';
      end if;

      enqueued := false;
      begin
        perform opencharter_private.create_sweep_run_and_job(candidate.company_id, candidate.id, candidate.version);
        -- Coalesce missed slots and keep the next boundary anchored to this version.
        next_attempt := date_bin(cadence, tick_at, candidate.updated_at) + cadence;
        enqueued := true;
      exception when others then
        -- The producer is atomic. Back off only this enrollment after the subtransaction rolls back.
        next_attempt := tick_at + interval '5 minutes';
        raise warning 'Sweep enqueue failed (SQLSTATE %)', sqlstate;
      end;

      insert into opencharter_private.sweep_tick_state (company_id, schedule_id, schedule_version, next_attempt_at)
      values (candidate.company_id, candidate.id, candidate.version, next_attempt)
      on conflict (company_id, schedule_id) do update
        set schedule_version = excluded.schedule_version, next_attempt_at = excluded.next_attempt_at;

      if enqueued then
        dispatched := dispatched + 1;
      end if;
    exception when sqlstate 'OC031' or lock_not_available or deadlock_detected then
      -- Roll back candidate locks and try the remaining tenants. A later tick can retry.
      null;
    end;
  end loop;
  return dispatched;
end;
$$;

-- pg_cron runs this constant command as the role that registers the named job.
-- Standalone test Postgres can apply the migration without the background worker.
create function opencharter_private.register_sweep_tick()
returns boolean
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (select 1 from pg_settings where name = 'cron.database_name' and setting <> current_database()) then
    return false;
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    if not exists (select 1 from pg_settings where name = 'cron.database_name')
      or not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
      return false;
    end if;
    create extension if not exists pg_cron with schema pg_catalog;
  end if;
  if to_regprocedure('cron.schedule(text,text,text)') is null then
    return false;
  end if;

  perform cron.schedule('opencharter-sweep-tick', '* * * * *',
    'select opencharter_private.dispatch_due_sweeps();');
  return true;
exception when insufficient_privilege or feature_not_supported or undefined_file or internal_error then
  return false;
end;
$$;

revoke all on function opencharter_private.dispatch_due_sweeps(), opencharter_private.register_sweep_tick()
from public, anon, authenticated, service_role;

do $$
begin
  if not opencharter_private.register_sweep_tick() then
    raise notice 'OpenCharter sweep tick was not registered. See docs/sweep-schedules.md.';
  end if;
end;
$$;
