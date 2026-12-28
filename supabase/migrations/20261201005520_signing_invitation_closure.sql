-- Record exactly which immutable claim was closed.
alter table opencharter_private.signing_invitation_claims
  add constraint signing_invitation_claims_closure_key unique (
    company_id, intent_operation_id, fence, claim_command_id, worker_instance_id
  );

-- Only credentials issued by this operation carry the reciprocal binding.
-- Old credentials, including ones with null issuance IDs, keep that shape.
alter table opencharter_private.signing_guest_invitations
  add column initial_intent_operation_id uuid,
  add column initial_closure_command_id uuid,
  add constraint signing_guest_invitations_initial_closure_check check (
    num_nonnulls(initial_intent_operation_id, initial_closure_command_id) in (0, 2)
    and (initial_closure_command_id is null or issuance_id is not null)
  ),
  add constraint signing_guest_invitations_initial_closure_key unique (
    company_id, initial_intent_operation_id, initial_closure_command_id, issuance_id
  );

create table opencharter_private.signing_invitation_closures (
  company_id uuid not null,
  intent_operation_id uuid not null,
  claim_command_id uuid not null,
  worker_instance_id uuid not null,
  fence bigint not null,
  closure_command_id uuid not null unique,
  outcome text collate "C" not null,
  closed_at timestamptz not null,
  issuance_id uuid,
  dispatch_deadline timestamptz,
  primary key (company_id, intent_operation_id),
  constraint signing_invitation_closures_issuance_key unique (
    company_id, intent_operation_id, closure_command_id, issuance_id
  ),
  constraint signing_invitation_closures_claim_fkey foreign key (
    company_id, intent_operation_id, fence, claim_command_id, worker_instance_id
  ) references opencharter_private.signing_invitation_claims (
    company_id, intent_operation_id, fence, claim_command_id, worker_instance_id
  ),
  constraint signing_invitation_closures_issuance_fkey foreign key (
    company_id, intent_operation_id, closure_command_id, issuance_id
  ) references opencharter_private.signing_guest_invitations (
    company_id, initial_intent_operation_id, initial_closure_command_id, issuance_id
  ),
  constraint signing_invitation_closures_outcome_check check (
    isfinite(closed_at) and (
      (outcome = 'issued' and issuance_id is not null and
        (dispatch_deadline is null or (isfinite(dispatch_deadline) and closed_at < dispatch_deadline)))
      or (outcome in ('cancelled', 'ineligible', 'preparation_failed')
        and issuance_id is null and dispatch_deadline is null)
    )
  )
);

-- Both immediate foreign keys are checked after the compound issuer statement.
-- A marked invitation cannot be committed without its exact closure.
alter table opencharter_private.signing_guest_invitations
  add constraint signing_guest_invitations_initial_closure_fkey foreign key (
    company_id, initial_intent_operation_id, initial_closure_command_id, issuance_id
  ) references opencharter_private.signing_invitation_closures (
    company_id, intent_operation_id, closure_command_id, issuance_id
  );

alter table opencharter_private.signing_invitation_closures enable row level security;
alter table opencharter_private.signing_invitation_closures force row level security;
revoke all on opencharter_private.signing_invitation_closures
  from public, anon, authenticated, service_role, authenticator;

create policy signing_invitation_closures_read on opencharter_private.signing_invitation_closures
  for select using (false);
create policy signing_invitation_closures_create on opencharter_private.signing_invitation_closures
  for insert with check (false);
create policy signing_invitation_closures_change on opencharter_private.signing_invitation_closures
  for update using (false) with check (false);
create policy signing_invitation_closures_remove on opencharter_private.signing_invitation_closures
  for delete using (false);

create trigger signing_invitation_closures_keep_history
  before update or delete on opencharter_private.signing_invitation_closures
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_invitation_closures_keep_history_on_truncate
  before truncate on opencharter_private.signing_invitation_closures
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_invitation_closures
  enable always trigger signing_invitation_closures_keep_history;
alter table opencharter_private.signing_invitation_closures
  enable always trigger signing_invitation_closures_keep_history_on_truncate;

-- The marker is immutable and can only be set at the creation of a T34 row.
-- The legacy T34/T118 guards still assign and protect its issuance metadata.
create function opencharter_private.guard_initial_signing_invitation_issuance()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  eligibility record;
begin
  if tg_op = 'UPDATE' then
    if (new.initial_intent_operation_id, new.initial_closure_command_id)
      is distinct from (old.initial_intent_operation_id, old.initial_closure_command_id)
    then
      raise check_violation;
    end if;
    return new;
  end if;
  if num_nonnulls(new.initial_intent_operation_id, new.initial_closure_command_id) = 0 then
    return new;
  end if;
  if num_nulls(new.initial_intent_operation_id, new.initial_closure_command_id) <> 0 then
    raise check_violation;
  end if;

  select * into strict eligibility
  from opencharter_private.lock_initial_signing_invitation_eligibility(new.company_id, new.initial_intent_operation_id);

  if exists (
    select 1 from opencharter_private.signing_invitation_closures as c
    where (c.company_id, c.intent_operation_id) = (new.company_id, new.initial_intent_operation_id)
  ) or (new.envelope_id, new.review_revision_id, new.assignment_id, new.envelope_purpose,
    new.mode, new.recipient_role, new.purpose) is distinct from (
    eligibility.envelope_id, eligibility.review_revision_id, eligibility.assignment_id, eligibility.purpose,
    eligibility.mode, eligibility.recipient_role, case eligibility.purpose when 'signing' then 'sign' else 'view' end
  ) or new.expires_at is null or new.expires_at <= eligibility.checked_at
    or new.expires_at > least(eligibility.expires_at, eligibility.checked_at + interval '24 hours')
  then
    raise check_violation;
  end if;
  return new;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing invitation closure contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing invitation closure requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing invitation closure' using errcode = '23514';
end;
$$;

-- Name order runs eligibility before T34 stamps the trusted issuance time.
create trigger signing_guest_invitations_claim_guard
  before insert or update on opencharter_private.signing_guest_invitations
  for each row execute function opencharter_private.guard_initial_signing_invitation_issuance();
alter table opencharter_private.signing_guest_invitations
  enable always trigger signing_guest_invitations_claim_guard;

create function opencharter_private.prepare_signing_invitation_closure()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  -- Under a temporary table grant an unqualified role still encounters RLS.
  if not has_function_privilege(current_user,
    'opencharter_private.lock_initial_signing_invitation_eligibility(uuid, uuid, uuid, bigint)', 'EXECUTE')
  then
    new.closed_at := null;
    return new;
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Signing invitation closure requires Read Committed' using errcode = '25000';
  end if;
  if new.closed_at is not null then
    raise check_violation;
  end if;

  perform 1 from public.companies as c where c.id = new.company_id for update of c;
  if not found then
    raise check_violation;
  end if;
  if exists (
    select 1 from opencharter_private.signing_invitation_closures as c
    where (c.company_id, c.intent_operation_id) = (new.company_id, new.intent_operation_id)
  ) then
    raise check_violation;
  end if;
  new.closed_at := clock_timestamp();
  return new;
end;
$$;

-- Check the exact latest fence and all moving deadlines after both inserts,
-- immediate FKs and any wait on a verifier or closure command.
create function opencharter_private.check_inserted_signing_invitation_closures()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  closure record;
  checked_at timestamptz;
begin
  -- The company lock protects the latest claim. Read the immutable rows first
  -- so any relation lock waits finish before sampling the deadline clock.
  for closure in
    select c.closed_at, c.outcome, c.dispatch_deadline,
      (c.fence, c.claim_command_id, c.worker_instance_id)
        is distinct from (claim.fence, claim.claim_command_id, claim.worker_instance_id) as claim_mismatch,
      claim.claimed_at, claim.lease_expires_at,
      t.expires_at as review_expires_at,
      g.issuance_id, g.issued_at, g.expires_at as invitation_expires_at
    from inserted_closures as c
    left join lateral (
      select a.fence, a.claim_command_id, a.worker_instance_id, a.claimed_at, a.lease_expires_at
      from opencharter_private.signing_invitation_claims as a
      where (a.company_id, a.intent_operation_id) = (c.company_id, c.intent_operation_id)
      order by a.fence desc limit 1
    ) as claim on true
    join opencharter_private.signing_invitation_intents as i
      on (i.company_id, i.operation_id) = (c.company_id, c.intent_operation_id)
    left join opencharter_private.signing_review_terms as t
      on (t.company_id, t.envelope_id, t.review_revision_id, t.review_revision_number) =
        (i.company_id, i.envelope_id, i.review_revision_id, i.review_revision_number)
    left join opencharter_private.signing_guest_invitations as g
      on (g.company_id, g.issuance_id) = (c.company_id, c.issuance_id)
  loop
    checked_at := clock_timestamp();
    if closure.claim_mismatch or closure.closed_at < closure.claimed_at or checked_at >= closure.lease_expires_at
      or (closure.outcome = 'issued' and (
        closure.review_expires_at is null or closure.issuance_id is null
        or checked_at >= least(closure.review_expires_at, closure.invitation_expires_at)
        or closure.invitation_expires_at > least(closure.review_expires_at, closure.issued_at + interval '24 hours')
        or (closure.dispatch_deadline is not null and (checked_at >= closure.dispatch_deadline
          or closure.dispatch_deadline > least(closure.lease_expires_at, closure.review_expires_at,
            closure.invitation_expires_at, closure.issued_at + interval '30 seconds')))
      ))
    then
      raise check_violation;
    end if;
  end loop;
  return null;
end;
$$;

create trigger signing_invitation_closures_prepare
  before insert on opencharter_private.signing_invitation_closures
  for each row execute function opencharter_private.prepare_signing_invitation_closure();
create trigger signing_invitation_closures_check_deadline
  after insert on opencharter_private.signing_invitation_closures
  referencing new table as inserted_closures
  for each statement execute function opencharter_private.check_inserted_signing_invitation_closures();
alter table opencharter_private.signing_invitation_closures
  enable always trigger signing_invitation_closures_prepare;
alter table opencharter_private.signing_invitation_closures
  enable always trigger signing_invitation_closures_check_deadline;

create or replace function opencharter_private.prepare_signing_invitation_claim()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  -- Preserve the T129/T141 insert denials and fixed error precedence.
  if not has_function_privilege(current_user,
    'opencharter_private.lock_initial_signing_invitation_eligibility(uuid, uuid, uuid, bigint)', 'EXECUTE')
    or not has_function_privilege(current_user,
      'opencharter_private.current_signing_review_terms(uuid, uuid, uuid, integer, timestamptz)', 'EXECUTE')
  then
    new.claimed_at := null;
    new.lease_expires_at := null;
    return new;
  end if;

  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Signing invitation claims require Read Committed' using errcode = '25000';
  end if;
  if num_nulls(new.company_id, new.intent_operation_id, new.claim_command_id, new.worker_instance_id, new.fence) <> 0
    or num_nonnulls(new.claimed_at, new.lease_expires_at) <> 0 or new.fence <= 0
  then
    raise check_violation;
  end if;

  select e.checked_at, least(e.checked_at + interval '5 seconds', e.expires_at)
    into strict new.claimed_at, new.lease_expires_at
  from opencharter_private.lock_initial_signing_invitation_eligibility(
    new.company_id, new.intent_operation_id, new.claim_command_id, new.fence
  ) as e;

  if exists (
    select 1 from opencharter_private.signing_invitation_closures as c
    where (c.company_id, c.intent_operation_id) = (new.company_id, new.intent_operation_id)
  ) then
    raise check_violation;
  end if;
  return new;
end;
$$;

-- The company lock is still held after the claim's blocking insert checks.
create or replace function opencharter_private.check_inserted_signing_invitation_claims()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (
    select 1 from inserted_claims as a
    join opencharter_private.signing_invitation_closures as c
      on (c.company_id, c.intent_operation_id) = (a.company_id, a.intent_operation_id)
  ) or exists (
    select 1 from inserted_claims as a where clock_timestamp() >= a.lease_expires_at
  ) then
    raise check_violation;
  end if;
  return null;
end;
$$;

-- Owner-only T87 boundary. Issuance takes prepared inputs and always creates
-- a fresh T34 row. There is no parameter for an existing issuance reference.
create function opencharter_private.close_initial_signing_invitation_claim(
  p_company_id uuid, p_intent_operation_id uuid, p_claim_command_id uuid, p_worker_instance_id uuid, p_fence bigint,
  p_closure_command_id uuid, p_outcome text, p_envelope_id uuid default null, p_review_revision_id uuid default null,
  p_assignment_id uuid default null, p_credential_purpose text default null, p_mode text default null,
  p_recipient_role text default null, p_verifier text default null, p_key_version bigint default null,
  p_expires_at timestamptz default null, p_dispatch_deadline timestamptz default null
)
returns uuid
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  new_issuance_id uuid;
  envelope_purpose text;
begin
  if p_outcome = 'issued' then
    envelope_purpose := case p_credential_purpose when 'sign' then 'signing' when 'view' then 'secure-send' end;
    with fresh_invitation as (
      insert into opencharter_private.signing_guest_invitations (
        company_id, envelope_id, review_revision_id, assignment_id, envelope_purpose, mode,
        recipient_role, purpose, verifier, key_version, expires_at, initial_intent_operation_id, initial_closure_command_id
      ) values (
        p_company_id, p_envelope_id, p_review_revision_id, p_assignment_id, envelope_purpose, p_mode,
        p_recipient_role, p_credential_purpose, p_verifier, p_key_version, p_expires_at,
        p_intent_operation_id, p_closure_command_id
      ) returning issuance_id
    )
    insert into opencharter_private.signing_invitation_closures (
      company_id, intent_operation_id, claim_command_id, worker_instance_id, fence,
      closure_command_id, outcome, issuance_id, dispatch_deadline
    )
    select p_company_id, p_intent_operation_id, p_claim_command_id, p_worker_instance_id, p_fence,
      p_closure_command_id, p_outcome, f.issuance_id, p_dispatch_deadline
    from fresh_invitation as f
    returning issuance_id into strict new_issuance_id;
  else
    if num_nonnulls(p_envelope_id, p_review_revision_id, p_assignment_id, p_credential_purpose,
      p_mode, p_recipient_role, p_verifier, p_key_version, p_expires_at, p_dispatch_deadline) <> 0
    then
      raise check_violation;
    end if;
    insert into opencharter_private.signing_invitation_closures (
      company_id, intent_operation_id, claim_command_id, worker_instance_id, fence, closure_command_id, outcome
    ) values (
      p_company_id, p_intent_operation_id, p_claim_command_id, p_worker_instance_id, p_fence, p_closure_command_id, p_outcome
    );
  end if;
  return new_issuance_id;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing invitation closure contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing invitation closure requires Read Committed' using errcode = '25000';
  when unique_violation then
    raise exception 'Signing invitation closure identity already used' using errcode = '23505';
  when others then
    raise exception 'Invalid signing invitation closure' using errcode = '23514';
end;
$$;

revoke all on function opencharter_private.guard_initial_signing_invitation_issuance(),
  opencharter_private.prepare_signing_invitation_closure(),
  opencharter_private.check_inserted_signing_invitation_closures(),
  opencharter_private.close_initial_signing_invitation_claim(
    uuid, uuid, uuid, uuid, bigint, uuid, text, uuid, uuid, uuid, text, text, text, text, bigint, timestamptz, timestamptz
  )
from public, anon, authenticated, service_role, authenticator;
