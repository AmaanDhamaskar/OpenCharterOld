-- Membership reservations outlive the active grant and prevent its identity from being reused.
alter table opencharter_private.used_membership_ids
  add constraint used_membership_ids_company_id_id_key unique (company_id, id);

create table opencharter_private.agent_runs (
  company_id uuid not null references public.companies (id),
  id uuid not null default gen_random_uuid(),
  workspace_scope text not null check (
    workspace_scope in ('record', 'equity', 'legal', 'compliance', 'governance', 'fundraising')
  ),
  run_kind text not null,
  actor_id uuid not null,
  membership_id uuid not null,
  membership_updated_at timestamptz not null check (isfinite(membership_updated_at)),
  created_at timestamptz not null default clock_timestamp() check (isfinite(created_at)),
  status text not null default 'queued' check (
    status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')
  ),
  input_tokens bigint not null default 0 check (input_tokens between 0 and 1000000000),
  output_tokens bigint not null default 0 check (output_tokens between 0 and 1000000000),
  cost_usd_micros bigint not null default 0 check (cost_usd_micros between 0 and 1000000000000),
  primary key (company_id, id),
  foreign key (company_id, membership_id)
    references opencharter_private.used_membership_ids (company_id, id),
  check (
    run_kind = 'interactive'
    or (run_kind = 'record_integrity_sweep' and workspace_scope = 'equity')
    or (run_kind = 'compliance_sweep' and workspace_scope = 'compliance')
  )
);

create index agent_runs_membership_idx
  on opencharter_private.agent_runs (company_id, membership_id);

alter table opencharter_private.agent_runs enable row level security;
revoke all on opencharter_private.agent_runs from public, anon, authenticated, service_role;

create policy agent_runs_read on opencharter_private.agent_runs for select using (false);
create policy agent_runs_create on opencharter_private.agent_runs for insert with check (false);
create policy agent_runs_change on opencharter_private.agent_runs
  for update using (false) with check (false);
create policy agent_runs_remove on opencharter_private.agent_runs for delete using (false);

-- Bind the actor and exact version while the grant is live. A row lock orders
-- creation with grant edits and removal, while the foreign key targets the
-- permanent reservation so the saved snapshot survives those changes.
create function opencharter_private.check_agent_run_membership()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from public.memberships as m
  where m.company_id = new.company_id and m.user_id = new.actor_id
    and m.id = new.membership_id and m.updated_at = new.membership_updated_at
    and (m.role = 'admin' or new.workspace_scope = any (m.workspace_scopes))
  for share of m;

  if not found then
    raise exception 'Exact agent run membership unavailable' using errcode = '23503';
  end if;
  return null;
end;
$$;

create function opencharter_private.guard_agent_run_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.company_id, new.id, new.workspace_scope, new.run_kind, new.actor_id,
      new.membership_id, new.membership_updated_at, new.created_at)
    is distinct from
     (old.company_id, old.id, old.workspace_scope, old.run_kind, old.actor_id,
      old.membership_id, old.membership_updated_at, old.created_at) then
    raise exception 'Agent run identity and grant snapshot are immutable' using errcode = '23514';
  end if;
  if new.input_tokens < old.input_tokens or new.output_tokens < old.output_tokens
    or new.cost_usd_micros < old.cost_usd_micros then
    raise exception 'Agent run counters cannot decrease' using errcode = '23514';
  end if;
  return null;
end;
$$;

create trigger agent_runs_check_membership after insert on opencharter_private.agent_runs
  for each row execute function opencharter_private.check_agent_run_membership();
create trigger agent_runs_guard_update after update on opencharter_private.agent_runs
  for each row execute function opencharter_private.guard_agent_run_update();
create trigger agent_runs_keep_history before delete on opencharter_private.agent_runs
  for each row execute function opencharter_private.reject_history_mutation();
create trigger agent_runs_keep_history_on_truncate before truncate on opencharter_private.agent_runs
  for each statement execute function opencharter_private.reject_history_mutation();

revoke all on function
  opencharter_private.check_agent_run_membership(),
  opencharter_private.guard_agent_run_update()
from public, anon, authenticated, service_role;
