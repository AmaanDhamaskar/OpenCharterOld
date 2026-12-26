-- Keep both history paths on the same immutable journal and append rules.
-- The caller must hold current authority and the run's no-key-update lock.
create function opencharter_private.append_agent_history_event(
  p_company_id uuid, p_run_id uuid, p_sequence integer, p_payload_id uuid, p_purpose text, p_envelope jsonb
)
returns opencharter_private.agent_run_events
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  saved opencharter_private.agent_run_events;
  next_sequence bigint;
begin
  if p_sequence is null or p_sequence <= 0 or p_payload_id is null
    or p_purpose is null or p_purpose not in ('input', 'output', 'tool-request', 'tool-result', 'checkpoint')
    or not opencharter_private.valid_agent_envelope(p_envelope) then
    raise exception 'Invalid agent history event' using errcode = '22023';
  end if;

  select e.* into saved from opencharter_private.agent_run_events as e
  where e.company_id = p_company_id and e.payload_id = p_payload_id;

  if found then
    if (saved.run_id, saved.sequence, saved.purpose, saved.envelope)
      is distinct from (p_run_id, p_sequence, p_purpose, p_envelope) then
      raise exception 'Conflicting agent history event' using errcode = '23505';
    end if;
  else
    select coalesce(max(e.sequence), 0)::bigint + 1 into next_sequence
    from opencharter_private.agent_run_events as e
    where e.company_id = p_company_id and e.run_id = p_run_id;
    if p_sequence <> next_sequence then
      raise exception 'Unexpected agent history sequence' using errcode = '22023';
    end if;

    insert into opencharter_private.agent_run_events
      (company_id, run_id, sequence, payload_id, purpose, envelope)
    values (p_company_id, p_run_id, p_sequence, p_payload_id, p_purpose, p_envelope)
    on conflict on constraint agent_run_events_payload_key do nothing
    returning * into saved;
    if not found then
      -- A different run can race on the same company-scoped payload ID.
      raise exception 'Conflicting agent history event' using errcode = '23505';
    end if;
  end if;

  return saved;
end;
$$;

create function opencharter_private.read_agent_history_page(
  p_company_id uuid, p_run_id uuid, p_actor_id uuid, p_after_sequence integer, p_limit integer
)
returns table (
  company_id uuid, run_id uuid, sequence integer, payload_id uuid,
  purpose text, actor_id uuid, created_at timestamptz, envelope jsonb
)
language sql
set search_path = pg_catalog, pg_temp
as $$
  select e.company_id, e.run_id, e.sequence, e.payload_id,
    e.purpose, p_actor_id, e.created_at, e.envelope
  from opencharter_private.agent_run_events as e
  where e.company_id = p_company_id and e.run_id = p_run_id and e.sequence > p_after_sequence
  order by e.sequence
  limit p_limit;
$$;

create function opencharter_private.read_agent_history_manifest(
  p_company_id uuid, p_run_id uuid, p_after_sequence integer, p_through_sequence integer, p_limit integer
)
returns table (
  company_id uuid, run_id uuid, run_status text, committed_last_sequence integer,
  through_sequence integer, next_after_sequence integer, entries jsonb
)
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  page_last_sequence integer;
  expected_count integer;
begin
  -- Keep the run status, indexed head lookup and bounded page in one SQL snapshot.
  with head as (
    select r.status, coalesce((
      select e.sequence from opencharter_private.agent_run_events as e
      where e.company_id = r.company_id and e.run_id = r.id
      order by e.sequence desc
      limit 1
    ), 0) as last_sequence
    from opencharter_private.agent_runs as r
    where r.company_id = p_company_id and r.id = p_run_id
  )
  select h.status, h.last_sequence, coalesce(p_through_sequence, h.last_sequence),
    max(page.sequence), coalesce(jsonb_agg(
      jsonb_build_object('sequence', page.sequence, 'payload_id', page.payload_id, 'purpose', page.purpose)
      order by page.sequence
    ) filter (where page.sequence is not null), '[]'::jsonb)
  into strict run_status, committed_last_sequence, through_sequence, page_last_sequence, entries
  from head as h
  left join lateral (
    select e.sequence, e.payload_id, e.purpose
    from opencharter_private.agent_run_events as e
    where e.company_id = p_company_id and e.run_id = p_run_id
      and e.sequence > p_after_sequence and e.sequence <= coalesce(p_through_sequence, h.last_sequence)
    order by e.sequence
    limit p_limit
  ) as page on true
  group by h.status, h.last_sequence;

  if through_sequence > committed_last_sequence then
    raise exception 'Invalid agent journal manifest cursor' using errcode = '22023';
  end if;
  expected_count := least(p_limit, through_sequence - p_after_sequence);
  if jsonb_array_length(entries) <> expected_count
    or (expected_count > 0 and page_last_sequence <> p_after_sequence + expected_count) then
    raise exception 'Agent journal manifest has a sequence gap' using errcode = '55000';
  end if;

  company_id := p_company_id;
  run_id := p_run_id;
  if page_last_sequence < through_sequence then
    next_after_sequence := page_last_sequence;
  end if;
  return next;
end;
$$;

create or replace function public.append_agent_run_event(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_run_id uuid, p_verified_claims jsonb,
  p_sequence integer, p_payload_id uuid, p_purpose text, p_envelope jsonb
)
returns table (
  company_id uuid, run_id uuid, sequence integer, payload_id uuid,
  purpose text, actor_id uuid, created_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  saved opencharter_private.agent_run_events;
begin
  perform opencharter_private.require_agent_history_run(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_run_id, p_verified_claims, true
  );
  saved := opencharter_private.append_agent_history_event(
    p_company_id, p_run_id, p_sequence, p_payload_id, p_purpose, p_envelope
  );

  -- Recheck time-sensitive authority after envelope processing or a unique-key wait.
  perform opencharter_private.require_interactive_agent_grant_from_claims(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_verified_claims, false
  );
  return query select saved.company_id, saved.run_id, saved.sequence, saved.payload_id,
    saved.purpose, p_actor_id, saved.created_at;
end;
$$;

create or replace function public.read_agent_run_events(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_run_id uuid, p_verified_claims jsonb,
  p_after_sequence integer, p_limit integer
)
returns table (
  company_id uuid, run_id uuid, sequence integer, payload_id uuid,
  purpose text, actor_id uuid, created_at timestamptz, envelope jsonb
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_after_sequence is null or p_after_sequence < 0 or p_limit is null or p_limit not between 1 and 4 then
    raise exception 'Invalid agent history page' using errcode = '22023';
  end if;

  perform opencharter_private.require_agent_history_run(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_run_id, p_verified_claims, false
  );
  return query select * from opencharter_private.read_agent_history_page(
    p_company_id, p_run_id, p_actor_id, p_after_sequence, p_limit
  );
end;
$$;

create or replace function public.read_agent_run_manifest(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_run_id uuid, p_verified_claims jsonb,
  p_after_sequence integer, p_through_sequence integer, p_limit integer
)
returns table (
  company_id uuid, run_id uuid, run_status text, committed_last_sequence integer,
  through_sequence integer, next_after_sequence integer, entries jsonb
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_after_sequence is null or p_after_sequence < 0
    or p_limit is null or p_limit not between 1 and 100
    or (p_through_sequence is null and p_after_sequence <> 0)
    or p_through_sequence < p_after_sequence then
    raise exception 'Invalid agent journal manifest cursor' using errcode = '22023';
  end if;

  perform opencharter_private.require_agent_history_run(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_run_id, p_verified_claims, false
  );

  return query select * from opencharter_private.read_agent_history_manifest(
    p_company_id, p_run_id, p_after_sequence, p_through_sequence, p_limit
  );

  -- Membership, account and session rows stay locked, but session time can elapse.
  perform opencharter_private.require_interactive_agent_grant_from_claims(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_verified_claims, false
  );
end;
$$;

-- The existing T77 lock owns the run and the current T30 job attempt. For a
-- sweep it also holds the matching T83 enrollment, grant and account locks.
create function opencharter_private.lock_agent_job_history(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid,
  p_invocation_id uuid, p_fence uuid, p_action_id uuid, p_decision_id uuid,
  out actor_id uuid, out expires_at timestamptz
)
returns record
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  owned opencharter_private.agent_run_invocations;
  job_kind text;
  decision_id uuid;
  resolved jsonb;
begin
  owned := opencharter_private.lock_agent_invocation(
    p_company_id, p_run_id, p_invocation_id, p_fence, null, p_job_id, p_lease_token
  );
  select j.kind, j.decision_id, r.actor_id into strict job_kind, decision_id, actor_id
  from opencharter_private.agent_jobs as j
  join opencharter_private.agent_runs as r on r.company_id = j.company_id and r.id = j.run_id
  where j.company_id = p_company_id and j.run_id = p_run_id and j.id = p_job_id;

  if job_kind = 'action_resume' then
    if p_action_id is null or p_decision_id is null or p_decision_id is distinct from decision_id then
      raise exception 'Agent job history unavailable' using errcode = 'P0002';
    end if;
    resolved := public.resolve_agent_action_job(p_company_id, p_run_id, p_job_id, p_lease_token);
    if (resolved ->> 'action_id')::uuid is distinct from p_action_id then
      raise exception 'Agent job history unavailable' using errcode = 'P0002';
    end if;
  elsif job_kind not in ('record_integrity_sweep', 'compliance_sweep')
    or p_action_id is not null or p_decision_id is not null then
    raise exception 'Agent job history unavailable' using errcode = 'P0002';
  end if;
  expires_at := owned.expires_at;
end;
$$;

create function public.append_agent_job_event(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid,
  p_invocation_id uuid, p_fence uuid, p_action_id uuid, p_decision_id uuid,
  p_sequence integer, p_payload_id uuid, p_purpose text, p_envelope jsonb
)
returns table (
  company_id uuid, run_id uuid, sequence integer, payload_id uuid,
  purpose text, actor_id uuid, created_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  authority record;
  saved opencharter_private.agent_run_events;
begin
  select a.* into strict authority from opencharter_private.lock_agent_job_history(
    p_company_id, p_run_id, p_job_id, p_lease_token,
    p_invocation_id, p_fence, p_action_id, p_decision_id
  ) as a;
  -- A recorded decision permits checkpoint recovery and an outcome. It does
  -- not authorize a new input, tool exchange, model call or effect.
  if p_decision_id is not null and p_purpose not in ('checkpoint', 'output') then
    raise exception 'Agent job history purpose unavailable' using errcode = '42501';
  end if;

  saved := opencharter_private.append_agent_history_event(
    p_company_id, p_run_id, p_sequence, p_payload_id, p_purpose, p_envelope
  );

  -- The locks still protect the authority and its bindings. A payload-key
  -- wait or envelope processing can run beyond the lease or invocation deadline.
  if authority.expires_at <= clock_timestamp() then
    raise exception 'Agent job history unavailable' using errcode = 'P0002';
  end if;
  return query select saved.company_id, saved.run_id, saved.sequence, saved.payload_id,
    saved.purpose, authority.actor_id, saved.created_at;
end;
$$;

create function public.read_agent_job_events(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid,
  p_invocation_id uuid, p_fence uuid, p_action_id uuid, p_decision_id uuid,
  p_after_sequence integer, p_limit integer
)
returns table (
  company_id uuid, run_id uuid, sequence integer, payload_id uuid,
  purpose text, actor_id uuid, created_at timestamptz, envelope jsonb
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  authority record;
begin
  if p_after_sequence is null or p_after_sequence < 0 or p_limit is null or p_limit not between 1 and 4 then
    raise exception 'Invalid agent history page' using errcode = '22023';
  end if;

  select a.* into strict authority from opencharter_private.lock_agent_job_history(
    p_company_id, p_run_id, p_job_id, p_lease_token,
    p_invocation_id, p_fence, p_action_id, p_decision_id
  ) as a;
  return query select * from opencharter_private.read_agent_history_page(
    p_company_id, p_run_id, authority.actor_id, p_after_sequence, p_limit
  );
  if authority.expires_at <= clock_timestamp() then
    raise exception 'Agent job history unavailable' using errcode = 'P0002';
  end if;
end;
$$;

create function public.read_agent_job_manifest(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid,
  p_invocation_id uuid, p_fence uuid, p_action_id uuid, p_decision_id uuid,
  p_after_sequence integer, p_through_sequence integer, p_limit integer
)
returns table (
  company_id uuid, run_id uuid, run_status text, committed_last_sequence integer,
  through_sequence integer, next_after_sequence integer, entries jsonb
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  authority record;
begin
  if p_after_sequence is null or p_after_sequence < 0
    or p_limit is null or p_limit not between 1 and 100
    or (p_through_sequence is null and p_after_sequence <> 0)
    or p_through_sequence < p_after_sequence then
    raise exception 'Invalid agent journal manifest cursor' using errcode = '22023';
  end if;

  select a.* into strict authority from opencharter_private.lock_agent_job_history(
    p_company_id, p_run_id, p_job_id, p_lease_token,
    p_invocation_id, p_fence, p_action_id, p_decision_id
  ) as a;
  return query select * from opencharter_private.read_agent_history_manifest(
    p_company_id, p_run_id, p_after_sequence, p_through_sequence, p_limit
  );
  if authority.expires_at <= clock_timestamp() then
    raise exception 'Agent job history unavailable' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function
  opencharter_private.append_agent_history_event(uuid, uuid, integer, uuid, text, jsonb),
  opencharter_private.read_agent_history_page(uuid, uuid, uuid, integer, integer),
  opencharter_private.read_agent_history_manifest(uuid, uuid, integer, integer, integer),
  opencharter_private.lock_agent_job_history(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid),
  public.append_agent_job_event(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, integer, uuid, text, jsonb),
  public.read_agent_job_events(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, integer, integer),
  public.read_agent_job_manifest(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, integer, integer, integer)
from public, anon, authenticated, service_role;

grant execute on function
  public.append_agent_job_event(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, integer, uuid, text, jsonb),
  public.read_agent_job_events(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, integer, integer),
  public.read_agent_job_manifest(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, integer, integer, integer)
to service_role;
