-- Synthetic fixtures for the isolated, migrated PostgreSQL race harness.
create schema finding_race;
revoke all on schema finding_race from public, anon, authenticated, service_role;

create table finding_race.leases (
  company_id uuid not null,
  worker text not null,
  run_id uuid not null,
  job_id uuid not null,
  token uuid not null,
  primary key (company_id, worker)
);
alter table finding_race.leases enable row level security;
create policy leases_private on finding_race.leases for all using (false) with check (false);
revoke all on finding_race.leases from public, anon, authenticated, service_role;

create function finding_race.ok(condition boolean)
returns void language plpgsql as $$
begin
  if condition is distinct from true then raise exception 'Finding race assertion failed'; end if;
end;
$$;

create function finding_race.expect_denial(statement text, expected_code text, expected_message text)
returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Finding race unexpectedly succeeded';
exception when others then
  if sqlstate <> expected_code or sqlerrm <> expected_message then raise; end if;
end;
$$;

create function finding_race.actor(actor text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', md5(actor)::uuid, 'role', 'authenticated', 'is_anonymous', false,
    'session_id', md5(actor || '-session')::uuid
  )::text, true);
end;
$$;

create function finding_race.source_id(label text)
returns uuid language sql stable as $$
  select o.id from public.obligations as o
  where o.company_id = md5('tenant')::uuid and o.title = label;
$$;

create function finding_race.save_source(label text, due_on date, expected_revision integer default null)
returns void language plpgsql as $$
declare
  source_id uuid := finding_race.source_id(label);
  result jsonb;
begin
  perform finding_race.actor('admin');
  set local role authenticated;
  result := public.save_obligation(md5('tenant')::uuid, label, 'deadline', due_on::text,
    md5('admin')::uuid, 'Fictional rule', 'Fictional source', '2027-01-01', null, source_id, expected_revision);
  reset role;
  perform finding_race.ok((result->>'revision')::integer = coalesce(expected_revision, 0) + 1);
end;
$$;

create function finding_race.close_source(label text)
returns void language plpgsql as $$
declare
  source_id uuid := finding_race.source_id(label);
  result jsonb;
begin
  perform finding_race.actor('admin');
  set local role authenticated;
  result := public.close_obligation(md5('tenant')::uuid, source_id, 1,
    md5('closure-evidence')::uuid, md5('closure-version')::uuid);
  reset role;
  perform finding_race.ok(result->>'status' = 'completed');
end;
$$;

create function finding_race.claim(worker text, schedule_id uuid)
returns void language plpgsql as $$
declare
  job record;
  receipt jsonb;
begin
  select * into strict job from opencharter_private.create_sweep_run_and_job(md5('tenant')::uuid, schedule_id, 1);
  set local role service_role;
  receipt := public.claim_agent_job(md5('tenant')::uuid);
  reset role;
  perform finding_race.ok(receipt @> jsonb_build_object('company_id', md5('tenant')::uuid,
    'run_id', job.run_id, 'job_id', job.job_id, 'kind', 'compliance_sweep', 'attempt', 1));
  insert into finding_race.leases values (
    md5('tenant')::uuid, worker, job.run_id, job.job_id, (receipt->>'lease_token')::uuid
  );
end;
$$;

create function finding_race.wait_for_expiry(worker text)
returns void language plpgsql as $$
declare
  expiry timestamptz;
begin
  select j.lease_expires_at into strict expiry
  from opencharter_private.agent_jobs as j join finding_race.leases as l
    on j.company_id = l.company_id and j.id = l.job_id
  where l.company_id = md5('tenant')::uuid and l.worker = wait_for_expiry.worker;
  perform finding_race.ok(expiry > clock_timestamp());
  perform pg_sleep_until(expiry);
end;
$$;

create function finding_race.fact(label text, revision integer, due_on date)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'workspace', 'compliance', 'source_id', finding_race.source_id(label), 'kind', 'manual_deadline',
    'fact_key', concat_ws(':', 'compliance', 'manual_deadline', md5('tenant')::uuid, finding_race.source_id(label)),
    'fact_version', revision::text || ':' || to_char(due_on, 'YYYY-MM-DD'), 'deadline_state', 'approaching'
  );
$$;

create function finding_race.worker_call(
  label text, filing text, revision integer, due_on date, worker text default 'first', read_receipt boolean default false
)
returns jsonb language plpgsql as $$
declare
  lease finding_race.leases;
  fact jsonb := finding_race.fact(label, revision, due_on);
  filing_id uuid := md5(label || ':' || filing)::uuid;
  receipt jsonb;
begin
  select l.* into strict lease from finding_race.leases as l
  where l.company_id = md5('tenant')::uuid and l.worker = worker_call.worker;
  set local role service_role;
  if read_receipt then
    receipt := public.read_sweep_finding_receipt(lease.company_id, lease.run_id, lease.job_id, lease.token, fact, filing_id);
  else
    receipt := public.file_sweep_finding(lease.company_id, lease.run_id, lease.job_id, lease.token, fact, filing_id);
  end if;
  reset role;
  return receipt;
end;
$$;

create function finding_race.check_filing(
  label text, filing text, revision integer, due_on date, version integer,
  worker text default 'first', read_receipt boolean default false
)
returns void language plpgsql as $$
declare
  receipt jsonb := finding_race.worker_call(label, filing, revision, due_on, worker, read_receipt);
  fact jsonb := finding_race.fact(label, revision, due_on);
  lease finding_race.leases;
  finding_id uuid;
begin
  select l.* into strict lease from finding_race.leases as l
  where l.company_id = md5('tenant')::uuid and l.worker = check_filing.worker;
  select f.id into strict finding_id from opencharter_private.agent_findings as f
  where f.company_id = lease.company_id and f.workspace_scope = 'compliance' and f.fact_key = fact->>'fact_key';

  perform finding_race.ok(receipt = jsonb_build_object(
    'company_id', lease.company_id, 'run_id', lease.run_id, 'job_id', lease.job_id, 'attempt', 1,
    'filing_id', md5(label || ':' || filing)::uuid, 'finding_id', finding_id, 'version', version,
    'workspace', 'compliance', 'fact_key', fact->>'fact_key', 'fact_version', fact->'fact_version', 'severity', 'medium'
  ));
end;
$$;

create function finding_race.dismiss(label text, exact_version integer, reason text default 'reviewed')
returns jsonb language plpgsql as $$
declare
  finding_id uuid;
  receipt jsonb;
begin
  select f.id into strict finding_id from opencharter_private.agent_findings as f
  where f.company_id = md5('tenant')::uuid and f.workspace_scope = 'compliance' and f.source_id = finding_race.source_id(label);
  perform finding_race.actor('member');
  set local role authenticated;
  receipt := public.dismiss_workspace_finding(md5('tenant')::uuid, md5('member')::uuid, md5('member-grant')::uuid,
    '2026-01-01T00:00:00Z', 'compliance', finding_id, exact_version, reason);
  reset role;
  return receipt;
end;
$$;

create function finding_race.check_dismissal(label text, reason text default 'reviewed')
returns void language plpgsql set timezone = 'UTC' as $$
declare
  receipt jsonb := finding_race.dismiss(label, 1, reason);
  expected_receipt jsonb;
begin
  select jsonb_build_object('company_id', f.company_id, 'workspace_scope', f.workspace_scope,
    'finding_id', f.id, 'version', 1, 'dismissed_by', a.created_by,
    'dismissed_at', a.created_at, 'reason', a.details->>'reason')
  into strict expected_receipt
  from opencharter_private.agent_findings as f
  join public.audit_log as a on a.company_id = f.company_id and a.resource_id = f.id
  where f.company_id = md5('tenant')::uuid and f.source_id = finding_race.source_id(label)
    and f.workspace_scope = 'compliance' and f.version = 1
    and f.dismissed_by = md5('member')::uuid and a.created_by = f.dismissed_by and a.created_at = f.dismissed_at
    and a.action = 'agent.finding.dismissed' and a.resource_type = 'agent_finding'
    and a.details = jsonb_build_object('workspace', 'compliance', 'version', 1, 'reason', reason);
  perform finding_race.ok(receipt = expected_receipt);
end;
$$;

create function finding_race.check_head(
  label text, expected_version integer, filings integer, dismissals integer, reason text default 'reviewed'
)
returns void language plpgsql as $$
declare
  head opencharter_private.agent_findings;
  source public.obligations;
begin
  select o.* into strict source from public.obligations as o
  where o.company_id = md5('tenant')::uuid and o.id = finding_race.source_id(label);
  select f.* into strict head from opencharter_private.agent_findings as f
  where f.company_id = source.company_id and f.workspace_scope = 'compliance' and f.source_id = source.id;

  perform finding_race.ok(
    head.version = expected_version
    and head.source_fact_version = to_jsonb(case expected_version when 1 then '1:2027-04-03' else '2:2027-04-10' end)
    and case when expected_version = 1 and dismissals = 1
      then head.dismissed_by = md5('member')::uuid and head.dismissed_at is not null
      else head.dismissed_by is null and head.dismissed_at is null end
    and (select count(*) = expected_version and bool_and(case v.version when 1
      then v.fact_version = '"1:2027-04-03"'::jsonb and v.deadline = date '2027-04-03'
      else v.version = 2 and v.fact_version = '"2:2027-04-10"'::jsonb and v.deadline = date '2027-04-10' end)
      from opencharter_private.agent_finding_versions as v
      where v.company_id = head.company_id and v.finding_id = head.id)
    and (select count(*) = filings from opencharter_private.agent_finding_filings as x
      where x.company_id = head.company_id and x.finding_id = head.id)
    and (select count(*) = filings and count(distinct a.details->>'filing_id') = filings
        and count(*) filter (where a.details->>'material_change' = 'true') = expected_version
      from public.audit_log as a
      join opencharter_private.agent_finding_filings as x on x.company_id = a.company_id
        and x.finding_id = a.resource_id and x.id::text = a.details->>'filing_id'
      where a.company_id = head.company_id and a.resource_id = head.id
        and a.resource_type = 'agent_finding' and a.action = 'agent.finding.filed'
        and a.created_by = md5('admin')::uuid
        and a.details->>'version' = x.version::text and a.details->>'run_id' = x.run_id::text)
    and (select count(*) = dismissals and coalesce(bool_and(
        a.created_by = md5('member')::uuid
        and a.details = jsonb_build_object('workspace', 'compliance', 'version', 1, 'reason', reason)), true)
      from public.audit_log as a
      where a.company_id = head.company_id and a.resource_id = head.id
        and a.resource_type = 'agent_finding' and a.action = 'agent.finding.dismissed')
    and (source.revision, source.due_on) = (
      case when source.status = 'completed' then 2 else expected_version end,
      case expected_version when 1 then date '2027-04-03' else date '2027-04-10' end
    )
  );
end;
$$;

create function finding_race.check_page(label text, expected_version integer)
returns void language plpgsql as $$
declare
  listed_source_id uuid := finding_race.source_id(label);
  result integer[];
begin
  perform finding_race.actor('admin');
  set local role authenticated;
  select array(select f.version from public.list_workspace_findings(md5('tenant')::uuid, md5('admin')::uuid,
    md5('admin-grant')::uuid, '2026-01-01T00:00:00Z', 'compliance', 50) as f
    where f.source_id = listed_source_id)
  into result;
  reset role;
  perform finding_race.ok(result = case when expected_version is null then '{}'::integer[] else array[expected_version] end);
end;
$$;

do $$
declare
  schedule_id uuid;
  label text;
begin
  perform finding_race.actor('admin');
  set local role authenticated;
  select s.schedule_id into strict schedule_id from public.change_sweep_schedule(
    md5('tenant')::uuid, md5('admin')::uuid, md5('admin-grant')::uuid, '2026-01-01T00:00:00Z',
    'compliance', 'compliance_deadlines', 'enroll', 0, 60, true) as s;
  reset role;

  perform finding_race.claim('first', schedule_id);
  perform finding_race.claim('second', schedule_id);

  -- The Vault version requires a company key row. This envelope is synthetic fixture data.
  insert into public.company_keys (company_id, wrapped_key)
  values (md5('tenant')::uuid, jsonb_build_object(
    'formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)
  ));
  set local role service_role;
  perform public.create_vault_document(md5('tenant')::uuid, md5('admin')::uuid,
    md5('closure-evidence')::uuid, md5('closure-version')::uuid, 'Fictional closure evidence',
    'compliance', 'compliance', false, 'application/pdf', 0, repeat('0', 64),
    '{"formatVersion":1,"nonce":"AAAAAAAAAAAAAAAA","ciphertext":"","tag":"AAAAAAAAAAAAAAAAAAAAAA"}');
  reset role;

  foreach label in array array['duplicate', 'dismiss-first', 'rerun-first', 'dismiss-before-change',
    'change-before-dismiss', 'stale-backfill', 'withdraw-before-dismiss', 'withdraw-before-file',
    'dismissal-replay', 'dismissal-conflict', 'lease-expired', 'reviewer-revoked', 'enrollment-paused']
  loop
    perform finding_race.save_source(label, '2027-04-03');
    if label <> 'duplicate' then
      perform finding_race.check_filing(label, 'original', 1, '2027-04-03', 1);
    end if;
  end loop;
end;
$$;

-- The fixture keeps lease tokens inside the isolated database. Verify role
-- ACLs separately from a temporary policy probe using the already seeded rows.
begin;
do $$
declare
  role_name name;
begin
  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    perform finding_race.ok(not has_schema_privilege(role_name, 'finding_race', 'USAGE, CREATE')
      and not has_table_privilege(role_name, 'finding_race.leases',
        'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      and not has_any_column_privilege(role_name, 'finding_race.leases', 'SELECT, INSERT, UPDATE, REFERENCES'));
  end loop;
end;
$$;
-- Service role bypasses RLS, so only user roles receive the probe grants.
-- Check mutations before granting SELECT. Neither UPDATE nor DELETE reads a column.
grant usage on schema finding_race to anon, authenticated;
grant insert, update, delete on finding_race.leases to anon, authenticated;
do $$
declare
  role_name name;
begin
  foreach role_name in array array['anon', 'authenticated'] loop
    execute format('set local role %I', role_name);
    perform finding_race.ok(row_security_active('finding_race.leases'));
    perform finding_race.expect_denial(
      $probe$insert into finding_race.leases (company_id, worker, run_id, job_id, token)
      values (md5('tenant')::uuid, 'rls-probe', md5('probe-run')::uuid,
        md5('probe-job')::uuid, md5('probe-token')::uuid)$probe$,
      '42501', 'new row violates row-level security policy for table "leases"'
    );

    update finding_race.leases set token = md5('probe-replacement')::uuid;
    perform finding_race.ok(not found);
    delete from finding_race.leases;
    perform finding_race.ok(not found);
    reset role;
  end loop;
end;
$$;

grant select on finding_race.leases to anon, authenticated;
set local role anon;
select finding_race.ok(row_security_active('finding_race.leases') and not exists (select 1 from finding_race.leases));
set local role authenticated;
select finding_race.ok(row_security_active('finding_race.leases') and not exists (select 1 from finding_race.leases));
rollback;
