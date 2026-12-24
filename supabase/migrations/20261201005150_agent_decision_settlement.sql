-- Keep T30 decision-job cancellation on the same run lock as settlement.
create or replace function public.claim_agent_job(p_company_id uuid)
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

  -- Prefer due work that can still run. This snapshot is only a polling hint.
  -- In particular, never take locks on a stale enrollment before claiming another.
  select j.* into job from opencharter_private.agent_jobs as j
  where j.company_id = p_company_id and j.status in ('queued', 'leased')
    and coalesce(j.available_at, j.lease_expires_at) <= checked_at
    and (j.kind not in ('record_integrity_sweep', 'compliance_sweep') or exists (
      select 1 from opencharter_private.agent_runs as r
      join opencharter_private.sweep_schedules as s
        on s.company_id = r.company_id and s.id = r.sweep_schedule_id and s.version = r.sweep_schedule_version
        and s.enabled and s.workspace_scope = r.workspace_scope and s.task = r.task
        and s.actor_id = r.actor_id and s.membership_id = r.membership_id
        and s.membership_updated_at = r.membership_updated_at
      join public.memberships as m
        on m.company_id = r.company_id and m.user_id = r.actor_id
        and m.id = r.membership_id and m.updated_at = r.membership_updated_at and m.role = 'admin'
      join auth.users as u on u.id = r.actor_id
      where r.company_id = j.company_id and r.id = j.run_id and r.run_kind = j.kind
        and r.status in ('queued', 'running')
        and u.email_confirmed_at is not null and u.is_anonymous is false and u.deleted_at is null
        and (u.banned_until is null or u.banned_until <= checked_at)
    ))
  order by coalesce(j.available_at, j.lease_expires_at), j.id limit 1;

  if not found then
    -- With no apparently runnable candidate, reconcile the oldest due job.
    select j.* into job from opencharter_private.agent_jobs as j
    where j.company_id = p_company_id and j.status in ('queued', 'leased')
      and coalesce(j.available_at, j.lease_expires_at) <= checked_at
    order by coalesce(j.available_at, j.lease_expires_at), j.id limit 1;
    if not found then return null; end if;
  end if;

  authorized := opencharter_private.lock_agent_job_authority(p_company_id, job.run_id, job.kind, job.decision_id);
  if job.kind = 'action_resume' and not authorized then
    -- Authority can be denied before taking the run lock. Serialize cancellation
    -- with the lineage read, keeping the run lock ahead of the job lock.
    perform 1 from opencharter_private.agent_runs as r
    where r.company_id = p_company_id and r.id = job.run_id for no key update of r;
  end if;
  select j.* into job from opencharter_private.agent_jobs as j
  where j.company_id = p_company_id and j.id = job.id for update of j;
  -- Recheck under the acquired enrollment locks after the downstream job lock.
  if authorized and job.kind in ('record_integrity_sweep', 'compliance_sweep') then
    authorized := opencharter_private.lock_sweep_run_enrollment(p_company_id, job.run_id);
  end if;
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

-- Settle one durable decision outcome under the same authority as T101.
create function public.settle_agent_decision_job(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid,
  p_invocation_id uuid, p_fence uuid, p_action_id uuid, p_decision_id uuid, p_outcome text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  lineage jsonb;
  owned opencharter_private.agent_run_invocations;
begin
  perform opencharter_private.require_agent_job_worker();
  if p_outcome is null or p_outcome not in ('intermediate', 'succeeded') then
    raise exception 'Invalid agent decision settlement outcome' using errcode = '22023';
  end if;

  -- T101 acquires and rechecks the exact binding before reading the remaining
  -- work. The run lock is held through both the T77 and T30 writes.
  lineage := public.read_agent_decision_lineage(
    p_company_id, p_run_id, p_job_id, p_lease_token,
    p_invocation_id, p_fence, p_action_id, p_decision_id
  );
  if (lineage ->> 'has_remaining_decision_work')::boolean is distinct from (p_outcome = 'intermediate') then
    raise exception 'Agent decision remaining work changed' using errcode = '55000';
  end if;
  if coalesce(lineage #>> '{decision,status}', '') not in ('edited', 'rejected', 'expired', 'executed') then
    raise exception 'Agent decision outcome is not durable' using errcode = '55000';
  end if;

  -- The caller verifies the durable graph and journal result before asking
  -- for settlement. An unexecuted, unexpired approval cannot be completed.
  if p_outcome = 'intermediate' then
    owned := opencharter_private.lock_agent_invocation(
      p_company_id, p_run_id, p_invocation_id, p_fence, null, p_job_id, p_lease_token
    );
    perform public.release_agent_invocation(
      p_company_id, p_run_id, p_invocation_id, p_fence, null, p_job_id, p_lease_token
    );
    perform public.finish_agent_job(p_company_id, p_run_id, p_job_id, p_lease_token, 'complete');
    if owned.expires_at <= clock_timestamp() then
      raise exception 'Agent invocation unavailable' using errcode = 'P0002';
    end if;
  else
    perform public.finish_agent_invocation(
      p_company_id, p_run_id, p_invocation_id, p_fence, 'succeeded', null, p_job_id, p_lease_token
    );
  end if;
end;
$$;

revoke all on function public.settle_agent_decision_job(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, text)
from public, anon, authenticated, service_role;
grant execute on function public.settle_agent_decision_job(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, text)
to service_role;
