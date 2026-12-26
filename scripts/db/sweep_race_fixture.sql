-- Synthetic data and assertions used only after the real migrations in the disposable harness.
create schema sweep_race;
revoke all on schema sweep_race from public, anon, authenticated, service_role;

insert into auth.users (id, email_confirmed_at)
values (md5('second-admin')::uuid, now());
insert into auth.sessions (id, user_id)
values (md5('second-admin-session')::uuid, md5('second-admin')::uuid);
insert into public.companies (id, name)
values (md5('away')::uuid, 'Fictional Second Sweep Company');
insert into public.memberships (id, company_id, user_id, role, updated_at)
values
  (md5('second-admin-grant')::uuid, md5('tenant')::uuid, md5('second-admin')::uuid, 'admin', '2026-01-01T00:00:00Z'),
  (md5('away-admin-grant')::uuid, md5('away')::uuid, md5('second-admin')::uuid, 'admin', '2026-01-01T00:00:00Z');

create table sweep_race.leases (
  company_id uuid primary key,
  run_id uuid not null,
  job_id uuid not null,
  token uuid not null
);
alter table sweep_race.leases enable row level security;
revoke all on sweep_race.leases from public, anon, authenticated, service_role;
create policy leases_private on sweep_race.leases for all using (false) with check (false);

-- Check effective privileges before granting access to exercise RLS.
do $$
declare
  app_role text;
begin
  foreach app_role in array array['anon', 'authenticated', 'service_role'] loop
    if has_schema_privilege(app_role::name, 'sweep_race', 'USAGE, CREATE') then
      raise exception 'Fixture schema ACL unexpectedly permitted access for %', app_role;
    end if;
    if has_table_privilege(app_role::name, 'sweep_race.leases',
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN') then
      raise exception 'Fixture lease table ACL unexpectedly permitted access for %', app_role;
    end if;
    if has_any_column_privilege(app_role::name, 'sweep_race.leases', 'SELECT, INSERT, UPDATE, REFERENCES') then
      raise exception 'Fixture lease column ACL unexpectedly permitted access for %', app_role;
    end if;
  end loop;
end;
$$;

-- The probe grants and the marker row roll back together.
begin;
insert into sweep_race.leases values (
  md5('tenant')::uuid, md5('fixture-run')::uuid, md5('fixture-job')::uuid, md5('fixture-token')::uuid
);

-- Service role has BYPASSRLS, so only the user roles exercise RLS.
-- Grant SELECT after the mutations. Neither UPDATE nor DELETE reads any column.
grant usage on schema sweep_race to anon, authenticated;
grant insert, update, delete on sweep_race.leases to anon, authenticated;
do $$
declare
  app_role text;
begin
  foreach app_role in array array['anon', 'authenticated'] loop
    execute format('set local role %I', app_role);
    if not row_security_active('sweep_race.leases') then
      raise exception 'Fixture lease RLS is inactive for %', app_role;
    end if;
    if not has_table_privilege('sweep_race.leases', 'INSERT') then
      raise exception 'Fixture lease RLS probe is missing INSERT for %', app_role;
    end if;
    begin
      insert into sweep_race.leases values (
        md5('away')::uuid, md5('fixture-run')::uuid, md5('fixture-job')::uuid, md5('fixture-token')::uuid
      );
      raise exception 'Fixture lease RLS allowed an insert for %', app_role;
    exception when insufficient_privilege then null;
    end;
    update sweep_race.leases set token = md5('replacement')::uuid;
    if found then raise exception 'Fixture lease RLS allowed an update for %', app_role; end if;
    delete from sweep_race.leases;
    if found then raise exception 'Fixture lease RLS allowed a delete for %', app_role; end if;
    reset role;
  end loop;
end;
$$;

grant select on sweep_race.leases to anon, authenticated;
do $$
declare
  app_role text;
  visible_rows bigint;
begin
  foreach app_role in array array['anon', 'authenticated'] loop
    execute format('set local role %I', app_role);
    select count(*) into visible_rows from sweep_race.leases;
    if visible_rows <> 0 then
      raise exception 'Fixture lease RLS allowed a read for %', app_role;
    end if;
    reset role;
  end loop;
end;
$$;
rollback;

create function sweep_race.ok(condition boolean)
returns void language plpgsql as $$
begin
  if condition is distinct from true then raise exception 'Sweep race assertion failed'; end if;
end;
$$;

create function sweep_race.actor(p_actor text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', md5(p_actor)::uuid, 'role', 'authenticated', 'is_anonymous', false,
    'session_id', md5(p_actor || '-session')::uuid
  )::text, true);
end;
$$;

create function sweep_race.change_enrollment(tenant text, operator text, operation text, prior_version bigint)
returns void language plpgsql as $$
declare
  grant_row public.memberships;
  changed boolean;
begin
  select m.* into strict grant_row from public.memberships as m
  where m.company_id = md5(tenant)::uuid and m.user_id = md5(operator)::uuid;
  perform sweep_race.actor(operator);
  set local role authenticated;
  select s.enabled = (operation <> 'pause') and s.version = prior_version + 1 into strict changed
  from public.change_sweep_schedule(grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at,
    'compliance', 'compliance_deadlines', operation, prior_version,
    case when operation <> 'pause' then 60 end, true) as s;
  reset role;
  perform sweep_race.ok(changed);
end;
$$;

create function sweep_race.save(tenant text, operator text, label text, due_on text default '2027-01-15')
returns void language plpgsql as $$
declare
  company uuid := md5(tenant)::uuid;
  entry public.obligations;
begin
  select o.* into entry from public.obligations as o where o.company_id = company and o.title = label;
  perform sweep_race.actor(operator);
  set local role authenticated;
  perform public.save_obligation(company, label, 'deadline', due_on, md5(operator)::uuid,
    'Fictional rule', 'Fictional source', '2026-01-01', null, entry.id, entry.revision);
  reset role;
end;
$$;

create function sweep_race.expect_tick(expected integer)
returns void language plpgsql as $$
begin
  perform sweep_race.ok(opencharter_private.dispatch_due_sweeps() = expected);
end;
$$;

create function sweep_race.run_at(tenant text, ordinal bigint)
returns uuid language sql stable as $$
  select r.id from opencharter_private.agent_runs as r
  where r.company_id = md5(tenant)::uuid
  order by r.created_at, r.id offset (ordinal - 1) limit 1;
$$;

create function sweep_race.targets_for(tenant text, labels text[])
returns opencharter_private.sweep_target[] language plpgsql as $$
declare
  refs opencharter_private.sweep_target[];
begin
  select array(select row('obligation', o.id)::opencharter_private.sweep_target
    from public.obligations as o where o.company_id = md5(tenant)::uuid and o.title = any(labels)
    order by o.id) into refs;
  perform sweep_race.ok(cardinality(refs) = cardinality(labels));
  return refs;
end;
$$;

create function sweep_race.expect_pending(tenant text, expected_version bigint, labels text[])
returns void language sql as $$
  select sweep_race.ok((select e.schedule_version = expected_version and not e.full_scope
    and e.retry_at is null and e.targets = sweep_race.targets_for(tenant, labels)
    from opencharter_private.sweep_event_state as e
    join opencharter_private.sweep_schedules as s on s.company_id = e.company_id and s.id = e.schedule_id
    where e.company_id = md5(tenant)::uuid and s.workspace_scope = 'compliance'));
$$;

create function sweep_race.expect_jobs(tenant text, expected bigint)
returns void language sql as $$
  select sweep_race.ok(
    (select count(*) = expected from opencharter_private.agent_runs where company_id = md5(tenant)::uuid)
    and (select count(*) = expected and count(distinct j.run_id) = expected
      and coalesce(bool_and(j.kind = 'compliance_sweep' and r.workspace_scope = 'compliance'
        and r.task = 'compliance_deadlines' and r.run_kind = j.kind and r.sweep_schedule_version > 0
        and r.sweep_schedule_id = s.id and r.actor_id = s.actor_id
        and r.membership_id = s.membership_id and r.membership_updated_at = s.membership_updated_at), expected = 0)
      from opencharter_private.agent_jobs as j
      join opencharter_private.agent_runs as r on r.company_id = j.company_id and r.id = j.run_id
      join opencharter_private.sweep_schedules as s on s.company_id = r.company_id
      where j.company_id = md5(tenant)::uuid)
  );
$$;

-- Invoke the worker RPC as the actual worker role. Store the receipt inside the
-- disposable database, with no worker or user access to the fixture table.
create function sweep_race.claim(tenant text, ordinal bigint default null, attempt integer default null)
returns void language plpgsql as $$
declare
  company uuid := md5(tenant)::uuid;
  expected_run uuid := sweep_race.run_at(tenant, ordinal);
  receipt jsonb;
begin
  set local role service_role;
  receipt := public.claim_agent_job(company);
  reset role;
  if ordinal is null then
    perform sweep_race.ok(receipt is null);
    return;
  end if;
  perform sweep_race.ok(expected_run is not null and receipt @> jsonb_build_object(
    'company_id', company, 'run_id', expected_run, 'kind', 'compliance_sweep', 'attempt', attempt));
  insert into sweep_race.leases
  values (company, expected_run, (receipt->>'job_id')::uuid, (receipt->>'lease_token')::uuid)
  on conflict (company_id) do update set run_id = excluded.run_id, job_id = excluded.job_id, token = excluded.token;
end;
$$;

create function sweep_race.finish(tenant text, outcome text, expected_status text)
returns void language plpgsql as $$
declare
  lease sweep_race.leases;
  receipt jsonb;
begin
  select l.* into strict lease from sweep_race.leases as l where l.company_id = md5(tenant)::uuid;
  set local role service_role;
  receipt := public.finish_agent_job(lease.company_id, lease.run_id, lease.job_id, lease.token, outcome);
  reset role;
  perform sweep_race.ok(receipt->>'status' = expected_status);
end;
$$;

-- Poll from the writer so it can commit as soon as it sees the block, even with
-- the production tick's short lock timeout. The loop also has an independent bound.
create function sweep_race.wait_for_contender(contender text)
returns void language plpgsql as $$
declare
  deadline timestamptz := clock_timestamp() + interval '5 seconds';
begin
  while clock_timestamp() < deadline loop
    perform pg_stat_clear_snapshot();
    if exists (select 1 from pg_stat_activity as a where a.application_name = contender
      and pg_backend_pid() = any(pg_blocking_pids(a.pid))) then return; end if;
    perform pg_sleep(0.005);
  end loop;
  raise exception 'Contender did not wait on the sweep writer';
end;
$$;

select sweep_race.change_enrollment('tenant', 'admin', 'enroll', 0);
select sweep_race.change_enrollment('away', 'second-admin', 'enroll', 0);
