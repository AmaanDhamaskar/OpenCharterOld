-- Installed only inside the network-isolated job race database.
create schema job_race;
grant usage on schema job_race to authenticated, service_role;

insert into public.companies (id, name)
values (md5('away')::uuid, 'Fictional Second Queue Company');

insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
values (md5('away-member-grant')::uuid, md5('away')::uuid, md5('member')::uuid,
  'member', '{compliance}', '2026-01-01T00:00:00Z');

insert into opencharter_private.agent_runs
  (company_id, id, workspace_scope, run_kind, task, request_id, actor_id, membership_id, membership_updated_at)
select md5('tenant')::uuid, md5(name)::uuid, 'compliance', 'interactive', 'compliance_obligations',
  md5(name || '-request')::uuid, md5('member')::uuid, md5('member-grant')::uuid, '2026-01-01T00:00:00Z'
from unnest(array['job-race', 'revocation-race']) as runs(name);

create table job_race.enqueues (
  company_id uuid not null, label text not null, job_id uuid not null, primary key (company_id, label)
);
create table job_race.leases (
  company_id uuid not null, label text not null, job_id uuid not null,
  token uuid not null, expires_at timestamptz not null, primary key (company_id, label)
);
create table job_race.completions (company_id uuid primary key, finished_at timestamptz not null);

alter table job_race.enqueues enable row level security;
alter table job_race.leases enable row level security;
alter table job_race.completions enable row level security;

create policy fixture_enqueues_deny on job_race.enqueues for all using (false) with check (false);
create policy fixture_enqueues_insert on job_race.enqueues for insert to authenticated
  with check (company_id = md5('tenant')::uuid and auth.uid() = md5('member')::uuid);
create policy fixture_leases_deny on job_race.leases for all using (false) with check (false);
create policy fixture_completions_deny on job_race.completions for all using (false) with check (false);

grant insert on job_race.enqueues to authenticated;
grant select on job_race.enqueues to service_role;
grant select, insert on job_race.leases to service_role;
grant insert on job_race.completions to service_role;

create function job_race.assert_true(ok boolean)
returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Job race assertion failed'; end if;
end;
$$;

-- Verify fixture ACLs for every supported session role and table operation.
select job_race.assert_true(bool_and(
  has_table_privilege(role_name, 'job_race.' || table_name, operation) = (
    (role_name = 'authenticated' and table_name = 'enqueues' and operation = 'INSERT')
    or (role_name = 'service_role' and (
      (table_name in ('enqueues', 'leases') and operation = 'SELECT')
      or (table_name in ('leases', 'completions') and operation = 'INSERT')
    ))
  )
))
from unnest(array['anon', 'authenticated', 'service_role']) as roles(role_name)
cross join unnest(array['enqueues', 'leases', 'completions']) as tables(table_name)
cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) as operations(operation);

create function job_race.expect_foreign_enqueue_denial()
returns void language plpgsql as $$
begin
  perform public.enqueue_interactive_agent_job(md5('away')::uuid, md5('job-race')::uuid);
  raise exception 'Foreign enqueue unexpectedly succeeded';
exception when insufficient_privilege then
  return;
end;
$$;

-- Keep lease tokens in the disposable database. Exercise the RPC as the actual worker role.
create function job_race.expect_foreign_fixture_denial()
returns void language plpgsql as $$
begin
  insert into job_race.enqueues (company_id, label, job_id)
  values (md5('away')::uuid, 'invalid', md5('job-race')::uuid);
  raise exception 'Foreign fixture insert unexpectedly succeeded';
exception when insufficient_privilege then
  return;
end;
$$;

create function job_race.claim(lease_label text, enqueue_label text, target_run uuid, expected_attempt integer)
returns void language plpgsql as $$
declare
  expected_job uuid;
  receipt jsonb;
begin
  select job_id into strict expected_job from job_race.enqueues
  where company_id = md5('tenant')::uuid and label = enqueue_label;
  receipt := public.claim_agent_job(md5('tenant')::uuid);
  perform job_race.assert_true(receipt @> jsonb_build_object(
    'company_id', md5('tenant')::uuid, 'run_id', target_run,
    'job_id', expected_job, 'kind', 'interactive', 'attempt', expected_attempt));
  insert into job_race.leases (company_id, label, job_id, token, expires_at)
  values (md5('tenant')::uuid, lease_label, expected_job,
    (receipt ->> 'lease_token')::uuid, (receipt ->> 'lease_expires_at')::timestamptz);
end;
$$;

create function job_race.finish(lease_label text, target_company uuid, target_run uuid, outcome text)
returns jsonb language sql as $$
  select public.finish_agent_job(target_company, target_run, job_id, token, outcome)
  from job_race.leases where company_id = md5('tenant')::uuid and label = lease_label;
$$;

create function job_race.expect_finish_denial(
  lease_label text, target_company uuid, target_run uuid, outcome text default 'complete'
)
returns void language plpgsql as $$
begin
  perform job_race.finish(lease_label, target_company, target_run, outcome);
  raise exception 'Fenced settlement unexpectedly succeeded';
exception when no_data_found then
  if sqlerrm <> 'Agent job lease unavailable' then raise; end if;
end;
$$;

create function job_race.expire(lease_label text, target_run uuid)
returns void language sql as $$
  with expired as (
    update opencharter_private.agent_jobs as j set lease_expires_at = clock_timestamp() - interval '1 second'
    from job_race.leases as l
    where l.label = lease_label and l.company_id = j.company_id
      and j.company_id = md5('tenant')::uuid and j.run_id = target_run
      and j.id = l.job_id and j.status = 'leased' and j.lease_expires_at > clock_timestamp()
      and j.lease_digest = sha256(uuid_send(l.token))
    returning 1
  )
  select job_race.assert_true(count(*) = 1) from expired;
$$;

create function job_race.verify_lease(lease_label text, target_run uuid, expected_attempt integer)
returns void language sql as $$
  select job_race.assert_true(count(*) = 1)
  from opencharter_private.agent_jobs as j
  join job_race.leases as l on l.company_id = j.company_id and l.job_id = j.id
  where l.label = lease_label and j.company_id = md5('tenant')::uuid and j.run_id = target_run
    and j.status = 'leased' and j.attempt = expected_attempt
    and j.lease_expires_at = l.expires_at and j.lease_expires_at > clock_timestamp()
    and j.lease_digest = sha256(uuid_send(l.token));
$$;
