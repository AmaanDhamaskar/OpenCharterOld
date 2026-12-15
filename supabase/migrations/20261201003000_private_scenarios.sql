-- The worker validates the engine-specific inputs. This check only fixes the
-- envelope shape and bounds the canonical JSONB representation.
create function opencharter_private.valid_scenario_envelope(p_envelope jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case when jsonb_typeof(p_envelope) = 'object' then coalesce(
    p_envelope - array['version', 'engine_version', 'inputs'] = '{}'::jsonb
    and p_envelope -> 'version' = '1'::jsonb
    and jsonb_typeof(p_envelope -> 'engine_version') = 'string'
    and (p_envelope ->> 'engine_version') collate "C" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'
    and jsonb_typeof(p_envelope -> 'inputs') = 'object'
    and octet_length(p_envelope::text) <= 65536,
    false
  ) else false end;
$$;

create table public.scenarios (
  company_id uuid not null references public.companies (id),
  id uuid not null default gen_random_uuid(),
  owner_id uuid not null,
  owner_membership_id uuid not null,
  owner_membership_updated_at timestamptz not null check (isfinite(owner_membership_updated_at)),
  submission_id uuid not null,
  name text not null check (
    char_length(name) between 1 and 120 and name collate "C" = btrim(name)
      and name collate "C" !~ '[[:cntrl:]]'
  ),
  ledger_revision bigint not null check (ledger_revision >= 0),
  envelope jsonb not null check (opencharter_private.valid_scenario_envelope(envelope)),
  created_at timestamptz not null default clock_timestamp(),
  primary key (company_id, id),
  unique (company_id, owner_membership_id, submission_id)
);

create index scenarios_owner_list_idx on public.scenarios (company_id, owner_membership_id, id);

alter table public.scenarios enable row level security;
revoke all on public.scenarios from public, anon, authenticated, service_role;

create policy scenarios_read on public.scenarios for select using (false);
create policy scenarios_create on public.scenarios for insert with check (false);
create policy scenarios_change on public.scenarios for update using (false) with check (false);
create policy scenarios_remove on public.scenarios for delete using (false);

-- Positive revisions resolve to the immutable journal in the same company.
-- Keep the journal's own append-only guards responsible for rejecting mutations.
create function opencharter_private.check_scenario_source()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.ledger_revision > 0 and not exists (
    select 1 from public.equity_postings as p
    where p.company_id = new.company_id and p.ledger_revision = new.ledger_revision
  ) then
    raise exception 'Private scenario source revision unavailable' using errcode = '23503';
  end if;
  return new;
end;
$$;

create trigger scenarios_source_exists before insert on public.scenarios
  for each row execute function opencharter_private.check_scenario_source();

create trigger scenarios_append_only before update or delete or truncate on public.scenarios
  for each statement execute function opencharter_private.reject_history_mutation();

-- Here, unlike legacy ledger RPCs, an explicit boolean false is required.
create function opencharter_private.require_scenario_session(p_actor_id uuid, p_claims jsonb)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_actor_id is null or p_claims -> 'sub' is distinct from to_jsonb(p_actor_id)
    or p_claims -> 'is_anonymous' is distinct from 'false'::jsonb then
    raise exception 'Private scenario authority unavailable' using errcode = '42501';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Private scenarios require read committed isolation' using errcode = '25000';
  end if;
end;
$$;

create function opencharter_private.lock_scenario_grant(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  -- Use the same admin/Equity-member predicate as the T04 proposal capability.
  perform 1 from public.memberships as m
  join auth.users as u on u.id = m.user_id
  where m.company_id = p_company_id and m.user_id = p_actor_id
    and opencharter_private.equity_proposal_grant_matches(m, p_membership_id, p_membership_updated_at)
    and u.email_confirmed_at is not null and not u.is_anonymous and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= clock_timestamp())
  for share of m, u;
  if not found then
    raise exception 'Private scenario authority unavailable' using errcode = '42501';
  end if;
end;
$$;

create function opencharter_private.audit_scenario_access(
  p_company_id uuid, p_actor_id uuid, p_action text, p_resource_type text, p_resource_id uuid
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  insert into public.audit_log (company_id, action, resource_type, resource_id, created_by)
  values (p_company_id, p_action, p_resource_type, p_resource_id, p_actor_id);
  if not found then raise exception 'Scenario audit did not write a row'; end if;
exception
  when serialization_failure or deadlock_detected then
    raise exception 'Private scenario transaction retry required' using errcode = sqlstate;
  when others then
    raise exception 'Private scenario audit unavailable' using errcode = 'P0001';
end;
$$;

create function public.save_private_scenario(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_verified_claims jsonb, p_submission_id uuid, p_name text, p_ledger_revision bigint, p_envelope jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved public.scenarios;
begin
  -- Only the trusted worker may pass verified claims from the original bearer.
  perform opencharter_private.require_scenario_session(p_actor_id, p_verified_claims);
  if p_submission_id is null or p_name is null or char_length(p_name) not between 1 and 120
    or p_name collate "C" <> btrim(p_name) or p_name collate "C" ~ '[[:cntrl:]]'
    or p_ledger_revision is null or p_ledger_revision < 0
    or not opencharter_private.valid_scenario_envelope(p_envelope) then
    raise exception 'Invalid private scenario' using errcode = '22023';
  end if;

  -- Follow the posting lock order. A fresh statement snapshot after the lock
  -- covers concurrent first postings as well as updates to an existing head.
  perform 1 from public.companies where id = p_company_id for no key update;
  perform opencharter_private.lock_scenario_grant(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at
  );
  if p_ledger_revision <> opencharter_private.equity_read_head(p_company_id) then
    raise exception 'Private scenario source revision changed' using errcode = 'P0002';
  end if;

  select s.* into saved from public.scenarios as s
  where s.company_id = p_company_id and s.owner_membership_id = p_membership_id
    and s.submission_id = p_submission_id;
  if found then
    if saved.owner_id is distinct from p_actor_id
      or saved.owner_membership_updated_at is distinct from p_membership_updated_at
      or saved.name collate "C" is distinct from p_name
      or saved.ledger_revision <> p_ledger_revision or saved.envelope <> p_envelope then
      raise exception 'Private scenario submission conflict' using errcode = '23505';
    end if;
    return saved.id;
  end if;

  insert into public.scenarios (
    company_id, owner_id, owner_membership_id, owner_membership_updated_at, submission_id,
    name, ledger_revision, envelope
  ) values (
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_submission_id,
    p_name, p_ledger_revision, p_envelope
  ) returning id into strict saved.id;
  perform opencharter_private.audit_scenario_access(
    p_company_id, p_actor_id, 'equity.scenario.saved', 'equity_scenario', saved.id
  );
  return saved.id;
end;
$$;

create function public.list_private_scenarios(
  p_company_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz, p_after_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  actor uuid := auth.uid();
  scenarios jsonb;
begin
  perform opencharter_private.require_scenario_session(actor, auth.jwt());
  perform opencharter_private.lock_scenario_grant(
    p_company_id, actor, p_membership_id, p_membership_updated_at
  );
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', page.id, 'name', page.name, 'ledger_revision', page.ledger_revision::text,
    'created_at', page.created_at
  ) order by page.id), '[]'::jsonb) into scenarios
  from (
    select s.id, s.name, s.ledger_revision, s.created_at from public.scenarios as s
    where s.company_id = p_company_id and s.owner_id = actor and s.owner_membership_id = p_membership_id
      and (p_after_id is null or s.id > p_after_id)
    order by s.id
    limit 100
  ) as page;
  perform opencharter_private.audit_scenario_access(
    p_company_id, actor, 'equity.scenario.listed', 'equity_scenario_collection', p_company_id
  );
  return scenarios;
end;
$$;

create function public.open_private_scenario(
  p_company_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz, p_scenario_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  actor uuid := auth.uid();
  saved public.scenarios;
begin
  perform opencharter_private.require_scenario_session(actor, auth.jwt());
  perform opencharter_private.lock_scenario_grant(
    p_company_id, actor, p_membership_id, p_membership_updated_at
  );
  select s.* into saved from public.scenarios as s
  where s.company_id = p_company_id and s.owner_id = actor and s.owner_membership_id = p_membership_id
    and s.id = p_scenario_id;
  if not found then
    raise exception 'Private scenario unavailable' using errcode = 'P0002';
  end if;
  perform opencharter_private.audit_scenario_access(
    p_company_id, actor, 'equity.scenario.opened', 'equity_scenario', saved.id
  );
  return jsonb_build_object(
    'id', saved.id, 'name', saved.name, 'ledger_revision', saved.ledger_revision::text,
    'created_at', saved.created_at, 'envelope', saved.envelope
  );
end;
$$;

revoke all on function
  opencharter_private.valid_scenario_envelope(jsonb),
  opencharter_private.check_scenario_source(),
  opencharter_private.require_scenario_session(uuid, jsonb),
  opencharter_private.lock_scenario_grant(uuid, uuid, uuid, timestamptz),
  opencharter_private.audit_scenario_access(uuid, uuid, text, text, uuid),
  public.save_private_scenario(uuid, uuid, uuid, timestamptz, jsonb, uuid, text, bigint, jsonb),
  public.list_private_scenarios(uuid, uuid, timestamptz, uuid),
  public.open_private_scenario(uuid, uuid, timestamptz, uuid)
from public, anon, authenticated, service_role;

grant execute on function public.save_private_scenario(uuid, uuid, uuid, timestamptz, jsonb, uuid, text, bigint, jsonb)
to service_role;
grant execute on function
  public.list_private_scenarios(uuid, uuid, timestamptz, uuid),
  public.open_private_scenario(uuid, uuid, timestamptz, uuid)
to authenticated;
