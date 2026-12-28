-- Store only T155's initial, unassigned redemption state.
create table opencharter_private.signing_guest_starts (
  company_id uuid not null references public.companies (id),
  flow_id uuid not null check (flow_id::text collate "C" ~
    '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  origin text collate "C" not null check (
    octet_length(origin) <= 512 and origin ~ '^https://[!-~]+$'
    and substring(origin from 9) !~ '[/#?@]' and strpos(origin, chr(92)) = 0
    and origin = lower(origin) and right(origin, 4) <> ':443'
  ),
  family text collate "C" not null check (family in ('signer', 'viewer')),
  key_generation bigint not null check (key_generation between 1 and 4294967295),
  binding_generation integer not null check (binding_generation = 1),
  command_generation integer not null check (command_generation = 1),
  started_at_ms bigint not null check (started_at_ms between 0 and 9007199253840991),
  expires_at_ms bigint not null check (
    expires_at_ms between 900000 and 9007199254740991
    and expires_at_ms - started_at_ms = 900000
  ),
  cookie_verifier text collate "C" not null,
  tab_verifier text collate "C" not null,
  redeem_verifier text collate "C" not null,
  continue_verifier text collate "C" not null,
  logout_verifier text collate "C" not null,
  primary key (company_id, flow_id)
);

create index signing_guest_starts_expiry
  on opencharter_private.signing_guest_starts (company_id, expires_at_ms, flow_id);

alter table opencharter_private.signing_guest_starts enable row level security;
alter table opencharter_private.signing_guest_starts force row level security;
revoke all on opencharter_private.signing_guest_starts
  from public, anon, authenticated, service_role, authenticator;

create policy signing_guest_starts_read on opencharter_private.signing_guest_starts
  for select using (false);
create policy signing_guest_starts_create on opencharter_private.signing_guest_starts
  for insert with check (false);
create policy signing_guest_starts_change on opencharter_private.signing_guest_starts
  for update using (false) with check (false);
create policy signing_guest_starts_remove on opencharter_private.signing_guest_starts
  for delete using (false);

create function opencharter_private.guard_signing_guest_start()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  proofs text[];
  checked_at_ms bigint;
  retained_count integer;
  live_count integer;
begin
  if tg_op = 'DELETE' then
    -- The retirement command already holds the company lock. A privileged
    -- direct delete also cannot remove a live start.
    if old.expires_at_ms > floor(extract(epoch from clock_timestamp()) * 1000) then
      raise exception 'Invalid signing guest start' using errcode = '23514';
    end if;
    return old;
  end if;

  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;

  proofs := array[new.cookie_verifier, new.tab_verifier, new.redeem_verifier,
    new.continue_verifier, new.logout_verifier];
  if (select count(distinct proof collate "C") from unnest(proofs) as p(proof)
      where octet_length(proof) = 43 and proof collate "C" ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$') <> 5
  then
    raise exception 'Invalid signing guest start' using errcode = '23514';
  end if;

  -- The company row exists before every start, including the first. All start
  -- state reads occur in fresh statements after this lock has been acquired.
  perform 1 from public.companies as c where c.id = new.company_id for update of c;
  if not found then
    raise exception 'Invalid signing guest start' using errcode = '23514';
  end if;

  checked_at_ms := floor(extract(epoch from clock_timestamp()) * 1000);
  if not coalesce(new.started_at_ms <= checked_at_ms and checked_at_ms < new.expires_at_ms, false) then
    raise exception 'Invalid signing guest start' using errcode = '23514';
  end if;

  select count(*), count(*) filter (where s.expires_at_ms > checked_at_ms)
    into retained_count, live_count
  from opencharter_private.signing_guest_starts as s
  where s.company_id = new.company_id;

  if exists (
    select 1 from opencharter_private.signing_guest_starts as s
    where s.company_id = new.company_id and (
      s.flow_id = new.flow_id or proofs collate "C" && array[s.cookie_verifier, s.tab_verifier,
        s.redeem_verifier, s.continue_verifier, s.logout_verifier]
    )
  ) then
    raise unique_violation;
  end if;

  if live_count >= 16 or retained_count >= 32 then
    raise sqlstate 'OC156';
  end if;
  return new;
end;
$$;

create trigger signing_guest_starts_admit before insert on opencharter_private.signing_guest_starts
  for each row execute function opencharter_private.guard_signing_guest_start();
create trigger signing_guest_starts_expired_only before delete on opencharter_private.signing_guest_starts
  for each row execute function opencharter_private.guard_signing_guest_start();
create trigger signing_guest_starts_keep_binding before update on opencharter_private.signing_guest_starts
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_guest_starts_keep_history_on_truncate before truncate
  on opencharter_private.signing_guest_starts
  for each statement execute function opencharter_private.reject_history_mutation();

alter table opencharter_private.signing_guest_starts enable always trigger signing_guest_starts_admit;
alter table opencharter_private.signing_guest_starts enable always trigger signing_guest_starts_expired_only;
alter table opencharter_private.signing_guest_starts enable always trigger signing_guest_starts_keep_binding;
alter table opencharter_private.signing_guest_starts enable always trigger signing_guest_starts_keep_history_on_truncate;

-- The qualified worker supplies the independently pinned context and only the
-- closed durable projection. The table stores the common coordinates once.
create function opencharter_private.create_signing_guest_start(
  p_company_id uuid, p_origin text, p_family text, p_flow_id uuid, p_key_generation bigint, p_durable jsonb
)
returns void
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  binding jsonb;
  current_bundle jsonb;
  started_at_ms bigint;
  expires_at_ms bigint;
  cookie_verifier text;
  tab_verifier text;
  redeem_verifier text;
  continue_verifier text;
  logout_verifier text;
begin
  if num_nulls(p_company_id, p_origin, p_family, p_flow_id, p_key_generation, p_durable) <> 0
    or octet_length(p_durable::text) > 2048
  then
    raise check_violation;
  end if;

  binding := p_durable -> 'binding';
  current_bundle := p_durable -> 'current';
  started_at_ms := (binding ->> 'startedAt')::bigint;
  expires_at_ms := (binding ->> 'expiresAt')::bigint;
  cookie_verifier := binding ->> 'cookieVerifier';
  tab_verifier := binding ->> 'tabVerifier';
  redeem_verifier := current_bundle ->> 'redeem';
  continue_verifier := current_bundle ->> 'continue';
  logout_verifier := current_bundle ->> 'logout';

  if p_durable is distinct from jsonb_build_object(
    'binding', jsonb_build_object(
      'companyId', p_company_id, 'origin', p_origin, 'family', p_family, 'flowId', p_flow_id,
      'keyGeneration', p_key_generation, 'bindingGeneration', 1, 'startedAt', started_at_ms,
      'expiresAt', expires_at_ms, 'cookieVerifier', cookie_verifier, 'tabVerifier', tab_verifier
    ),
    'current', jsonb_build_object(
      'context', jsonb_build_object(
        'stage', 'redeem', 'flowId', p_flow_id, 'generation', 1,
        'issuedAt', started_at_ms, 'expiresAt', expires_at_ms
      ),
      'redeem', redeem_verifier, 'continue', continue_verifier, 'logout', logout_verifier
    )
  ) then
    raise check_violation;
  end if;

  insert into opencharter_private.signing_guest_starts (
    company_id, flow_id, origin, family, key_generation, binding_generation, command_generation,
    started_at_ms, expires_at_ms, cookie_verifier, tab_verifier,
    redeem_verifier, continue_verifier, logout_verifier
  ) values (
    p_company_id, p_flow_id, p_origin, p_family, p_key_generation, 1, 1,
    started_at_ms, expires_at_ms, cookie_verifier, tab_verifier,
    redeem_verifier, continue_verifier, logout_verifier
  );
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing guest start contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing guest start requires Read Committed' using errcode = '25000';
  when unique_violation then
    raise exception 'Signing guest start identity already used' using errcode = '23505';
  when sqlstate 'OC156' then
    raise exception 'Signing guest start capacity reached' using errcode = 'OC156';
  when others then
    raise exception 'Invalid signing guest start' using errcode = '23514';
end;
$$;

-- Retire a fixed small batch for one independently configured company.
create function opencharter_private.retire_expired_signing_guest_starts(p_company_id uuid)
returns integer
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  checked_at_ms bigint;
  retired_count integer;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;

  perform 1 from public.companies as c where c.id = p_company_id for update of c;
  if not found then
    raise check_violation;
  end if;

  checked_at_ms := floor(extract(epoch from clock_timestamp()) * 1000);
  with expired as (
    select s.company_id, s.flow_id
    from opencharter_private.signing_guest_starts as s
    where s.company_id = p_company_id and s.expires_at_ms <= checked_at_ms
    order by s.expires_at_ms, s.flow_id
    limit 8
  )
  delete from opencharter_private.signing_guest_starts as s
  using expired as e
  where (s.company_id, s.flow_id) = (e.company_id, e.flow_id);

  get diagnostics retired_count = row_count;
  return retired_count;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing guest start contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing guest start requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing guest start' using errcode = '23514';
end;
$$;

revoke all on function
  opencharter_private.guard_signing_guest_start(),
  opencharter_private.create_signing_guest_start(uuid, text, text, uuid, bigint, jsonb),
  opencharter_private.retire_expired_signing_guest_starts(uuid)
from public, anon, authenticated, service_role, authenticator;
