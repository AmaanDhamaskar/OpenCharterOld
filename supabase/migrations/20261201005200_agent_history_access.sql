-- Discover only interactive runs with complete registration provenance.
create index agent_runs_history_page_idx on opencharter_private.agent_runs (
  company_id, actor_id, membership_id, membership_updated_at, workspace_scope, created_at desc, id desc
) where run_kind = 'interactive' and task is not null and request_id is not null
  and invocation_session_id is not null;

create function public.list_agent_history_runs(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_before_created_at timestamptz default null, p_before_run_id uuid default null,
  p_limit integer default 25
)
returns table (run_id uuid, workspace_scope text, task text, status text, created_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  actor uuid;
begin
  if p_limit is null or p_limit not between 1 and 50
    or (p_before_created_at is null) <> (p_before_run_id is null)
    or not isfinite(p_before_created_at) then
    raise exception 'Invalid agent history page' using errcode = '22023';
  end if;

  -- Vault read has the T07 workspace ceiling for every role. Each selected row
  -- was registered under this exact grant version and retains its original task.
  actor := opencharter_private.require_interactive_agent_grant(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, 'vault_read'
  );

  if p_before_run_id is not null and not exists (
    select 1 from opencharter_private.agent_runs as r
    where r.company_id = p_company_id and r.actor_id = actor
      and r.membership_id = p_membership_id and r.membership_updated_at = p_membership_updated_at
      and r.workspace_scope = p_workspace_scope and r.run_kind = 'interactive'
      and r.task is not null and r.request_id is not null and r.invocation_session_id is not null
      and r.id = p_before_run_id and r.created_at = p_before_created_at
  ) then
    raise exception 'Agent history run unavailable' using errcode = '42501';
  end if;

  return query
    select r.id, r.workspace_scope, r.task, r.status, r.created_at
    from opencharter_private.agent_runs as r
    where r.company_id = p_company_id and r.actor_id = actor
      and r.membership_id = p_membership_id and r.membership_updated_at = p_membership_updated_at
      and r.workspace_scope = p_workspace_scope and r.run_kind = 'interactive'
      and r.task is not null and r.request_id is not null and r.invocation_session_id is not null
      and (p_before_run_id is null or (r.created_at, r.id) < (p_before_created_at, p_before_run_id))
    order by r.created_at desc, r.id desc
    limit p_limit;

  perform opencharter_private.require_interactive_agent_grant(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, 'vault_read'
  );
end;
$$;

create function opencharter_private.lock_agent_history_binding(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_run_id uuid, p_verified_claims jsonb, p_lock_company boolean
)
returns opencharter_private.agent_runs
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  saved opencharter_private.agent_runs;
begin
  perform opencharter_private.require_interactive_agent_grant_from_claims(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_verified_claims, p_lock_company
  );

  -- A share lock orders the read audit with T08's append lock. No state or
  -- invocation ownership is required for a history read.
  select r.* into saved from opencharter_private.agent_runs as r
  where r.company_id = p_company_id and r.id = p_run_id and r.actor_id = p_actor_id
    and r.membership_id = p_membership_id and r.membership_updated_at = p_membership_updated_at
    and r.workspace_scope = p_workspace_scope and r.run_kind = 'interactive' and r.task = p_task
    and r.request_id is not null and r.invocation_session_id is not null
  for share of r;

  if not found then
    raise exception 'Agent history run unavailable' using errcode = '42501';
  end if;
  perform opencharter_private.require_interactive_agent_grant_from_claims(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_verified_claims, false
  );
  return saved;
end;
$$;

create function public.verify_agent_history_binding(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_run_id uuid, p_verified_claims jsonb
)
returns table (
  company_id uuid, run_id uuid, actor_id uuid, membership_id uuid, membership_updated_at timestamptz,
  workspace_scope text, task text, request_id uuid, invocation_session_id uuid
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  saved opencharter_private.agent_runs := opencharter_private.lock_agent_history_binding(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_run_id, p_verified_claims, false
  );
begin
  return query select saved.company_id, saved.id, saved.actor_id, saved.membership_id,
    saved.membership_updated_at, saved.workspace_scope, saved.task, saved.request_id, saved.invocation_session_id;
end;
$$;

-- History audit entries include an inaccessible run reference and private
-- request metadata. The worker can confirm one exact entry through an RPC.
create policy agent_history_audit_private on public.audit_log as restrictive
  for select to authenticated using (resource_type <> 'agent_run_history');

create function opencharter_private.agent_history_read_audit(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_run_id uuid, p_verified_claims jsonb,
  p_last_sequence integer, p_audit_id uuid, p_confirm boolean
)
returns table (audit_id uuid, audited_at timestamptz, last_sequence integer)
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  history_head integer;
  expected_details jsonb;
  audited_time timestamptz;
begin
  if p_audit_id is null or p_last_sequence is null or p_last_sequence < 0 then
    raise exception 'Invalid agent history audit request' using errcode = '22023';
  end if;

  -- Take the company lock before authority and run locks, including for the
  -- audit_log foreign key. The next statement sees the head after any lock wait.
  perform opencharter_private.lock_agent_history_binding(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_run_id, p_verified_claims, true
  );
  select coalesce(max(e.sequence), 0) into history_head
  from opencharter_private.agent_run_events as e
  where e.company_id = p_company_id and e.run_id = p_run_id;

  if history_head <> p_last_sequence then
    raise exception 'Agent history audit unavailable' using errcode = '42501';
  end if;
  expected_details := jsonb_build_object(
    'last_sequence', history_head, 'viewer_session_id', p_verified_claims ->> 'session_id'
  );

  if not p_confirm then
    audited_time := clock_timestamp();
    insert into public.audit_log (id, company_id, action, resource_type, resource_id,
      details, created_by, created_at, updated_at)
    values (p_audit_id, p_company_id, 'agent.history.read', 'agent_run_history', p_run_id,
      expected_details || jsonb_build_object('transaction_id', pg_current_xact_id()::text),
      p_actor_id, audited_time, audited_time)
    on conflict (id) do nothing;
  end if;

  -- The audit refers to the immutable tenant-qualified run identity.
  -- Reject confirmation by the writer's own top-level transaction, even after a
  -- savepoint or when the write's reply claimed success.
  return query select a.id, a.created_at, history_head
  from public.audit_log as a
  where a.id = p_audit_id and a.company_id = p_company_id and a.created_by = p_actor_id
    and a.action = 'agent.history.read' and a.resource_type = 'agent_run_history'
    and a.resource_id = p_run_id and a.details - 'transaction_id' = expected_details
    and a.details ->> 'transaction_id' is not null
    and (not p_confirm or (a.details ->> 'transaction_id')
      is distinct from pg_current_xact_id_if_assigned()::text);

  if not found then
    raise exception 'Agent history audit unavailable' using errcode = '42501';
  end if;
  -- A conflicting audit ID can wait long enough for the viewer's session to expire.
  perform opencharter_private.require_interactive_agent_grant_from_claims(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_verified_claims, false
  );
end;
$$;

create function public.record_agent_history_read(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_run_id uuid, p_verified_claims jsonb,
  p_last_sequence integer, p_audit_id uuid
)
returns table (audit_id uuid, audited_at timestamptz, last_sequence integer)
language sql
security definer
set search_path = pg_catalog, pg_temp
as $$
  select * from opencharter_private.agent_history_read_audit(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_run_id, p_verified_claims, p_last_sequence, p_audit_id, false
  );
$$;

create function public.confirm_agent_history_read(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_run_id uuid, p_verified_claims jsonb,
  p_last_sequence integer, p_audit_id uuid
)
returns table (audit_id uuid, audited_at timestamptz, last_sequence integer)
language sql
security definer
set search_path = pg_catalog, pg_temp
as $$
  select * from opencharter_private.agent_history_read_audit(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_run_id, p_verified_claims, p_last_sequence, p_audit_id, true
  );
$$;

revoke all on function
  public.list_agent_history_runs(uuid, uuid, uuid, timestamptz, text, timestamptz, uuid, integer),
  opencharter_private.lock_agent_history_binding(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, boolean),
  public.verify_agent_history_binding(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb),
  opencharter_private.agent_history_read_audit(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, integer, uuid, boolean),
  public.record_agent_history_read(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, integer, uuid),
  public.confirm_agent_history_read(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, integer, uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.list_agent_history_runs(uuid, uuid, uuid, timestamptz, text, timestamptz, uuid, integer)
to authenticated;

grant execute on function
  public.verify_agent_history_binding(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb),
  public.record_agent_history_read(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, integer, uuid),
  public.confirm_agent_history_read(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, integer, uuid)
to service_role;
