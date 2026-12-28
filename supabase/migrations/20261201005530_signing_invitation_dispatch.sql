-- The visible T142 closure and credential share one transaction. Stamp the
-- full top-level ID on every new issuance, including inserts in subtransactions.
-- Older closures keep NULL evidence and cannot authorize an attempt.
alter table opencharter_private.signing_invitation_closures
  add column issuance_transaction_id xid8;

create function opencharter_private.stamp_signing_invitation_issuance_transaction()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  new.issuance_transaction_id := case when new.outcome = 'issued' then pg_current_xact_id() end;
  return new;
end;
$$;

revoke all on function opencharter_private.stamp_signing_invitation_issuance_transaction()
  from public, anon, authenticated, service_role, authenticator;

create trigger signing_invitation_closures_stamp_transaction
  before insert on opencharter_private.signing_invitation_closures
  for each row execute function opencharter_private.stamp_signing_invitation_issuance_transaction();
alter table opencharter_private.signing_invitation_closures
  enable always trigger signing_invitation_closures_stamp_transaction;

-- A single historical T98 attempt for the exact T142 issuance. The closure
-- already pins the claim command, worker instance, fence and dispatch deadline.
create table opencharter_private.signing_invitation_dispatch_attempts (
  company_id uuid not null,
  intent_operation_id uuid not null,
  closure_command_id uuid not null,
  issuance_id uuid not null,
  dispatch_id uuid not null unique,
  attempted_at timestamptz not null check (isfinite(attempted_at)),
  primary key (company_id, intent_operation_id),
  foreign key (company_id, intent_operation_id, closure_command_id, issuance_id)
    references opencharter_private.signing_invitation_closures (
      company_id, intent_operation_id, closure_command_id, issuance_id
    )
);

alter table opencharter_private.signing_invitation_dispatch_attempts enable row level security;
alter table opencharter_private.signing_invitation_dispatch_attempts force row level security;
revoke all on opencharter_private.signing_invitation_dispatch_attempts
  from public, anon, authenticated, service_role, authenticator;

create policy signing_invitation_dispatch_read on opencharter_private.signing_invitation_dispatch_attempts
  for select using (false);
create policy signing_invitation_dispatch_create on opencharter_private.signing_invitation_dispatch_attempts
  for insert with check (false);
create policy signing_invitation_dispatch_change on opencharter_private.signing_invitation_dispatch_attempts
  for update using (false) with check (false);
create policy signing_invitation_dispatch_remove on opencharter_private.signing_invitation_dispatch_attempts
  for delete using (false);

create trigger signing_invitation_dispatch_keep_history
  before update or delete on opencharter_private.signing_invitation_dispatch_attempts
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_invitation_dispatch_keep_history_on_truncate
  before truncate on opencharter_private.signing_invitation_dispatch_attempts
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_invitation_dispatch_attempts
  enable always trigger signing_invitation_dispatch_keep_history;
alter table opencharter_private.signing_invitation_dispatch_attempts
  enable always trigger signing_invitation_dispatch_keep_history_on_truncate;

create function opencharter_private.prepare_signing_invitation_dispatch()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  eligible record;
  closure opencharter_private.signing_invitation_closures;
  claim opencharter_private.signing_invitation_claims;
  credential record;
begin
  -- Unqualified roles with a test-only table grant still reach the RLS check.
  if not has_function_privilege(current_user,
    'opencharter_private.lock_initial_signing_invitation_eligibility(uuid, uuid, uuid, bigint)', 'EXECUTE')
  then
    new.attempted_at := null;
    return new;
  end if;
  if new.attempted_at is not null then
    raise check_violation;
  end if;

  select * into strict eligible
  from opencharter_private.lock_initial_signing_invitation_eligibility(new.company_id, new.intent_operation_id);

  -- T141 keeps the company, exact authorities, review and assignment locked.
  -- Check the immutable closure and latest lease under that company lock.
  select c.* into strict closure
  from opencharter_private.signing_invitation_closures as c
  where (c.company_id, c.intent_operation_id, c.closure_command_id, c.issuance_id) =
    (new.company_id, new.intent_operation_id, new.closure_command_id, new.issuance_id)
    and c.outcome = 'issued' and isfinite(c.dispatch_deadline);

  -- Read Committed also sees this transaction's own writes. A different
  -- top-level ID on the visible, immutable closure proves prior commit.
  if closure.issuance_transaction_id is null
    or closure.issuance_transaction_id = pg_current_xact_id()
  then
    raise check_violation;
  end if;

  select a.* into strict claim
  from opencharter_private.signing_invitation_claims as a
  where (a.company_id, a.intent_operation_id) = (new.company_id, new.intent_operation_id)
  order by a.fence desc limit 1;

  -- A SHARE lock conflicts with consumption, revocation and replacement.
  -- Read the credential's mutable state in a separate statement after any wait.
  perform 1 from opencharter_private.signing_guest_invitations as v
  where (v.company_id, v.issuance_id) = (new.company_id, new.issuance_id)
  for share of v;
  if not found then
    raise check_violation;
  end if;
  select v.issued_at, v.expires_at into strict credential
  from opencharter_private.signing_guest_invitations as v
  where (v.company_id, v.issuance_id, v.initial_intent_operation_id, v.initial_closure_command_id) =
    (new.company_id, new.issuance_id, new.intent_operation_id, new.closure_command_id)
    and (v.envelope_id, v.review_revision_id, v.assignment_id, v.envelope_purpose, v.mode, v.recipient_role, v.purpose) =
    (eligible.envelope_id, eligible.review_revision_id, eligible.assignment_id, eligible.purpose, eligible.mode,
      eligible.recipient_role, case eligible.purpose when 'signing' then 'sign' else 'view' end)
    and num_nonnulls(v.attempt_id, v.consumed_at, v.superseded_at, v.revoked_at) = 0;

  new.attempted_at := clock_timestamp();
  if (closure.claim_command_id, closure.worker_instance_id, closure.fence)
      is distinct from (claim.claim_command_id, claim.worker_instance_id, claim.fence)
    or new.attempted_at < greatest(claim.claimed_at, closure.closed_at, credential.issued_at)
    or new.attempted_at >= closure.dispatch_deadline
    or closure.dispatch_deadline > least(claim.lease_expires_at, eligible.expires_at,
      credential.expires_at, credential.issued_at + interval '30 seconds')
  then
    raise check_violation;
  end if;
  return new;
end;
$$;

create function opencharter_private.check_signing_invitation_dispatch_deadline()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  deadline timestamptz;
begin
  -- Run after immediate foreign keys and uniqueness checks. The deadline is
  -- immutable and bounded by every live window checked under the held locks.
  select min(c.dispatch_deadline) into deadline
  from inserted_attempts as a
  join opencharter_private.signing_invitation_closures as c
    using (company_id, intent_operation_id, closure_command_id, issuance_id);
  if deadline is not null and clock_timestamp() >= deadline then
    raise check_violation;
  end if;
  return null;
end;
$$;

create trigger signing_invitation_dispatch_prepare
  before insert on opencharter_private.signing_invitation_dispatch_attempts
  for each row execute function opencharter_private.prepare_signing_invitation_dispatch();
create trigger signing_invitation_dispatch_check_deadline
  after insert on opencharter_private.signing_invitation_dispatch_attempts
  referencing new table as inserted_attempts
  for each statement execute function opencharter_private.check_signing_invitation_dispatch_deadline();
alter table opencharter_private.signing_invitation_dispatch_attempts
  enable always trigger signing_invitation_dispatch_prepare;
alter table opencharter_private.signing_invitation_dispatch_attempts
  enable always trigger signing_invitation_dispatch_check_deadline;

create function opencharter_private.record_initial_signing_invitation_dispatch(
  p_company_id uuid, p_intent_operation_id uuid, p_closure_command_id uuid, p_issuance_id uuid,
  p_claim_command_id uuid, p_worker_instance_id uuid, p_fence bigint,
  p_generation integer, p_dispatch_deadline timestamptz, p_dispatch_id uuid
)
returns timestamptz
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  recorded_at timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  perform 1 from public.companies as c where c.id = p_company_id for update of c;
  if not found then
    raise check_violation;
  end if;

  -- This statement sees a closure that committed while the company lock was
  -- pending. The insert guard takes the remaining T141 and invitation locks.
  insert into opencharter_private.signing_invitation_dispatch_attempts (
    company_id, intent_operation_id, closure_command_id, issuance_id, dispatch_id
  )
  select c.company_id, c.intent_operation_id, c.closure_command_id, c.issuance_id, p_dispatch_id
  from opencharter_private.signing_invitation_closures as c
  join opencharter_private.signing_invitation_intents as i
    on (i.company_id, i.operation_id) = (c.company_id, c.intent_operation_id)
  where (c.company_id, c.intent_operation_id, c.closure_command_id, c.issuance_id, c.claim_command_id,
    c.worker_instance_id, c.fence, i.generation, c.dispatch_deadline) =
    (p_company_id, p_intent_operation_id, p_closure_command_id, p_issuance_id, p_claim_command_id,
      p_worker_instance_id, p_fence, p_generation, p_dispatch_deadline)
  returning attempted_at into strict recorded_at;
  return recorded_at;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing invitation dispatch contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing invitation dispatch requires Read Committed' using errcode = '25000';
  when unique_violation then
    raise exception 'Signing invitation dispatch identity already used' using errcode = '23505';
  when others then
    raise exception 'Invalid signing invitation dispatch' using errcode = '23514';
end;
$$;

-- Separate, exact history lookup for a future independently authorized,
-- qualified recovery session. There is no lease or send-slot renewal.
create function opencharter_private.find_initial_signing_invitation_dispatch(
  p_company_id uuid, p_intent_operation_id uuid, p_closure_command_id uuid, p_issuance_id uuid,
  p_claim_command_id uuid, p_worker_instance_id uuid, p_fence bigint,
  p_generation integer, p_dispatch_deadline timestamptz, p_dispatch_id uuid
)
returns timestamptz
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  recorded_at timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  perform 1 from public.companies as c where c.id = p_company_id for update of c;
  if not found then
    return null;
  end if;

  select a.attempted_at into recorded_at
  from opencharter_private.signing_invitation_dispatch_attempts as a
  join opencharter_private.signing_invitation_closures as c
    using (company_id, intent_operation_id, closure_command_id, issuance_id)
  join opencharter_private.signing_invitation_intents as i
    on (i.company_id, i.operation_id) = (a.company_id, a.intent_operation_id)
  where (a.company_id, a.intent_operation_id, a.closure_command_id, a.issuance_id, c.claim_command_id,
    c.worker_instance_id, c.fence, i.generation, c.dispatch_deadline, a.dispatch_id) =
    (p_company_id, p_intent_operation_id, p_closure_command_id, p_issuance_id, p_claim_command_id,
      p_worker_instance_id, p_fence, p_generation, p_dispatch_deadline, p_dispatch_id);
  return recorded_at;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing invitation dispatch contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing invitation dispatch requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing invitation dispatch' using errcode = '23514';
end;
$$;

revoke all on function opencharter_private.prepare_signing_invitation_dispatch(),
  opencharter_private.check_signing_invitation_dispatch_deadline(),
  opencharter_private.record_initial_signing_invitation_dispatch(
    uuid, uuid, uuid, uuid, uuid, uuid, bigint, integer, timestamptz, uuid
  ),
  opencharter_private.find_initial_signing_invitation_dispatch(
    uuid, uuid, uuid, uuid, uuid, uuid, bigint, integer, timestamptz, uuid
  )
from public, anon, authenticated, service_role, authenticator;
