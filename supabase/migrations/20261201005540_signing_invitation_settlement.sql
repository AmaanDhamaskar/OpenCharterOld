-- Existing markers predate this migration. Its top-level ID is a conservative
-- witness for them, including if the migrations ran in the same transaction.
alter table opencharter_private.signing_invitation_dispatch_attempts
  add column dispatch_transaction_id xid8 not null default pg_current_xact_id(),
  add constraint signing_invitation_dispatch_settlement_key unique (company_id, intent_operation_id, dispatch_id);
alter table opencharter_private.signing_invitation_dispatch_attempts
  alter column dispatch_transaction_id drop default;

create function opencharter_private.stamp_signing_invitation_dispatch_transaction()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  new.dispatch_transaction_id := pg_current_xact_id();
  return new;
end;
$$;

create trigger signing_invitation_dispatch_stamp_transaction
  before insert on opencharter_private.signing_invitation_dispatch_attempts
  for each row execute function opencharter_private.stamp_signing_invitation_dispatch_transaction();
alter table opencharter_private.signing_invitation_dispatch_attempts
  enable always trigger signing_invitation_dispatch_stamp_transaction;

create table opencharter_private.signing_invitation_observations (
  company_id uuid not null,
  intent_operation_id uuid not null,
  dispatch_id uuid not null,
  worker_instance_id uuid not null,
  fence bigint not null check (fence > 0),
  generation integer not null check (generation = 1),
  command_id uuid primary key,
  service_principal_id uuid not null,
  outcome text collate "C" not null check (outcome in ('unknown', 'failed', 'accepted')),
  evidence_id uuid not null unique,
  handoff_receipt_id uuid unique,
  envelope_id uuid not null,
  event_sequence integer not null,
  event_digest bytea not null,
  observed_at timestamptz not null check (isfinite(observed_at)),
  observation_transaction_id xid8 not null,
  foreign key (company_id, intent_operation_id, dispatch_id)
    references opencharter_private.signing_invitation_dispatch_attempts (company_id, intent_operation_id, dispatch_id),
  foreign key (company_id, envelope_id, event_sequence, event_digest)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest),
  constraint signing_invitation_observation_receipt check (
    (handoff_receipt_id is not null) = (outcome = 'accepted')
    and handoff_receipt_id is distinct from command_id
    and handoff_receipt_id is distinct from evidence_id
    and command_id <> evidence_id
  )
);

create unique index signing_invitation_observations_outcome_key
  on opencharter_private.signing_invitation_observations (company_id, intent_operation_id, (outcome <> 'unknown'));

alter table opencharter_private.signing_invitation_observations enable row level security;
alter table opencharter_private.signing_invitation_observations force row level security;
revoke all on opencharter_private.signing_invitation_observations
  from public, anon, authenticated, service_role, authenticator;

create policy signing_invitation_observations_read on opencharter_private.signing_invitation_observations
  for select using (false);
create policy signing_invitation_observations_create on opencharter_private.signing_invitation_observations
  for insert with check (false);
create policy signing_invitation_observations_change on opencharter_private.signing_invitation_observations
  for update using (false) with check (false);
create policy signing_invitation_observations_remove on opencharter_private.signing_invitation_observations
  for delete using (false);

create trigger signing_invitation_observations_keep_history
  before update or delete on opencharter_private.signing_invitation_observations
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_invitation_observations_keep_history_on_truncate
  before truncate on opencharter_private.signing_invitation_observations
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_invitation_observations
  enable always trigger signing_invitation_observations_keep_history;
alter table opencharter_private.signing_invitation_observations
  enable always trigger signing_invitation_observations_keep_history_on_truncate;

create function opencharter_private.prepare_signing_invitation_observation()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  origin record;
  journal_type text;
begin
  -- Test-only table grants can exercise the deny policy without journal rights.
  if not has_function_privilege(current_user,
    'opencharter_private.append_signing_event(uuid, uuid, uuid, text, text, uuid, bytea, uuid)', 'EXECUTE')
  then
    new.observed_at := null;
    return new;
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;

  journal_type := case new.outcome
    when 'unknown' then 'delivery_unknown'
    when 'failed' then 'delivery_failed'
    when 'accepted' then 'delivery_accepted'
  end;
  if journal_type is null
    or num_nulls(new.command_id, new.service_principal_id, new.evidence_id) <> 0
    or (new.handoff_receipt_id is not null) <> (new.outcome = 'accepted')
    or num_nonnulls(new.envelope_id, new.event_sequence, new.event_digest,
      new.observed_at, new.observation_transaction_id) <> 0
  then
    raise check_violation;
  end if;

  perform 1 from public.companies as c where c.id = new.company_id for update of c;
  if not found then
    raise check_violation;
  end if;

  -- A fresh statement after the company lock resolves only immutable history.
  -- The dispatch and closure references carry the original claim and issuance.
  select a.dispatch_transaction_id, a.attempted_at, i.envelope_id, i.review_revision_id, d.review_commitment
    into strict origin
  from opencharter_private.signing_invitation_dispatch_attempts as a
  join opencharter_private.signing_invitation_closures as c
    using (company_id, intent_operation_id, closure_command_id, issuance_id)
  join opencharter_private.signing_invitation_intents as i
    on (i.company_id, i.operation_id) = (a.company_id, a.intent_operation_id)
  join opencharter_private.signing_delivery_decisions as d
    on (d.company_id, d.operation_id, d.envelope_id, d.review_revision_id) =
       (i.company_id, i.decision_operation_id, i.envelope_id, i.review_revision_id)
  where (a.company_id, a.intent_operation_id, a.dispatch_id, c.worker_instance_id, c.fence, i.generation) =
    (new.company_id, new.intent_operation_id, new.dispatch_id, new.worker_instance_id, new.fence, new.generation);

  new.observation_transaction_id := pg_current_xact_id();
  if origin.dispatch_transaction_id = new.observation_transaction_id then
    raise check_violation;
  end if;

  if exists (
    select 1 from opencharter_private.signing_invitation_observations as o
    where (o.company_id, o.intent_operation_id) = (new.company_id, new.intent_operation_id)
      and (o.outcome <> 'unknown' or new.outcome = 'unknown')
  ) then
    raise unique_violation;
  end if;

  -- No membership, expiry, current review, stage or credential gate belongs
  -- to historical settlement. T10 takes the envelope lock after the company.
  new.envelope_id := origin.envelope_id;
  select e.event_count, e.head_digest into strict new.event_sequence, new.event_digest
  from opencharter_private.append_signing_event(
    new.company_id, new.envelope_id, origin.review_revision_id, journal_type,
    'service', new.service_principal_id, origin.review_commitment, new.evidence_id
  ) as e;

  select e.occurred_at into strict new.observed_at
  from opencharter_private.signing_events as e
  where (e.company_id, e.envelope_id, e.sequence, e.event_digest) =
    (new.company_id, new.envelope_id, new.event_sequence, new.event_digest)
    and (e.review_revision_id, e.event_type, e.principal_kind, e.principal_id, e.source_commitment, e.evidence_id) =
      (origin.review_revision_id, journal_type, 'service',
        new.service_principal_id, origin.review_commitment, new.evidence_id)
    and e.occurred_at >= date_trunc('milliseconds', origin.attempted_at, 'UTC');
  return new;
end;
$$;

create trigger signing_invitation_observations_prepare
  before insert on opencharter_private.signing_invitation_observations
  for each row execute function opencharter_private.prepare_signing_invitation_observation();
alter table opencharter_private.signing_invitation_observations
  enable always trigger signing_invitation_observations_prepare;

-- The qualified T88 caller supplies the authenticated service principal and
-- separately attests the exact original T98 invocation and protected evidence.
create function opencharter_private.record_initial_signing_invitation_observation(
  p_company_id uuid, p_intent_operation_id uuid, p_dispatch_id uuid, p_worker_instance_id uuid,
  p_fence bigint, p_generation integer, p_command_id uuid, p_service_principal_id uuid,
  p_outcome text, p_evidence_id uuid, p_handoff_receipt_id uuid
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
  insert into opencharter_private.signing_invitation_observations (
    company_id, intent_operation_id, dispatch_id, worker_instance_id, fence, generation,
    command_id, service_principal_id, outcome, evidence_id, handoff_receipt_id
  ) values (
    p_company_id, p_intent_operation_id, p_dispatch_id, p_worker_instance_id, p_fence, p_generation,
    p_command_id, p_service_principal_id, p_outcome, p_evidence_id, p_handoff_receipt_id
  )
  returning observed_at into strict recorded_at;
  return recorded_at;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing invitation observation contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing invitation observation requires Read Committed' using errcode = '25000';
  when unique_violation then
    raise exception 'Signing invitation observation identity already used' using errcode = '23505';
  when others then
    raise exception 'Invalid signing invitation observation' using errcode = '23514';
end;
$$;

-- The caller already pins every input, including the opaque receipt ID when
-- applicable. Confirm only an exact prior commit on the qualified read lane.
create function opencharter_private.find_initial_signing_invitation_observation(
  p_company_id uuid, p_intent_operation_id uuid, p_dispatch_id uuid, p_worker_instance_id uuid,
  p_fence bigint, p_generation integer, p_command_id uuid, p_service_principal_id uuid,
  p_outcome text, p_evidence_id uuid, p_handoff_receipt_id uuid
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

  select o.observed_at into recorded_at
  from opencharter_private.signing_invitation_observations as o
  where (o.company_id, o.intent_operation_id, o.dispatch_id, o.worker_instance_id, o.fence, o.generation,
    o.command_id, o.service_principal_id, o.outcome, o.evidence_id) =
    (p_company_id, p_intent_operation_id, p_dispatch_id, p_worker_instance_id, p_fence, p_generation,
      p_command_id, p_service_principal_id, p_outcome, p_evidence_id)
    and o.handoff_receipt_id is not distinct from p_handoff_receipt_id
    and o.observation_transaction_id <> pg_current_xact_id();
  return recorded_at;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing invitation observation contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing invitation observation requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing invitation observation' using errcode = '23514';
end;
$$;

revoke all on function
  opencharter_private.stamp_signing_invitation_dispatch_transaction(),
  opencharter_private.prepare_signing_invitation_observation(),
  opencharter_private.record_initial_signing_invitation_observation(
    uuid, uuid, uuid, uuid, bigint, integer, uuid, uuid, text, uuid, uuid
  ),
  opencharter_private.find_initial_signing_invitation_observation(
    uuid, uuid, uuid, uuid, bigint, integer, uuid, uuid, text, uuid, uuid
  )
from public, anon, authenticated, service_role, authenticator;
