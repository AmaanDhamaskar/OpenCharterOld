-- Retain transport facts for the first code separately from invitation facts.
create table opencharter_private.signing_code_observations (
  company_id uuid not null,
  operation_id uuid not null,
  issuance_command_id uuid not null,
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
  foreign key (company_id, operation_id, dispatch_id)
    references opencharter_private.signing_code_dispatch_attempts (company_id, operation_id, dispatch_id),
  foreign key (company_id, envelope_id, event_sequence, event_digest)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest),
  constraint signing_code_observation_receipt check (
    (handoff_receipt_id is not null) = (outcome = 'accepted')
    and handoff_receipt_id is distinct from command_id
    and handoff_receipt_id is distinct from evidence_id
    and command_id <> evidence_id
  )
);

create unique index signing_code_observations_outcome_key
  on opencharter_private.signing_code_observations (company_id, operation_id, (outcome <> 'unknown'));

alter table opencharter_private.signing_code_observations enable row level security;
alter table opencharter_private.signing_code_observations force row level security;
revoke all on opencharter_private.signing_code_observations
  from public, anon, authenticated, service_role, authenticator;

create policy signing_code_observations_read on opencharter_private.signing_code_observations
  for select using (false);
create policy signing_code_observations_create on opencharter_private.signing_code_observations
  for insert with check (false);
create policy signing_code_observations_change on opencharter_private.signing_code_observations
  for update using (false) with check (false);
create policy signing_code_observations_remove on opencharter_private.signing_code_observations
  for delete using (false);

create trigger signing_code_observations_keep_history
  before update or delete on opencharter_private.signing_code_observations
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_code_observations_keep_history_on_truncate
  before truncate on opencharter_private.signing_code_observations
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_code_observations
  enable always trigger signing_code_observations_keep_history;
alter table opencharter_private.signing_code_observations
  enable always trigger signing_code_observations_keep_history_on_truncate;

-- Reserve journal, evidence and receipt identities across both observation kinds.
create table opencharter_private.signing_observation_bindings (
  company_id uuid not null,
  envelope_id uuid not null,
  event_sequence integer not null,
  event_digest bytea not null,
  dispatch_id uuid not null,
  intent_operation_id uuid,
  code_operation_id uuid,
  command_id uuid not null,
  evidence_id uuid not null unique,
  handoff_receipt_id uuid unique,
  primary key (company_id, envelope_id, event_sequence),
  check (num_nonnulls(intent_operation_id, code_operation_id) = 1),
  foreign key (company_id, envelope_id, event_sequence, event_digest)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest),
  foreign key (company_id, intent_operation_id, dispatch_id)
    references opencharter_private.signing_invitation_dispatch_attempts (company_id, intent_operation_id, dispatch_id),
  foreign key (company_id, code_operation_id, dispatch_id)
    references opencharter_private.signing_code_dispatch_attempts (company_id, operation_id, dispatch_id)
);

alter table opencharter_private.signing_observation_bindings enable row level security;
alter table opencharter_private.signing_observation_bindings force row level security;
revoke all on opencharter_private.signing_observation_bindings
  from public, anon, authenticated, service_role, authenticator;

create policy signing_observation_bindings_read on opencharter_private.signing_observation_bindings
  for select using (false);
create policy signing_observation_bindings_create on opencharter_private.signing_observation_bindings
  for insert with check (false);
create policy signing_observation_bindings_change on opencharter_private.signing_observation_bindings
  for update using (false) with check (false);
create policy signing_observation_bindings_remove on opencharter_private.signing_observation_bindings
  for delete using (false);

create trigger signing_observation_bindings_keep_history
  before update or delete on opencharter_private.signing_observation_bindings
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_observation_bindings_keep_history_on_truncate
  before truncate on opencharter_private.signing_observation_bindings
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_observation_bindings
  enable always trigger signing_observation_bindings_keep_history;
alter table opencharter_private.signing_observation_bindings
  enable always trigger signing_observation_bindings_keep_history_on_truncate;

-- Both fixed commands hold the company lock before appending and reserving.
-- The unique indexes also arbitrate identity collisions across companies.
create function opencharter_private.append_signing_observation_event(
  p_company_id uuid, p_envelope_id uuid, p_review_revision_id uuid,
  p_outcome text, p_service_principal_id uuid, p_review_commitment bytea,
  p_dispatch_id uuid, p_intent_operation_id uuid, p_code_operation_id uuid,
  p_command_id uuid, p_evidence_id uuid, p_handoff_receipt_id uuid
)
returns table (event_count integer, head_digest bytea)
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  journal record;
begin
  select * into strict journal from opencharter_private.append_signing_event(
    p_company_id, p_envelope_id, p_review_revision_id, 'delivery_' || p_outcome,
    'service', p_service_principal_id, p_review_commitment, p_evidence_id
  );
  insert into opencharter_private.signing_observation_bindings (
    company_id, envelope_id, event_sequence, event_digest, dispatch_id,
    intent_operation_id, code_operation_id, command_id, evidence_id, handoff_receipt_id
  ) values (
    p_company_id, p_envelope_id, journal.event_count, journal.head_digest, p_dispatch_id,
    p_intent_operation_id, p_code_operation_id, p_command_id, p_evidence_id, p_handoff_receipt_id
  );
  return query select journal.event_count, journal.head_digest;
end;
$$;

create function opencharter_private.require_signing_observation_binding()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  intent_id uuid;
  code_id uuid;
begin
  -- The prepare trigger runs first. Without origin rights it skips stamping
  -- so table-only probes reach the deny policy.
  if new.observation_transaction_id is null then
    return new;
  end if;
  if tg_relid = 'opencharter_private.signing_invitation_observations'::regclass then
    intent_id := new.intent_operation_id;
  else
    code_id := new.operation_id;
  end if;
  if not exists (
    select 1 from opencharter_private.signing_observation_bindings as b
    where (b.company_id, b.envelope_id, b.event_sequence, b.event_digest, b.dispatch_id, b.command_id, b.evidence_id) =
      (new.company_id, new.envelope_id, new.event_sequence, new.event_digest, new.dispatch_id, new.command_id, new.evidence_id)
      and b.intent_operation_id is not distinct from intent_id
      and b.code_operation_id is not distinct from code_id
      and b.handoff_receipt_id is not distinct from new.handoff_receipt_id
  ) then
    raise check_violation;
  end if;
  return new;
end;
$$;

create trigger signing_code_observations_require_binding
  before insert on opencharter_private.signing_code_observations
  for each row execute function opencharter_private.require_signing_observation_binding();
alter table opencharter_private.signing_code_observations
  enable always trigger signing_code_observations_require_binding;

create function opencharter_private.lock_signing_code_observation_origin(
  p_company_id uuid, p_operation_id uuid, p_issuance_command_id uuid,
  p_dispatch_id uuid, p_worker_instance_id uuid, p_fence bigint, p_generation integer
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

  -- Read immutable history in a fresh statement after obtaining the company
  -- lock. The dispatch references the original challenge and assigned flow;
  -- T161 retains the original principal, custody and T124 invitation intent.
  -- A T147 invitation marker cannot satisfy this code-specific join.
  select a.dispatch_transaction_id, a.attempted_at, i.envelope_id, i.review_revision_id, d.review_commitment
    into strict origin
  from opencharter_private.signing_code_dispatch_attempts as a
  join opencharter_private.signing_initial_code_work as w using (company_id, operation_id, challenge_id)
  join opencharter_private.signing_invitation_intents as i
    on (i.company_id, i.operation_id) = (w.company_id, w.intent_operation_id)
  join opencharter_private.signing_delivery_decisions as d
    on (d.company_id, d.operation_id, d.envelope_id, d.review_revision_id) =
       (i.company_id, i.decision_operation_id, i.envelope_id, i.review_revision_id)
  where (a.company_id, a.operation_id, w.issuance_command_id, a.dispatch_id, w.worker_instance_id,
    w.fence, w.generation, w.kind) =
    (p_company_id, p_operation_id, p_issuance_command_id, p_dispatch_id, p_worker_instance_id,
      p_fence, p_generation, 'code');

  if origin.dispatch_transaction_id = pg_current_xact_id() then
    raise check_violation;
  end if;

  return query select origin.attempted_at, origin.envelope_id, origin.review_revision_id, origin.review_commitment;
end;
$$;

create function opencharter_private.prepare_signing_code_observation()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  origin record;
begin
  -- Leave INSERT denial to RLS for a role with table rights but no origin access.
  if not has_function_privilege(current_user,
    'opencharter_private.lock_signing_code_observation_origin(uuid, uuid, uuid, uuid, uuid, bigint, integer)', 'EXECUTE')
  then
    new.observed_at := null;
    new.observation_transaction_id := null;
    return new;
  end if;
  if num_nonnulls(new.observed_at, new.observation_transaction_id) <> 0 then
    raise check_violation;
  end if;

  select * into strict origin from opencharter_private.lock_signing_code_observation_origin(
    new.company_id, new.operation_id, new.issuance_command_id, new.dispatch_id, new.worker_instance_id, new.fence, new.generation
  );
  if new.outcome = 'unknown' and exists (
    select 1 from opencharter_private.signing_code_observations as o
    where (o.company_id, o.operation_id) = (new.company_id, new.operation_id)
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

create trigger signing_code_observations_prepare
  before insert on opencharter_private.signing_code_observations
  for each row execute function opencharter_private.prepare_signing_code_observation();
alter table opencharter_private.signing_code_observations
  enable always trigger signing_code_observations_prepare;

-- The qualified T88 caller supplies the authenticated observing principal
-- and separately attests the original T98 invocation and protected evidence.
create function opencharter_private.record_initial_signing_code_observation(
  p_company_id uuid, p_operation_id uuid, p_issuance_command_id uuid,
  p_dispatch_id uuid, p_worker_instance_id uuid,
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

  select * into strict origin from opencharter_private.lock_signing_code_observation_origin(
    p_company_id, p_operation_id, p_issuance_command_id, p_dispatch_id, p_worker_instance_id, p_fence, p_generation
  );

  -- Append and bind the event before the insert guard checks ownership.
  -- An insert failure rolls back the journal and all identity reservations.
  select * into strict journal from opencharter_private.append_signing_observation_event(
    p_company_id, origin.envelope_id, origin.review_revision_id, p_outcome, p_service_principal_id,
    origin.review_commitment, p_dispatch_id, null, p_operation_id,
    p_command_id, p_evidence_id, p_handoff_receipt_id
  );

  insert into opencharter_private.signing_code_observations (
    company_id, operation_id, issuance_command_id, dispatch_id, worker_instance_id, fence, generation,
    command_id, service_principal_id, outcome, evidence_id, handoff_receipt_id,
    envelope_id, event_sequence, event_digest
  ) values (
    p_company_id, p_operation_id, p_issuance_command_id, p_dispatch_id, p_worker_instance_id, p_fence, p_generation,
    p_command_id, p_service_principal_id, p_outcome, p_evidence_id, p_handoff_receipt_id,
    origin.envelope_id, journal.event_count, journal.head_digest
  )
  returning observed_at into strict recorded_at;
  return recorded_at;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing code observation contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing code observation requires Read Committed' using errcode = '25000';
  when unique_violation then
    raise exception 'Signing code observation identity already used' using errcode = '23505';
  when assert_failure or others then
    raise exception 'Invalid signing code observation' using errcode = '23514';
end;
$$;

-- The caller already pins every input, including the opaque receipt ID when
-- applicable. Confirm only an exact prior commit on the qualified read lane.
create function opencharter_private.find_initial_signing_code_observation(
  p_company_id uuid, p_operation_id uuid, p_issuance_command_id uuid,
  p_dispatch_id uuid, p_worker_instance_id uuid,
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
  from opencharter_private.signing_code_observations as o
  where (o.company_id, o.operation_id, o.issuance_command_id, o.dispatch_id, o.worker_instance_id, o.fence, o.generation,
    o.command_id, o.service_principal_id, o.outcome, o.evidence_id) =
    (p_company_id, p_operation_id, p_issuance_command_id, p_dispatch_id, p_worker_instance_id, p_fence, p_generation,
      p_command_id, p_service_principal_id, p_outcome, p_evidence_id)
    and o.handoff_receipt_id is not distinct from p_handoff_receipt_id
    and o.observation_transaction_id is distinct from pg_current_xact_id_if_assigned();
  return recorded_at;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing code observation contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing code observation requires Read Committed' using errcode = '25000';
  when assert_failure or others then
    raise exception 'Invalid signing code observation' using errcode = '23514';
end;
$$;

-- Exclude legacy writers from the backfill through installation of the new
-- invitation command and guard. History keeps its original timestamps and IDs.
do $backfill$
begin
  lock table opencharter_private.signing_invitation_observations in share row exclusive mode;
  insert into opencharter_private.signing_observation_bindings (
    company_id, envelope_id, event_sequence, event_digest, dispatch_id,
    intent_operation_id, command_id, evidence_id, handoff_receipt_id
  )
  select company_id, envelope_id, event_sequence, event_digest, dispatch_id,
    intent_operation_id, command_id, evidence_id, handoff_receipt_id
  from opencharter_private.signing_invitation_observations;

  create trigger signing_invitation_observations_require_binding
    before insert on opencharter_private.signing_invitation_observations
    for each row execute function opencharter_private.require_signing_observation_binding();
  alter table opencharter_private.signing_invitation_observations
    enable always trigger signing_invitation_observations_require_binding;

  create or replace function opencharter_private.record_initial_signing_invitation_observation(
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

    -- Append and bind the event before the insert guard checks ownership.
    -- An insert failure rolls back the journal and all identity reservations.
    select * into strict journal from opencharter_private.append_signing_observation_event(
      p_company_id, origin.envelope_id, origin.review_revision_id, p_outcome, p_service_principal_id,
      origin.review_commitment, p_dispatch_id, p_intent_operation_id, null,
      p_command_id, p_evidence_id, p_handoff_receipt_id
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
end;
$backfill$;

revoke all on function opencharter_private.require_signing_observation_binding(),
  opencharter_private.append_signing_observation_event(
    uuid, uuid, uuid, text, uuid, bytea, uuid, uuid, uuid, uuid, uuid, uuid
  ),
  opencharter_private.prepare_signing_code_observation(),
  opencharter_private.lock_signing_code_observation_origin(uuid, uuid, uuid, uuid, uuid, bigint, integer),
  opencharter_private.record_initial_signing_code_observation(
    uuid, uuid, uuid, uuid, uuid, bigint, integer, uuid, uuid, text, uuid, uuid
  ),
  opencharter_private.find_initial_signing_code_observation(
    uuid, uuid, uuid, uuid, uuid, bigint, integer, uuid, uuid, text, uuid, uuid
  )
from public, anon, authenticated, service_role, authenticator;
