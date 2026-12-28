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
  unique (company_id, envelope_id, event_sequence),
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

create function opencharter_private.lock_signing_invitation_observation_origin(
  p_company_id uuid, p_intent_operation_id uuid, p_dispatch_id uuid, p_worker_instance_id uuid,
  p_fence bigint, p_generation integer
)
returns table (attempted_at timestamptz, envelope_id uuid, review_revision_id uuid, review_commitment bytea)
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  origin record;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  perform 1 from public.companies as c where c.id = p_company_id for update of c;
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
    (p_company_id, p_intent_operation_id, p_dispatch_id, p_worker_instance_id, p_fence, p_generation);

  if origin.dispatch_transaction_id = pg_current_xact_id() then
    raise check_violation;
  end if;

  return query select origin.attempted_at, origin.envelope_id, origin.review_revision_id, origin.review_commitment;
end;
$$;

create function opencharter_private.prepare_signing_invitation_observation()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  origin record;
begin
  -- Test-only table grants can exercise the deny policy without origin rights.
  if not has_function_privilege(current_user,
    'opencharter_private.lock_signing_invitation_observation_origin(uuid, uuid, uuid, uuid, bigint, integer)', 'EXECUTE')
  then
    new.observed_at := null;
    return new;
  end if;
  if num_nonnulls(new.observed_at, new.observation_transaction_id) <> 0 then
    raise check_violation;
  end if;

  select * into strict origin from opencharter_private.lock_signing_invitation_observation_origin(
    new.company_id, new.intent_operation_id, new.dispatch_id, new.worker_instance_id, new.fence, new.generation
  );
  if new.outcome = 'unknown' and exists (
    select 1 from opencharter_private.signing_invitation_observations as o
    where (o.company_id, o.intent_operation_id) = (new.company_id, new.intent_operation_id)
      and o.outcome <> 'unknown'
  ) then
    raise unique_violation;
  end if;

  -- Keep the insert guard free of journal writes. PostgreSQL runs BEFORE
  -- INSERT triggers even when ON CONFLICT skips the incoming row.
  select e.occurred_at into strict new.observed_at
  from opencharter_private.signing_events as e
  where (e.company_id, e.envelope_id, e.sequence, e.event_digest) =
    (new.company_id, origin.envelope_id, new.event_sequence, new.event_digest)
    and new.envelope_id = origin.envelope_id
    and (e.review_revision_id, e.event_type, e.principal_kind, e.principal_id, e.source_commitment, e.evidence_id) =
      (origin.review_revision_id, 'delivery_' || new.outcome, 'service',
        new.service_principal_id, origin.review_commitment, new.evidence_id)
    and e.occurred_at >= date_trunc('milliseconds', origin.attempted_at, 'UTC');
  new.observation_transaction_id := pg_current_xact_id();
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
  origin record;
  journal record;
begin
  if p_outcome is null or p_outcome collate "C" not in ('unknown', 'failed', 'accepted')
    or num_nulls(p_command_id, p_service_principal_id, p_evidence_id) <> 0
    or (p_handoff_receipt_id is not null) <> (p_outcome = 'accepted')
  then
    raise check_violation;
  end if;

  select * into strict origin from opencharter_private.lock_signing_invitation_observation_origin(
    p_company_id, p_intent_operation_id, p_dispatch_id, p_worker_instance_id, p_fence, p_generation
  );

  -- This fixed command appends under the T10 envelope lock, then inserts
  -- exactly one observation. Any insert failure rolls back the append.
  select * into strict journal from opencharter_private.append_signing_event(
    p_company_id, origin.envelope_id, origin.review_revision_id, 'delivery_' || p_outcome,
    'service', p_service_principal_id, origin.review_commitment, p_evidence_id
  );

  insert into opencharter_private.signing_invitation_observations (
    company_id, intent_operation_id, dispatch_id, worker_instance_id, fence, generation,
    command_id, service_principal_id, outcome, evidence_id, handoff_receipt_id,
    envelope_id, event_sequence, event_digest
  ) values (
    p_company_id, p_intent_operation_id, p_dispatch_id, p_worker_instance_id, p_fence, p_generation,
    p_command_id, p_service_principal_id, p_outcome, p_evidence_id, p_handoff_receipt_id,
    origin.envelope_id, journal.event_count, journal.head_digest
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
  opencharter_private.lock_signing_invitation_observation_origin(uuid, uuid, uuid, uuid, bigint, integer),
  opencharter_private.record_initial_signing_invitation_observation(
    uuid, uuid, uuid, uuid, bigint, integer, uuid, uuid, text, uuid, uuid
  ),
  opencharter_private.find_initial_signing_invitation_observation(
    uuid, uuid, uuid, uuid, bigint, integer, uuid, uuid, text, uuid, uuid
  )
from public, anon, authenticated, service_role, authenticator;
