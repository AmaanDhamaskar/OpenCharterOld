-- A job keeps the company, source document and original uploader of the same immutable version.
alter table public.document_versions add constraint document_versions_extraction_source_key
  unique (company_id, document_id, id, created_by);

create table public.document_extraction_jobs (
  company_id uuid not null,
  document_id uuid not null,
  document_version_id uuid not null,
  created_by uuid not null,
  status text not null default 'queued',
  attempt integer not null default 0 check (attempt between 0 and 3),
  available_at timestamptz default clock_timestamp(),
  lease_expires_at timestamptz,
  finished_at timestamptz,
  last_error_code text check (last_error_code in (
    'conversion_failed', 'processing_failed', 'invalid_source', 'unsupported_format',
    'lease_expired', 'source_unavailable'
  )),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (company_id, document_version_id),
  constraint document_extraction_jobs_version_fkey
    foreign key (company_id, document_id, document_version_id, created_by)
    references public.document_versions (company_id, document_id, id, created_by),
  check (
    (status = 'queued' and attempt < 3 and available_at is not null
      and lease_expires_at is null and finished_at is null)
    or (status = 'running' and attempt > 0 and available_at is null
      and lease_expires_at is not null and finished_at is null)
    or (status = 'failed' and available_at is null
      and lease_expires_at is null and finished_at is not null and last_error_code is not null)
    or (status = 'succeeded' and attempt > 0 and available_at is null
      and lease_expires_at is null and finished_at is not null and last_error_code is null)
  )
);

create index document_extraction_jobs_ready_idx on public.document_extraction_jobs
  (company_id, (coalesce(available_at, lease_expires_at)), document_version_id)
  where status in ('queued', 'running');

alter table public.document_extraction_jobs enable row level security;
revoke all on public.document_extraction_jobs from public, anon, authenticated, service_role;
create policy document_extraction_jobs_read on public.document_extraction_jobs
  for select to authenticated using (false);
create policy document_extraction_jobs_create on public.document_extraction_jobs
  for insert to authenticated with check (false);
create policy document_extraction_jobs_change on public.document_extraction_jobs
  for update to authenticated using (false) with check (false);
create policy document_extraction_jobs_remove on public.document_extraction_jobs
  for delete to authenticated using (false);

-- The foreign key checks the exact version identity. Document privilege is immutable.
create function opencharter_private.enforce_extraction_job_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if (new.company_id, new.document_id, new.document_version_id, new.created_by)
      is distinct from (old.company_id, old.document_id, old.document_version_id, old.created_by) then
      raise exception 'Extraction job identity is immutable' using errcode = '23514';
    end if;
    return new;
  end if;

  perform 1 from public.documents as d
  where d.company_id = new.company_id and d.id = new.document_id and not d.privileged;
  if not found then
    raise exception 'Extraction source unavailable' using errcode = '23503';
  end if;
  return new;
end;
$$;

create trigger document_extraction_jobs_enforce_identity
  before insert or update of company_id, document_id, document_version_id, created_by on public.document_extraction_jobs
  for each row execute function opencharter_private.enforce_extraction_job_identity();

create function opencharter_private.enqueue_document_extraction()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.document_extraction_jobs (company_id, document_id, document_version_id, created_by, available_at)
  select new.company_id, new.document_id, new.id, new.created_by, new.created_at
  from public.documents as d where d.company_id = new.company_id and d.id = new.document_id and not d.privileged
  on conflict (company_id, document_version_id) do nothing;
  return null;
end;
$$;

create trigger document_versions_schedule_extraction after insert on public.document_versions
  for each row execute function opencharter_private.enqueue_document_extraction();

insert into public.document_extraction_jobs (company_id, document_id, document_version_id, created_by, available_at)
select v.company_id, v.document_id, v.id, v.created_by, v.created_at
from public.document_versions as v
join public.documents as d on d.company_id = v.company_id and d.id = v.document_id
where not d.privileged
on conflict (company_id, document_version_id) do nothing;

create function opencharter_private.lock_extraction_source_authority(p_job public.document_extraction_jobs)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  membership public.memberships;
begin
  membership := opencharter_private.lock_vault_actor(p_job.company_id, p_job.created_by);
  -- The job's foreign key binds the version to this document. T05 makes scope and privilege immutable.
  return exists (
    select 1 from public.documents as d
    where d.company_id = p_job.company_id and d.id = p_job.document_id and not d.privileged
      and opencharter_private.vault_scope_visible(membership.role, membership.workspace_scopes, d.workspace_scope, false)
  );
exception when insufficient_privilege then
  return false;
end;
$$;

create function public.claim_document_extraction_job(p_company_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  job public.document_extraction_jobs;
  checked_at timestamptz;
  terminal_code text;
begin
  if p_company_id is null then
    raise exception 'Company is required' using errcode = '22023';
  end if;

  -- Settle a bounded number of unusable jobs while looking for one eligible claim.
  for candidate in 1..16 loop
    checked_at := clock_timestamp();
    select j.* into job from public.document_extraction_jobs as j
    where j.company_id = p_company_id and j.status in ('queued', 'running')
      and coalesce(j.available_at, j.lease_expires_at) <= checked_at
    order by coalesce(j.available_at, j.lease_expires_at), j.document_version_id
    limit 1 for update skip locked;
    if not found then return null; end if;

    terminal_code := null;
    if job.attempt = 3 then
      terminal_code := 'lease_expired';
    elsif not opencharter_private.lock_extraction_source_authority(job) then
      terminal_code := 'source_unavailable';
    end if;
    checked_at := clock_timestamp();

    if terminal_code is not null then
      update public.document_extraction_jobs
      set status = 'failed', available_at = null, lease_expires_at = null, finished_at = checked_at,
        last_error_code = terminal_code, updated_at = checked_at
      where company_id = p_company_id and document_version_id = job.document_version_id;
    else
      update public.document_extraction_jobs
      set status = 'running', attempt = job.attempt + 1, available_at = null,
        lease_expires_at = checked_at + interval '120 seconds', updated_at = checked_at,
        last_error_code = case when job.status = 'running' then 'lease_expired' else job.last_error_code end
      where company_id = p_company_id and document_version_id = job.document_version_id
      returning * into job;

      return jsonb_build_object(
        'company_id', job.company_id, 'document_id', job.document_id, 'document_version_id', job.document_version_id,
        'actor_id', job.created_by, 'attempt', job.attempt, 'lease_expires_at', job.lease_expires_at
      );
    end if;
  end loop;

  return null;
end;
$$;

create function opencharter_private.lock_document_extraction_attempt(
  p_company_id uuid, p_document_id uuid, p_version_id uuid, p_attempt integer
)
returns public.document_extraction_jobs
language plpgsql
set search_path = ''
as $$
declare
  job public.document_extraction_jobs;
begin
  if p_company_id is null or p_document_id is null or p_version_id is null
    or p_attempt is null or p_attempt not between 1 and 3 then
    raise exception 'Company, document, version and valid attempt are required' using errcode = '22023';
  end if;

  select j.* into job from public.document_extraction_jobs as j
  where j.company_id = p_company_id and j.document_id = p_document_id and j.document_version_id = p_version_id
    and j.status = 'running' and j.attempt = p_attempt
  for update;
  if not found or job.lease_expires_at <= clock_timestamp() then
    raise exception 'Extraction attempt unavailable' using errcode = 'P0002';
  end if;
  -- Recheck expiration after any wait for the company or actor lock.
  if not opencharter_private.lock_extraction_source_authority(job) then
    raise exception 'Extraction attempt unavailable' using errcode = 'P0002';
  end if;
  if job.lease_expires_at <= clock_timestamp() then
    raise exception 'Extraction attempt unavailable' using errcode = 'P0002';
  end if;
  return job;
end;
$$;

create function public.fail_document_extraction_job(
  p_company_id uuid, p_document_id uuid, p_version_id uuid, p_attempt integer, p_error_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  job public.document_extraction_jobs;
  checked_at timestamptz;
  retry_at timestamptz;
begin
  if p_error_code is null or p_error_code not in (
    'conversion_failed', 'processing_failed', 'invalid_source', 'unsupported_format'
  ) then
    raise exception 'Invalid extraction error code' using errcode = '22023';
  end if;

  job := opencharter_private.lock_document_extraction_attempt(p_company_id, p_document_id, p_version_id, p_attempt);
  checked_at := clock_timestamp();
  if job.lease_expires_at <= checked_at then
    raise exception 'Extraction attempt unavailable' using errcode = 'P0002';
  end if;
  if job.attempt < 3 and p_error_code in ('conversion_failed', 'processing_failed') then
    retry_at := checked_at + interval '30 seconds' * job.attempt;
  end if;

  update public.document_extraction_jobs
  set status = case when retry_at is null then 'failed' else 'queued' end,
    available_at = retry_at, lease_expires_at = null,
    finished_at = case when retry_at is null then checked_at end,
    last_error_code = p_error_code, updated_at = checked_at
  where company_id = p_company_id and document_id = p_document_id and document_version_id = p_version_id
  returning * into job;

  return jsonb_build_object(
    'status', job.status, 'available_at', job.available_at, 'finished_at', job.finished_at,
    'last_error_code', job.last_error_code
  );
end;
$$;

revoke all on function
  opencharter_private.enforce_extraction_job_identity(),
  opencharter_private.enqueue_document_extraction(),
  opencharter_private.lock_extraction_source_authority(public.document_extraction_jobs),
  opencharter_private.lock_document_extraction_attempt(uuid, uuid, uuid, integer),
  public.claim_document_extraction_job(uuid),
  public.fail_document_extraction_job(uuid, uuid, uuid, integer, text)
from public, anon, authenticated, service_role;
grant execute on function public.claim_document_extraction_job(uuid),
  public.fail_document_extraction_job(uuid, uuid, uuid, integer, text) to service_role;
