-- Both RPCs use the original caller's verified claims supplied by the trusted worker.
create function opencharter_private.require_holder_replay_authority(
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

  -- Apply the T88 session predicate to the caller's claims, rather than the
  -- service credential. Legacy sessions can omit the flag.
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
    and u.email_confirmed_at is not null and not u.is_anonymous
  join public.ocf_objects as o on o.company_id = a.company_id and o.id = a.stakeholder_id
    and o.object_type = 'STAKEHOLDER';

  if assignment_count <> 1 or stakeholder_ocf_id is null then
    raise exception 'Holder replay authority unavailable' using errcode = '42501';
  end if;
  return stakeholder_ocf_id;
end;
$$;

create function opencharter_private.holder_replay_ledger(p_company_id uuid)
returns table (head bigint, total integer)
language plpgsql
stable
set search_path = ''
as $$
declare
  expected_count bigint;
  object_count bigint;
begin
  select max(p.ledger_revision), sum(p.batch_size) into head, expected_count
  from public.equity_postings as p where p.company_id = p_company_id;
  select count(*) into object_count
  from public.ocf_objects as o where o.company_id = p_company_id;
  if head is null or object_count is distinct from expected_count then
    raise exception 'Holder replay ledger incomplete' using errcode = 'P0002';
  end if;
  if object_count > 5000 then
    raise exception 'Holder replay ledger row limit exceeded' using errcode = '54000';
  end if;
  total := object_count::integer;
  return next;
end;
$$;

create function public.read_holder_replay_page(
  p_company_id uuid, p_recipient_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_mapping_id uuid, p_stakeholder_id uuid, p_verified_claims jsonb,
  p_offset integer, p_ledger_revision bigint, p_row_count integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  stakeholder_ocf_id text;
  ledger_head bigint;
  ledger_count integer;
  page_limit constant integer := 250;
  objects jsonb;
begin
  if p_offset is null or p_offset < 0 or p_offset >= 5000
    or (p_ledger_revision is null) <> (p_row_count is null)
    or (p_offset > 0 and p_ledger_revision is null)
    or p_ledger_revision <= 0 or p_row_count not between 1 and 5000 then
    raise exception 'Invalid holder replay page request' using errcode = '22023';
  end if;

  -- STABLE keeps the grant, Auth user, assignment, head, count and page in one statement snapshot.
  stakeholder_ocf_id := opencharter_private.require_holder_replay_authority(
    p_company_id, p_recipient_id, p_membership_id, p_membership_updated_at,
    p_mapping_id, p_stakeholder_id, p_verified_claims
  );
  select head, total into strict ledger_head, ledger_count
  from opencharter_private.holder_replay_ledger(p_company_id);
  if p_ledger_revision is not null and (p_ledger_revision <> ledger_head or p_row_count <> ledger_count) then
    raise exception 'Holder replay ledger changed' using errcode = 'P0002';
  end if;
  if p_offset >= ledger_count then
    raise exception 'Invalid holder replay page request' using errcode = '22023';
  end if;

  select jsonb_agg(jsonb_build_object(
    'ledger_revision', page.ledger_revision::text, 'position', page.position, 'payload', page.payload
  ) order by page.ledger_revision, page.position) into objects
  from (
    select o.ledger_revision, o.position, o.payload
    from public.ocf_objects as o
    where o.company_id = p_company_id and o.ledger_revision <= ledger_head
    order by o.ledger_revision, o.position
    limit page_limit offset p_offset
  ) as page;

  if jsonb_array_length(objects) is distinct from least(page_limit, ledger_count - p_offset) then
    raise exception 'Holder replay ledger incomplete' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'company_id', p_company_id, 'recipient_id', p_recipient_id,
    'membership_id', p_membership_id, 'membership_updated_at', p_membership_updated_at,
    'mapping_id', p_mapping_id, 'stakeholder_id', p_stakeholder_id, 'stakeholder_ocf_id', stakeholder_ocf_id,
    'ledger_revision', ledger_head::text, 'row_count', ledger_count, 'offset', p_offset,
    'objects', objects
  );
end;
$$;

create function public.confirm_holder_replay(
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
    and u.email_confirmed_at is not null and not u.is_anonymous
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

revoke all on function
  opencharter_private.require_holder_replay_authority(uuid, uuid, uuid, timestamptz, uuid, uuid, jsonb),
  opencharter_private.holder_replay_ledger(uuid),
  public.read_holder_replay_page(uuid, uuid, uuid, timestamptz, uuid, uuid, jsonb, integer, bigint, integer),
  public.confirm_holder_replay(uuid, uuid, uuid, timestamptz, uuid, uuid, jsonb, bigint, integer)
from public, anon, authenticated, service_role;

grant execute on function
  public.read_holder_replay_page(uuid, uuid, uuid, timestamptz, uuid, uuid, jsonb, integer, bigint, integer),
  public.confirm_holder_replay(uuid, uuid, uuid, timestamptz, uuid, uuid, jsonb, bigint, integer)
to service_role;
