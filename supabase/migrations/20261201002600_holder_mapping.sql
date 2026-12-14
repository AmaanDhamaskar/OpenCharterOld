-- Keep each human decision and its exact grant identities after membership removal.
create table public.holder_mapping_decisions (
  company_id uuid not null references public.companies (id),
  id uuid not null default gen_random_uuid(),
  audit_reference uuid not null default gen_random_uuid(),
  revision bigint not null check (revision > 0),
  recipient_id uuid not null,
  recipient_membership_id uuid not null,
  recipient_membership_updated_at timestamptz not null check (isfinite(recipient_membership_updated_at)),
  stakeholder_id uuid not null,
  revokes_mapping_id uuid,
  actor_membership_id uuid not null,
  actor_membership_updated_at timestamptz not null check (isfinite(actor_membership_updated_at)),
  created_by uuid not null,
  created_at timestamptz not null,
  primary key (company_id, id),
  unique (company_id, audit_reference),
  unique (company_id, revision),
  unique (company_id, revokes_mapping_id),
  foreign key (company_id, revokes_mapping_id) references public.holder_mapping_decisions (company_id, id)
);

create index holder_mapping_recipient_idx on public.holder_mapping_decisions (company_id, recipient_id)
  where revokes_mapping_id is null;
create index holder_mapping_stakeholder_idx on public.holder_mapping_decisions (company_id, stakeholder_id)
  where revokes_mapping_id is null;

alter table public.holder_mapping_decisions enable row level security;
revoke all on public.holder_mapping_decisions from public, anon, authenticated, service_role;
create policy holder_mapping_decisions_read on public.holder_mapping_decisions
  for select using (false);
create policy holder_mapping_decisions_create on public.holder_mapping_decisions
  for insert with check (false);
create policy holder_mapping_decisions_change on public.holder_mapping_decisions
  for update using (false) with check (false);
create policy holder_mapping_decisions_remove on public.holder_mapping_decisions
  for delete using (false);

create trigger holder_mapping_decisions_append_only before update or delete or truncate
  on public.holder_mapping_decisions
  for each statement execute function opencharter_private.reject_history_mutation();

create function opencharter_private.holder_audit_actor_verified()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users as u where u.id = opencharter_private.equity_review_actor()
      and u.email_confirmed_at is not null and not u.is_anonymous
  );
$$;

revoke all on function opencharter_private.holder_audit_actor_verified() from public, anon, authenticated, service_role;
grant execute on function opencharter_private.holder_audit_actor_verified() to authenticated;

-- The existing audit policy still requires admin membership in the row's company.
create policy holder_mapping_audit_verified on public.audit_log as restrictive
  for select to authenticated using (
    resource_type <> 'holder_mapping' or (select opencharter_private.holder_audit_actor_verified())
  );

-- A grant change retires the assignment without a write to this journal. Keep
-- a grant's reservation if its user loses verification until an admin revokes
-- it or the grant changes. Verification is checked separately on every read.
create function opencharter_private.current_holder_assignments(
  p_company_id uuid, p_recipient_id uuid, p_stakeholder_id uuid
)
returns setof public.holder_mapping_decisions
language sql
stable
set search_path = ''
as $$
  select a.*
  from public.holder_mapping_decisions as a
  join public.memberships as m on m.company_id = a.company_id and m.user_id = a.recipient_id
    and m.id = a.recipient_membership_id and m.updated_at = a.recipient_membership_updated_at
  join public.ocf_objects as o on o.company_id = a.company_id and o.id = a.stakeholder_id
    and o.object_type = 'STAKEHOLDER'
  where a.company_id = p_company_id and a.revokes_mapping_id is null
    and (a.recipient_id = p_recipient_id or a.stakeholder_id = p_stakeholder_id)
    and not exists (
      select 1 from public.holder_mapping_decisions as r
      where r.company_id = a.company_id and r.revokes_mapping_id = a.id
    );
$$;

create function opencharter_private.holder_mapping_revision(p_company_id uuid)
returns bigint
language sql
stable
set search_path = ''
as $$
  select coalesce(max(revision), 0)
  from public.holder_mapping_decisions where company_id = p_company_id;
$$;

-- Return one exact recipient's binding. The administrator also gets the
-- revision needed to confirm a mutation, including when no binding exists.
create function public.read_holder_mapping(
  p_company_id uuid, p_actor_id uuid, p_actor_membership_id uuid,
  p_actor_membership_updated_at timestamptz, p_recipient_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  actor_role text;
  mapping jsonb;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Holder mapping requires read committed isolation' using errcode = '25000';
  end if;
  select m.role into actor_role
  from public.memberships as m join auth.users as u on u.id = m.user_id
  where m.company_id = p_company_id and m.user_id = p_actor_id
    and m.id = p_actor_membership_id and m.updated_at = p_actor_membership_updated_at
    and m.user_id = opencharter_private.equity_review_actor()
    and u.email_confirmed_at is not null and not u.is_anonymous;
  if not found or p_recipient_id is null or (actor_role <> 'admin' and p_recipient_id <> p_actor_id) then
    raise exception 'Holder mapping authority unavailable' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'company_id', a.company_id, 'mapping_id', a.id, 'recipient_id', a.recipient_id,
    'recipient_membership_id', a.recipient_membership_id,
    'recipient_membership_updated_at', a.recipient_membership_updated_at,
    'stakeholder_id', a.stakeholder_id,
    'recipient_verified', u.email_confirmed_at is not null and not u.is_anonymous
  ) into mapping
  from opencharter_private.current_holder_assignments(p_company_id, p_recipient_id, null) as a
  join auth.users as u on u.id = a.recipient_id;

  if actor_role = 'admin' then
    return jsonb_build_object('mapping', mapping, 'revision',
      opencharter_private.holder_mapping_revision(p_company_id)::text);
  end if;
  return mapping;
end;
$$;

create function public.record_holder_mapping_decision(
  p_company_id uuid, p_actor_id uuid, p_actor_membership_id uuid, p_actor_membership_updated_at timestamptz,
  p_recipient_id uuid, p_recipient_membership_id uuid, p_recipient_membership_updated_at timestamptz,
  p_stakeholder_id uuid, p_expected_revision bigint, p_action text, p_mapping_id uuid, p_approved boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  decision public.holder_mapping_decisions;
  audit_id uuid;
begin
  if p_company_id is null or p_actor_id is null or p_actor_membership_id is null
    or p_actor_membership_updated_at is null or not isfinite(p_actor_membership_updated_at)
    or p_recipient_id is null or p_recipient_membership_id is null
    or p_recipient_membership_updated_at is null or not isfinite(p_recipient_membership_updated_at)
    or p_stakeholder_id is null or p_expected_revision is null or p_expected_revision < 0
    or p_action is null or p_action collate "C" not in ('assign', 'revoke')
    or (p_action = 'revoke') <> (p_mapping_id is not null) then
    raise exception 'Invalid holder mapping decision' using errcode = '22023';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Holder mapping requires read committed isolation' using errcode = '25000';
  end if;

  -- Reject an unauthorized caller before taking any tenant lock.
  if p_approved is distinct from true or p_actor_id is distinct from opencharter_private.equity_review_actor()
    or not exists (
      select 1 from public.memberships as m join auth.users as u on u.id = m.user_id
      where m.company_id = p_company_id and m.user_id = p_actor_id and m.role = 'admin'
        and m.id = p_actor_membership_id and m.updated_at = p_actor_membership_updated_at
        and u.email_confirmed_at is not null and not u.is_anonymous
    ) then
    raise exception 'Holder mapping approval unavailable' using errcode = '42501';
  end if;

  -- Serialize decisions and recheck both grants against edits and removals,
  -- including direct membership mutations which do not take the company lock.
  perform 1 from public.companies where id = p_company_id for no key update;
  perform 1 from public.memberships as m join auth.users as u on u.id = m.user_id
  where m.company_id = p_company_id and m.user_id = p_actor_id and m.role = 'admin'
    and m.id = p_actor_membership_id and m.updated_at = p_actor_membership_updated_at
    and u.email_confirmed_at is not null and not u.is_anonymous
  for share of m, u;
  if not found then
    raise exception 'Holder mapping approval unavailable' using errcode = '42501';
  end if;
  perform 1 from public.memberships as m join auth.users as u on u.id = m.user_id
  where m.company_id = p_company_id and m.user_id = p_recipient_id
    and m.id = p_recipient_membership_id and m.updated_at = p_recipient_membership_updated_at
    and (p_action = 'revoke' or (u.email_confirmed_at is not null and not u.is_anonymous))
  for share of m, u;
  if not found then
    raise exception 'Holder mapping recipient unavailable' using errcode = 'P0002';
  end if;
  if p_expected_revision <> opencharter_private.holder_mapping_revision(p_company_id) then
    raise exception 'Holder mapping revision changed' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.ocf_objects as o
    where o.company_id = p_company_id and o.id = p_stakeholder_id and o.object_type = 'STAKEHOLDER'
  ) then
    raise exception 'Holder mapping stakeholder unavailable' using errcode = 'P0002';
  end if;

  if p_action = 'assign' then
    if exists (
      select 1 from opencharter_private.current_holder_assignments(p_company_id, p_recipient_id, p_stakeholder_id)
    ) then
      raise exception 'Holder mapping already in use' using errcode = '23505';
    end if;
  elsif not exists (
    select 1 from opencharter_private.current_holder_assignments(p_company_id, p_recipient_id, null) as a
    where a.id = p_mapping_id and a.stakeholder_id = p_stakeholder_id
      and a.recipient_membership_id = p_recipient_membership_id
      and a.recipient_membership_updated_at = p_recipient_membership_updated_at
  ) then
    raise exception 'Holder mapping to revoke unavailable' using errcode = 'P0002';
  end if;

  insert into public.holder_mapping_decisions (
    company_id, revision, recipient_id, recipient_membership_id, recipient_membership_updated_at,
    stakeholder_id, revokes_mapping_id, actor_membership_id, actor_membership_updated_at, created_by, created_at
  ) values (
    p_company_id, p_expected_revision + 1, p_recipient_id, p_recipient_membership_id, p_recipient_membership_updated_at,
    p_stakeholder_id, p_mapping_id, p_actor_membership_id, p_actor_membership_updated_at, p_actor_id, clock_timestamp()
  ) returning * into strict decision;

  -- Give each decision its own audit reference so an audit reader cannot link
  -- a revocation to the assignment UUID or recover the holder association.
  insert into public.audit_log (
    company_id, action, resource_type, resource_id, created_by, created_at, updated_at
  ) values (
    p_company_id, case p_action when 'assign' then 'equity.holder_mapping.assigned'
      else 'equity.holder_mapping.revoked' end,
    'holder_mapping', decision.audit_reference, p_actor_id, decision.created_at, decision.created_at
  ) returning id into strict audit_id;

  return jsonb_build_object(
    'company_id', p_company_id, 'decision_id', decision.id, 'revision', decision.revision::text,
    'mapping_id', coalesce(p_mapping_id, decision.id), 'action', p_action, 'decided_at', decision.created_at,
    'audit_id', audit_id
  );
end;
$$;

revoke all on function
  opencharter_private.current_holder_assignments(uuid, uuid, uuid),
  opencharter_private.holder_mapping_revision(uuid),
  public.read_holder_mapping(uuid, uuid, uuid, timestamptz, uuid),
  public.record_holder_mapping_decision(uuid, uuid, uuid, timestamptz, uuid, uuid, timestamptz,
    uuid, bigint, text, uuid, boolean)
from public, anon, authenticated, service_role;
grant execute on function
  public.read_holder_mapping(uuid, uuid, uuid, timestamptz, uuid),
  public.record_holder_mapping_decision(uuid, uuid, uuid, timestamptz, uuid, uuid, timestamptz,
    uuid, bigint, text, uuid, boolean)
to authenticated;
