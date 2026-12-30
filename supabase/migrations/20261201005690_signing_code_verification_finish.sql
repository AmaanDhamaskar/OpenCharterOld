-- Keep the preparation immutable. An exact finish row closes its one-use
-- continuation and, for success, locates the immutable verification evidence.
alter table opencharter_private.signing_code_verification_preparations
  add unique (company_id, continuation_id);

create table opencharter_private.signing_code_verification_finishes (
  company_id uuid not null,
  continuation_id uuid not null,
  operation_id uuid not null,
  envelope_id uuid not null,
  outcome text collate "C" not null check (outcome in ('metered_denial', 'session_created')),
  event_sequence integer,
  evidence_id uuid,
  primary key (company_id, continuation_id),
  unique (company_id, operation_id),
  unique (company_id, evidence_id),
  foreign key (company_id, continuation_id)
    references opencharter_private.signing_code_verification_preparations (company_id, continuation_id),
  foreign key (company_id, operation_id)
    references opencharter_private.signing_guest_code_receipts (company_id, operation_id),
  foreign key (company_id, envelope_id)
    references opencharter_private.signing_envelopes (company_id, id),
  foreign key (company_id, envelope_id, event_sequence)
    references opencharter_private.signing_events (company_id, envelope_id, sequence),
  check (
    (outcome = 'metered_denial' and num_nonnulls(event_sequence, evidence_id) = 0)
    or (outcome = 'session_created' and num_nonnulls(event_sequence, evidence_id) = 2)
  )
);

alter table opencharter_private.signing_code_verification_finishes enable row level security;
alter table opencharter_private.signing_code_verification_finishes force row level security;
revoke all on opencharter_private.signing_code_verification_finishes
  from public, anon, authenticated, service_role, authenticator;

create policy signing_code_verification_finishes_read
  on opencharter_private.signing_code_verification_finishes for select using (false);
create policy signing_code_verification_finishes_create
  on opencharter_private.signing_code_verification_finishes for insert with check (false);
create policy signing_code_verification_finishes_change
  on opencharter_private.signing_code_verification_finishes for update using (false) with check (false);
create policy signing_code_verification_finishes_remove
  on opencharter_private.signing_code_verification_finishes for delete using (false);

create trigger signing_code_verification_finishes_keep
  before update or delete on opencharter_private.signing_code_verification_finishes
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_code_verification_finishes_keep_on_truncate
  before truncate on opencharter_private.signing_code_verification_finishes
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_code_verification_finishes
  enable always trigger signing_code_verification_finishes_keep;
alter table opencharter_private.signing_code_verification_finishes
  enable always trigger signing_code_verification_finishes_keep_on_truncate;

-- An independent T212 denial or T197 binding leaves this deferred check
-- unsatisfied. Its receipt and evidence must be paired to the exact prepare.
create or replace function opencharter_private.require_signing_code_verification_finish()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if (new.backend_pid, new.transaction_id, new.login_role) is distinct from
    (pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user)
    or not exists (
      select 1
      from opencharter_private.signing_code_verification_finishes as f
      join opencharter_private.signing_guest_code_receipts as r using (company_id, operation_id)
      join opencharter_private.signing_guest_challenges as h
        on (h.company_id, h.id) = (r.company_id, r.challenge_id)
      join opencharter_private.signing_code_entry_current as c
        on (c.company_id, c.flow_id) = (f.company_id, new.flow_id)
      where (f.company_id, f.continuation_id, f.operation_id, f.envelope_id) =
        (new.company_id, new.continuation_id, new.operation_id, new.envelope_id)
        and (r.envelope_id, r.review_revision_id, r.assignment_id, r.challenge_id, r.purpose,
          r.guest_login, r.command, r.outcome) =
          (new.envelope_id, new.review_revision_id, new.assignment_id, new.challenge_id, new.purpose,
            new.login_role, 'verify_code', f.outcome)
        and r.attempt_id is null and h.revoked_at is null
        and c.retired_at is not null and c.pending is null
        and case f.outcome when 'metered_denial' then
          h.consumed_at is null and h.failed_attempts = new.challenge_failures + 1
          and c.generation in (new.generation, new.generation + 1)
        else
          h.consumed_at is not null and h.failed_attempts = new.challenge_failures
          and c.generation = new.generation
          and exists (
            select 1
            from opencharter_private.signing_verified_guest_flows as g
            join opencharter_private.signing_events as e
              on (e.company_id, e.envelope_id, e.review_revision_id) =
                (g.company_id, g.envelope_id, g.review_revision_id)
            join opencharter_private.signing_envelope_reviews as v
              on (v.company_id, v.envelope_id, v.id) = (e.company_id, e.envelope_id, e.review_revision_id)
            where (g.company_id, g.flow_id, g.operation_id, g.finish_transaction_id,
                g.challenge_id, g.assignment_id, g.login_role, g.source_generation) =
              (new.company_id, new.flow_id, new.operation_id, new.transaction_id,
                new.challenge_id, new.assignment_id, new.login_role, new.generation)
              and (e.sequence, e.evidence_id, e.event_type, e.principal_kind, e.principal_id, e.source_commitment) =
                (f.event_sequence, f.evidence_id, 'verified', 'recipient', new.assignment_id, v.review_commitment)
              and floor(extract(epoch from e.occurred_at) * 1000)::bigint between
                g.verified_at_ms and new.finish_before_ms - 1
          )
        end
    )
  then
    raise check_violation;
  end if;
  return null;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing code verification finish contention' using errcode = '40001';
  when others then
    raise exception 'Incomplete signing code verification' using errcode = '23514';
end;
$$;

create function opencharter_private.finish_signing_code_verification(
  p_company_id uuid, p_continuation_id uuid, p_transaction jsonb, p_hint jsonb, p_result jsonb
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  prepared opencharter_private.signing_code_verification_preparations;
  admission opencharter_private.signing_code_verification_admissions;
  locked jsonb;
  context jsonb;
  scope jsonb;
  session_candidate jsonb := p_result->'session';
  durable jsonb := p_result->'durable';
  session_id uuid;
  session_expiry_ms bigint;
  generation bigint;
  verified_at_ms bigint;
  checked_at timestamptz;
  checked_at_ms bigint;
  finish_before_ms bigint;
  review_commitment bytea;
  assignment_failures integer;
  already_charged boolean;
  evidence_id uuid;
  event_sequence integer;
  outcome text;
  reply jsonb;
begin
  if current_setting('transaction_isolation') <> 'read committed'
    or p_transaction is distinct from jsonb_build_object(
      'backendPid', pg_backend_pid(), 'xid', pg_current_xact_id_if_assigned()::text, 'loginRole', session_user)
    or p_result is null or octet_length(p_result::text) > 2048
  then
    raise check_violation;
  end if;

  select p.* into strict prepared
  from opencharter_private.signing_code_verification_preparations as p
  where (p.company_id, p.continuation_id, p.backend_pid, p.transaction_id, p.login_role) =
    (p_company_id, p_continuation_id, pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user)
    and not exists (
      select 1 from opencharter_private.signing_code_verification_finishes as f
      where (f.company_id, f.continuation_id) = (p.company_id, p.continuation_id)
    );

  finish_before_ms := prepared.finish_before_ms;
  if p_result->>'verdict' = 'unequal' then
    -- T212 validates the closed unequal result and rechecks the committed
    -- admission, authority, counts and current expiry before charging.
    outcome := 'metered_denial';
    reply := opencharter_private.apply_signing_code_verification_denial(
      p_company_id, p_continuation_id, p_transaction, p_hint, p_result);
  elsif p_result->>'verdict' = 'equal' then
    outcome := 'session_created';
    session_id := (session_candidate->>'id')::uuid;
    session_expiry_ms := (session_candidate->>'expiresAt')::bigint;
    generation := (durable->>'generation')::bigint;
    verified_at_ms := (durable->>'verifiedAt')::bigint;
    if num_nulls(session_id, session_expiry_ms, generation, verified_at_ms,
      session_candidate->>'verifier', durable->>'tabVerifier', durable->>'open-notice', durable->>'logout') <> 0
      or session_candidate is distinct from jsonb_build_object(
        'id', session_id, 'expiresAt', session_expiry_ms, 'keyVersion', prepared.credential_key_version,
        'verifier', session_candidate->>'verifier')
      or durable is distinct from jsonb_build_object(
        'generation', generation, 'verifiedAt', verified_at_ms, 'tabVerifier', durable->>'tabVerifier',
        'open-notice', durable->>'open-notice', 'logout', durable->>'logout')
      or p_result is distinct from jsonb_build_object('verdict', 'equal', 'session', session_candidate, 'durable', durable)
      or generation <> prepared.generation + 1 or generation not between 3 and 4294967295
    then
      raise check_violation;
    end if;

    select a.* into strict admission
    from opencharter_private.signing_code_verification_admissions as a
    where (a.company_id, a.flow_id, a.generation, a.challenge_id, a.operation_id, a.login_role) =
      (p_company_id, prepared.flow_id, prepared.generation, prepared.challenge_id, prepared.operation_id, session_user)
      and not a.invalidated and a.transaction_id <> prepared.transaction_id;

    locked := opencharter_private.lock_admitted_signing_code_verification(
      p_company_id, p_hint #>> '{binding,origin}', prepared.proof_key_generation,
      prepared.flow_id, prepared.credential_key_version, prepared.service_principal_id,
      prepared.purpose, prepared.challenge_id, prepared.authority_expires_at_ms, p_hint,
      prepared.operation_id, prepared.generation, admission.expires_at_ms);
    context := locked #> '{entry,current,context}';
    scope := jsonb_build_object(
      'companyId', p_company_id, 'envelopeId', prepared.envelope_id, 'reviewRevisionId', prepared.review_revision_id,
      'assignmentId', prepared.assignment_id, 'purpose', prepared.purpose, 'attemptId', null);
    if context #> '{challenge,scope}' is distinct from scope
      or (context #>> '{challenge,invitationId}')::uuid is distinct from prepared.invitation_id
      or (locked #>> '{entry,binding,bindingGeneration}')::bigint is distinct from prepared.binding_generation
    then
      raise check_violation;
    end if;

    select v.review_commitment into strict review_commitment
    from opencharter_private.signing_envelope_reviews as v
    where (v.company_id, v.envelope_id, v.id) =
      (p_company_id, prepared.envelope_id, prepared.review_revision_id);

    checked_at := clock_timestamp();
    checked_at_ms := floor(extract(epoch from checked_at) * 1000)::bigint;
    finish_before_ms := least(finish_before_ms, (locked->>'eligibleUntil')::bigint,
      (locked #>> '{entry,binding,expiresAt}')::bigint);
    -- T42's row is still locked. A rolling failure can age out, but no
    -- writer can have added one since prepare.
    select prepared.operation_id = any(m.event_ids),
      (select count(*) from unnest(m.event_times) as e(event_time)
        where e.event_time > checked_at - interval '30 minutes')
    into strict already_charged, assignment_failures
    from opencharter_private.signing_guest_limits as m
    where (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
      (p_company_id, prepared.envelope_id, prepared.review_revision_id, prepared.assignment_id, 'failure');

    if already_charged or assignment_failures > prepared.assignment_failures or assignment_failures >= 10
      or verified_at_ms not between prepared.checked_at_ms and checked_at_ms
      or checked_at_ms >= finish_before_ms
      or session_expiry_ms <= checked_at_ms
      or session_expiry_ms > least(verified_at_ms + 900000, prepared.authority_expires_at_ms)
    then
      raise check_violation;
    end if;

    update opencharter_private.signing_guest_challenges as h set consumed_at = checked_at
    where (h.company_id, h.id, h.failed_attempts) =
      (p_company_id, prepared.challenge_id, prepared.challenge_failures)
      and h.consumed_at is null and h.revoked_at is null
      and floor(extract(epoch from clock_timestamp()) * 1000)::bigint < finish_before_ms;
    if not found then
      raise check_violation;
    end if;

    -- T36 stamps issuance. T112 requires the session, and T197 requires
    -- the plain receipt. Admission already retired the pending source.
    insert into opencharter_private.signing_guest_sessions (company_id, id, challenge_id, verifier, expires_at)
    values (p_company_id, session_id, prepared.challenge_id, session_candidate->>'verifier',
      to_timestamp(session_expiry_ms / 1000.0));

    insert into opencharter_private.signing_guest_code_receipts (
      company_id, envelope_id, review_revision_id, assignment_id, purpose, attempt_id, challenge_id,
      command, operation_id, guest_login, outcome
    ) values (
      p_company_id, prepared.envelope_id, prepared.review_revision_id, prepared.assignment_id,
      prepared.purpose, null, prepared.challenge_id, 'verify_code', prepared.operation_id, session_user, 'session_created'
    );

    insert into opencharter_private.signing_verified_guest_flows (
      company_id, flow_id, envelope_id, review_revision_id, assignment_id, challenge_id, session_id,
      operation_id, login_role, finish_transaction_id, source_generation, source_issued_at_ms,
      verified_generation, verified_at_ms, authority_expires_at_ms, tab_verifier, open_notice_verifier, logout_verifier
    ) values (
      p_company_id, prepared.flow_id, prepared.envelope_id, prepared.review_revision_id, prepared.assignment_id,
      prepared.challenge_id, session_id, prepared.operation_id, session_user, prepared.transaction_id,
      prepared.generation, (context->>'issuedAt')::bigint, generation, verified_at_ms, prepared.authority_expires_at_ms,
      durable->>'tabVerifier', durable->>'open-notice', durable->>'logout'
    );

    evidence_id := gen_random_uuid();
    select j.event_count into strict event_sequence
    from opencharter_private.append_signing_event(p_company_id, prepared.envelope_id, prepared.review_revision_id,
      'verified', 'recipient', prepared.assignment_id, review_commitment, evidence_id) as j;

    reply := jsonb_build_object('transaction', p_transaction, 'continuationId', prepared.continuation_id,
      'receipt', jsonb_build_object('outcome', outcome, 'target', scope || jsonb_build_object(
        'challengeId', prepared.challenge_id, 'operationId', prepared.operation_id,
        'command', 'verify_code', 'loginRole', session_user)));
  else
    raise check_violation;
  end if;

  insert into opencharter_private.signing_code_verification_finishes (
    company_id, continuation_id, operation_id, envelope_id, outcome, event_sequence, evidence_id
  ) values (
    p_company_id, prepared.continuation_id, prepared.operation_id, prepared.envelope_id, outcome,
    event_sequence, evidence_id
  );

  set constraints all immediate;
  if floor(extract(epoch from clock_timestamp()) * 1000)::bigint >= finish_before_ms then
    raise check_violation;
  end if;
  return reply;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing code verification finish contention' using errcode = '40001';
  when others then
    raise exception 'Signing code verification finish unavailable' using errcode = '42501';
end;
$$;

revoke all on function opencharter_private.require_signing_code_verification_finish(),
  opencharter_private.finish_signing_code_verification(uuid, uuid, jsonb, jsonb, jsonb)
from public, anon, authenticated, service_role, authenticator;
