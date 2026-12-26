-- Reuse the same locked live grant check for authenticated run RPCs and the
-- worker. Only the worker entry points accept independently verified claims.
create function opencharter_private.require_interactive_agent_grant_from_claims(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_verified_claims jsonb, p_lock_company boolean
)
returns uuid
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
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
    or (p_verified_claims -> 'sub') is distinct from to_jsonb(p_actor_id)
    or (p_verified_claims ->> 'role') is distinct from 'authenticated'
    or (p_verified_claims -> 'is_anonymous') is distinct from 'false'::jsonb
    or coalesce((p_verified_claims ->> 'session_id') !~
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', true) then
    raise exception 'Agent run authority unavailable' using errcode = '42501';
  end if;
  session_id := (p_verified_claims ->> 'session_id')::uuid;

  if p_lock_company then
    -- Grant mutations lock the company before membership. Take the same path
    -- before acquiring locks on the membership, account, session or run.
    -- Require the actor's exact grant before waiting on the tenant's row.
    perform 1 from public.companies as c
    where c.id = p_company_id and exists (
      select 1 from public.memberships as m
      where m.company_id = c.id and m.user_id = p_actor_id
        and m.id = p_membership_id and m.updated_at = p_membership_updated_at
    )
    for key share of c;
    if not found then
      raise exception 'Agent run authority unavailable' using errcode = '42501';
    end if;
  end if;

  -- Match the core interactive catalogue and the database's role ceilings.
  perform 1 from public.memberships as m
  where m.company_id = p_company_id and m.user_id = p_actor_id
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
  from auth.users as u where u.id = p_actor_id for share of u;
  if verified_account is distinct from true then
    raise exception 'Agent run authority unavailable' using errcode = '42501';
  end if;

  select s.not_after into session_expiry
  from auth.sessions as s where s.id = session_id and s.user_id = p_actor_id for share of s;
  checked_at := clock_timestamp();
  if not found or ban_expiry > checked_at or session_expiry <= checked_at then
    raise exception 'Agent run authority unavailable' using errcode = '42501';
  end if;
  return p_actor_id;
end;
$$;

create or replace function opencharter_private.require_interactive_agent_grant(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_lock_company boolean default false
)
returns uuid
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_actor_id is null or (auth.jwt() -> 'sub') is distinct from to_jsonb(p_actor_id)
    or auth.uid() is distinct from p_actor_id then
    raise exception 'Agent run authority unavailable' using errcode = '42501';
  end if;
  return opencharter_private.require_interactive_agent_grant_from_claims(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    auth.jwt(), p_lock_company
  );
end;
$$;

-- Match the version, exact field set and canonical unpadded Base64url used
-- by sealAgentPayload. Check bounds before scanning the contents.
create function opencharter_private.valid_agent_envelope(p_envelope jsonb)
returns boolean
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  nonce text;
  ciphertext text;
  tag text;
  alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
begin
  if jsonb_typeof(p_envelope) is distinct from 'object' then
    return false;
  end if;
  if p_envelope - array['formatVersion', 'nonce', 'ciphertext', 'tag'] <> '{}'::jsonb
    or (p_envelope -> 'formatVersion') is distinct from '1'::jsonb
    or jsonb_typeof(p_envelope -> 'nonce') is distinct from 'string'
    or jsonb_typeof(p_envelope -> 'ciphertext') is distinct from 'string'
    or jsonb_typeof(p_envelope -> 'tag') is distinct from 'string' then
    return false;
  end if;

  nonce := p_envelope ->> 'nonce';
  ciphertext := p_envelope ->> 'ciphertext';
  tag := p_envelope ->> 'tag';
  if octet_length(nonce) <> 16 or octet_length(tag) <> 22
    or octet_length(ciphertext) > 11184811 then
    return false;
  end if;

  return translate(nonce || tag || ciphertext, alphabet, '') = ''
    and right(tag, 1) collate "C" ~ '^[AQgw]$'
    and case octet_length(ciphertext) % 4
      when 0 then true
      when 2 then right(ciphertext, 1) collate "C" ~ '^[AQgw]$'
      when 3 then right(ciphertext, 1) collate "C" ~ '^[AEIMQUYcgkosw048]$'
      else false
    end;
end;
$$;

create table opencharter_private.agent_run_events (
  company_id uuid not null,
  run_id uuid not null,
  sequence integer not null check (sequence > 0),
  payload_id uuid not null,
  purpose text not null check (purpose in ('input', 'output', 'tool-request', 'tool-result', 'checkpoint')),
  envelope jsonb not null check (opencharter_private.valid_agent_envelope(envelope)),
  created_at timestamptz not null default clock_timestamp() check (isfinite(created_at)),
  primary key (company_id, run_id, sequence),
  constraint agent_run_events_payload_key unique (company_id, payload_id),
  foreign key (company_id, run_id) references opencharter_private.agent_runs (company_id, id)
);

alter table opencharter_private.agent_run_events enable row level security;
revoke all on opencharter_private.agent_run_events from public, anon, authenticated, service_role;

create policy agent_run_events_read on opencharter_private.agent_run_events for select using (false);
create policy agent_run_events_create on opencharter_private.agent_run_events for insert with check (false);
create policy agent_run_events_change on opencharter_private.agent_run_events
  for update using (false) with check (false);
create policy agent_run_events_remove on opencharter_private.agent_run_events for delete using (false);

create trigger agent_run_events_keep_history before update or delete on opencharter_private.agent_run_events
  for each row execute function opencharter_private.reject_history_mutation();
create trigger agent_run_events_keep_history_on_truncate before truncate on opencharter_private.agent_run_events
  for each statement execute function opencharter_private.reject_history_mutation();

create function opencharter_private.require_agent_history_run(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_run_id uuid, p_verified_claims jsonb, p_append boolean
)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  run_status text;
begin
  perform opencharter_private.require_interactive_agent_grant_from_claims(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_verified_claims, p_append
  );

  -- The exact binding stays immutable for the life of the registry row.
  perform 1 from opencharter_private.agent_runs as r
  where r.company_id = p_company_id and r.id = p_run_id and r.actor_id = p_actor_id
    and r.membership_id = p_membership_id and r.membership_updated_at = p_membership_updated_at
    and r.workspace_scope = p_workspace_scope and r.run_kind = 'interactive' and r.task = p_task;
  if not found then
    raise exception 'Agent history run unavailable' using errcode = '42501';
  end if;

  if p_append then
    -- Company, membership, user and session precede the run lock. Serialize
    -- sequence allocation and appends against concurrent run state updates.
    select r.status into strict run_status from opencharter_private.agent_runs as r
    where r.company_id = p_company_id and r.id = p_run_id for no key update of r;
    if run_status not in ('queued', 'running') then
      raise exception 'Agent history run unavailable' using errcode = '42501';
    end if;
    -- The run lock can wait long enough for a held session to expire.
    perform opencharter_private.require_interactive_agent_grant_from_claims(
      p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
      p_verified_claims, false
    );
  end if;
end;
$$;

create function public.append_agent_run_event(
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
  next_sequence bigint;
begin
  perform opencharter_private.require_agent_history_run(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_run_id, p_verified_claims, true
  );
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

  -- Recheck time-sensitive authority after envelope processing or a unique-key wait.
  perform opencharter_private.require_interactive_agent_grant_from_claims(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_verified_claims, false
  );
  return query select saved.company_id, saved.run_id, saved.sequence, saved.payload_id,
    saved.purpose, p_actor_id, saved.created_at;
end;
$$;

create function public.read_agent_run_events(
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
  return query select e.company_id, e.run_id, e.sequence, e.payload_id,
    e.purpose, p_actor_id, e.created_at, e.envelope
  from opencharter_private.agent_run_events as e
  where e.company_id = p_company_id and e.run_id = p_run_id and e.sequence > p_after_sequence
  order by e.sequence
  limit p_limit;
end;
$$;

revoke all on function
  opencharter_private.valid_agent_envelope(jsonb),
  opencharter_private.require_interactive_agent_grant_from_claims(uuid, uuid, uuid, timestamptz, text, text, jsonb, boolean),
  opencharter_private.require_agent_history_run(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, boolean),
  public.append_agent_run_event(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, integer, uuid, text, jsonb),
  public.read_agent_run_events(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, integer, integer)
from public, anon, authenticated, service_role;

grant execute on function
  public.append_agent_run_event(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, integer, uuid, text, jsonb),
  public.read_agent_run_events(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, integer, integer)
to service_role;
