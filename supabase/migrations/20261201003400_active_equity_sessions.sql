-- RLS callers can check only their own session and get a boolean.
-- Keep the existing authenticated-only EXECUTE grant.
create or replace function opencharter_private.has_equity_ledger_session()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_typeof(auth.jwt()) = 'object', true)
    and coalesce((auth.jwt() -> 'is_anonymous') = 'false'::jsonb, true)
    and exists (
      select 1 from auth.users as u
      where u.id = (select auth.uid())
        and u.is_anonymous is false and u.deleted_at is null
        and (u.banned_until is null or u.banned_until <= statement_timestamp())
    );
$$;

-- The shared session predicate also protects the reader through equity_review_actor().
-- Keep a disabled recipient's exact mapping visible to an eligible admin for revocation.
create or replace function public.read_holder_mapping(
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
    'recipient_verified', u.email_confirmed_at is not null and u.is_anonymous is false
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= statement_timestamp())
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

-- This helper protects replay pages, replay confirmation and holder instrument reads.
create or replace function opencharter_private.require_holder_replay_authority(
  p_company_id uuid, p_recipient_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_mapping_id uuid, p_stakeholder_id uuid, p_verified_claims jsonb
)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  assignment_count bigint;
  stakeholder_ocf_id text;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Holder replay requires read committed isolation' using errcode = '25000';
  end if;

  -- Check the original caller's claims and current Auth account independently
  -- of the worker credential. Legacy sessions can omit the flag.
  if p_recipient_id is null
    or jsonb_typeof(p_verified_claims) is distinct from 'object'
    or (p_verified_claims -> 'sub') is distinct from to_jsonb(p_recipient_id)
    or not coalesce((p_verified_claims -> 'is_anonymous') = 'false'::jsonb, true) then
    raise exception 'Holder replay authority unavailable' using errcode = '42501';
  end if;

  -- Count all live assignments before comparing the expected identities.
  select count(*), max(o.ocf_id) filter (where
    a.id = p_mapping_id and a.stakeholder_id = p_stakeholder_id
    and a.recipient_membership_id = p_membership_id
    and a.recipient_membership_updated_at = p_membership_updated_at)
  into assignment_count, stakeholder_ocf_id
  from opencharter_private.current_holder_assignments(p_company_id, p_recipient_id, null) as a
  join auth.users as u on u.id = a.recipient_id
    and u.email_confirmed_at is not null and u.is_anonymous is false
    and u.deleted_at is null and (u.banned_until is null or u.banned_until <= statement_timestamp())
  join public.ocf_objects as o on o.company_id = a.company_id and o.id = a.stakeholder_id
    and o.object_type = 'STAKEHOLDER';

  if assignment_count <> 1 or stakeholder_ocf_id is null then
    raise exception 'Holder replay authority unavailable' using errcode = '42501';
  end if;
  return stakeholder_ocf_id;
end;
$$;

create or replace function public.confirm_holder_replay(
  p_company_id uuid, p_recipient_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_mapping_id uuid, p_stakeholder_id uuid, p_verified_claims jsonb,
  p_ledger_revision bigint, p_row_count integer
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ledger_head bigint;
  ledger_count integer;
begin
  if p_ledger_revision is null or p_ledger_revision <= 0
    or p_row_count is null or p_row_count not between 1 and 5000 then
    raise exception 'Invalid holder replay confirmation' using errcode = '22023';
  end if;

  -- Check before queueing for a tenant lock. Use fresh snapshots after each lock.
  perform opencharter_private.require_holder_replay_authority(
    p_company_id, p_recipient_id, p_membership_id, p_membership_updated_at,
    p_mapping_id, p_stakeholder_id, p_verified_claims
  );
  perform 1 from public.companies where id = p_company_id for no key update;
  perform 1 from public.memberships as m join auth.users as u on u.id = m.user_id
  where m.company_id = p_company_id and m.user_id = p_recipient_id
    and m.id = p_membership_id and m.updated_at = p_membership_updated_at
    and u.email_confirmed_at is not null and u.is_anonymous is false
    and u.deleted_at is null and (u.banned_until is null or u.banned_until <= clock_timestamp())
  for share of m, u;

  if not found then
    raise exception 'Holder replay authority unavailable' using errcode = '42501';
  end if;
  perform opencharter_private.require_holder_replay_authority(
    p_company_id, p_recipient_id, p_membership_id, p_membership_updated_at,
    p_mapping_id, p_stakeholder_id, p_verified_claims
  );
  select head, total into strict ledger_head, ledger_count
  from opencharter_private.holder_replay_ledger(p_company_id);
  if p_ledger_revision <> ledger_head or p_row_count <> ledger_count then
    raise exception 'Holder replay ledger changed' using errcode = 'P0002';
  end if;
  return true;
end;
$$;
