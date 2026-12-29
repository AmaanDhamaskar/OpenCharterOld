-- Mark only newly issued first-code challenges. Legacy rows and the T35
-- verification and revocation transitions retain their existing behavior.
alter table opencharter_private.signing_guest_challenges
  add column initial_code_operation_id uuid,
  add constraint signing_guest_challenges_initial_code_key unique (company_id, id, initial_code_operation_id);

create table opencharter_private.signing_initial_code_work (
  company_id uuid not null,
  operation_id uuid primary key,
  intent_operation_id uuid not null,
  closure_command_id uuid not null,
  issuance_id uuid not null,
  invitation_dispatch_id uuid not null,
  challenge_id uuid not null,
  issuance_command_id uuid not null unique,
  service_principal_id uuid not null,
  worker_instance_id uuid not null,
  custody_owner_id uuid not null,
  kind text collate "C" generated always as ('code'::text) stored,
  generation smallint generated always as (1::smallint) stored,
  fence bigint generated always as (1::bigint) stored,
  issued_at timestamptz not null,
  issuance_transaction_id xid8 not null,
  custody_expires_at timestamptz not null,
  dispatch_deadline timestamptz not null,
  unique (company_id, issuance_id),
  unique (company_id, challenge_id, operation_id),
  foreign key (company_id, intent_operation_id, closure_command_id, issuance_id)
    references opencharter_private.signing_invitation_closures (
      company_id, intent_operation_id, closure_command_id, issuance_id
    ),
  foreign key (company_id, intent_operation_id, invitation_dispatch_id)
    references opencharter_private.signing_invitation_dispatch_attempts (company_id, intent_operation_id, dispatch_id),
  foreign key (company_id, challenge_id, operation_id)
    references opencharter_private.signing_guest_challenges (company_id, id, initial_code_operation_id),
  constraint signing_initial_code_work_identity_check check (
    operation_id <> intent_operation_id and issuance_command_id <> closure_command_id
    and operation_id <> issuance_command_id
  ),
  constraint signing_initial_code_work_deadline_check check (
    isfinite(issued_at) and isfinite(custody_expires_at) and isfinite(dispatch_deadline)
    and issued_at < dispatch_deadline
    and dispatch_deadline <= least(custody_expires_at, issued_at + interval '30 seconds')
  )
);

-- The immediate reciprocal keys permit a compound INSERT and reject either
-- incomplete half. The challenge's primary key and immutable mark imply
-- that a challenge can only match one operation.
alter table opencharter_private.signing_guest_challenges
  add constraint signing_guest_challenges_initial_code_fkey foreign key (
    company_id, id, initial_code_operation_id
  ) references opencharter_private.signing_initial_code_work (company_id, challenge_id, operation_id);

alter table opencharter_private.signing_initial_code_work enable row level security;
alter table opencharter_private.signing_initial_code_work force row level security;
revoke all on opencharter_private.signing_initial_code_work
  from public, anon, authenticated, service_role, authenticator;

create policy signing_initial_code_work_read on opencharter_private.signing_initial_code_work
  for select using (false);
create policy signing_initial_code_work_create on opencharter_private.signing_initial_code_work
  for insert with check (false);
create policy signing_initial_code_work_change on opencharter_private.signing_initial_code_work
  for update using (false) with check (false);
create policy signing_initial_code_work_remove on opencharter_private.signing_initial_code_work
  for delete using (false);

create trigger signing_initial_code_work_keep_history
  before update or delete on opencharter_private.signing_initial_code_work
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_initial_code_work_keep_history_on_truncate
  before truncate on opencharter_private.signing_initial_code_work
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_initial_code_work
  enable always trigger signing_initial_code_work_keep_history;
alter table opencharter_private.signing_initial_code_work
  enable always trigger signing_initial_code_work_keep_history_on_truncate;

create function opencharter_private.guard_signing_guest_challenge_initial_code()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if new.initial_code_operation_id is distinct from old.initial_code_operation_id then
    raise exception 'Signing guest challenge code operation is immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger signing_guest_challenges_initial_code_guard
  before update on opencharter_private.signing_guest_challenges
  for each row execute function opencharter_private.guard_signing_guest_challenge_initial_code();
alter table opencharter_private.signing_guest_challenges
  enable always trigger signing_guest_challenges_initial_code_guard;

create function opencharter_private.stamp_signing_initial_code_work()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  -- Temporary grants in the fixture let unqualified roles reach INSERT RLS.
  -- A bypass role with a table grant alone cannot produce the receipt stamps.
  if not has_function_privilege(current_user,
    'opencharter_private.lock_initial_signing_invitation_eligibility(uuid, uuid, uuid, bigint)', 'EXECUTE')
  then
    new.issued_at := null;
    new.issuance_transaction_id := null;
    return new;
  end if;
  if num_nonnulls(new.issued_at, new.issuance_transaction_id) <> 0 then
    raise exception 'Invalid signing initial code work' using errcode = '23514';
  end if;
  new.issued_at := clock_timestamp();
  new.issuance_transaction_id := pg_current_xact_id();
  return new;
end;
$$;

create function opencharter_private.check_inserted_signing_initial_code_work()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  work record;
  eligible record;
  invitation record;
  challenge record;
  dispatched_at timestamptz;
  checked_at timestamptz;
begin
  -- A future issuer holds T160's locks before consumption and these inserts.
  -- Check after the compound statement's uniqueness, FK and row lock waits.
  for work in select * from inserted_code_work order by company_id, operation_id loop
    select * into strict eligible
    from opencharter_private.lock_initial_signing_invitation_eligibility(work.company_id, work.intent_operation_id);

    select a.attempted_at into strict dispatched_at
    from opencharter_private.signing_invitation_closures as c
    join opencharter_private.signing_invitation_dispatch_attempts as a
      using (company_id, intent_operation_id, closure_command_id, issuance_id)
    where (c.company_id, c.intent_operation_id, c.closure_command_id, c.issuance_id, a.dispatch_id) =
      (work.company_id, work.intent_operation_id, work.closure_command_id, work.issuance_id, work.invitation_dispatch_id)
      and c.outcome = 'issued'
      and c.issuance_transaction_id is not null
      and c.issuance_transaction_id <> work.issuance_transaction_id
      and a.dispatch_transaction_id <> work.issuance_transaction_id
      and not exists (
        select 1 from opencharter_private.signing_invitation_observations as o
        where (o.company_id, o.intent_operation_id, o.dispatch_id) =
          (a.company_id, a.intent_operation_id, a.dispatch_id) and o.outcome = 'failed'
      );

    -- Hold the exact invitation against T35 challenge inserts before reading
    -- its parent and full challenge history with a fresh snapshot.
    perform 1 from opencharter_private.signing_guest_invitations as v
    where (v.company_id, v.issuance_id) = (work.company_id, work.issuance_id)
    for no key update of v;
    select v.issued_at, v.expires_at, v.consumed_at into strict invitation
    from opencharter_private.signing_guest_invitations as v
    join opencharter_private.signing_guest_challenges as h
      on (h.company_id, h.invitation_verifier) = (v.company_id, v.verifier)
    where (v.company_id, v.issuance_id, v.initial_intent_operation_id, v.initial_closure_command_id) =
      (work.company_id, work.issuance_id, work.intent_operation_id, work.closure_command_id)
      and (v.envelope_id, v.review_revision_id, v.assignment_id, v.envelope_purpose, v.mode, v.recipient_role, v.purpose) =
        (eligible.envelope_id, eligible.review_revision_id, eligible.assignment_id, eligible.purpose, eligible.mode,
          eligible.recipient_role, case eligible.purpose when 'signing' then 'sign' else 'view' end)
      and v.consumed_at is not null and num_nonnulls(v.attempt_id, v.superseded_at, v.revoked_at) = 0
      and (h.id, h.initial_code_operation_id) = (work.challenge_id, work.operation_id)
      and not exists (
        select 1 from opencharter_private.signing_guest_challenges as prior_challenge
        where (prior_challenge.company_id, prior_challenge.invitation_verifier) = (v.company_id, v.verifier)
          and prior_challenge.id <> h.id
      );

    select h.issued_at, h.expires_at into strict challenge
    from opencharter_private.signing_guest_challenges as h
    where (h.company_id, h.id, h.initial_code_operation_id) = (work.company_id, work.challenge_id, work.operation_id)
      and h.failed_attempts = 0 and num_nonnulls(h.consumed_at, h.revoked_at) = 0;

    checked_at := clock_timestamp();
    if invitation.consumed_at < greatest(invitation.issued_at, dispatched_at)
      or challenge.issued_at < invitation.consumed_at or work.issued_at < challenge.issued_at
      or checked_at < greatest(eligible.checked_at, work.issued_at)
      or checked_at >= work.dispatch_deadline
      or challenge.expires_at > eligible.expires_at
      or work.dispatch_deadline > least(challenge.issued_at + interval '30 seconds',
        challenge.expires_at, invitation.expires_at, eligible.expires_at)
    then
      raise check_violation;
    end if;
  end loop;
  return null;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing initial code work contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing initial code work requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing initial code work' using errcode = '23514';
end;
$$;

create trigger signing_initial_code_work_stamp
  before insert on opencharter_private.signing_initial_code_work
  for each row execute function opencharter_private.stamp_signing_initial_code_work();
create trigger signing_initial_code_work_check
  after insert on opencharter_private.signing_initial_code_work
  referencing new table as inserted_code_work
  for each statement execute function opencharter_private.check_inserted_signing_initial_code_work();
alter table opencharter_private.signing_initial_code_work
  enable always trigger signing_initial_code_work_stamp;
alter table opencharter_private.signing_initial_code_work
  enable always trigger signing_initial_code_work_check;

revoke all on function opencharter_private.guard_signing_guest_challenge_initial_code(),
  opencharter_private.stamp_signing_initial_code_work(),
  opencharter_private.check_inserted_signing_initial_code_work()
from public, anon, authenticated, service_role, authenticator;
