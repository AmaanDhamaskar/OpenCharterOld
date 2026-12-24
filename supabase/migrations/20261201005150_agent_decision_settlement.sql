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
