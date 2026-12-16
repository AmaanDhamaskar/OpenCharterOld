create table opencharter_private.agent_jobs (
  company_id uuid not null,
  id uuid not null default gen_random_uuid(),
  run_id uuid not null,
  kind text collate "C" not null check (
    kind in ('interactive', 'action_resume', 'record_integrity_sweep', 'compliance_sweep')
  ),
  decision_id uuid,
  status text collate "C" not null default 'queued',
  attempt integer not null default 0 check (attempt between 0 and 4),
  created_at timestamptz not null default clock_timestamp() check (isfinite(created_at)),
  available_at timestamptz default clock_timestamp() check (isfinite(available_at)),
  lease_expires_at timestamptz check (isfinite(lease_expires_at)),
  lease_digest bytea check (octet_length(lease_digest) = 32),
  finished_at timestamptz check (isfinite(finished_at)),
  terminal_code text check (terminal_code in ('authority_revoked', 'attempts_exhausted', 'worker_failed')),
  primary key (company_id, id),
  constraint agent_jobs_dedupe unique nulls not distinct (company_id, run_id, kind, decision_id),
  foreign key (company_id, run_id) references opencharter_private.agent_runs (company_id, id),
  foreign key (company_id, decision_id) references opencharter_private.agent_action_decisions (company_id, id),
  check ((kind = 'action_resume') = (decision_id is not null)),
  check (
    (status = 'queued' and available_at is not null and attempt < 4
      and lease_expires_at is null and lease_digest is null and finished_at is null and terminal_code is null)
    or (status = 'leased' and available_at is null and attempt > 0
      and lease_expires_at is not null and lease_digest is not null and finished_at is null and terminal_code is null)
    or (status in ('succeeded', 'failed', 'cancelled') and available_at is null
      and lease_expires_at is null and lease_digest is null and finished_at is not null
      and case status
        when 'succeeded' then attempt > 0 and terminal_code is null
        when 'failed' then attempt > 0 and coalesce(terminal_code in ('attempts_exhausted', 'worker_failed'), false)
        else terminal_code is not distinct from 'authority_revoked'
      end)
  )
);

create index agent_jobs_ready_idx on opencharter_private.agent_jobs
  (company_id, (coalesce(available_at, lease_expires_at)), id)
  where status in ('queued', 'leased');

alter table opencharter_private.agent_jobs enable row level security;
revoke all on opencharter_private.agent_jobs from public, anon, authenticated, service_role;

create policy agent_jobs_read on opencharter_private.agent_jobs for select using (false);
create policy agent_jobs_create on opencharter_private.agent_jobs for insert with check (false);
create policy agent_jobs_change on opencharter_private.agent_jobs for update using (false) with check (false);
create policy agent_jobs_remove on opencharter_private.agent_jobs for delete using (false);

create trigger agent_jobs_keep_history before delete on opencharter_private.agent_jobs
  for each row execute function opencharter_private.reject_history_mutation();
create trigger agent_jobs_keep_history_on_truncate before truncate on opencharter_private.agent_jobs
  for each statement execute function opencharter_private.reject_history_mutation();

-- Order locks with run history and closure: company, memberships, accounts, run, then job.
-- Later producers can add their kind-specific checks to this shared boundary.
create function opencharter_private.lock_agent_job_authority(
  p_company_id uuid, p_run_id uuid, p_kind text, p_decision_id uuid
)
returns boolean
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  target opencharter_private.agent_runs;
  reviewed opencharter_private.agent_action_reviews;
  parties integer;
  matched integer;
  run_status text;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Agent jobs require read committed isolation' using errcode = '25000';
  end if;

  select r.* into target from opencharter_private.agent_runs as r
  where r.company_id = p_company_id and r.id = p_run_id and r.task is not null and (
    (p_kind = r.run_kind and p_decision_id is null)
    or (p_kind = 'action_resume' and r.run_kind = 'interactive' and r.task = 'compliance_close')
  );
  if not found then return false; end if;

  if p_kind = 'action_resume' then
    select review.* into reviewed
    from opencharter_private.agent_action_decisions as d
    join opencharter_private.agent_actions as a on a.company_id = d.company_id and a.id = d.action_id
    join opencharter_private.agent_action_reviews as review
      on review.company_id = d.company_id and review.action_id = d.action_id and review.id = d.review_id
    where d.company_id = p_company_id and d.id = p_decision_id and a.run_id = target.id
      and a.actor_id = target.actor_id and a.membership_id = target.membership_id
      and a.membership_updated_at = target.membership_updated_at and review.actor_id = d.decided_by;
    if not found then return false; end if;
  end if;

  perform 1 from public.companies as c where c.id = p_company_id for key share of c;
  parties := case when reviewed.actor_id is null or reviewed.actor_id = target.actor_id then 1 else 2 end;
  perform 1 from public.memberships as m
  where m.company_id = p_company_id and m.user_id in (target.actor_id, reviewed.actor_id)
    and (m.user_id <> target.actor_id or (
      m.id = target.membership_id and m.updated_at = target.membership_updated_at
      and target.workspace_scope = any (opencharter_private.allowed_workspace_scopes(m.role))
      and (m.role = 'admin' or target.workspace_scope = any (m.workspace_scopes))
      and case target.task
        when 'vault_read' then true
        when 'equity_cap_table' then m.role in ('admin', 'member', 'counsel', 'finance')
        when 'equity_simulation' then m.role in ('admin', 'member')
        when 'compliance_obligations' then m.role in ('admin', 'member', 'finance')
        when 'compliance_close' then m.role in ('admin', 'member', 'finance')
        else m.role = 'admin'
      end
    ))
    and (reviewed.actor_id is null or m.user_id <> reviewed.actor_id or (
      m.id = reviewed.membership_id and m.updated_at = reviewed.membership_updated_at and m.role = 'admin'
    ))
  order by m.user_id for share of m;
  get diagnostics matched = row_count;
  if matched <> parties then return false; end if;

  perform 1 from auth.users as u
  where u.id in (target.actor_id, reviewed.actor_id)
    and u.email_confirmed_at is not null and u.is_anonymous is false and u.deleted_at is null
  order by u.id for share of u;
  get diagnostics matched = row_count;
  if matched <> parties then return false; end if;

  select r.status into strict run_status from opencharter_private.agent_runs as r
  where r.company_id = p_company_id and r.id = target.id for no key update of r;

  return (run_status in ('queued', 'running') or (p_kind = 'action_resume' and run_status = 'succeeded'))
    and not exists (
      select 1 from auth.users as u where u.id in (target.actor_id, reviewed.actor_id)
        and u.banned_until > clock_timestamp()
    );
end;
$$;

create function opencharter_private.enqueue_agent_job(
  p_company_id uuid, p_run_id uuid, p_kind text, p_decision_id uuid default null
)
returns uuid
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  job_id uuid;
begin
  if not opencharter_private.lock_agent_job_authority(p_company_id, p_run_id, p_kind, p_decision_id) then
    raise exception 'Agent job authority unavailable' using errcode = '42501';
  end if;

  insert into opencharter_private.agent_jobs (company_id, run_id, kind, decision_id)
  values (p_company_id, p_run_id, p_kind, p_decision_id)
  on conflict on constraint agent_jobs_dedupe do nothing
  returning id into job_id;
  if not found then
    select j.id into strict job_id from opencharter_private.agent_jobs as j
    where j.company_id = p_company_id and j.run_id = p_run_id and j.kind = p_kind
      and j.decision_id is not distinct from p_decision_id;
  end if;
  return job_id;
end;
$$;

create function public.enqueue_interactive_agent_job(p_company_id uuid, p_run_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  target opencharter_private.agent_runs;
  job_id uuid;
begin
  select r.* into target from opencharter_private.agent_runs as r
  where r.company_id = p_company_id and r.id = p_run_id and r.run_kind = 'interactive'
    and to_jsonb(r.actor_id) = (auth.jwt() -> 'sub');
  perform opencharter_private.require_interactive_agent_grant(
    p_company_id, target.actor_id, target.membership_id, target.membership_updated_at,
    target.workspace_scope, target.task, p_lock_company => true
  );
  job_id := opencharter_private.enqueue_agent_job(p_company_id, p_run_id, 'interactive');
  perform opencharter_private.require_interactive_agent_grant(
    p_company_id, target.actor_id, target.membership_id, target.membership_updated_at,
    target.workspace_scope, target.task
  );
  return job_id;
end;
$$;

create function opencharter_private.require_agent_job_worker()
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if current_setting('role', true) is distinct from 'service_role' then
    raise exception 'Agent jobs require worker access' using errcode = '42501';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Agent jobs require read committed isolation' using errcode = '25000';
  end if;
end;
$$;

create function public.claim_agent_job(p_company_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  job opencharter_private.agent_jobs;
  authorized boolean;
  checked_at timestamptz := clock_timestamp();
  lease_token uuid;
begin
  perform opencharter_private.require_agent_job_worker();
  if p_company_id is null then
    raise exception 'Agent job company required' using errcode = '22023';
  end if;

  -- One candidate per poll. Recheck the row after locking authority in the shared order.
  select j.* into job from opencharter_private.agent_jobs as j
  where j.company_id = p_company_id and j.status in ('queued', 'leased')
    and coalesce(j.available_at, j.lease_expires_at) <= checked_at
  order by coalesce(j.available_at, j.lease_expires_at), j.id limit 1;
  if not found then return null; end if;

  authorized := opencharter_private.lock_agent_job_authority(p_company_id, job.run_id, job.kind, job.decision_id);
  select j.* into job from opencharter_private.agent_jobs as j
  where j.company_id = p_company_id and j.id = job.id for update of j;
  checked_at := clock_timestamp();
  if job.status not in ('queued', 'leased') or coalesce(job.available_at, job.lease_expires_at) > checked_at then
    return null;
  end if;

  if not authorized or job.attempt = 4 then
    update opencharter_private.agent_jobs as j
    set status = case when authorized then 'failed' else 'cancelled' end,
      terminal_code = case when authorized then 'attempts_exhausted' else 'authority_revoked' end,
      available_at = null, lease_expires_at = null, lease_digest = null, finished_at = checked_at
    where j.company_id = p_company_id and j.id = job.id;
    return null;
  end if;

  lease_token := gen_random_uuid();
  update opencharter_private.agent_jobs as j
  set status = 'leased', attempt = j.attempt + 1, available_at = null,
    lease_expires_at = checked_at + interval '120 seconds', lease_digest = sha256(uuid_send(lease_token))
  where j.company_id = p_company_id and j.id = job.id
  returning j.* into strict job;

  return jsonb_build_object('company_id', job.company_id, 'job_id', job.id, 'run_id', job.run_id,
    'kind', job.kind, 'decision_id', job.decision_id, 'attempt', job.attempt,
    'lease_token', lease_token, 'lease_expires_at', job.lease_expires_at);
end;
$$;

-- Keep these locks until the protected operation commits. Revalidate after any
-- later lock wait at the operation's final authorization point.
create function opencharter_private.lock_agent_job_lease(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid
)
returns opencharter_private.agent_jobs
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  job opencharter_private.agent_jobs;
  token_digest bytea := sha256(uuid_send(p_lease_token));
begin
  perform opencharter_private.require_agent_job_worker();
  select j.* into job from opencharter_private.agent_jobs as j
  where j.company_id = p_company_id and j.run_id = p_run_id and j.id = p_job_id
    and j.status = 'leased' and j.lease_digest = token_digest and j.lease_expires_at > clock_timestamp();
  if not found then
    raise exception 'Agent job lease unavailable' using errcode = 'P0002';
  end if;

  if not opencharter_private.lock_agent_job_authority(p_company_id, p_run_id, job.kind, job.decision_id) then
    raise exception 'Agent job lease unavailable' using errcode = 'P0002';
  end if;
  select j.* into job from opencharter_private.agent_jobs as j
  where j.company_id = p_company_id and j.run_id = p_run_id and j.id = p_job_id
    and j.status = 'leased' and j.lease_digest = token_digest for update of j;
  if not found or job.lease_expires_at <= clock_timestamp() then
    raise exception 'Agent job lease unavailable' using errcode = 'P0002';
  end if;
  return job;
end;
$$;

create function public.finish_agent_job(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid, p_outcome text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  job opencharter_private.agent_jobs;
  checked_at timestamptz;
  retry_at timestamptz;
begin
  perform opencharter_private.require_agent_job_worker();
  if p_outcome is null or p_outcome not in ('complete', 'retry', 'fail') then
    raise exception 'Invalid agent job outcome' using errcode = '22023';
  end if;
  job := opencharter_private.lock_agent_job_lease(p_company_id, p_run_id, p_job_id, p_lease_token);
  checked_at := clock_timestamp();
  if job.lease_expires_at <= checked_at then
    raise exception 'Agent job lease unavailable' using errcode = 'P0002';
  end if;

  if p_outcome = 'retry' and job.attempt < 4 then
    retry_at := checked_at + interval '5 seconds' * (1 << (job.attempt - 1));
  end if;
  update opencharter_private.agent_jobs as j
  set status = case when retry_at is not null then 'queued'
      when p_outcome = 'complete' then 'succeeded' else 'failed' end,
    terminal_code = case when p_outcome = 'fail' then 'worker_failed'
      when p_outcome = 'retry' and retry_at is null then 'attempts_exhausted' end,
    available_at = retry_at, lease_expires_at = null, lease_digest = null,
    finished_at = case when retry_at is null then checked_at end
  where j.company_id = p_company_id and j.id = p_job_id returning j.* into strict job;

  return jsonb_build_object('job_id', job.id, 'status', job.status, 'attempt', job.attempt,
    'available_at', job.available_at, 'finished_at', job.finished_at, 'terminal_code', job.terminal_code);
end;
$$;

revoke all on function
  opencharter_private.lock_agent_job_authority(uuid, uuid, text, uuid),
  opencharter_private.enqueue_agent_job(uuid, uuid, text, uuid),
  opencharter_private.require_agent_job_worker(),
  opencharter_private.lock_agent_job_lease(uuid, uuid, uuid, uuid),
  public.enqueue_interactive_agent_job(uuid, uuid),
  public.claim_agent_job(uuid),
  public.finish_agent_job(uuid, uuid, uuid, uuid, text)
from public, anon, authenticated, service_role;

grant execute on function public.enqueue_interactive_agent_job(uuid, uuid) to authenticated;
grant execute on function public.claim_agent_job(uuid), public.finish_agent_job(uuid, uuid, uuid, uuid, text)
  to service_role;
