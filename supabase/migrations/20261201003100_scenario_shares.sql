-- Keep the exact owner authorization and the later decisions in append-only rows.
create table opencharter_private.scenario_share_requests (
  company_id uuid not null,
  id uuid not null,
  scenario_id uuid not null,
  owner_id uuid not null,
  owner_membership_id uuid not null,
  owner_membership_updated_at timestamptz not null,
  engine_version text not null,
  ledger_revision bigint not null,
  recipient_id uuid not null check (recipient_id <> owner_id),
  recipient_membership_id uuid not null,
  recipient_membership_updated_at timestamptz not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (company_id, id),
  foreign key (company_id, scenario_id) references public.scenarios (company_id, id),
  check (isfinite(expires_at) and expires_at > created_at)
);

create table opencharter_private.scenario_share_decisions (
  company_id uuid not null,
  request_id uuid not null,
  decision text not null check (decision in ('approve', 'revoke')),
  actor_id uuid not null,
  membership_id uuid not null,
  membership_updated_at timestamptz not null,
  decided_at timestamptz not null default clock_timestamp(),
  primary key (company_id, request_id, decision),
  foreign key (company_id, request_id) references opencharter_private.scenario_share_requests (company_id, id)
);

alter table opencharter_private.scenario_share_requests enable row level security;
alter table opencharter_private.scenario_share_decisions enable row level security;
revoke all on opencharter_private.scenario_share_requests, opencharter_private.scenario_share_decisions
  from public, anon, authenticated, service_role;

create policy scenario_share_requests_read on opencharter_private.scenario_share_requests for select using (false);
create policy scenario_share_requests_create on opencharter_private.scenario_share_requests for insert with check (false);
create policy scenario_share_requests_change on opencharter_private.scenario_share_requests for update using (false) with check (false);
create policy scenario_share_requests_remove on opencharter_private.scenario_share_requests for delete using (false);
create policy scenario_share_decisions_read on opencharter_private.scenario_share_decisions for select using (false);
create policy scenario_share_decisions_create on opencharter_private.scenario_share_decisions for insert with check (false);
create policy scenario_share_decisions_change on opencharter_private.scenario_share_decisions for update using (false) with check (false);
create policy scenario_share_decisions_remove on opencharter_private.scenario_share_decisions for delete using (false);

create trigger scenario_share_requests_append_only before update or delete or truncate
  on opencharter_private.scenario_share_requests
  for each statement execute function opencharter_private.reject_history_mutation();
create trigger scenario_share_decisions_append_only before update or delete or truncate
  on opencharter_private.scenario_share_decisions
  for each statement execute function opencharter_private.reject_history_mutation();

create function opencharter_private.lock_scenario_share_grant(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_admin_required boolean
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  grant_role text;
begin
  select m.role into grant_role from public.memberships as m
  join auth.users as u on u.id = m.user_id
  where m.company_id = p_company_id and m.user_id = p_actor_id
    and m.id = p_membership_id and m.updated_at = p_membership_updated_at
    and (m.role = 'admin' or (not p_admin_required and 'equity' = any (m.workspace_scopes)))
    and u.email_confirmed_at is not null and not u.is_anonymous and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= clock_timestamp())
  for share of m, u;
  if not found then
    raise exception 'Scenario share authority unavailable' using errcode = '42501';
  end if;
  return grant_role;
end;
$$;

create function opencharter_private.lock_scenario_share_actor(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_admin_required boolean
)
returns text
language plpgsql
set search_path = ''
as $$
begin
  perform opencharter_private.require_scenario_session(p_actor_id, auth.jwt());

  -- Check before queueing for the company lock, then recheck and hold the
  -- membership and Auth user rows through the transaction.
  perform 1 from public.memberships as m
  join auth.users as u on u.id = m.user_id
  where m.company_id = p_company_id and m.user_id = p_actor_id
    and m.id = p_membership_id and m.updated_at = p_membership_updated_at
    and (m.role = 'admin' or (not p_admin_required and 'equity' = any (m.workspace_scopes)))
    and u.email_confirmed_at is not null and not u.is_anonymous and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= clock_timestamp());
  if not found then
    raise exception 'Scenario share authority unavailable' using errcode = '42501';
  end if;

  -- Serializes request, approval, revocation and disclosure in this tenant.
  -- Each subsequent statement gets a fresh snapshot at READ COMMITTED.
  perform 1 from public.companies where id = p_company_id for no key update;
  return opencharter_private.lock_scenario_share_grant(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_admin_required
  );
end;
$$;

create function opencharter_private.scenario_share_request(
  p_company_id uuid, p_request_id uuid
)
returns opencharter_private.scenario_share_requests
language plpgsql
set search_path = ''
as $$
declare
  share_row opencharter_private.scenario_share_requests;
begin
  select * into share_row from opencharter_private.scenario_share_requests
  where company_id = p_company_id and id = p_request_id;
  if not found then
    raise exception 'Scenario share unavailable' using errcode = 'P0002';
  end if;
  return share_row;
end;
$$;

create function opencharter_private.require_live_scenario_share(
  p_share opencharter_private.scenario_share_requests
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_share.expires_at <= clock_timestamp() or exists (
    select 1 from opencharter_private.scenario_share_decisions
    where company_id = p_share.company_id and request_id = p_share.id and decision = 'revoke'
  ) then
    raise exception 'Scenario share unavailable' using errcode = 'P0002';
  end if;
end;
$$;

create function public.request_scenario_share(
  p_company_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_request_id uuid, p_scenario_id uuid, p_engine_version text, p_ledger_revision bigint,
  p_recipient_id uuid, p_recipient_membership_id uuid, p_recipient_membership_updated_at timestamptz,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  actor uuid := auth.uid();
  snapshot public.scenarios;
  share_row opencharter_private.scenario_share_requests;
begin
  perform opencharter_private.lock_scenario_share_actor(
    p_company_id, actor, p_membership_id, p_membership_updated_at, false
  );
  perform opencharter_private.lock_scenario_grant(p_company_id, actor, p_membership_id, p_membership_updated_at);
  if p_request_id is null or p_recipient_id is null or p_recipient_id = actor
    or p_expires_at is null or not isfinite(p_expires_at) then
    raise exception 'Invalid scenario share request' using errcode = '22023';
  end if;

  select s.* into snapshot from public.scenarios as s
  where s.company_id = p_company_id and s.id = p_scenario_id
    and s.owner_id = actor and s.owner_membership_id = p_membership_id
    and s.ledger_revision = p_ledger_revision
    and (s.envelope ->> 'engine_version') collate "C" = p_engine_version;
  if not found then
    raise exception 'Scenario share unavailable' using errcode = 'P0002';
  end if;

  perform opencharter_private.lock_scenario_share_grant(
    p_company_id, p_recipient_id, p_recipient_membership_id, p_recipient_membership_updated_at, false
  );
  if p_expires_at <= clock_timestamp() then
    raise exception 'Invalid scenario share expiry' using errcode = '22023';
  end if;

  insert into opencharter_private.scenario_share_requests (
    company_id, id, scenario_id, owner_id, owner_membership_id, owner_membership_updated_at,
    engine_version, ledger_revision, recipient_id, recipient_membership_id, recipient_membership_updated_at, expires_at
  ) values (
    p_company_id, p_request_id, snapshot.id, actor, p_membership_id, p_membership_updated_at,
    snapshot.envelope ->> 'engine_version', snapshot.ledger_revision, p_recipient_id,
    p_recipient_membership_id, p_recipient_membership_updated_at, p_expires_at
  ) returning * into strict share_row;
  perform opencharter_private.audit_scenario_access(
    p_company_id, actor, 'equity.scenario.share.requested', 'equity_scenario_share', share_row.id
  );
  return to_jsonb(share_row) || jsonb_build_object('ledger_revision', share_row.ledger_revision::text);
end;
$$;

create function public.review_scenario_share(
  p_company_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz, p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  actor uuid := auth.uid();
  share_row opencharter_private.scenario_share_requests;
begin
  perform opencharter_private.lock_scenario_share_actor(
    p_company_id, actor, p_membership_id, p_membership_updated_at, true
  );
  share_row := opencharter_private.scenario_share_request(p_company_id, p_request_id);
  perform opencharter_private.require_live_scenario_share(share_row);
  perform opencharter_private.audit_scenario_access(
    p_company_id, actor, 'equity.scenario.share.reviewed', 'equity_scenario_share', share_row.id
  );
  return to_jsonb(share_row) || jsonb_build_object('ledger_revision', share_row.ledger_revision::text);
end;
$$;

create function public.approve_scenario_share(
  p_company_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_request_id uuid, p_review jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  actor uuid := auth.uid();
  share_row opencharter_private.scenario_share_requests;
begin
  perform opencharter_private.lock_scenario_share_actor(
    p_company_id, actor, p_membership_id, p_membership_updated_at, true
  );
  share_row := opencharter_private.scenario_share_request(p_company_id, p_request_id);
  if p_review is distinct from
    (to_jsonb(share_row) || jsonb_build_object('ledger_revision', share_row.ledger_revision::text)) then
    raise exception 'Scenario share review changed' using errcode = 'P0002';
  end if;

  perform opencharter_private.lock_scenario_grant(
    p_company_id, share_row.owner_id, share_row.owner_membership_id, share_row.owner_membership_updated_at
  );
  perform opencharter_private.lock_scenario_share_grant(
    p_company_id, share_row.recipient_id, share_row.recipient_membership_id, share_row.recipient_membership_updated_at, false
  );
  perform opencharter_private.require_live_scenario_share(share_row);
  insert into opencharter_private.scenario_share_decisions
    (company_id, request_id, decision, actor_id, membership_id, membership_updated_at)
  values (p_company_id, share_row.id, 'approve', actor, p_membership_id, p_membership_updated_at);
  perform opencharter_private.audit_scenario_access(
    p_company_id, actor, 'equity.scenario.share.approved', 'equity_scenario_share', share_row.id
  );
  return share_row.id;
end;
$$;

create function public.open_shared_scenario(
  p_company_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz, p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  actor uuid := auth.uid();
  share_row opencharter_private.scenario_share_requests;
  approval opencharter_private.scenario_share_decisions;
  snapshot public.scenarios;
begin
  perform opencharter_private.lock_scenario_share_actor(
    p_company_id, actor, p_membership_id, p_membership_updated_at, false
  );
  share_row := opencharter_private.scenario_share_request(p_company_id, p_request_id);
  if (actor, p_membership_id, p_membership_updated_at) is distinct from
    (share_row.recipient_id, share_row.recipient_membership_id, share_row.recipient_membership_updated_at) then
    raise exception 'Scenario share unavailable' using errcode = 'P0002';
  end if;

  select * into approval from opencharter_private.scenario_share_decisions
  where company_id = p_company_id and request_id = share_row.id and decision = 'approve';
  if not found then
    raise exception 'Scenario share unavailable' using errcode = 'P0002';
  end if;
  perform opencharter_private.lock_scenario_grant(
    p_company_id, share_row.owner_id, share_row.owner_membership_id, share_row.owner_membership_updated_at
  );
  perform opencharter_private.lock_scenario_share_grant(
    p_company_id, approval.actor_id, approval.membership_id, approval.membership_updated_at, true
  );
  perform opencharter_private.require_live_scenario_share(share_row);

  select s.* into snapshot from public.scenarios as s
  where s.company_id = p_company_id and s.id = share_row.scenario_id
    and s.owner_id = share_row.owner_id and s.owner_membership_id = share_row.owner_membership_id
    and s.ledger_revision = share_row.ledger_revision
    and (s.envelope ->> 'engine_version') collate "C" = share_row.engine_version;
  if not found then
    raise exception 'Scenario share unavailable' using errcode = 'P0002';
  end if;
  perform opencharter_private.audit_scenario_access(
    p_company_id, actor, 'equity.scenario.share.opened', 'equity_scenario_share', share_row.id
  );
  return jsonb_build_object(
    'id', snapshot.id, 'name', snapshot.name, 'ledger_revision', snapshot.ledger_revision::text,
    'created_at', snapshot.created_at, 'envelope', snapshot.envelope
  );
end;
$$;

create function public.revoke_scenario_share(
  p_company_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz, p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  actor_role text;
  share_row opencharter_private.scenario_share_requests;
begin
  actor_role := opencharter_private.lock_scenario_share_actor(
    p_company_id, actor, p_membership_id, p_membership_updated_at, false
  );
  share_row := opencharter_private.scenario_share_request(p_company_id, p_request_id);
  if actor_role <> 'admin' and (actor, p_membership_id) is distinct from (share_row.owner_id, share_row.owner_membership_id) then
    raise exception 'Scenario share unavailable' using errcode = 'P0002';
  end if;

  insert into opencharter_private.scenario_share_decisions
    (company_id, request_id, decision, actor_id, membership_id, membership_updated_at)
  values (p_company_id, share_row.id, 'revoke', actor, p_membership_id, p_membership_updated_at);
  perform opencharter_private.audit_scenario_access(
    p_company_id, actor, 'equity.scenario.share.revoked', 'equity_scenario_share', share_row.id
  );
end;
$$;

revoke all on function
  opencharter_private.lock_scenario_share_grant(uuid, uuid, uuid, timestamptz, boolean),
  opencharter_private.lock_scenario_share_actor(uuid, uuid, uuid, timestamptz, boolean),
  opencharter_private.scenario_share_request(uuid, uuid),
  opencharter_private.require_live_scenario_share(opencharter_private.scenario_share_requests),
  public.request_scenario_share(uuid, uuid, timestamptz, uuid, uuid, text, bigint, uuid, uuid, timestamptz, timestamptz),
  public.review_scenario_share(uuid, uuid, timestamptz, uuid),
  public.approve_scenario_share(uuid, uuid, timestamptz, uuid, jsonb),
  public.open_shared_scenario(uuid, uuid, timestamptz, uuid),
  public.revoke_scenario_share(uuid, uuid, timestamptz, uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.request_scenario_share(uuid, uuid, timestamptz, uuid, uuid, text, bigint, uuid, uuid, timestamptz, timestamptz),
  public.review_scenario_share(uuid, uuid, timestamptz, uuid),
  public.approve_scenario_share(uuid, uuid, timestamptz, uuid, jsonb),
  public.open_shared_scenario(uuid, uuid, timestamptz, uuid),
  public.revoke_scenario_share(uuid, uuid, timestamptz, uuid)
to authenticated;
