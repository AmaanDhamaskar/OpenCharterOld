-- Historical pre-authority rows keep their original snapshot and cannot be resumed.
alter table opencharter_private.agent_runs
  add column task text,
  add column request_id uuid,
  add constraint agent_runs_task_binding check (
    task is not null and (
      (run_kind = 'interactive' and request_id is not null and (
        task = 'vault_read'
        or (workspace_scope = 'equity' and task in ('equity_cap_table', 'equity_simulation'))
        or (workspace_scope = 'compliance' and task in ('compliance_obligations', 'compliance_close'))
      ))
      or (run_kind = 'record_integrity_sweep' and task = 'record_integrity' and request_id is null)
      or (run_kind = 'compliance_sweep' and task = 'compliance_deadlines' and request_id is null)
    )
  ) not valid,
  add constraint agent_runs_request_key unique (company_id, actor_id, request_id);

create or replace function opencharter_private.guard_agent_run_update()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if (new.company_id, new.id, new.workspace_scope, new.run_kind, new.actor_id,
      new.membership_id, new.membership_updated_at, new.created_at, new.task, new.request_id)
    is distinct from
     (old.company_id, old.id, old.workspace_scope, old.run_kind, old.actor_id,
      old.membership_id, old.membership_updated_at, old.created_at, old.task, old.request_id) then
    raise exception 'Agent run identity and grant snapshot are immutable' using errcode = '23514';
  end if;
  if new.input_tokens < old.input_tokens or new.output_tokens < old.output_tokens
    or new.cost_usd_micros < old.cost_usd_micros then
    raise exception 'Agent run counters cannot decrease' using errcode = '23514';
  end if;
  return null;
end;
$$;

-- Call from trusted routines in the same transaction as the protected operation.
-- Compare the expected grant under a share lock, including after waiting for any edit.
create function opencharter_private.require_interactive_agent_grant(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_lock_company boolean default false
)
returns uuid
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  claims jsonb := auth.jwt();
  actor uuid;
  session_id uuid;
  verified_account boolean;
  ban_expiry timestamptz;
  session_expiry timestamptz;
  checked_at timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Agent run requires read committed isolation' using errcode = '25000';
  end if;

  if p_actor_id is null
    or (claims -> 'sub') is distinct from to_jsonb(p_actor_id)
    or (claims ->> 'role') is distinct from 'authenticated'
    or (claims -> 'is_anonymous') is distinct from 'false'::jsonb
    or coalesce((claims ->> 'session_id') !~
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', true) then
    raise exception 'Agent run authority unavailable' using errcode = '42501';
  end if;
  actor := auth.uid();
  session_id := (claims ->> 'session_id')::uuid;
  if actor is distinct from p_actor_id then
    raise exception 'Agent run authority unavailable' using errcode = '42501';
  end if;

  if p_lock_company then
    -- Grant mutations lock the company before membership. Take the same path
    -- before the insert would acquire this key-share lock through its foreign key.
    -- Require the actor's exact grant before waiting on the tenant's row.
    perform 1 from public.companies as c
    where c.id = p_company_id and exists (
      select 1 from public.memberships as m
      where m.company_id = c.id and m.user_id = actor
        and m.id = p_membership_id and m.updated_at = p_membership_updated_at
    )
    for key share of c;
    if not found then
      raise exception 'Agent run authority unavailable' using errcode = '42501';
    end if;
  end if;

  -- Match the core interactive catalogue and the database's role ceilings.
  perform 1 from public.memberships as m
  where m.company_id = p_company_id and m.user_id = actor
    and m.id = p_membership_id and m.updated_at = p_membership_updated_at
    and isfinite(p_membership_updated_at)
    and p_workspace_scope = any (opencharter_private.allowed_workspace_scopes(m.role))
    and (m.role = 'admin' or p_workspace_scope = any (m.workspace_scopes))
    and case p_task
      when 'vault_read' then true
      when 'equity_cap_table' then p_workspace_scope = 'equity'
        and m.role in ('admin', 'member', 'counsel', 'finance')
      when 'equity_simulation' then p_workspace_scope = 'equity'
        and m.role in ('admin', 'member')
      when 'compliance_obligations' then p_workspace_scope = 'compliance'
        and m.role in ('admin', 'member', 'finance')
      when 'compliance_close' then p_workspace_scope = 'compliance'
        and m.role in ('admin', 'member', 'finance')
      else false
    end
  for share of m;
  if not found then
    raise exception 'Agent run authority unavailable' using errcode = '42501';
  end if;

  select u.email_confirmed_at is not null and u.is_anonymous is false and u.deleted_at is null,
    u.banned_until
  into verified_account, ban_expiry
  from auth.users as u where u.id = actor for share of u;
  if verified_account is distinct from true then
    raise exception 'Agent run authority unavailable' using errcode = '42501';
  end if;

  select s.not_after into session_expiry
  from auth.sessions as s where s.id = session_id and s.user_id = actor for share of s;
  checked_at := clock_timestamp();
  if not found or ban_expiry > checked_at or session_expiry <= checked_at then
    raise exception 'Agent run authority unavailable' using errcode = '42501';
  end if;
  return actor;
end;
$$;

create function public.create_agent_run(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_request_id uuid
)
returns table (run_id uuid, workspace_scope text, task text, status text, created_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  saved opencharter_private.agent_runs;
  actor uuid;
begin
  actor := opencharter_private.require_interactive_agent_grant(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_lock_company => true
  );
  if p_request_id is null then
    raise exception 'Agent run requires a request ID' using errcode = '22023';
  end if;

  -- The unique slot serializes simultaneous first submissions, even across sessions.
  insert into opencharter_private.agent_runs (
    company_id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind, task, request_id
  ) values (
    p_company_id, actor, p_membership_id, p_membership_updated_at, p_workspace_scope, 'interactive',
    p_task, p_request_id
  )
  on conflict on constraint agent_runs_request_key do nothing
  returning * into saved;

  if not found then
    -- This statement sees the committed winner after waiting on the unique slot.
    select r.* into saved from opencharter_private.agent_runs as r
    where r.company_id = p_company_id and r.actor_id = actor and r.request_id = p_request_id
      and r.run_kind = 'interactive' and r.membership_id = p_membership_id
      and r.membership_updated_at = p_membership_updated_at and r.workspace_scope = p_workspace_scope
      and r.task = p_task;
    if not found or saved.created_at <= clock_timestamp() - interval '15 minutes' then
      raise exception 'Agent run request unavailable' using errcode = '42501';
    end if;
  end if;
  -- The unique constraint can wait, including when the competing insert rolls back.
  perform opencharter_private.require_interactive_agent_grant(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task
  );

  return query select saved.id, saved.workspace_scope, saved.task, saved.status, saved.created_at;
end;
$$;

create function public.read_agent_run(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_run_id uuid
)
returns table (run_id uuid, workspace_scope text, task text, status text, created_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  actor uuid;
begin
  actor := opencharter_private.require_interactive_agent_grant(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task
  );
  return query
    select r.id, r.workspace_scope, r.task, r.status, r.created_at
    from opencharter_private.agent_runs as r
    where r.company_id = p_company_id and r.id = p_run_id and r.actor_id = actor
      and r.membership_id = p_membership_id and r.membership_updated_at = p_membership_updated_at
      and r.workspace_scope = p_workspace_scope and r.run_kind = 'interactive' and r.task = p_task;
  if not found then
    raise exception 'Agent run authority unavailable' using errcode = '42501';
  end if;
end;
$$;

revoke all on function
  opencharter_private.require_interactive_agent_grant(uuid, uuid, uuid, timestamptz, text, text, boolean),
  public.create_agent_run(uuid, uuid, uuid, timestamptz, text, text, uuid),
  public.read_agent_run(uuid, uuid, uuid, timestamptz, text, text, uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.create_agent_run(uuid, uuid, uuid, timestamptz, text, text, uuid),
  public.read_agent_run(uuid, uuid, uuid, timestamptz, text, text, uuid)
to authenticated;
