-- Old scheduled runs keep their history and cannot acquire an enrollment retroactively.
alter table opencharter_private.agent_runs
  add column sweep_schedule_id uuid,
  add column sweep_schedule_version bigint,
  add constraint agent_runs_sweep_schedule_fk foreign key (company_id, sweep_schedule_id)
    references opencharter_private.sweep_schedules (company_id, id),
  add constraint agent_runs_sweep_schedule_binding check (
    (sweep_schedule_id is null and sweep_schedule_version is null)
    or (sweep_schedule_id is not null and sweep_schedule_version is not null and sweep_schedule_version > 0
      and ((workspace_scope, task, run_kind) in (
        ('equity', 'record_integrity', 'record_integrity_sweep'),
        ('compliance', 'compliance_deadlines', 'compliance_sweep')
      )) is true)
  );

create or replace function opencharter_private.guard_agent_run_update()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if (new.company_id, new.id, new.workspace_scope, new.run_kind, new.actor_id,
      new.membership_id, new.membership_updated_at, new.created_at, new.task, new.request_id,
      new.invocation_session_id, new.sweep_schedule_id, new.sweep_schedule_version)
    is distinct from
     (old.company_id, old.id, old.workspace_scope, old.run_kind, old.actor_id,
      old.membership_id, old.membership_updated_at, old.created_at, old.task, old.request_id,
      old.invocation_session_id, old.sweep_schedule_id, old.sweep_schedule_version) then
    raise exception 'Agent run identity and grant snapshot are immutable' using errcode = '23514';
  end if;
  if new.input_tokens < old.input_tokens or new.output_tokens < old.output_tokens
    or new.cost_usd_micros < old.cost_usd_micros then
    raise exception 'Agent run counters cannot decrease' using errcode = '23514';
  end if;
  return null;
end;
$$;

-- Validate the exact stored enrollment before taking the run or job lock.
create function opencharter_private.lock_sweep_run_enrollment(p_company_id uuid, p_run_id uuid)
returns boolean
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  target opencharter_private.agent_runs;
begin
  select r.* into target from opencharter_private.agent_runs as r
  where r.company_id = p_company_id and r.id = p_run_id and r.sweep_schedule_id is not null;
  if not found then return false; end if;

  return opencharter_private.lock_sweep_enrollment(
    target.company_id, target.sweep_schedule_id, target.sweep_schedule_version, target.actor_id,
    target.membership_id, target.membership_updated_at, target.workspace_scope, target.task
  );
end;
$$;

-- T31 and T72 own candidate selection and dispatch deduplication.
create function opencharter_private.create_sweep_run_and_job(
  p_company_id uuid, p_schedule_id uuid, p_expected_version bigint
)
returns table (run_id uuid, job_id uuid)
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  enrollment opencharter_private.sweep_schedules;
  job_kind text;
begin
  -- Read the expected version without taking a schedule lock ahead of its grant.
  select s.* into enrollment from opencharter_private.sweep_schedules as s
  where s.company_id = p_company_id and s.id = p_schedule_id and s.version = p_expected_version;
  if not found or not opencharter_private.lock_sweep_enrollment(
    p_company_id, p_schedule_id, p_expected_version, enrollment.actor_id,
    enrollment.membership_id, enrollment.membership_updated_at, enrollment.workspace_scope, enrollment.task
  ) then
    raise exception 'Sweep enrollment unavailable' using errcode = '42501';
  end if;

  job_kind := case enrollment.task
    when 'record_integrity' then 'record_integrity_sweep'
    when 'compliance_deadlines' then 'compliance_sweep'
  end;
  insert into opencharter_private.agent_runs as r (
    company_id, actor_id, membership_id, membership_updated_at, workspace_scope, task, run_kind,
    sweep_schedule_id, sweep_schedule_version
  ) values (
    p_company_id, enrollment.actor_id, enrollment.membership_id, enrollment.membership_updated_at,
    enrollment.workspace_scope, enrollment.task, job_kind, p_schedule_id, p_expected_version
  ) returning r.id into run_id;

  job_id := opencharter_private.enqueue_agent_job(p_company_id, run_id, job_kind);
  return next;
end;
$$;

create or replace function opencharter_private.lock_agent_job_authority(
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

  if p_kind in ('record_integrity_sweep', 'compliance_sweep') then
    if not opencharter_private.lock_sweep_run_enrollment(p_company_id, p_run_id) then
      return false;
    end if;
    perform 1 from opencharter_private.agent_runs as r
    where r.company_id = p_company_id and r.id = p_run_id and r.status in ('queued', 'running')
    for no key update of r;
    return found;
  end if;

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

create or replace function opencharter_private.lock_agent_job_lease(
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
  if not found then
    raise exception 'Agent job lease unavailable' using errcode = 'P0002';
  end if;
  if job.kind in ('record_integrity_sweep', 'compliance_sweep')
    and not opencharter_private.lock_sweep_run_enrollment(p_company_id, p_run_id) then
    raise exception 'Agent job lease unavailable' using errcode = 'P0002';
  end if;
  if job.lease_expires_at <= clock_timestamp() then
    raise exception 'Agent job lease unavailable' using errcode = 'P0002';
  end if;
  return job;
end;
$$;

revoke all on function
  opencharter_private.lock_sweep_run_enrollment(uuid, uuid),
  opencharter_private.create_sweep_run_and_job(uuid, uuid, bigint)
from public, anon, authenticated, service_role;
