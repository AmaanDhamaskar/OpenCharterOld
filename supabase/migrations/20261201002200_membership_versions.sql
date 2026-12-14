-- A single command holds the lock through backfill and guard installation both
-- at fresh CLI startup and inside an existing transaction.
do $membership_versions$
begin
  lock table public.memberships in access exclusive mode;

  -- Reserve each membership ID globally, including after revocation or tenant removal.
  create table opencharter_private.used_membership_ids (
    id uuid primary key,
    company_id uuid not null
  );

  alter table opencharter_private.used_membership_ids enable row level security;
  revoke all on opencharter_private.used_membership_ids from public, anon, authenticated, service_role;
  create policy used_membership_ids_read on opencharter_private.used_membership_ids
    for select using (false);
  create policy used_membership_ids_create on opencharter_private.used_membership_ids
    for insert with check (false);
  create policy used_membership_ids_change on opencharter_private.used_membership_ids
    for update using (false) with check (false);
  create policy used_membership_ids_remove on opencharter_private.used_membership_ids
    for delete using (false);

  insert into opencharter_private.used_membership_ids (id, company_id)
  select id, company_id from public.memberships;

  insert into opencharter_private.used_membership_ids (id, company_id)
  select id, company_id from (
    select resource_id as id, company_id from public.audit_log where resource_type = 'memberships'
    union
    select proposer_membership_id, company_id from public.equity_proposals
    union
    select decider_membership_id, company_id from public.equity_decisions
  ) as history
  order by id, company_id
  on conflict (id) do nothing;

  create trigger used_membership_ids_append_only before update or delete or truncate
    on opencharter_private.used_membership_ids
    for each statement execute function opencharter_private.reject_history_mutation();

  alter table public.memberships
    add constraint memberships_finite_version check (isfinite(updated_at));
  drop trigger memberships_touch_updated_at on public.memberships;

  -- Legacy audit entries lack exact versions, so continuity cannot be established.
  -- Start every active grant above its current version and all journaled versions.
  with historical_versions as (
    select proposer_membership_id as id, proposer_membership_updated_at as version from public.equity_proposals
    union all
    select decider_membership_id, decider_membership_updated_at from public.equity_decisions
  ), latest_versions as (
    select id, max(version) as version from historical_versions group by id
  ), cutover_versions as (
    select m.id, greatest(m.updated_at, v.version) + interval '1 microsecond' as version
    from public.memberships as m
    left join latest_versions as v on v.id = m.id
  )
  update public.memberships as m
  set updated_at = v.version
  from cutover_versions as v
  where m.id = v.id;

  create function opencharter_private.advance_membership_version()
  returns trigger
  language plpgsql
  set search_path = ''
  as $$
  begin
    if (new.id, new.company_id, new.user_id) is distinct from (old.id, old.company_id, old.user_id) then
      raise exception 'Membership grant identity cannot change' using errcode = '23514';
    end if;
    -- PostgreSQL locks this row and supplies its current OLD value to a waiting update.
    new.updated_at := greatest(statement_timestamp(), old.updated_at + interval '1 microsecond');
    return new;
  end;
  $$;

  create trigger memberships_advance_version before update on public.memberships
    for each row execute function opencharter_private.advance_membership_version();

  create function opencharter_private.reserve_membership_id()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
  as $$
  begin
    insert into opencharter_private.used_membership_ids (id, company_id)
      values (new.id, new.company_id) on conflict (id) do nothing;
    if not found then
      raise exception 'Membership grant identity already used' using errcode = '23505';
    end if;
    return null;
  end;
  $$;

  -- An INSERT that takes an ON CONFLICT branch does not create a new grant.
  -- Reserve only actual inserts. A conflict here rolls the grant and its audit back.
  create trigger memberships_reserve_id after insert on public.memberships
    for each row execute function opencharter_private.reserve_membership_id();

  revoke all on function
    opencharter_private.advance_membership_version(),
    opencharter_private.reserve_membership_id()
  from public, anon, authenticated, service_role;
end;
$membership_versions$;
