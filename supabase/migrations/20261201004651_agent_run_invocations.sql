-- Only new interactive runs have verifiable original session provenance.
alter table opencharter_private.agent_runs
  add column invocation_session_id uuid check (invocation_session_id is null or run_kind = 'interactive');

create or replace function opencharter_private.guard_agent_run_update()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if (new.company_id, new.id, new.workspace_scope, new.run_kind, new.actor_id,
      new.membership_id, new.membership_updated_at, new.created_at, new.task, new.request_id,
      new.invocation_session_id)
    is distinct from
     (old.company_id, old.id, old.workspace_scope, old.run_kind, old.actor_id,
      old.membership_id, old.membership_updated_at, old.created_at, old.task, old.request_id,
      old.invocation_session_id) then
    raise exception 'Agent run identity and grant snapshot are immutable' using errcode = '23514';
  end if;
  if new.input_tokens < old.input_tokens or new.output_tokens < old.output_tokens
    or new.cost_usd_micros < old.cost_usd_micros then
    raise exception 'Agent run counters cannot decrease' using errcode = '23514';
  end if;
  return null;
end;
$$;

create or replace function public.create_agent_run(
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
    company_id, actor_id, membership_id, membership_updated_at, workspace_scope, run_kind, task, request_id,
    invocation_session_id
  ) values (
    p_company_id, actor, p_membership_id, p_membership_updated_at, p_workspace_scope, 'interactive',
    p_task, p_request_id, (auth.jwt() ->> 'session_id')::uuid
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

create or replace function opencharter_private.lock_pending_agent_action(p_company_id uuid, p_action_id uuid)
returns opencharter_private.agent_actions
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  proposal opencharter_private.agent_actions;
  obligation public.obligations;
begin
  -- Proposal identity is immutable. Read its keys before locking in T13 order:
  -- run, obligation, evidence, then action. A replacement also references the same run.
  select a.* into proposal from opencharter_private.agent_actions as a
  where a.company_id = p_company_id and a.id = p_action_id;
  if not found then
    raise exception 'Agent action unavailable' using errcode = 'P0002';
  end if;

  -- Lock before the obligation and evidence so the decision and its queued
  -- continuation serialize with invocation finish. T30 accepts continuations
  -- on succeeded runs, including decisions on edited actions.
  perform 1 from opencharter_private.agent_runs as r
  where r.company_id = p_company_id and r.id = proposal.run_id
    and r.status in ('queued', 'running', 'succeeded')
  for no key update of r;
  if not found then
    raise exception 'Agent action run unavailable' using errcode = 'P0002';
  end if;
  obligation := opencharter_private.lock_open_obligation(
    p_company_id, proposal.obligation_id, proposal.obligation_revision
  );
  if obligation.source_type <> 'manual' then
    raise exception 'Open manual obligation unavailable' using errcode = 'P0002';
  end if;

  perform opencharter_private.require_agent_action_evidence(
    p_company_id, proposal.evidence_document_id, proposal.evidence_document_version_id
  );
  perform 1 from opencharter_private.agent_actions as a
  where a.company_id = p_company_id and a.id = p_action_id for no key update;
  if exists (
    select 1 from opencharter_private.agent_action_decisions as d
    where d.company_id = p_company_id and d.action_id = p_action_id
  ) then
    raise exception 'Agent action already decided' using errcode = '23505';
  end if;
  return proposal;
end;
$$;

create table opencharter_private.agent_run_invocations (
  company_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  fence_digest bytea not null check (octet_length(fence_digest) = 32),
  expires_at timestamptz not null check (isfinite(expires_at)),
  session_id uuid,
  job_id uuid,
  job_attempt integer,
  primary key (company_id, run_id),
  foreign key (company_id, run_id) references opencharter_private.agent_runs (company_id, id),
  foreign key (company_id, job_id) references opencharter_private.agent_jobs (company_id, id),
  check (
    (session_id is not null and job_id is null and job_attempt is null)
    or (session_id is null and job_id is not null and job_attempt between 1 and 4 and job_attempt is not null)
  )
);

alter table opencharter_private.agent_run_invocations enable row level security;
revoke all on opencharter_private.agent_run_invocations from public, anon, authenticated, service_role;

create policy agent_run_invocations_read on opencharter_private.agent_run_invocations
  for select using (false);
create policy agent_run_invocations_create on opencharter_private.agent_run_invocations
  for insert with check (false);
create policy agent_run_invocations_change on opencharter_private.agent_run_invocations
  for update using (false) with check (false);
create policy agent_run_invocations_remove on opencharter_private.agent_run_invocations
  for delete using (false);

-- Both paths lock the run before accessing its invocation slot. Job authority
-- also locks the exact job, after the run and before the slot.
create function opencharter_private.lock_agent_invocation_authority(
  p_company_id uuid, p_run_id uuid, p_verified_claims jsonb, p_job_id uuid, p_lease_token uuid,
  out session_id uuid, out job_attempt integer, out authority_expires_at timestamptz
)
returns record
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  target opencharter_private.agent_runs;
  job opencharter_private.agent_jobs;
begin
  perform opencharter_private.require_agent_job_worker();

  if p_verified_claims is null and p_job_id is not null and p_lease_token is not null then
    job := opencharter_private.lock_agent_job_lease(p_company_id, p_run_id, p_job_id, p_lease_token);
    job_attempt := job.attempt;
    authority_expires_at := job.lease_expires_at;
    select r.* into target from opencharter_private.agent_runs as r
    where r.company_id = p_company_id and r.id = p_run_id;
  elsif p_verified_claims is not null and p_job_id is null and p_lease_token is null then
    select r.* into target from opencharter_private.agent_runs as r
    where r.company_id = p_company_id and r.id = p_run_id and r.run_kind = 'interactive'
      and to_jsonb(r.invocation_session_id) = (p_verified_claims -> 'session_id');
    if not found then
      raise exception 'Agent invocation unavailable' using errcode = 'P0002';
    end if;

    perform opencharter_private.require_interactive_agent_grant_from_claims(
      p_company_id, target.actor_id, target.membership_id, target.membership_updated_at,
      target.workspace_scope, target.task, p_verified_claims, true
    );
    select r.status into strict target.status from opencharter_private.agent_runs as r
    where r.company_id = p_company_id and r.id = p_run_id for no key update of r;
    perform opencharter_private.require_interactive_agent_grant_from_claims(
      p_company_id, target.actor_id, target.membership_id, target.membership_updated_at,
      target.workspace_scope, target.task, p_verified_claims, false
    );

    session_id := target.invocation_session_id;
    select s.not_after into strict authority_expires_at from auth.sessions as s
    where s.id = target.invocation_session_id and s.user_id = target.actor_id;
  else
    raise exception 'Agent invocation requires session claims or a job lease' using errcode = '22023';
  end if;

  if target.status is null or target.status not in ('queued', 'running')
    or authority_expires_at <= clock_timestamp() then
    raise exception 'Agent invocation unavailable' using errcode = 'P0002';
  end if;
end;
$$;

create function public.acquire_agent_invocation(
  p_company_id uuid, p_run_id uuid, p_fence uuid,
  p_verified_claims jsonb default null, p_job_id uuid default null, p_lease_token uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  authority record;
  owned opencharter_private.agent_run_invocations;
  digest bytea := sha256(uuid_send(p_fence));
  checked_at timestamptz;
begin
  select a.* into strict authority from opencharter_private.lock_agent_invocation_authority(
    p_company_id, p_run_id, p_verified_claims, p_job_id, p_lease_token
  ) as a;
  if p_fence is null then
    raise exception 'Agent invocation fence required' using errcode = '22023';
  end if;

  select i.* into owned from opencharter_private.agent_run_invocations as i
  where i.company_id = p_company_id and i.run_id = p_run_id;
  checked_at := clock_timestamp();
  if authority.authority_expires_at <= checked_at then
    raise exception 'Agent invocation unavailable' using errcode = 'P0002';
  end if;
  if owned.expires_at > checked_at then
    if (owned.fence_digest, owned.session_id, owned.job_id, owned.job_attempt) is distinct from
       (digest, authority.session_id, p_job_id, authority.job_attempt) then
      raise exception 'Agent invocation already held' using errcode = 'P0002';
    end if;
  else
    insert into opencharter_private.agent_run_invocations as i (
      company_id, run_id, fence_digest, expires_at, session_id, job_id, job_attempt
    ) values (
      p_company_id, p_run_id, digest,
      least(checked_at + interval '120 seconds', authority.authority_expires_at),
      authority.session_id, p_job_id, authority.job_attempt
    )
    on conflict (company_id, run_id) do update set
      id = excluded.id, fence_digest = excluded.fence_digest, expires_at = excluded.expires_at,
      session_id = excluded.session_id, job_id = excluded.job_id, job_attempt = excluded.job_attempt
    returning i.* into strict owned;

    update opencharter_private.agent_runs as r set status = 'running'
    where r.company_id = p_company_id and r.id = p_run_id and r.status = 'queued';
  end if;

  owned.expires_at := least(owned.expires_at, authority.authority_expires_at);
  if owned.expires_at <= clock_timestamp() then
    raise exception 'Agent invocation unavailable' using errcode = 'P0002';
  end if;
  return jsonb_build_object('company_id', p_company_id, 'run_id', p_run_id, 'job_id', p_job_id,
    'invocation_id', owned.id, 'expires_at', owned.expires_at);
end;
$$;

-- Future protected writes can keep these locks and recheck at the write boundary.
create function opencharter_private.lock_agent_invocation(
  p_company_id uuid, p_run_id uuid, p_invocation_id uuid, p_fence uuid,
  p_verified_claims jsonb, p_job_id uuid, p_lease_token uuid
)
returns opencharter_private.agent_run_invocations
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  authority record;
  owned opencharter_private.agent_run_invocations;
  checked_at timestamptz;
begin
  select a.* into strict authority from opencharter_private.lock_agent_invocation_authority(
    p_company_id, p_run_id, p_verified_claims, p_job_id, p_lease_token
  ) as a;
  select i.* into owned from opencharter_private.agent_run_invocations as i
  where i.company_id = p_company_id and i.run_id = p_run_id and i.id = p_invocation_id
    and i.fence_digest = sha256(uuid_send(p_fence))
    and i.session_id is not distinct from authority.session_id
    and i.job_id is not distinct from p_job_id
    and i.job_attempt is not distinct from authority.job_attempt;
  checked_at := clock_timestamp();
  if not found or owned.expires_at <= checked_at or authority.authority_expires_at <= checked_at then
    raise exception 'Agent invocation unavailable' using errcode = 'P0002';
  end if;
  -- An Auth session's cutoff can move earlier between worker requests.
  owned.expires_at := least(owned.expires_at, authority.authority_expires_at);
  return owned;
end;
$$;

create function public.verify_agent_invocation(
  p_company_id uuid, p_run_id uuid, p_invocation_id uuid, p_fence uuid,
  p_verified_claims jsonb default null, p_job_id uuid default null, p_lease_token uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  owned opencharter_private.agent_run_invocations;
begin
  owned := opencharter_private.lock_agent_invocation(
    p_company_id, p_run_id, p_invocation_id, p_fence, p_verified_claims, p_job_id, p_lease_token
  );
  return jsonb_build_object('company_id', owned.company_id, 'run_id', owned.run_id, 'job_id', owned.job_id,
    'invocation_id', owned.id, 'expires_at', owned.expires_at);
end;
$$;

create function public.release_agent_invocation(
  p_company_id uuid, p_run_id uuid, p_invocation_id uuid, p_fence uuid,
  p_verified_claims jsonb default null, p_job_id uuid default null, p_lease_token uuid default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  owned opencharter_private.agent_run_invocations;
begin
  owned := opencharter_private.lock_agent_invocation(
    p_company_id, p_run_id, p_invocation_id, p_fence, p_verified_claims, p_job_id, p_lease_token
  );
  delete from opencharter_private.agent_run_invocations as i
  where i.company_id = owned.company_id and i.run_id = owned.run_id and i.id = owned.id;
  if owned.expires_at <= clock_timestamp() then
    raise exception 'Agent invocation unavailable' using errcode = 'P0002';
  end if;
end;
$$;

create function public.finish_agent_invocation(
  p_company_id uuid, p_run_id uuid, p_invocation_id uuid, p_fence uuid, p_status text,
  p_verified_claims jsonb default null, p_job_id uuid default null, p_lease_token uuid default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  owned opencharter_private.agent_run_invocations;
begin
  owned := opencharter_private.lock_agent_invocation(
    p_company_id, p_run_id, p_invocation_id, p_fence, p_verified_claims, p_job_id, p_lease_token
  );
  if p_status is null or p_status not in ('succeeded', 'failed', 'cancelled') then
    raise exception 'Invalid agent invocation run status' using errcode = '22023';
  end if;
  -- T30 cannot reclaim or resolve a continuation on a failed or cancelled
  -- run. The run lock serializes this check with decision recording, sibling
  -- settlement and effect execution, including an execution whose response was lost.
  if p_status in ('failed', 'cancelled') and exists (
    select 1 from opencharter_private.agent_jobs as j
    where j.company_id = owned.company_id and j.run_id = owned.run_id
      and j.kind = 'action_resume' and j.status in ('queued', 'leased')
      and j.id is distinct from p_job_id
  ) then
    raise exception 'Agent invocation has unsettled continuations' using errcode = '55000';
  end if;
  if p_job_id is not null then
    -- T30 needs the nonterminal run. Settle this exact job first, in the same
    -- transaction as the terminal run status and invocation release.
    perform public.finish_agent_job(p_company_id, p_run_id, p_job_id, p_lease_token,
      case when p_status = 'succeeded' then 'complete' else 'fail' end);
  end if;
  update opencharter_private.agent_runs as r set status = p_status
  where r.company_id = owned.company_id and r.id = owned.run_id and r.status = 'running';
  if not found then
    raise exception 'Agent invocation unavailable' using errcode = 'P0002';
  end if;
  delete from opencharter_private.agent_run_invocations as i
  where i.company_id = owned.company_id and i.run_id = owned.run_id and i.id = owned.id;
  if owned.expires_at <= clock_timestamp() then
    raise exception 'Agent invocation unavailable' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function
  opencharter_private.lock_agent_invocation_authority(uuid, uuid, jsonb, uuid, uuid),
  opencharter_private.lock_agent_invocation(uuid, uuid, uuid, uuid, jsonb, uuid, uuid),
  public.acquire_agent_invocation(uuid, uuid, uuid, jsonb, uuid, uuid),
  public.verify_agent_invocation(uuid, uuid, uuid, uuid, jsonb, uuid, uuid),
  public.release_agent_invocation(uuid, uuid, uuid, uuid, jsonb, uuid, uuid),
  public.finish_agent_invocation(uuid, uuid, uuid, uuid, text, jsonb, uuid, uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.acquire_agent_invocation(uuid, uuid, uuid, jsonb, uuid, uuid),
  public.verify_agent_invocation(uuid, uuid, uuid, uuid, jsonb, uuid, uuid),
  public.release_agent_invocation(uuid, uuid, uuid, uuid, jsonb, uuid, uuid),
  public.finish_agent_invocation(uuid, uuid, uuid, uuid, text, jsonb, uuid, uuid)
to service_role;
