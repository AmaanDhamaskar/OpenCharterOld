-- Journal callers use the canonical Vault row through service-only entry points.
create function opencharter_private.resolve_agent_journal_key(
  p_company_id uuid, p_actor_id uuid, p_wrapped_key jsonb
)
returns jsonb
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  stored_key jsonb;
  master_version numeric;
begin
  if p_wrapped_key is not null then
    if jsonb_typeof(p_wrapped_key -> 'masterKeyVersion') is distinct from 'number' then
      raise exception 'Invalid wrapped company key' using errcode = '22023';
    end if;
    master_version := (p_wrapped_key ->> 'masterKeyVersion')::numeric;

    -- Reuse the canonical Base64url validation, with the 32-byte wrap length.
    if master_version not between 1 and 9007199254740991
      or mod(master_version, 1) <> 0
      or octet_length(p_wrapped_key ->> 'ciphertext') is distinct from 43
      or not opencharter_private.valid_agent_envelope(p_wrapped_key - 'masterKeyVersion') then
      raise exception 'Invalid wrapped company key' using errcode = '22023';
    end if;
  end if;

  select k.wrapped_key into stored_key
  from public.company_keys as k where k.company_id = p_company_id;
  if found then
    return stored_key;
  end if;

  -- The caller holds an exclusive company row lock when it supplies a
  -- candidate. Both history append paths take a company key-share lock.
  if p_wrapped_key is null or exists (
    select 1 from opencharter_private.agent_run_events as e where e.company_id = p_company_id
  ) then
    raise exception 'Agent journal key unavailable' using errcode = 'P0002';
  end if;

  -- Keep the same insert-only conflict handling as Vault. A fresh statement
  -- can see the canonical winner after a unique-index wait at READ COMMITTED.
  insert into public.company_keys as k (company_id, wrapped_key, created_by)
  values (p_company_id, p_wrapped_key, p_actor_id)
  on conflict (company_id) do nothing
  returning k.wrapped_key into stored_key;
  if not found then
    select k.wrapped_key into strict stored_key
    from public.company_keys as k where k.company_id = p_company_id;
  end if;
  return stored_key;
exception when check_violation then
  raise exception 'Invalid wrapped company key' using errcode = '22023';
end;
$$;

create function public.resolve_agent_run_journal_key(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_run_id uuid, p_verified_claims jsonb,
  p_invocation_id uuid default null, p_fence uuid default null, p_wrapped_key jsonb default null
)
returns table (company_id uuid, run_id uuid, wrapped_key jsonb)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  owned opencharter_private.agent_run_invocations;
  target opencharter_private.agent_runs;
  stored_key jsonb;
begin
  perform opencharter_private.require_agent_job_worker();
  if (p_invocation_id is null) <> (p_fence is null) then
    raise exception 'Invalid agent journal invocation binding' using errcode = '22023';
  end if;
  if p_wrapped_key is not null then
    if p_invocation_id is null then
      raise exception 'Agent journal initialization requires an active invocation' using errcode = '42501';
    end if;

    -- Order initialization before company-scoped appends and Vault writes.
    -- Take the company lock before the membership, session and run locks.
    perform 1 from public.companies as c where c.id = p_company_id for update of c;
  end if;

  if p_invocation_id is not null then
    -- T77 locks the run for update before T105 takes a share lock on it.
    owned := opencharter_private.lock_agent_invocation(
      p_company_id, p_run_id, p_invocation_id, p_fence, p_verified_claims, null, null
    );
  end if;
  target := opencharter_private.lock_agent_history_binding(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_run_id, p_verified_claims, false
  );
  stored_key := opencharter_private.resolve_agent_journal_key(target.company_id, target.actor_id, p_wrapped_key);

  -- Grant and provenance locks are held to commit. Session and invocation
  -- deadlines can still pass while resolving or inserting the key.
  perform opencharter_private.require_interactive_agent_grant_from_claims(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_verified_claims, false
  );
  if p_invocation_id is not null and owned.expires_at <= clock_timestamp() then
    raise exception 'Agent invocation unavailable' using errcode = 'P0002';
  end if;
  return query select target.company_id, target.id, stored_key;
end;
$$;

create function public.resolve_agent_job_journal_key(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid,
  p_invocation_id uuid, p_fence uuid, p_action_id uuid, p_decision_id uuid,
  p_wrapped_key jsonb default null
)
returns table (company_id uuid, run_id uuid, wrapped_key jsonb)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  authority record;
  stored_key jsonb;
begin
  perform opencharter_private.require_agent_job_worker();
  if p_wrapped_key is not null and p_action_id is null and p_decision_id is null then
    -- Match the company-first order of the enrollment and run locks below.
    perform 1 from public.companies as c where c.id = p_company_id for update of c;
  end if;

  select a.* into strict authority from opencharter_private.lock_agent_job_history(
    p_company_id, p_run_id, p_job_id, p_lease_token, p_invocation_id, p_fence, p_action_id, p_decision_id
  ) as a;
  if p_wrapped_key is not null and p_decision_id is not null then
    raise exception 'Agent journal initialization requires a sweep or the original session' using errcode = '42501';
  end if;
  stored_key := opencharter_private.resolve_agent_journal_key(p_company_id, authority.actor_id, p_wrapped_key);

  -- T55 holds the enrollment or decision, run, and lease authority through
  -- this check. T77 bounds the returned cutoff by both lease and invocation.
  if authority.expires_at <= clock_timestamp() then
    raise exception 'Agent job history unavailable' using errcode = 'P0002';
  end if;
  return query select p_company_id, p_run_id, stored_key;
end;
$$;

revoke all on function
  opencharter_private.resolve_agent_journal_key(uuid, uuid, jsonb),
  public.resolve_agent_run_journal_key(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, uuid, uuid, jsonb),
  public.resolve_agent_job_journal_key(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  public.resolve_agent_run_journal_key(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, uuid, uuid, jsonb),
  public.resolve_agent_job_journal_key(uuid, uuid, uuid, uuid, uuid, uuid, uuid, uuid, jsonb)
to service_role;
