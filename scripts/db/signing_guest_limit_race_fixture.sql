-- Loaded only in the pinned harness's disposable PostgreSQL cluster.
create schema signing_guest_race;

create table signing_guest_race.cases (
  name text primary key,
  budget text not null,
  seed_count integer not null,
  seeded_at timestamptz not null default clock_timestamp()
);

insert into signing_guest_race.cases (name, budget, seed_count) values
  ('issuance-window', 'issuance', 2),
  ('issuance-cooldown', 'issuance', 1),
  ('issuance-rollback', 'issuance', 2),
  ('verification-window', 'failure', 9),
  ('verification-rollback', 'failure', 9);

create view signing_guest_race.requests as
select c.name, c.budget, c.seeded_at, tenant.name as tenant, side.name as side,
  case when tenant.name = 'home' then c.seed_count else 0 end as seed_count,
  md5('guest-race-company-' || tenant.name)::uuid as company_id,
  md5('guest-race-envelope')::uuid as envelope_id,
  md5('guest-race-review')::uuid as review_id,
  md5('guest-race-assignment-' || c.name)::uuid as assignment_id,
  md5('guest-race-invitation-' || c.name || tenant.name || side.name) || repeat('A', 11) as invitation,
  md5('guest-race-attempt-' || c.name || side.name)::uuid as attempt_id,
  md5('guest-race-challenge-' || c.name || side.name)::uuid as challenge_id,
  md5('guest-race-challenge-verifier-' || c.name || tenant.name || side.name) || repeat('A', 11) as challenge_verifier,
  md5('guest-race-failure-' || c.name || side.name)::uuid as failure_id
from signing_guest_race.cases c
cross join (values ('home'), ('away')) as tenant(name)
cross join (values ('writer'), ('waiter')) as side(name);

create view signing_guest_race.baselines as
select tenant, name, budget, company_id, envelope_id, review_id, assignment_id,
  array(select md5('guest-race-seed-' || name || n)::uuid
    from generate_series(1, seed_count) n order by n) as event_ids,
  array(select seeded_at - make_interval(mins => seed_count + 2 - n)
    from generate_series(1, seed_count) n order by n) as event_times
from signing_guest_race.requests where side = 'writer';

insert into public.companies (id, name)
select distinct company_id, 'Fictional Guest Race Company ' || tenant from signing_guest_race.requests;

insert into public.company_keys (company_id, wrapped_key)
select distinct company_id, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
  'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))
from signing_guest_race.requests;

insert into opencharter_private.signing_envelopes (company_id, id, purpose, mode)
select distinct company_id, envelope_id, 'signing', 'sealed' from signing_guest_race.requests;

insert into opencharter_private.signing_envelope_reviews
  (company_id, envelope_id, id, revision_number, mode, review_commitment, sealed_key_parameters, recipient_routing)
select distinct company_id, envelope_id, review_id, 1, 'sealed', decode(repeat('ab', 32), 'hex'),
  jsonb_build_object('version', 1, 'iterations', 600000, 'salt', repeat('a', 32)), 'parallel'
from signing_guest_race.requests;

insert into opencharter_private.signing_envelope_recipients
  (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
   contact_version_id, purpose, mode, role, routing, wrapped_delivery_contact)
select company_id, envelope_id, review_id, 1, assignment_id, gen_random_uuid(), gen_random_uuid(),
  'signing', 'sealed', 'signer', 'parallel',
  jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'ciphertext', repeat('A', 64), 'tag', repeat('A', 22))
from signing_guest_race.baselines;

insert into opencharter_private.signing_guest_invitations
  (company_id, envelope_id, review_revision_id, assignment_id, envelope_purpose, mode, recipient_role,
   purpose, attempt_id, verifier, key_version, expires_at)
select company_id, envelope_id, review_id, assignment_id, 'signing', 'sealed', 'signer',
  'final-confirmation', attempt_id, invitation, case side when 'writer' then 1 else 2 end,
  date_trunc('milliseconds', clock_timestamp()) + interval '10 minutes'
from signing_guest_race.requests;

update opencharter_private.signing_guest_invitations i set consumed_at = clock_timestamp()
from signing_guest_race.requests r
where r.budget = 'failure' and (i.company_id, i.verifier) = (r.company_id, r.invitation);

insert into opencharter_private.signing_guest_challenges (company_id, id, invitation_verifier, verifier, expires_at)
select company_id, challenge_id, invitation, challenge_verifier,
  date_trunc('milliseconds', clock_timestamp()) + interval '10 minutes'
from signing_guest_race.requests where budget = 'failure';

do $$
begin
  -- Leave each competing home challenge one failure below its separate cap.
  for attempt in 1..4 loop
    update opencharter_private.signing_guest_challenges c set failed_attempts = attempt
    from signing_guest_race.requests r
    where r.tenant = 'home' and (c.company_id, c.id) = (r.company_id, r.challenge_id);
  end loop;
end;
$$;

insert into opencharter_private.signing_guest_limits
  (company_id, envelope_id, review_revision_id, assignment_id, budget, event_ids, event_times)
select company_id, envelope_id, review_id, assignment_id, budget, event_ids, event_times
from signing_guest_race.baselines where cardinality(event_ids) > 0;

create table signing_guest_race.receipts (
  company_id uuid not null,
  assignment_id uuid not null,
  event_id uuid not null,
  event_time timestamptz not null,
  primary key (company_id, assignment_id, event_id)
);

-- Each worker uses a distinct invitation and attempt. The meter itself must acquire
-- the shared assignment lock. This fixture stages only the storage transitions.
create function signing_guest_race.request(p_tenant text, p_case text, p_side text)
returns text language plpgsql as $$
declare
  r signing_guest_race.requests%rowtype;
  invitation_row opencharter_private.signing_guest_invitations%rowtype;
  challenge_row opencharter_private.signing_guest_challenges%rowtype;
  operation_id uuid;
  before_meter timestamptz;
  charged_at timestamptz;
  result text;
begin
  select * into strict r from signing_guest_race.requests
  where (tenant, name, side) = (p_tenant, p_case, p_side);
  select * into strict invitation_row from opencharter_private.signing_guest_invitations i
  where (i.company_id, i.verifier, i.attempt_id) = (r.company_id, r.invitation, r.attempt_id)
  for no key update;
  if invitation_row.superseded_at is not null or invitation_row.revoked_at is not null then
    raise exception 'Unexpected invalidated fixture invitation';
  end if;

  if r.budget = 'issuance' then
    if invitation_row.consumed_at is not null or invitation_row.expires_at <= clock_timestamp() then
      raise exception 'Unexpected unavailable fixture invitation';
    end if;
    operation_id := r.challenge_id;
    before_meter := clock_timestamp();
    result := opencharter_private.meter_signing_guest_limit(
      r.company_id, r.envelope_id, r.review_id, r.assignment_id, 'issue', operation_id);
    if result <> 'allowed' then return result; end if;

    update opencharter_private.signing_guest_invitations set consumed_at = clock_timestamp()
    where (company_id, verifier) = (r.company_id, r.invitation);
    insert into opencharter_private.signing_guest_challenges (company_id, id, invitation_verifier, verifier, expires_at)
    values (r.company_id, r.challenge_id, r.invitation, r.challenge_verifier,
      date_trunc('milliseconds', clock_timestamp()) + interval '10 minutes');
  else
    select * into strict challenge_row from opencharter_private.signing_guest_challenges c
    where (c.company_id, c.id, c.invitation_verifier) = (r.company_id, r.challenge_id, r.invitation)
    for no key update;
    if invitation_row.consumed_at is null or challenge_row.consumed_at is not null
      or challenge_row.revoked_at is not null or challenge_row.failed_attempts >= 5
      or challenge_row.expires_at <= clock_timestamp() then
      raise exception 'Unexpected unavailable fixture challenge';
    end if;
    result := opencharter_private.meter_signing_guest_limit(
      r.company_id, r.envelope_id, r.review_id, r.assignment_id, 'check_verification');
    if result <> 'allowed' then return result; end if;

    operation_id := r.failure_id;
    before_meter := clock_timestamp();
    result := opencharter_private.meter_signing_guest_limit(
      r.company_id, r.envelope_id, r.review_id, r.assignment_id, 'record_failure', operation_id);
    if result <> 'allowed' then raise exception 'The held verification reservation lost capacity'; end if;
    update opencharter_private.signing_guest_challenges set failed_attempts = challenge_row.failed_attempts + 1
    where (company_id, id) = (r.company_id, r.challenge_id);
  end if;

  select event_times[cardinality(event_times)] into strict charged_at
  from opencharter_private.signing_guest_limits m
  where (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
    (r.company_id, r.envelope_id, r.review_id, r.assignment_id, r.budget)
    and event_ids[cardinality(event_ids)] = operation_id;
  if (charged_at between before_meter and clock_timestamp()) is not true then
    raise exception 'Unexpected fixture charge time';
  end if;
  insert into signing_guest_race.receipts values (r.company_id, r.assignment_id, operation_id, charged_at);
  return result;
end;
$$;

create function signing_guest_race.assignment_held(p_case text)
returns boolean language plpgsql as $$
begin
  perform 1 from opencharter_private.signing_envelope_recipients r
  join signing_guest_race.baselines b
    on (r.company_id, r.envelope_id, r.review_revision_id, r.assignment_id) =
      (b.company_id, b.envelope_id, b.review_id, b.assignment_id)
  where b.tenant = 'home' and b.name = p_case
  for no key update of r nowait;
  return false;
exception when lock_not_available then
  return true;
end;
$$;

create function signing_guest_race.matches_state(p_tenant text, p_case text, p_winner text)
returns boolean language sql as $$
  with baseline as (
    select * from signing_guest_race.baselines where (tenant, name) = (p_tenant, p_case)
  ), expected as (
    select b.*, case b.budget when 'issuance' then r.challenge_id else r.failure_id end as winner_id,
      receipt.event_id, receipt.event_time
    from baseline b
    join signing_guest_race.requests r on (r.tenant, r.name, r.side) =
      (b.tenant, b.name, coalesce(p_winner, 'writer'))
    left join signing_guest_race.receipts receipt on (receipt.company_id, receipt.assignment_id, receipt.event_id) =
      (b.company_id, b.assignment_id, case b.budget when 'issuance' then r.challenge_id else r.failure_id end)
  )
  select
    (p_winner is null and e.event_id is null or p_winner is not null and e.event_id = e.winner_id)
    and (select count(*) from signing_guest_race.receipts receipt
      where (receipt.company_id, receipt.assignment_id) = (e.company_id, e.assignment_id))
      = case when p_winner is null then 0 else 1 end
    and (select count(*) from opencharter_private.signing_guest_limits m
      where (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id) =
        (e.company_id, e.envelope_id, e.review_id, e.assignment_id))
      = case when cardinality(e.event_ids) = 0 and p_winner is null then 0 else 1 end
    and (
      cardinality(e.event_ids) = 0 and p_winner is null or exists (
        select 1 from opencharter_private.signing_guest_limits m
        where (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
          (e.company_id, e.envelope_id, e.review_id, e.assignment_id, e.budget)
          and m.event_ids = case when p_winner is null then e.event_ids else array_append(e.event_ids, e.winner_id) end
          and m.event_times = case when p_winner is null then e.event_times else array_append(e.event_times, e.event_time) end
      )
    )
    and (select count(*) = 2 and bool_and((
        i.attempt_id = r.attempt_id and i.revoked_at is null and i.superseded_at is null
        and (i.consumed_at is not null) = (r.budget = 'failure' or r.side is not distinct from p_winner)
        and (c.id is not null) = (i.consumed_at is not null)
        and (c.id is null or (
          c.id = r.challenge_id and c.verifier = r.challenge_verifier and c.issued_at >= i.consumed_at
          and c.consumed_at is null and c.revoked_at is null
          and c.failed_attempts = case when r.budget = 'failure' then
            case r.tenant when 'home' then 4 else 0 end + (r.side is not distinct from p_winner)::integer
          else 0 end
        ))
      ) is true)
      from signing_guest_race.requests r
      left join opencharter_private.signing_guest_invitations i
        on (i.company_id, i.verifier) = (r.company_id, r.invitation)
      left join opencharter_private.signing_guest_challenges c
        on (c.company_id, c.invitation_verifier) = (i.company_id, i.verifier)
      where (r.tenant, r.name) = (p_tenant, p_case))
  from expected e;
$$;
