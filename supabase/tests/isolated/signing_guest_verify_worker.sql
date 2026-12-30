-- SPDX-License-Identifier: AGPL-3.0-or-later

-- Installed only by the network-free signing invitation runner. The worker
-- owner fixture has no runtime binding and this schema has no caller grants.
create schema signing_verify_fixture;

create function signing_verify_fixture.live(
  p_company uuid, p_flow uuid, p_challenge uuid, p_authority_ms bigint
)
returns jsonb language sql volatile as $$
  select jsonb_build_object(
    'scope', scope.value, 'family', v.recipient_role,
    'authorityExpiresAt', least(p_authority_ms, floor(extract(epoch from eligible.expires_at) * 1000)::bigint),
    'sessionExpiresAt', least(p_authority_ms, floor(extract(epoch from eligible.expires_at) * 1000)::bigint),
    'invitationState', 'redeemed', 'challengeState', 'pending',
    'challenge', jsonb_build_object(
      'scope', scope.value, 'invitationId', v.issuance_id, 'invitationVerifier', v.verifier,
      'invitationExpiresAt', floor(extract(epoch from v.expires_at) * 1000)::bigint,
      'challengeId', h.id, 'issuedAt', floor(extract(epoch from h.issued_at) * 1000)::bigint,
      'expiresAt', floor(extract(epoch from h.expires_at) * 1000)::bigint),
    'credentialKeyVersion', v.key_version, 'proofKeyGeneration', f.key_generation,
    'challengeFailures', h.failed_attempts, 'assignmentFailures', meter.failures,
    'verificationAllowed', h.failed_attempts < 5 and meter.failures < 10)
  from opencharter_private.signing_guest_code_flows as f
  join opencharter_private.signing_initial_code_work as w
    on (w.company_id, w.operation_id, w.challenge_id) = (f.company_id, f.code_operation_id, f.challenge_id)
  join opencharter_private.signing_guest_challenges as h
    on (h.company_id, h.initial_code_operation_id, h.id) = (w.company_id, w.operation_id, w.challenge_id)
  join opencharter_private.signing_guest_invitations as v
    on (v.company_id, v.issuance_id, v.verifier) = (w.company_id, w.issuance_id, h.invitation_verifier)
  cross join lateral opencharter_private.lock_initial_signing_invitation_eligibility(w.company_id,
    w.intent_operation_id) as eligible
  cross join lateral (select jsonb_build_object(
    'companyId', v.company_id, 'envelopeId', v.envelope_id, 'reviewRevisionId', v.review_revision_id,
    'assignmentId', v.assignment_id, 'purpose', v.purpose, 'attemptId', v.attempt_id)) as scope(value)
  cross join lateral (
    select count(*) as failures
    from opencharter_private.signing_guest_limits as m
    cross join lateral unnest(m.event_times) as x(event_time)
    where (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
      (v.company_id, v.envelope_id, v.review_revision_id, v.assignment_id, 'failure')
      and x.event_time > clock_timestamp() - interval '30 minutes'
  ) as meter
  where (f.company_id, f.flow_id, h.id) = (p_company, p_flow, p_challenge)
    and (v.envelope_id, v.review_revision_id, v.assignment_id, v.recipient_role) =
      (eligible.envelope_id, eligible.review_revision_id, eligible.assignment_id, f.family)
    and v.consumed_at is not null and h.consumed_at is null
    and num_nonnulls(v.revoked_at, v.superseded_at, h.revoked_at) = 0
    and h.expires_at > clock_timestamp();
$$;

-- Resolve the exact original operation and physical transaction from durable
-- records. The tentative finish reply is never an input to this projection.
create function signing_verify_fixture.completed(p_company uuid, p_operation uuid)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'claim', jsonb_build_object('companyId', a.company_id, 'origin', f.origin, 'flowId', a.flow_id,
      'challengeId', a.challenge_id, 'generation', a.generation, 'operationId', a.operation_id,
      'expiresAt', a.expires_at_ms),
    'transaction', jsonb_build_object('backendPid', p.backend_pid, 'xid', p.transaction_id::text,
      'loginRole', p.login_role),
    'outcome', r.outcome, 'receipt', jsonb_build_object('outcome', r.outcome, 'target',
      jsonb_build_object('companyId', r.company_id, 'envelopeId', r.envelope_id,
        'reviewRevisionId', r.review_revision_id, 'assignmentId', r.assignment_id, 'purpose', r.purpose,
        'attemptId', r.attempt_id, 'challengeId', r.challenge_id, 'operationId', r.operation_id,
        'loginRole', r.guest_login, 'command', r.command)))
  from opencharter_private.signing_code_verification_preparations as p
  join opencharter_private.signing_code_verification_finishes as x using (company_id, continuation_id, operation_id)
  join opencharter_private.signing_code_verification_admissions as a
    using (company_id, flow_id, challenge_id, generation, operation_id, login_role)
  join opencharter_private.signing_guest_code_flows as f using (company_id, flow_id, challenge_id)
  join opencharter_private.signing_guest_code_receipts as r using (company_id, operation_id, challenge_id)
  where (p.company_id, p.operation_id) = (p_company, p_operation)
    and a.transaction_id <> p.transaction_id and not a.invalidated
    and (r.envelope_id, r.review_revision_id, r.assignment_id, r.guest_login, r.outcome, r.command) =
      (p.envelope_id, p.review_revision_id, p.assignment_id, p.login_role, x.outcome, 'verify_code')
    and r.attempt_id is null and r.purpose = p.purpose;
$$;

create function signing_verify_fixture.active(
  p_company uuid, p_operation uuid, p_authority_ms bigint
)
returns jsonb language sql volatile as $$
  select jsonb_build_object(
    'state', jsonb_build_object(
      'slot', jsonb_build_object(
        'anchor', jsonb_build_object('companyId', f.company_id, 'origin', f.origin, 'family', f.family,
          'flowId', f.flow_id, 'keyGeneration', f.key_generation, 'bindingGeneration', f.binding_generation,
          'startedAt', f.started_at_ms, 'expiresAt', f.expires_at_ms),
        'source', jsonb_build_object('stage', 'code', 'flowId', f.flow_id, 'generation', g.source_generation,
          'issuedAt', g.source_issued_at_ms, 'expiresAt', coalesce(c.retry_expires_at_ms, f.bundle_expires_at_ms),
          'challenge', jsonb_build_object('scope', jsonb_build_object(
            'companyId', v.company_id, 'envelopeId', v.envelope_id, 'reviewRevisionId', v.review_revision_id,
            'assignmentId', v.assignment_id, 'purpose', v.purpose, 'attemptId', v.attempt_id),
            'invitationId', v.issuance_id, 'invitationVerifier', v.verifier,
            'invitationExpiresAt', floor(extract(epoch from v.expires_at) * 1000)::bigint,
            'challengeId', h.id, 'issuedAt', floor(extract(epoch from h.issued_at) * 1000)::bigint,
            'expiresAt', floor(extract(epoch from h.expires_at) * 1000)::bigint)),
        'command', 'verify', 'operationId', g.operation_id, 'credentialKeyVersion', v.key_version),
      'session', jsonb_build_object('id', s.id, 'keyVersion', v.key_version, 'verifier', s.verifier,
        'expiresAt', floor(extract(epoch from s.expires_at) * 1000)::bigint),
      'generation', g.verified_generation, 'verifiedAt', g.verified_at_ms,
      'issuedAt', ceil(extract(epoch from s.issued_at) * 1000)::bigint,
      'authorityExpiresAt', least(p_authority_ms, floor(extract(epoch from eligible.expires_at) * 1000)::bigint),
      'flowState', 'verified', 'invitationState', 'redeemed', 'challengeState', 'consumed',
      'sessionState', 'active'),
    'durable', jsonb_build_object(
      'generation', g.verified_generation, 'verifiedAt', g.verified_at_ms,
      'tabVerifier', g.tab_verifier, 'open-notice', g.open_notice_verifier, 'logout', g.logout_verifier))
  from opencharter_private.signing_verified_guest_flows as g
  join opencharter_private.signing_guest_code_flows as f using (company_id, flow_id, challenge_id)
  join opencharter_private.signing_code_entry_current as c using (company_id, flow_id)
  join opencharter_private.signing_initial_code_work as w
    on (w.company_id, w.operation_id, w.challenge_id) = (f.company_id, f.code_operation_id, f.challenge_id)
  join opencharter_private.signing_guest_challenges as h
    on (h.company_id, h.initial_code_operation_id, h.id) = (w.company_id, w.operation_id, w.challenge_id)
  join opencharter_private.signing_guest_invitations as v
    on (v.company_id, v.issuance_id, v.verifier) = (w.company_id, w.issuance_id, h.invitation_verifier)
  join opencharter_private.signing_guest_sessions as s
    on (s.company_id, s.challenge_id, s.id) = (g.company_id, g.challenge_id, g.session_id)
  join opencharter_private.signing_code_verification_preparations as p
    on (p.company_id, p.operation_id, p.transaction_id) = (g.company_id, g.operation_id, g.finish_transaction_id)
  join opencharter_private.signing_code_verification_finishes as x
    on (x.company_id, x.operation_id, x.continuation_id) = (p.company_id, p.operation_id, p.continuation_id)
  join opencharter_private.signing_events as e
    on (e.company_id, e.envelope_id, e.sequence, e.evidence_id) =
      (x.company_id, x.envelope_id, x.event_sequence, x.evidence_id)
  join opencharter_private.signing_envelope_reviews as revision
    on (revision.company_id, revision.envelope_id, revision.id) = (e.company_id, e.envelope_id, e.review_revision_id)
  cross join lateral opencharter_private.lock_initial_signing_invitation_eligibility(w.company_id,
    w.intent_operation_id) as eligible
  where (g.company_id, g.operation_id) = (p_company, p_operation)
    and (v.envelope_id, v.review_revision_id, v.assignment_id, v.recipient_role) =
      (eligible.envelope_id, eligible.review_revision_id, eligible.assignment_id, f.family)
    and (e.review_revision_id, e.event_type, e.principal_kind, e.principal_id, e.source_commitment) =
      (g.review_revision_id, 'verified', 'recipient', g.assignment_id, revision.review_commitment)
    and c.generation = g.source_generation and c.retired_at is not null and c.pending is null
    and v.consumed_at is not null and h.consumed_at is not null
    and num_nonnulls(v.revoked_at, v.superseded_at, h.revoked_at, s.revoked_at) = 0
    and s.expires_at > clock_timestamp();
$$;
