-- Resolve a committed T189 session on the qualified credential worker's
-- transaction. Request selectors identify rows; the worker checks all proofs.
create function opencharter_private.lock_verified_signing_guest_session(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text,
  p_command text, p_session_id uuid, p_authority_expires_at_ms bigint
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  work record;
  eligible record;
  locked record;
  checked_at timestamptz;
  checked_at_ms bigint;
  authority_until_ms bigint;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  if num_nulls(p_company_id, p_origin, p_active_proof_key_generation, p_flow_id,
      p_active_credential_key_version, p_service_principal_id, p_purpose,
      p_command, p_session_id, p_authority_expires_at_ms) <> 0
    or octet_length(p_origin) not between 9 and 512 or left(p_origin, 8) collate "C" <> 'https://'
    or p_active_proof_key_generation not between 1 and 4294967295
    or p_active_credential_key_version not between 1 and 9007199254740991
    or p_authority_expires_at_ms not between 1 and 9007199254740991
    or p_purpose collate "C" not in ('sign', 'view')
    or p_command collate "C" not in ('open-notice', 'session-logout')
  then
    raise check_violation;
  end if;

  -- Take the company lock before resolving any authority or session state.
  perform 1 from public.companies as c where c.id = p_company_id for update of c;
  if not found then
    raise check_violation;
  end if;

  -- Resolve only immutable coordinates here. The session locator and flow
  -- must agree, and a finish on this transaction is still tentative.
  select w.operation_id, w.intent_operation_id, w.closure_command_id, w.issuance_id,
    w.challenge_id, w.issued_at
  into strict work
  from opencharter_private.signing_verified_guest_flows as g
  join opencharter_private.signing_guest_code_flows as f using (company_id, flow_id, challenge_id)
  join opencharter_private.signing_initial_code_work as w
    on (w.company_id, w.challenge_id, w.operation_id) = (f.company_id, f.challenge_id, f.code_operation_id)
  where (g.company_id, g.flow_id, g.session_id, g.login_role, f.origin, f.key_generation, w.service_principal_id) =
    (p_company_id, p_flow_id, p_session_id, session_user, p_origin collate "C", p_active_proof_key_generation,
      p_service_principal_id)
    and g.finish_transaction_id is distinct from pg_current_xact_id_if_assigned()
    and w.issuance_transaction_id is distinct from pg_current_xact_id_if_assigned()
    and (w.kind, w.generation, w.fence) = ('code', 1, 1);

  -- T141/T77 lock the exact T51 memberships in ID order and recheck their
  -- versions, live accounts, consent source, current review and assignment.
  select * into strict eligible
  from opencharter_private.lock_initial_signing_invitation_eligibility(p_company_id, work.intent_operation_id);

  perform 1 from opencharter_private.signing_envelope_recipients as a
  where (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number, a.assignment_id) =
    (p_company_id, eligible.envelope_id, eligible.review_revision_id, eligible.review_revision_number,
      eligible.assignment_id)
  for no key update of a;
  if not found then
    raise check_violation;
  end if;

  perform 1 from opencharter_private.signing_guest_invitations as v
  where (v.company_id, v.issuance_id) = (p_company_id, work.issuance_id) for update of v;
  if not found then
    raise check_violation;
  end if;

  perform 1 from opencharter_private.signing_guest_challenges as h
  where (h.company_id, h.id, h.initial_code_operation_id) = (p_company_id, work.challenge_id, work.operation_id)
  for update of h;
  if not found then
    raise check_violation;
  end if;

  perform 1 from opencharter_private.signing_guest_sessions as s
  where (s.company_id, s.id, s.challenge_id) = (p_company_id, p_session_id, work.challenge_id) for update of s;
  if not found then
    raise check_violation;
  end if;

  perform 1 from opencharter_private.signing_guest_code_flows as f
  where (f.company_id, f.flow_id, f.challenge_id, f.code_operation_id) =
    (p_company_id, p_flow_id, work.challenge_id, work.operation_id)
  for update of f;
  if not found then
    raise check_violation;
  end if;

  perform 1 from opencharter_private.signing_code_entry_current as c
  where (c.company_id, c.flow_id) = (p_company_id, p_flow_id) for update of c;
  if not found then
    raise check_violation;
  end if;

  -- Read dispositions and exact bindings in a new statement after the waits.
  -- T197, T196, T198 and T112 together identify the one committed success.
  -- T195 retirement can invalidate the pending admission after consumption.
  -- Its immutable claim still binds the success. Live revocations are checked below.
  select g.operation_id, g.source_generation, g.source_issued_at_ms, g.verified_generation, g.verified_at_ms,
    g.authority_expires_at_ms, g.tab_verifier, g.open_notice_verifier, g.logout_verifier,
    f.origin, f.family, f.key_generation, f.binding_generation, f.started_at_ms,
    f.expires_at_ms as binding_expires_at_ms, v.issuance_id, v.verifier as invitation_verifier,
    s.issued_at as session_issued_at, s.verifier as session_verifier,
    times.invitation_expires_at_ms, times.challenge_issued_at_ms, times.challenge_expires_at_ms,
    times.source_expires_at_ms, times.session_issued_at_ms, times.session_expires_at_ms,
    least(f.expires_at_ms, times.source_expires_at_ms, times.challenge_expires_at_ms,
      a.expires_at_ms, p.finish_before_ms) as historical_verification_until_ms
  into strict locked
  from opencharter_private.signing_verified_guest_flows as g
  join opencharter_private.signing_guest_code_flows as f using (company_id, flow_id, challenge_id)
  join opencharter_private.signing_code_entry_current as c using (company_id, flow_id)
  join opencharter_private.signing_code_verification_admissions as a
    on (a.company_id, a.flow_id, a.challenge_id, a.operation_id, a.generation, a.login_role) =
      (g.company_id, g.flow_id, g.challenge_id, g.operation_id, g.source_generation, g.login_role)
  join opencharter_private.signing_code_verification_preparations as p
    on (p.company_id, p.flow_id, p.challenge_id, p.operation_id, p.generation, p.login_role) =
      (g.company_id, g.flow_id, g.challenge_id, g.operation_id, g.source_generation, g.login_role)
  join opencharter_private.signing_code_verification_finishes as x
    on (x.company_id, x.continuation_id, x.operation_id, x.envelope_id) =
      (p.company_id, p.continuation_id, p.operation_id, p.envelope_id)
  join opencharter_private.signing_guest_code_receipts as r
    on (r.company_id, r.operation_id, r.challenge_id) = (g.company_id, g.operation_id, g.challenge_id)
  join opencharter_private.signing_guest_challenges as h
    on (h.company_id, h.id, h.initial_code_operation_id) = (f.company_id, f.challenge_id, f.code_operation_id)
  join opencharter_private.signing_guest_invitations as v
    on (v.company_id, v.verifier, v.issuance_id, v.initial_intent_operation_id, v.initial_closure_command_id) =
      (h.company_id, h.invitation_verifier, work.issuance_id, work.intent_operation_id, work.closure_command_id)
  join opencharter_private.signing_guest_sessions as s
    on (s.company_id, s.id, s.challenge_id) = (g.company_id, g.session_id, g.challenge_id)
  cross join lateral (select
    floor(extract(epoch from v.expires_at) * 1000)::bigint as invitation_expires_at_ms,
    floor(extract(epoch from h.issued_at) * 1000)::bigint as challenge_issued_at_ms,
    floor(extract(epoch from h.expires_at) * 1000)::bigint as challenge_expires_at_ms,
    coalesce(c.retry_expires_at_ms, f.bundle_expires_at_ms) as source_expires_at_ms,
    ceil(extract(epoch from s.issued_at) * 1000)::bigint as session_issued_at_ms,
    (extract(epoch from s.expires_at) * 1000)::bigint as session_expires_at_ms
  ) as times
  where (g.company_id, g.flow_id, g.session_id, g.login_role, f.origin, f.key_generation) =
    (p_company_id, p_flow_id, p_session_id, session_user, p_origin collate "C", p_active_proof_key_generation)
    and g.finish_transaction_id is distinct from pg_current_xact_id_if_assigned()
    and (g.envelope_id, g.review_revision_id, g.assignment_id) =
      (eligible.envelope_id, eligible.review_revision_id, eligible.assignment_id)
    and (p.transaction_id, p.envelope_id, p.review_revision_id, p.assignment_id, p.authority_expires_at_ms) =
      (g.finish_transaction_id, g.envelope_id, g.review_revision_id, g.assignment_id, g.authority_expires_at_ms)
    and (p.invitation_id, p.service_principal_id, p.binding_generation, p.proof_key_generation,
      p.credential_key_version, p.purpose) =
      (v.issuance_id, p_service_principal_id, f.binding_generation, f.key_generation, v.key_version, v.purpose)
    and (r.envelope_id, r.review_revision_id, r.assignment_id, r.guest_login, r.purpose, r.command, r.outcome) =
      (g.envelope_id, g.review_revision_id, g.assignment_id, g.login_role, v.purpose, 'verify_code', 'session_created')
    and a.transaction_id <> g.finish_transaction_id and x.outcome = r.outcome
    and r.attempt_id is null
    and c.generation = g.source_generation and c.retired_at is not null and c.pending is null
    and g.source_issued_at_ms = case c.generation when 2 then times.challenge_issued_at_ms else c.issued_at_ms end
    and (v.envelope_id, v.review_revision_id, v.assignment_id, v.envelope_purpose, v.mode, v.recipient_role) =
      (eligible.envelope_id, eligible.review_revision_id, eligible.assignment_id, eligible.purpose, eligible.mode,
        eligible.recipient_role)
    and (v.envelope_purpose, v.recipient_role, v.purpose) in
      (('signing', 'signer', 'sign'), ('secure-send', 'viewer', 'view'))
    and (v.recipient_role, v.purpose, v.format_version, v.key_version) =
      (f.family, p_purpose collate "C", 1, p_active_credential_key_version)
    and v.attempt_id is null and num_nonnulls(v.revoked_at, v.superseded_at, h.revoked_at, s.revoked_at) = 0
    and v.consumed_at >= v.issued_at and v.consumed_at < v.expires_at
    and h.issued_at >= v.consumed_at and work.issued_at >= h.issued_at
    and h.failed_attempts = p.challenge_failures
    and h.consumed_at >= h.issued_at and h.consumed_at < h.expires_at and h.consumed_at <= s.issued_at
    and g.verified_at_ms between p.checked_at_ms and floor(extract(epoch from h.consumed_at) * 1000)::bigint;

  -- The original slot and parent expiries describe the historical proof
  -- context. Only live review, workload and session deadlines govern use.
  checked_at := clock_timestamp();
  checked_at_ms := floor(extract(epoch from checked_at) * 1000)::bigint;
  authority_until_ms := least(p_authority_expires_at_ms, locked.authority_expires_at_ms,
    floor(extract(epoch from eligible.expires_at) * 1000)::bigint);
  if checked_at < greatest(eligible.checked_at, locked.session_issued_at)
    or locked.source_issued_at_ms < locked.started_at_ms
    or locked.session_issued_at_ms < locked.verified_at_ms
    or locked.session_issued_at_ms >= locked.historical_verification_until_ms
    or locked.session_issued_at_ms > checked_at_ms
    or locked.session_expires_at_ms > least(locked.verified_at_ms + 900000, locked.authority_expires_at_ms)
    or checked_at_ms >= least(authority_until_ms, locked.session_expires_at_ms)
  then
    raise check_violation;
  end if;

  return jsonb_build_object('checkedAt', checked_at_ms,
    'state', jsonb_build_object(
      'slot', jsonb_build_object(
        'anchor', jsonb_build_object(
          'companyId', p_company_id, 'origin', locked.origin, 'family', locked.family, 'flowId', p_flow_id,
          'keyGeneration', locked.key_generation, 'bindingGeneration', locked.binding_generation,
          'startedAt', locked.started_at_ms, 'expiresAt', locked.binding_expires_at_ms),
        'source', jsonb_build_object(
          'stage', 'code', 'flowId', p_flow_id, 'generation', locked.source_generation,
          'issuedAt', locked.source_issued_at_ms, 'expiresAt', locked.source_expires_at_ms,
          'challenge', jsonb_build_object(
            'scope', jsonb_build_object(
              'companyId', p_company_id, 'envelopeId', eligible.envelope_id, 'reviewRevisionId', eligible.review_revision_id,
              'assignmentId', eligible.assignment_id, 'purpose', p_purpose, 'attemptId', null),
            'invitationId', locked.issuance_id, 'invitationVerifier', locked.invitation_verifier,
            'invitationExpiresAt', locked.invitation_expires_at_ms, 'challengeId', work.challenge_id,
            'issuedAt', locked.challenge_issued_at_ms, 'expiresAt', locked.challenge_expires_at_ms)),
        'command', 'verify', 'operationId', locked.operation_id, 'credentialKeyVersion', p_active_credential_key_version),
      'session', jsonb_build_object(
        'id', p_session_id, 'keyVersion', p_active_credential_key_version,
        'verifier', locked.session_verifier, 'expiresAt', locked.session_expires_at_ms),
      'generation', locked.verified_generation, 'verifiedAt', locked.verified_at_ms,
      'issuedAt', locked.session_issued_at_ms, 'authorityExpiresAt', authority_until_ms,
      'flowState', 'verified', 'invitationState', 'redeemed', 'challengeState', 'consumed', 'sessionState', 'active'),
    'durable', jsonb_build_object(
      'generation', locked.verified_generation, 'verifiedAt', locked.verified_at_ms, 'tabVerifier', locked.tab_verifier,
      'open-notice', locked.open_notice_verifier, 'logout', locked.logout_verifier));
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing verified guest session contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing verified guest session requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing verified guest session unavailable' using errcode = '42501';
end;
$$;

revoke all on function opencharter_private.lock_verified_signing_guest_session(
  uuid, text, bigint, uuid, bigint, uuid, text, text, uuid, bigint
) from public, anon, authenticated, service_role, authenticator;
