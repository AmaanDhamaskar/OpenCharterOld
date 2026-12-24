-- Verify the original session and both handles without replaying registration.
create function public.verify_agent_run_registration(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_request_id uuid, p_run_id uuid
)
returns table (run_id uuid, workspace_scope text, task text, status text, created_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  actor uuid;
  original_session_id uuid;
begin
  actor := opencharter_private.require_interactive_agent_grant(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task
  );
  original_session_id := (auth.jwt() ->> 'session_id')::uuid;

  return query
    select r.id, r.workspace_scope, r.task, r.status, r.created_at
    from opencharter_private.agent_runs as r
    where r.company_id = p_company_id and r.id = p_run_id and r.actor_id = actor
      and r.membership_id = p_membership_id and r.membership_updated_at = p_membership_updated_at
      and r.workspace_scope = p_workspace_scope and r.task = p_task and r.request_id = p_request_id
      and r.run_kind = 'interactive' and r.invocation_session_id = original_session_id
      and r.status in ('queued', 'running')
      and r.created_at > clock_timestamp() - interval '15 minutes';
  if not found then
    raise exception 'Agent run authority unavailable' using errcode = '42501';
  end if;
end;
$$;

revoke all on function
  public.verify_agent_run_registration(uuid, uuid, uuid, timestamptz, text, text, uuid, uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.verify_agent_run_registration(uuid, uuid, uuid, timestamptz, text, text, uuid, uuid)
to authenticated;
