-- Keep the prepared T160 projection local to the checked physical session.
-- The start and invitation keys point to immutable identities held under lock.
create table opencharter_private.signing_guest_first_code_pending (
  company_id uuid not null,
  flow_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  assignment_id uuid not null,
  issuance_id uuid not null,
  operation_id uuid not null,
  issuance_command_id uuid not null,
  challenge_id uuid not null,
  continuation_id uuid not null default gen_random_uuid(),
  checked_at_ms bigint not null,
  authority_expires_at_ms bigint not null check (authority_expires_at_ms between 0 and 9007199254740991),
  admission_expires_at_ms bigint not null,
  challenge_expires_at_ms bigint not null,
  backend_pid integer not null default pg_backend_pid(),
  transaction_id xid8 not null default pg_current_xact_id(),
  login_role name not null default session_user,
  primary key (company_id, operation_id),
  unique (backend_pid, transaction_id, login_role),
  foreign key (company_id, envelope_id, review_revision_id, assignment_id)
    references opencharter_private.signing_envelope_recipients (company_id, envelope_id, review_revision_id, assignment_id),
  foreign key (company_id, issuance_id)
    references opencharter_private.signing_guest_invitations (company_id, issuance_id),
  check (checked_at_ms < least(admission_expires_at_ms, challenge_expires_at_ms)
    and greatest(admission_expires_at_ms, challenge_expires_at_ms) <= authority_expires_at_ms)
);

alter table opencharter_private.signing_guest_first_code_pending enable row level security;
alter table opencharter_private.signing_guest_first_code_pending force row level security;
revoke all on opencharter_private.signing_guest_first_code_pending
  from public, anon, authenticated, service_role, authenticator;

create policy signing_guest_first_code_pending_read on opencharter_private.signing_guest_first_code_pending
  for select using (false);
create policy signing_guest_first_code_pending_create on opencharter_private.signing_guest_first_code_pending
  for insert with check (false);
create policy signing_guest_first_code_pending_change on opencharter_private.signing_guest_first_code_pending
  for update using (false) with check (false);
create policy signing_guest_first_code_pending_remove on opencharter_private.signing_guest_first_code_pending
  for delete using (false);

create trigger signing_guest_first_code_pending_keep_coordinates
  before update on opencharter_private.signing_guest_first_code_pending
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_guest_first_code_pending_keep_on_truncate
  before truncate on opencharter_private.signing_guest_first_code_pending
  for each statement execute function opencharter_private.reject_history_mutation();

create function opencharter_private.close_signing_guest_first_code()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    if exists (select 1 from opencharter_private.signing_guest_first_code_pending as p
      where (p.company_id, p.operation_id) = (new.company_id, new.operation_id)) then
      raise check_violation;
    end if;
    return null;
  end if;

  if (old.backend_pid, old.transaction_id, old.login_role) is distinct from
    (pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user)
    or not exists (
      select 1 from opencharter_private.signing_initial_code_work as w
      join opencharter_private.signing_guest_code_flows as f
        on (f.company_id, f.code_operation_id, f.challenge_id) = (w.company_id, w.operation_id, w.challenge_id)
      join opencharter_private.signing_guest_invitations as v on (v.company_id, v.issuance_id) = (w.company_id, w.issuance_id)
      join opencharter_private.signing_guest_limits as m
        on (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
          (v.company_id, v.envelope_id, v.review_revision_id, v.assignment_id, 'issuance')
      where (w.company_id, w.operation_id, w.issuance_id, w.issuance_command_id, w.challenge_id,
        w.issuance_transaction_id, f.flow_id) =
        (old.company_id, old.operation_id, old.issuance_id, old.issuance_command_id, old.challenge_id,
          old.transaction_id, old.flow_id)
        and (v.envelope_id, v.review_revision_id, v.assignment_id) =
          (old.envelope_id, old.review_revision_id, old.assignment_id)
        and v.consumed_at is not null and w.challenge_id = any(m.event_ids)
        and w.dispatch_deadline > clock_timestamp()
        and floor(extract(epoch from clock_timestamp()) * 1000) < old.admission_expires_at_ms
    )
  then
    raise check_violation;
  end if;
  return old;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing first code contention' using errcode = '40001';
  when others then
    raise exception 'Invalid signing first code' using errcode = '23514';
end;
$$;

create constraint trigger signing_guest_first_code_pending_no_commit
  after insert on opencharter_private.signing_guest_first_code_pending
  deferrable initially deferred for each row execute function opencharter_private.close_signing_guest_first_code();
create trigger signing_guest_first_code_pending_close
  before delete on opencharter_private.signing_guest_first_code_pending
  for each row execute function opencharter_private.close_signing_guest_first_code();
alter table opencharter_private.signing_guest_first_code_pending
  enable always trigger signing_guest_first_code_pending_keep_coordinates;
alter table opencharter_private.signing_guest_first_code_pending
  enable always trigger signing_guest_first_code_pending_keep_on_truncate;
alter table opencharter_private.signing_guest_first_code_pending
  enable always trigger signing_guest_first_code_pending_no_commit;
alter table opencharter_private.signing_guest_first_code_pending
  enable always trigger signing_guest_first_code_pending_close;

-- Resolve the worker authority pinned by the matching first-code transaction.
-- The standalone T162 admission and its original start and review bounds still apply.
create or replace function opencharter_private.lock_signing_guest_code_flow_inputs(
  p_company_id uuid, p_operation_id uuid, p_flow_id uuid
)
returns table (
  pending opencharter_private.signing_guest_starts,
  work opencharter_private.signing_initial_code_work,
  authenticated_scope jsonb, invitation_verifier text,
  issued_at_ms bigint, challenge_expires_at_ms bigint, invitation_expires_at_ms bigint,
  bundle_expires_at_ms bigint, source_expires_at_ms bigint
)
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  eligible record;
  invitation opencharter_private.signing_guest_invitations;
  challenge opencharter_private.signing_guest_challenges;
  first_code opencharter_private.signing_guest_first_code_pending;
  dispatched_at timestamptz;
  checked_at timestamptz;
  checked_at_ms bigint;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;

  perform 1 from public.companies as c where c.id = p_company_id for update of c;
  if not found then
    raise check_violation;
  end if;
  select w.* into strict work
  from opencharter_private.signing_initial_code_work as w
  where (w.company_id, w.operation_id) = (p_company_id, p_operation_id)
    and w.issuance_transaction_id = pg_current_xact_id_if_assigned()
    and exists (
      select 1 from opencharter_private.signing_guest_code_admissions as a
      where (a.company_id, a.flow_id, a.issuance_id, a.operation_id, a.issuance_command_id) =
        (w.company_id, p_flow_id, w.issuance_id, w.operation_id, w.issuance_command_id)
        and (a.backend_pid, a.transaction_id, a.login_role) =
          (pg_backend_pid(), w.issuance_transaction_id, session_user)
    );

  select * into strict eligible
  from opencharter_private.lock_initial_signing_invitation_eligibility(p_company_id, work.intent_operation_id);
  perform 1 from opencharter_private.signing_envelope_recipients as a
  where (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number, a.assignment_id) =
    (p_company_id, eligible.envelope_id, eligible.review_revision_id, eligible.review_revision_number, eligible.assignment_id)
  for no key update of a;
  if not found then
    raise check_violation;
  end if;

  select a.attempted_at into strict dispatched_at
  from opencharter_private.signing_invitation_closures as c
  join opencharter_private.signing_invitation_dispatch_attempts as a
    using (company_id, intent_operation_id, closure_command_id, issuance_id)
  where (c.company_id, c.intent_operation_id, c.closure_command_id, c.issuance_id, a.dispatch_id) =
    (p_company_id, work.intent_operation_id, work.closure_command_id, work.issuance_id, work.invitation_dispatch_id)
    and c.outcome = 'issued' and c.issuance_transaction_id <> work.issuance_transaction_id
    and a.dispatch_transaction_id <> work.issuance_transaction_id
    and not exists (
      select 1 from opencharter_private.signing_invitation_observations as o
      where (o.company_id, o.intent_operation_id, o.dispatch_id) =
        (a.company_id, a.intent_operation_id, a.dispatch_id) and o.outcome = 'failed'
    );

  select v.* into strict invitation
  from opencharter_private.signing_guest_invitations as v
  where (v.company_id, v.issuance_id) = (p_company_id, work.issuance_id)
  for update of v;
  select h.* into strict challenge
  from opencharter_private.signing_guest_challenges as h
  where (h.company_id, h.id, h.initial_code_operation_id) = (p_company_id, work.challenge_id, work.operation_id)
  for update of h;
  if (invitation.initial_intent_operation_id, invitation.initial_closure_command_id,
    invitation.envelope_id, invitation.review_revision_id, invitation.assignment_id,
    invitation.envelope_purpose, invitation.mode, invitation.recipient_role, invitation.purpose, invitation.format_version)
    is distinct from (work.intent_operation_id, work.closure_command_id, eligible.envelope_id,
      eligible.review_revision_id, eligible.assignment_id, eligible.purpose, eligible.mode, eligible.recipient_role,
      case eligible.purpose when 'signing' then 'sign' else 'view' end, 1)
    or num_nonnulls(invitation.attempt_id, invitation.revoked_at, invitation.superseded_at,
      challenge.consumed_at, challenge.revoked_at) <> 0
    or invitation.consumed_at is null or invitation.consumed_at < greatest(invitation.issued_at, dispatched_at)
    or challenge.invitation_verifier <> invitation.verifier or challenge.failed_attempts <> 0
    or challenge.issued_at < invitation.consumed_at or work.issued_at < challenge.issued_at
  then
    raise check_violation;
  end if;

  select s.* into strict pending
  from opencharter_private.signing_guest_starts as s
  where (s.company_id, s.flow_id) = (p_company_id, p_flow_id)
  for update of s;

  select p.* into first_code
  from opencharter_private.signing_guest_first_code_pending as p
  where (p.company_id, p.operation_id) = (work.company_id, work.operation_id);
  if found and (first_code.flow_id, first_code.issuance_id, first_code.issuance_command_id,
      first_code.challenge_id, first_code.envelope_id, first_code.review_revision_id, first_code.assignment_id,
      first_code.backend_pid, first_code.transaction_id, first_code.login_role)
    is distinct from (pending.flow_id, work.issuance_id, work.issuance_command_id,
      challenge.id, invitation.envelope_id, invitation.review_revision_id, invitation.assignment_id,
      pg_backend_pid(), work.issuance_transaction_id, session_user)
  then
    raise check_violation;
  end if;

  issued_at_ms := floor(extract(epoch from challenge.issued_at) * 1000)::bigint;
  challenge_expires_at_ms := floor(extract(epoch from challenge.expires_at) * 1000)::bigint;
  invitation_expires_at_ms := floor(extract(epoch from invitation.expires_at) * 1000)::bigint;
  bundle_expires_at_ms := least(pending.expires_at_ms,
    floor(extract(epoch from eligible.expires_at) * 1000)::bigint, first_code.authority_expires_at_ms);
  source_expires_at_ms := least(bundle_expires_at_ms, challenge_expires_at_ms, invitation_expires_at_ms);
  checked_at := clock_timestamp();
  checked_at_ms := floor(extract(epoch from checked_at) * 1000)::bigint;

  if pending.family <> invitation.recipient_role or pending.started_at_ms > issued_at_ms
    or pending.started_at_ms > floor(extract(epoch from invitation.consumed_at) * 1000)
    or challenge_expires_at_ms <= issued_at_ms or challenge_expires_at_ms > bundle_expires_at_ms
    or (first_code.operation_id is not null and challenge_expires_at_ms <> first_code.challenge_expires_at_ms)
    or checked_at < greatest(eligible.checked_at, work.issued_at) or checked_at_ms >= source_expires_at_ms
    or checked_at >= work.dispatch_deadline
    or extract(epoch from work.dispatch_deadline) * 1000 > pending.expires_at_ms
  then
    raise check_violation;
  end if;
  authenticated_scope := jsonb_build_object(
    'companyId', invitation.company_id, 'envelopeId', invitation.envelope_id,
    'reviewRevisionId', invitation.review_revision_id, 'assignmentId', invitation.assignment_id,
    'purpose', invitation.purpose, 'attemptId', invitation.attempt_id
  );
  invitation_verifier := invitation.verifier;
  return next;
end;
$$;

create function opencharter_private.prepare_signing_guest_first_code(
  p_company_id uuid, p_scope_company_id uuid, p_envelope_id uuid, p_review_revision_id uuid,
  p_assignment_id uuid, p_purpose text, p_attempt_id uuid, p_invitation_expires_at_ms bigint,
  p_invitation_verifier text, p_active_invitation_key_version bigint,
  p_origin text, p_family text, p_flow_id uuid, p_active_proof_key_generation bigint,
  p_binding_generation integer, p_command_generation integer,
  p_operation_id uuid, p_issuance_command_id uuid, p_challenge_id uuid, p_authority_expires_at_ms bigint
)
returns table (
  continuation_id uuid, invitation_id uuid, checked_at_ms bigint, admission_expires_at_ms bigint,
  challenge_expires_at_ms bigint, started_at_ms bigint, expires_at_ms bigint, cookie_verifier text,
  tab_verifier text, redeem_verifier text, continue_verifier text, logout_verifier text
)
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  projection record;
  review_expires_at_ms bigint;
begin
  if num_nulls(p_operation_id, p_issuance_command_id, p_challenge_id, p_authority_expires_at_ms) <> 0
    or p_operation_id = p_issuance_command_id
    or p_authority_expires_at_ms not between 0 and 9007199254740991 then
    raise check_violation;
  end if;

  select * into strict projection from opencharter_private.lock_initial_signing_guest_redemption(
    p_company_id, p_scope_company_id, p_envelope_id, p_review_revision_id, p_assignment_id,
    p_purpose, p_attempt_id, p_invitation_expires_at_ms, p_invitation_verifier, p_active_invitation_key_version,
    p_origin, p_family, p_flow_id, p_active_proof_key_generation, p_binding_generation, p_command_generation
  );
  select floor(extract(epoch from t.expires_at) * 1000)::bigint into strict review_expires_at_ms
  from opencharter_private.signing_review_terms as t
  where (t.company_id, t.envelope_id, t.review_revision_id) =
    (p_company_id, p_envelope_id, p_review_revision_id);

  checked_at_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  if checked_at_ms < projection.checked_at_ms then
    raise check_violation;
  end if;
  admission_expires_at_ms := least(projection.live_expires_at_ms, p_authority_expires_at_ms);
  -- T13 binds its verifier to this exact expiry. Reserve it while unused.
  -- The challenge's T35 issuance stamp will be at or after this clock sample.
  challenge_expires_at_ms := least(checked_at_ms + 600000, projection.expires_at_ms,
    review_expires_at_ms, p_authority_expires_at_ms);
  insert into opencharter_private.signing_guest_first_code_pending as p (
    company_id, flow_id, envelope_id, review_revision_id, assignment_id, issuance_id,
    operation_id, issuance_command_id, challenge_id, checked_at_ms, authority_expires_at_ms,
    admission_expires_at_ms, challenge_expires_at_ms
  ) values (p_company_id, p_flow_id, p_envelope_id, p_review_revision_id, p_assignment_id, projection.invitation_id,
    p_operation_id, p_issuance_command_id, p_challenge_id, checked_at_ms, p_authority_expires_at_ms,
    admission_expires_at_ms, challenge_expires_at_ms)
  returning p.continuation_id into continuation_id;

  invitation_id := projection.invitation_id;
  started_at_ms := projection.started_at_ms;
  expires_at_ms := projection.expires_at_ms;
  cookie_verifier := projection.cookie_verifier;
  tab_verifier := projection.tab_verifier;
  redeem_verifier := projection.redeem_verifier;
  continue_verifier := projection.continue_verifier;
  logout_verifier := projection.logout_verifier;
  return next;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing first code contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing first code requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing first code' using errcode = '23514';
end;
$$;

create function opencharter_private.issue_signing_guest_first_code(
  p_company_id uuid, p_operation_id uuid, p_continuation_id uuid, p_worker_confirmed boolean,
  p_challenge_verifier text, p_service_principal_id uuid, p_worker_instance_id uuid,
  p_custody_owner_id uuid, p_custody_expires_at timestamptz
)
returns table (issued_at_ms bigint, challenge_expires_at_ms bigint, bundle_expires_at_ms bigint)
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  pending opencharter_private.signing_guest_first_code_pending;
  invitation opencharter_private.signing_guest_invitations;
  start_row opencharter_private.signing_guest_starts;
  invitation_dispatch_id uuid;
  sampled_at timestamptz;
  consumed_at_ms bigint;
  challenge_expires_at timestamptz;
  code_dispatch_deadline timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  if p_worker_confirmed is distinct from true
    or num_nulls(p_challenge_verifier, p_service_principal_id, p_worker_instance_id,
      p_custody_owner_id, p_custody_expires_at) <> 0
    or octet_length(p_challenge_verifier) <> 43
    or p_challenge_verifier collate "C" !~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'
    or not isfinite(p_custody_expires_at)
  then
    raise check_violation;
  end if;
  select p.* into strict pending from opencharter_private.signing_guest_first_code_pending as p
  where (p.company_id, p.operation_id, p.continuation_id, p.backend_pid, p.transaction_id, p.login_role) =
    (p_company_id, p_operation_id, p_continuation_id, pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user);

  select v.* into strict invitation from opencharter_private.signing_guest_invitations as v
  where (v.company_id, v.issuance_id, v.envelope_id, v.review_revision_id, v.assignment_id) =
    (pending.company_id, pending.issuance_id, pending.envelope_id, pending.review_revision_id, pending.assignment_id);
  select s.* into strict start_row from opencharter_private.signing_guest_starts as s
  where (s.company_id, s.flow_id) = (pending.company_id, pending.flow_id);

  -- The worker's confirmation applies only to this pending T160 result.
  -- The original locks are held. T162 repeats T160 before allowing consumption.
  perform opencharter_private.admit_initial_signing_guest_code_flow(
    pending.company_id, invitation.company_id, invitation.envelope_id, invitation.review_revision_id,
    invitation.assignment_id, invitation.purpose, invitation.attempt_id,
    (extract(epoch from invitation.expires_at) * 1000)::bigint, invitation.verifier, invitation.key_version,
    start_row.origin, start_row.family, start_row.flow_id, start_row.key_generation,
    start_row.binding_generation, start_row.command_generation, pending.issuance_id,
    pending.operation_id, pending.issuance_command_id
  );

  if opencharter_private.meter_signing_guest_limit(pending.company_id, invitation.envelope_id,
    invitation.review_revision_id, invitation.assignment_id, 'issue', pending.challenge_id) is distinct from 'allowed'
  then
    raise check_violation;
  end if;

  select a.dispatch_id into strict invitation_dispatch_id
  from opencharter_private.signing_invitation_dispatch_attempts as a
  where (a.company_id, a.intent_operation_id, a.closure_command_id, a.issuance_id) =
    (pending.company_id, invitation.initial_intent_operation_id, invitation.initial_closure_command_id,
      pending.issuance_id);

  -- Sample again after the meter lock. The dispatch window also has to fit
  -- the original invitation and the worker's confirmed live authority.
  sampled_at := clock_timestamp();
  consumed_at_ms := floor(extract(epoch from sampled_at) * 1000)::bigint;
  challenge_expires_at := timestamptz 'epoch' + pending.challenge_expires_at_ms * interval '1 millisecond';
  code_dispatch_deadline := least(sampled_at + interval '30 seconds', p_custody_expires_at, challenge_expires_at,
    timestamptz 'epoch' + pending.admission_expires_at_ms * interval '1 millisecond');
  if consumed_at_ms < pending.checked_at_ms or sampled_at >= code_dispatch_deadline then
    raise check_violation;
  end if;

  update opencharter_private.signing_guest_invitations as v
  set consumed_at = sampled_at
  where (v.company_id, v.issuance_id) = (pending.company_id, pending.issuance_id) and v.consumed_at is null;
  if not found then
    raise check_violation;
  end if;

  with fresh as (
    insert into opencharter_private.signing_guest_challenges
      (company_id, id, invitation_verifier, verifier, expires_at, initial_code_operation_id)
    values (pending.company_id, pending.challenge_id, invitation.verifier, p_challenge_verifier,
      challenge_expires_at, pending.operation_id)
    returning id
  )
  insert into opencharter_private.signing_initial_code_work
    (company_id, operation_id, intent_operation_id, closure_command_id, issuance_id, invitation_dispatch_id,
      challenge_id, issuance_command_id, service_principal_id, worker_instance_id, custody_owner_id,
      custody_expires_at, dispatch_deadline)
  select pending.company_id, pending.operation_id, invitation.initial_intent_operation_id,
    invitation.initial_closure_command_id, pending.issuance_id, invitation_dispatch_id, fresh.id,
    pending.issuance_command_id, p_service_principal_id, p_worker_instance_id, p_custody_owner_id,
    p_custody_expires_at, code_dispatch_deadline
  from fresh;

  return query select i.issued_at_ms, i.challenge_expires_at_ms, i.bundle_expires_at_ms
  from opencharter_private.lock_signing_guest_code_flow_inputs(p_company_id, p_operation_id, pending.flow_id) as i;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing first code contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing first code requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing first code' using errcode = '23514';
end;
$$;

create function opencharter_private.finish_signing_guest_first_code(
  p_company_id uuid, p_operation_id uuid, p_continuation_id uuid,
  p_service_principal_id uuid, p_worker_instance_id uuid, p_custody_owner_id uuid, p_durable jsonb
)
returns void
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  pending opencharter_private.signing_guest_first_code_pending;
  start_row opencharter_private.signing_guest_starts;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  select p.* into strict pending from opencharter_private.signing_guest_first_code_pending as p
  where (p.company_id, p.operation_id, p.continuation_id, p.backend_pid, p.transaction_id, p.login_role) =
    (p_company_id, p_operation_id, p_continuation_id, pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user);
  select s.* into strict start_row from opencharter_private.signing_guest_starts as s
  where (s.company_id, s.flow_id) = (pending.company_id, pending.flow_id);

  perform opencharter_private.assign_initial_signing_guest_code_flow(
    pending.company_id, start_row.origin, start_row.family, pending.flow_id, start_row.key_generation,
    pending.issuance_id, pending.operation_id, pending.issuance_command_id, p_service_principal_id,
    p_worker_instance_id, p_custody_owner_id, p_durable
  );

  -- After all conversion effects and waits, close the pending command only
  -- against the exact immutable T161 work and assigned T162 replacement.
  delete from opencharter_private.signing_guest_first_code_pending as p
  where (p.company_id, p.operation_id) = (pending.company_id, pending.operation_id);
  if not found then
    raise check_violation;
  end if;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing first code contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing first code requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing first code' using errcode = '23514';
end;
$$;

revoke all on function opencharter_private.close_signing_guest_first_code(),
  opencharter_private.prepare_signing_guest_first_code(uuid, uuid, uuid, uuid, uuid, text, uuid, bigint, text,
    bigint, text, text, uuid, bigint, integer, integer, uuid, uuid, uuid, bigint),
  opencharter_private.issue_signing_guest_first_code(uuid, uuid, uuid, boolean, text, uuid, uuid, uuid, timestamptz),
  opencharter_private.finish_signing_guest_first_code(uuid, uuid, uuid, uuid, uuid, uuid, jsonb)
from public, anon, authenticated, service_role, authenticator;
