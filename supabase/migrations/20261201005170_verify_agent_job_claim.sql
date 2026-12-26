-- Confirm a claim before acquiring a run invocation, using T77's job authority path.
create function public.verify_agent_job_claim(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid,
  p_kind text, p_decision_id uuid, p_attempt integer, p_lease_expires_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  authority record;
begin
  select a.* into strict authority
  from opencharter_private.lock_agent_invocation_authority(
    p_company_id, p_run_id, null, p_job_id, p_lease_token
  ) as a;

  -- T77 has locked the job through T30. The job and run remain locked until commit.
  perform 1 from opencharter_private.agent_jobs as j
  where j.company_id = p_company_id and j.run_id = p_run_id and j.id = p_job_id
    and j.kind = p_kind and j.decision_id is not distinct from p_decision_id;
  if not found
    or (authority.job_attempt, authority.authority_expires_at)
      is distinct from (p_attempt, p_lease_expires_at)
    or authority.authority_expires_at <= clock_timestamp() then
    raise exception 'Agent job lease unavailable' using errcode = 'P0002';
  end if;

  return true;
end;
$$;

revoke all on function
  public.verify_agent_job_claim(uuid, uuid, uuid, uuid, text, uuid, integer, timestamptz)
from public, anon, authenticated, service_role;

grant execute on function
  public.verify_agent_job_claim(uuid, uuid, uuid, uuid, text, uuid, integer, timestamptz)
to service_role;
