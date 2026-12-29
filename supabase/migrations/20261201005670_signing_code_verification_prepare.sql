-- Keep the pending context tied to the exact committed admission and login.
alter table opencharter_private.signing_code_verification_admissions
  add constraint signing_code_verification_admissions_exact_operation
  unique (company_id, flow_id, challenge_id, generation, operation_id, login_role);

create table opencharter_private.signing_code_verification_preparations (
  company_id uuid not null,
  flow_id uuid not null,
  challenge_id uuid not null,
  generation bigint not null,
  operation_id uuid not null,
  login_role name not null,
  backend_pid integer not null check (backend_pid > 0),
  transaction_id xid8 not null unique,
  continuation_id uuid not null unique,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  assignment_id uuid not null,
  invitation_id uuid not null,
  service_principal_id uuid not null,
  purpose text collate "C" not null check (purpose in ('sign', 'view')),
  binding_generation bigint not null check (binding_generation between 1 and 4294967295),
  proof_key_generation bigint not null check (proof_key_generation between 1 and 4294967295),
  credential_key_version bigint not null check (credential_key_version between 1 and 9007199254740991),
  challenge_failures smallint not null check (challenge_failures between 0 and 4),
  assignment_failures smallint not null check (assignment_failures between 0 and 9),
  checked_at_ms bigint not null check (checked_at_ms > 0),
  finish_before_ms bigint not null check (finish_before_ms - checked_at_ms between 1 and 500),
  authority_expires_at_ms bigint not null check (
    authority_expires_at_ms between finish_before_ms and 9007199254740991
  ),
  primary key (company_id, flow_id, generation),
  foreign key (company_id, flow_id, challenge_id, generation, operation_id, login_role)
    references opencharter_private.signing_code_verification_admissions
      (company_id, flow_id, challenge_id, generation, operation_id, login_role),
  foreign key (company_id, envelope_id, review_revision_id, assignment_id)
    references opencharter_private.signing_envelope_recipients
      (company_id, envelope_id, review_revision_id, assignment_id),
  foreign key (company_id, invitation_id)
    references opencharter_private.signing_initial_code_work (company_id, issuance_id)
);

alter table opencharter_private.signing_code_verification_preparations enable row level security;
alter table opencharter_private.signing_code_verification_preparations force row level security;
revoke all on opencharter_private.signing_code_verification_preparations
  from public, anon, authenticated, service_role, authenticator;

create policy signing_code_verification_preparations_read
  on opencharter_private.signing_code_verification_preparations for select using (false);
create policy signing_code_verification_preparations_create
  on opencharter_private.signing_code_verification_preparations for insert with check (false);
create policy signing_code_verification_preparations_change
  on opencharter_private.signing_code_verification_preparations for update using (false) with check (false);
create policy signing_code_verification_preparations_remove
  on opencharter_private.signing_code_verification_preparations for delete using (false);

create trigger signing_code_verification_preparations_keep
  before update or delete on opencharter_private.signing_code_verification_preparations
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_code_verification_preparations_keep_on_truncate
  before truncate on opencharter_private.signing_code_verification_preparations
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_code_verification_preparations
  enable always trigger signing_code_verification_preparations_keep;
alter table opencharter_private.signing_code_verification_preparations
  enable always trigger signing_code_verification_preparations_keep_on_truncate;

-- Until T198 supplies the paired finish, every inserted context must roll
-- back. This guard requires no read privilege or visibility through RLS.
create function opencharter_private.require_signing_code_verification_finish()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'Incomplete signing code verification' using errcode = '23514';
end;
$$;

create constraint trigger signing_code_verification_requires_finish
  after insert on opencharter_private.signing_code_verification_preparations
  deferrable initially deferred
  for each row execute function opencharter_private.require_signing_code_verification_finish();
alter table opencharter_private.signing_code_verification_preparations
  enable always trigger signing_code_verification_requires_finish;

create function opencharter_private.prepare_signing_code_verification(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text,
  p_challenge_id uuid, p_authority_expires_at_ms bigint, p_hint jsonb,
  p_operation_id uuid, p_generation bigint, p_expires_at_ms bigint
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  locked jsonb;
  scope jsonb;
  live_scope jsonb;
  live_challenge jsonb;
  live record;
  prepared_xid xid8;
  prepared_backend integer := pg_backend_pid();
  prepared_continuation uuid;
  checked_at timestamptz;
  checked_at_ms bigint;
  authority_expires_at_ms bigint;
  finish_before_ms bigint;
  assignment_failures integer;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;

  if exists (
    select 1 from opencharter_private.signing_code_verification_preparations as p
    where p.transaction_id = pg_current_xact_id_if_assigned()
  ) then
    raise check_violation;
  end if;

  -- T195 acquires the company and T51/T141 authority locks first. Its
  -- admitted branch matches the committed operation under session_user.
  locked := opencharter_private.lock_admitted_signing_code_verification(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_active_credential_key_version,
    p_service_principal_id, p_purpose, p_challenge_id, p_authority_expires_at_ms, p_hint,
    p_operation_id, p_generation, p_expires_at_ms);
  prepared_xid := pg_current_xact_id();

  scope := locked #> '{entry,current,context,challenge,scope}';
  if opencharter_private.meter_signing_guest_limit(
    p_company_id, (scope->>'envelopeId')::uuid, (scope->>'reviewRevisionId')::uuid,
    (scope->>'assignmentId')::uuid, 'check_verification'
  ) is distinct from 'allowed' then
    raise check_violation;
  end if;

  -- The budget lock can wait. Recheck T183/T184 and authority in a fresh
  -- statement while retaining all previously acquired locks.
  locked := opencharter_private.lock_admitted_signing_code_verification(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_active_credential_key_version,
    p_service_principal_id, p_purpose, p_challenge_id, p_authority_expires_at_ms, p_hint,
    p_operation_id, p_generation, p_expires_at_ms);

  -- Build the live side of the worker contract independently of the saved
  -- proof projection. Read the verifier only on this fully locked path.
  select v.company_id, v.envelope_id, v.review_revision_id, v.assignment_id, v.purpose, v.attempt_id,
    v.recipient_role, v.issuance_id, v.verifier as invitation_verifier, v.expires_at as invitation_expires_at,
    v.key_version, h.id as challenge_id, h.issued_at, h.expires_at, h.verifier as code_verifier,
    h.failed_attempts, t.expires_at as review_expires_at, m.event_times, f.binding_generation
  into strict live
  from opencharter_private.signing_guest_code_flows as f
  join opencharter_private.signing_initial_code_work as w
    on (w.company_id, w.challenge_id, w.operation_id) = (f.company_id, f.challenge_id, f.code_operation_id)
  join opencharter_private.signing_guest_challenges as h
    on (h.company_id, h.id, h.initial_code_operation_id) = (w.company_id, w.challenge_id, w.operation_id)
  join opencharter_private.signing_guest_invitations as v
    on (v.company_id, v.verifier, v.issuance_id, v.initial_intent_operation_id, v.initial_closure_command_id) =
      (h.company_id, h.invitation_verifier, w.issuance_id, w.intent_operation_id, w.closure_command_id)
  join opencharter_private.signing_review_terms as t
    on (t.company_id, t.envelope_id, t.review_revision_id) = (v.company_id, v.envelope_id, v.review_revision_id)
  join opencharter_private.signing_guest_limits as m
    on (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
      (v.company_id, v.envelope_id, v.review_revision_id, v.assignment_id, 'failure')
  where (f.company_id, f.flow_id, f.origin, f.key_generation, h.id, v.key_version, v.purpose) =
    (p_company_id, p_flow_id, p_origin collate "C", p_active_proof_key_generation, p_challenge_id,
      p_active_credential_key_version, p_purpose collate "C")
    and (v.recipient_role, v.purpose) in (('signer', 'sign'), ('viewer', 'view'))
    and v.attempt_id is null and v.consumed_at is not null
    and num_nonnulls(v.revoked_at, v.superseded_at, h.consumed_at, h.revoked_at) = 0;

  checked_at := clock_timestamp();
  checked_at_ms := floor(extract(epoch from checked_at) * 1000)::bigint;
  authority_expires_at_ms := least(p_authority_expires_at_ms,
    floor(extract(epoch from live.review_expires_at) * 1000)::bigint);
  finish_before_ms := least(checked_at_ms + 500, authority_expires_at_ms, p_expires_at_ms,
    (locked->>'eligibleUntil')::bigint, (locked #>> '{entry,binding,expiresAt}')::bigint,
    floor(extract(epoch from live.expires_at) * 1000)::bigint);

  select count(*) into assignment_failures
  from unnest(live.event_times) as e(event_time)
  where e.event_time > checked_at - interval '30 minutes';

  live_scope := jsonb_build_object(
    'companyId', live.company_id, 'envelopeId', live.envelope_id, 'reviewRevisionId', live.review_revision_id,
    'assignmentId', live.assignment_id, 'purpose', live.purpose, 'attemptId', live.attempt_id);
  live_challenge := jsonb_build_object(
    'scope', live_scope, 'invitationId', live.issuance_id, 'invitationVerifier', live.invitation_verifier,
    'invitationExpiresAt', floor(extract(epoch from live.invitation_expires_at) * 1000)::bigint,
    'challengeId', live.challenge_id, 'issuedAt', floor(extract(epoch from live.issued_at) * 1000)::bigint,
    'expiresAt', floor(extract(epoch from live.expires_at) * 1000)::bigint);
  if checked_at_ms < (locked->>'checkedAt')::bigint or checked_at_ms >= finish_before_ms
    or live.failed_attempts >= 5 or assignment_failures >= 10
    or locked #> '{entry,current,context,challenge}' is distinct from live_challenge
    or exists (
      select 1 from opencharter_private.signing_guest_code_receipts as r
      where (r.company_id, r.operation_id) = (p_company_id, p_operation_id)
    )
  then
    raise check_violation;
  end if;

  prepared_continuation := gen_random_uuid();
  insert into opencharter_private.signing_code_verification_preparations (
    company_id, flow_id, challenge_id, generation, operation_id, login_role, backend_pid, transaction_id,
    continuation_id, envelope_id, review_revision_id, assignment_id, invitation_id, service_principal_id,
    purpose, binding_generation, proof_key_generation, credential_key_version, challenge_failures,
    assignment_failures, checked_at_ms, finish_before_ms, authority_expires_at_ms
  ) values (
    p_company_id, p_flow_id, p_challenge_id, p_generation, p_operation_id, session_user, prepared_backend, prepared_xid,
    prepared_continuation, live.envelope_id, live.review_revision_id, live.assignment_id, live.issuance_id,
    p_service_principal_id, live.purpose, live.binding_generation, p_active_proof_key_generation, live.key_version,
    live.failed_attempts, assignment_failures, checked_at_ms, finish_before_ms, authority_expires_at_ms
  );

  if floor(extract(epoch from clock_timestamp()) * 1000) >= finish_before_ms then
    raise check_violation;
  end if;

  return jsonb_build_object(
    'claim', jsonb_build_object('companyId', p_company_id, 'origin', p_origin, 'flowId', p_flow_id,
      'challengeId', p_challenge_id, 'generation', p_generation, 'operationId', p_operation_id,
      'expiresAt', p_expires_at_ms),
    'transaction', jsonb_build_object('backendPid', prepared_backend, 'xid', prepared_xid::text, 'loginRole', session_user),
    'continuationId', prepared_continuation, 'checkedAt', checked_at_ms, 'finishBefore', finish_before_ms,
    'pending', jsonb_build_object(
      'binding', locked #> '{entry,binding}', 'current', locked #> '{entry,current}',
      'live', jsonb_build_object('scope', live_scope, 'family', live.recipient_role,
        'authorityExpiresAt', authority_expires_at_ms, 'sessionExpiresAt', authority_expires_at_ms,
        'invitationState', 'redeemed', 'challengeState', 'pending', 'challenge', live_challenge,
        'credentialKeyVersion', live.key_version, 'proofKeyGeneration', p_active_proof_key_generation,
        'challengeFailures', live.failed_attempts, 'assignmentFailures', assignment_failures, 'verificationAllowed', true)),
    'code', jsonb_build_object('companyId', live.company_id, 'invitationId', live.issuance_id,
      'challengeId', live.challenge_id, 'credentialKeyVersion', live.key_version, 'verifier', live.code_verifier));
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing code verification prepare contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing code verification prepare requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing code verification prepare' using errcode = '23514';
end;
$$;

revoke all on function opencharter_private.require_signing_code_verification_finish(),
  opencharter_private.prepare_signing_code_verification(
    uuid, text, bigint, uuid, bigint, uuid, text, uuid, bigint, jsonb, uuid, bigint, bigint)
from public, anon, authenticated, service_role, authenticator;
