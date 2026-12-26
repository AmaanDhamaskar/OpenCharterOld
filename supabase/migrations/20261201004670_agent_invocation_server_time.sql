-- Sample the database clock after T77 verifies the exact live owner under lock.
create function public.verify_agent_invocation_timed(
  p_company_id uuid, p_run_id uuid, p_invocation_id uuid, p_fence uuid,
  p_verified_claims jsonb default null, p_job_id uuid default null, p_lease_token uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  verified jsonb;
  deadline timestamptz;
  sampled_at timestamptz;
begin
  verified := public.verify_agent_invocation(
    p_company_id, p_run_id, p_invocation_id, p_fence, p_verified_claims, p_job_id, p_lease_token
  );
  deadline := (verified ->> 'expires_at')::timestamptz;
  sampled_at := clock_timestamp();
  if deadline is null or deadline <= sampled_at then
    raise exception 'Agent invocation unavailable' using errcode = 'P0002';
  end if;
  return verified || jsonb_build_object('server_now', sampled_at);
end;
$$;

revoke all on function public.verify_agent_invocation_timed(uuid, uuid, uuid, uuid, jsonb, uuid, uuid)
from public, anon, authenticated, service_role;

grant execute on function public.verify_agent_invocation_timed(uuid, uuid, uuid, uuid, jsonb, uuid, uuid)
to service_role;
