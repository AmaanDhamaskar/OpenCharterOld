create table opencharter_private.sweep_schedules (
  company_id uuid not null references public.companies (id),
  id uuid not null default gen_random_uuid(),
  workspace_scope text not null,
  task text not null,
  actor_id uuid not null,
  membership_id uuid not null,
  membership_updated_at timestamptz not null check (isfinite(membership_updated_at)),
  enabled boolean not null default false,
  cadence_minutes integer not null check (cadence_minutes between 1 and 10080),
  version bigint not null default 1 check (version > 0),
  updated_at timestamptz not null check (isfinite(updated_at)),
  primary key (company_id, id),
  constraint sweep_schedules_pair unique (company_id, workspace_scope, task),
  foreign key (company_id, membership_id)
    references opencharter_private.used_membership_ids (company_id, id),
  check ((workspace_scope, task) in (('equity', 'record_integrity'), ('compliance', 'compliance_deadlines')))
);

alter table opencharter_private.sweep_schedules enable row level security;
revoke all on opencharter_private.sweep_schedules from public, anon, authenticated, service_role;
create policy sweep_schedules_read on opencharter_private.sweep_schedules for select using (false);
create policy sweep_schedules_create on opencharter_private.sweep_schedules for insert with check (false);
create policy sweep_schedules_change on opencharter_private.sweep_schedules
  for update using (false) with check (false);
create policy sweep_schedules_remove on opencharter_private.sweep_schedules for delete using (false);

create function opencharter_private.require_sweep_schedule_admin(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text
)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  -- Borrow the interactive session and workspace checks. This creates no run or tool grant.
  perform opencharter_private.require_interactive_agent_grant(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at,
    p_workspace_scope, 'vault_read', p_lock_company => true
  );
  if not exists (
    select 1 from public.memberships as m
    where m.company_id = p_company_id and m.user_id = p_actor_id and m.id = p_membership_id
      and m.updated_at = p_membership_updated_at and m.role = 'admin'
  ) then
    raise exception 'Sweep schedule authority unavailable' using errcode = '42501';
  end if;
  if ((p_workspace_scope, p_task) in (('equity', 'record_integrity'),
      ('compliance', 'compliance_deadlines'))) is not true then
    raise exception 'Unsupported sweep scope' using errcode = '22023';
  end if;
end;
$$;

create function public.read_sweep_schedule(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text
)
returns table (schedule_id uuid, enabled boolean, cadence_minutes integer, version bigint, updated_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  saved opencharter_private.sweep_schedules;
begin
  perform opencharter_private.require_sweep_schedule_admin(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task
  );
  select s.* into saved from opencharter_private.sweep_schedules as s
  where s.company_id = p_company_id and s.workspace_scope = p_workspace_scope and s.task = p_task;
  perform opencharter_private.require_sweep_schedule_admin(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task
  );
  return query select saved.id, coalesce(saved.enabled, false), saved.cadence_minutes,
    coalesce(saved.version, 0), saved.updated_at;
end;
$$;

create function public.change_sweep_schedule(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_operation text, p_expected_version bigint,
  p_cadence_minutes integer, p_approved boolean
)
returns table (schedule_id uuid, enabled boolean, cadence_minutes integer, version bigint, updated_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  prior opencharter_private.sweep_schedules;
  saved opencharter_private.sweep_schedules;
begin
  perform opencharter_private.require_sweep_schedule_admin(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task
  );
  if p_approved is distinct from true then
    raise exception 'Explicit sweep schedule approval required' using errcode = '42501';
  end if;
  if p_operation is null or p_operation not in ('enroll', 'pause', 'reschedule')
    or p_expected_version is null or p_expected_version < 0
    or (p_operation = 'pause' and p_cadence_minutes is not null)
    or (p_operation <> 'pause' and (p_cadence_minutes is null or p_cadence_minutes not between 1 and 10080)) then
    raise exception 'Invalid sweep schedule change' using errcode = '22023';
  end if;

  select s.* into prior from opencharter_private.sweep_schedules as s
  where s.company_id = p_company_id and s.workspace_scope = p_workspace_scope and s.task = p_task
  for no key update of s;
  if coalesce(prior.version, 0) <> p_expected_version
    or (prior.id is null and p_operation <> 'enroll') then
    raise exception 'Sweep schedule version unavailable' using errcode = '42501';
  end if;

  if prior.id is null then
    insert into opencharter_private.sweep_schedules (
      company_id, workspace_scope, task, actor_id, membership_id, membership_updated_at,
      enabled, cadence_minutes, updated_at
    ) values (
      p_company_id, p_workspace_scope, p_task, p_actor_id, p_membership_id, p_membership_updated_at,
      true, p_cadence_minutes, clock_timestamp()
    ) on conflict on constraint sweep_schedules_pair do nothing
    returning * into saved;
    if not found then
      raise exception 'Sweep schedule version unavailable' using errcode = '42501';
    end if;
  else
    update opencharter_private.sweep_schedules as s
    set enabled = case p_operation when 'enroll' then true when 'pause' then false else prior.enabled end,
      cadence_minutes = coalesce(p_cadence_minutes, prior.cadence_minutes),
      actor_id = case when p_operation = 'enroll' then p_actor_id else prior.actor_id end,
      membership_id = case when p_operation = 'enroll' then p_membership_id else prior.membership_id end,
      membership_updated_at = case when p_operation = 'enroll' then p_membership_updated_at
        else prior.membership_updated_at end,
      version = prior.version + 1, updated_at = clock_timestamp()
    where s.company_id = p_company_id and s.id = prior.id
    returning * into saved;
  end if;

  perform opencharter_private.record_access_approval(
    p_company_id, 'sweep_schedule.' || p_operation, 'sweep_schedules', saved.id,
    jsonb_build_object(
      'previous', to_jsonb(prior), 'current', to_jsonb(saved),
      'operator_membership_id', p_membership_id, 'operator_membership_updated_at', p_membership_updated_at
    ), p_approved
  );
  -- An existing row or first enrollment's unique slot can block until the session expires.
  perform opencharter_private.require_sweep_schedule_admin(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task
  );
  return query select saved.id, saved.enabled, saved.cadence_minutes, saved.version, saved.updated_at;
end;
$$;

-- Trusted producers and leased work supply the entire expected enrollment from stored bindings.
-- Order locks as company, membership, account, schedule, then downstream run and job.
create function opencharter_private.lock_sweep_enrollment(
  p_company_id uuid, p_schedule_id uuid, p_version bigint, p_actor_id uuid,
  p_membership_id uuid, p_membership_updated_at timestamptz, p_workspace_scope text, p_task text
)
returns boolean
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  ban_expiry timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Sweep enrollment requires read committed isolation' using errcode = '25000';
  end if;

  perform 1 from public.companies as c where c.id = p_company_id for key share of c;
  perform 1 from public.memberships as m
  where m.company_id = p_company_id and m.user_id = p_actor_id and m.id = p_membership_id
    and m.updated_at = p_membership_updated_at and m.role = 'admin'
  for share of m;
  if not found then return false; end if;

  select u.banned_until into ban_expiry from auth.users as u
  where u.id = p_actor_id and u.email_confirmed_at is not null and u.is_anonymous is false
    and u.deleted_at is null
  for share of u;
  if not found then return false; end if;

  perform 1 from opencharter_private.sweep_schedules as s
  where s.company_id = p_company_id and s.id = p_schedule_id and s.version = p_version
    and s.enabled and s.actor_id = p_actor_id and s.membership_id = p_membership_id
    and s.membership_updated_at = p_membership_updated_at
    and s.workspace_scope = p_workspace_scope and s.task = p_task
  for no key update of s;
  -- Row predicates are rechecked after lock waits. Sample time after the last wait.
  return found and (ban_expiry is null or ban_expiry <= clock_timestamp());
end;
$$;

revoke all on function
  opencharter_private.require_sweep_schedule_admin(uuid, uuid, uuid, timestamptz, text, text),
  opencharter_private.lock_sweep_enrollment(uuid, uuid, bigint, uuid, uuid, timestamptz, text, text),
  public.read_sweep_schedule(uuid, uuid, uuid, timestamptz, text, text),
  public.change_sweep_schedule(uuid, uuid, uuid, timestamptz, text, text, text, bigint, integer, boolean)
from public, anon, authenticated, service_role;

grant execute on function
  public.read_sweep_schedule(uuid, uuid, uuid, timestamptz, text, text),
  public.change_sweep_schedule(uuid, uuid, uuid, timestamptz, text, text, text, bigint, integer, boolean)
to authenticated;
