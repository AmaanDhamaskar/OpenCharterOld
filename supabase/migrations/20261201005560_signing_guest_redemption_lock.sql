-- Prerequisites are authenticated input and a qualified private worker session.
-- Return the T155 start projection under live initial authority in this transaction.
create function opencharter_private.lock_initial_signing_guest_redemption(
  p_company_id uuid, p_scope_company_id uuid, p_envelope_id uuid, p_review_revision_id uuid,
  p_assignment_id uuid, p_purpose text, p_attempt_id uuid, p_invitation_expires_at_ms bigint,
  p_invitation_verifier text, p_active_invitation_key_version bigint,
  p_origin text, p_family text, p_flow_id uuid, p_active_proof_key_generation bigint,
  p_binding_generation integer, p_command_generation integer
)
returns table (
  invitation_id uuid, checked_at_ms bigint, live_expires_at_ms bigint,
  started_at_ms bigint, expires_at_ms bigint, cookie_verifier text, tab_verifier text,
  redeem_verifier text, continue_verifier text, logout_verifier text
)
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  intent_id uuid;
  eligible record;
  dispatched record;
  invitation opencharter_private.signing_guest_invitations;
  pending opencharter_private.signing_guest_starts;
  checked_at timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  if num_nulls(
      p_company_id, p_scope_company_id, p_envelope_id, p_review_revision_id, p_assignment_id,
      p_purpose, p_invitation_expires_at_ms, p_invitation_verifier, p_active_invitation_key_version,
      p_origin, p_family, p_flow_id, p_active_proof_key_generation, p_binding_generation, p_command_generation
    ) <> 0
    or p_company_id <> p_scope_company_id or p_attempt_id is not null
    or (p_purpose collate "C", p_family collate "C") not in (('sign', 'signer'), ('view', 'viewer'))
    or p_invitation_expires_at_ms not between 0 and 9007199254740991
    or p_active_invitation_key_version not between 1 and 9007199254740991
    or p_active_proof_key_generation not between 1 and 4294967295
    or p_binding_generation <> 1 or p_command_generation <> 1
    or octet_length(p_invitation_verifier) <> 43
    or p_invitation_verifier collate "C" !~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'
    or octet_length(p_origin) not between 9 and 512
  then
    raise check_violation;
  end if;

  -- Reuse T141's ordered grant, account, source, review and assignment checks.
  -- Resolve the intent using a fresh snapshot after acquiring the company lock.
  perform 1 from public.companies as c where c.id = p_company_id for update of c;
  if not found then
    raise check_violation;
  end if;

  select i.operation_id into strict intent_id
  from opencharter_private.signing_invitation_intents as i
  where (i.company_id, i.envelope_id, i.review_revision_id, i.assignment_id, i.credential_purpose, i.generation) =
    (p_company_id, p_envelope_id, p_review_revision_id, p_assignment_id, p_purpose, 1);

  select * into strict eligible
  from opencharter_private.lock_initial_signing_invitation_eligibility(p_company_id, intent_id);

  -- T141 already holds this exact assignment FOR SHARE. Upgrade it before
  -- credentials so later T42 metering can use the same lock order.
  perform 1 from opencharter_private.signing_envelope_recipients as a
  where (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number, a.assignment_id) =
    (p_company_id, eligible.envelope_id, eligible.review_revision_id, eligible.review_revision_number,
      eligible.assignment_id)
  for no key update of a;
  if not found then
    raise check_violation;
  end if;

  -- The immutable dispatch ties the original issued closure to this intent.
  -- A visible marker from this top-level transaction is still uncommitted.
  select c.issuance_id, c.closure_command_id, a.attempted_at into strict dispatched
  from opencharter_private.signing_invitation_closures as c
  join opencharter_private.signing_invitation_dispatch_attempts as a
    on (a.company_id, a.intent_operation_id, a.closure_command_id, a.issuance_id) =
      (c.company_id, c.intent_operation_id, c.closure_command_id, c.issuance_id)
  where (c.company_id, c.intent_operation_id) = (p_company_id, intent_id)
    and c.outcome = 'issued' and c.issuance_id is not null
    and a.dispatch_transaction_id is distinct from pg_current_xact_id_if_assigned()
    and not exists (
      select 1 from opencharter_private.signing_invitation_observations as o
      where (o.company_id, o.intent_operation_id, o.dispatch_id) =
        (a.company_id, a.intent_operation_id, a.dispatch_id) and o.outcome = 'failed'
    );

  -- Lock by the authenticated verifier, then load the live credential in a
  -- fresh statement. A later transition can consume it under the held lock.
  perform 1 from opencharter_private.signing_guest_invitations as v
  where (v.company_id, v.verifier) = (p_company_id, p_invitation_verifier)
  for update of v;
  if not found then
    raise check_violation;
  end if;

  select v.* into strict invitation
  from opencharter_private.signing_guest_invitations as v
  where (v.company_id, v.verifier, v.envelope_id, v.review_revision_id, v.assignment_id, v.purpose,
    v.envelope_purpose, v.mode, v.recipient_role, v.initial_intent_operation_id, v.initial_closure_command_id,
    v.issuance_id, v.format_version, v.key_version) =
    (p_company_id, p_invitation_verifier, p_envelope_id, p_review_revision_id, p_assignment_id, p_purpose,
      eligible.purpose, eligible.mode, eligible.recipient_role, intent_id, dispatched.closure_command_id,
      dispatched.issuance_id, 1, p_active_invitation_key_version)
    and extract(epoch from v.expires_at) * 1000 = p_invitation_expires_at_ms
    and num_nonnulls(v.attempt_id, v.consumed_at, v.revoked_at, v.superseded_at) = 0;

  -- The unassigned flow is last. Never use it as an invitation selector.
  perform 1 from opencharter_private.signing_guest_starts as s
  where (s.company_id, s.flow_id) = (p_company_id, p_flow_id)
  for update of s;
  if not found then
    raise check_violation;
  end if;

  select s.* into strict pending
  from opencharter_private.signing_guest_starts as s
  where (s.company_id, s.flow_id, s.origin, s.family, s.key_generation,
    s.binding_generation, s.command_generation) =
    (p_company_id, p_flow_id, p_origin, p_family, p_active_proof_key_generation,
      p_binding_generation, p_command_generation);

  -- Dispatch and lease deadlines govern dispatch admission. Redemption uses
  -- the live review terms, invitation and start deadlines.
  checked_at := clock_timestamp();
  checked_at_ms := floor(extract(epoch from checked_at) * 1000)::bigint;
  live_expires_at_ms := least(pending.expires_at_ms, p_invitation_expires_at_ms,
    floor(extract(epoch from eligible.expires_at) * 1000)::bigint);
  if checked_at < greatest(eligible.checked_at, invitation.issued_at, dispatched.attempted_at)
    or checked_at_ms < pending.started_at_ms or checked_at_ms >= live_expires_at_ms
  then
    raise check_violation;
  end if;

  invitation_id := invitation.issuance_id;
  started_at_ms := pending.started_at_ms;
  expires_at_ms := pending.expires_at_ms;
  cookie_verifier := pending.cookie_verifier;
  tab_verifier := pending.tab_verifier;
  redeem_verifier := pending.redeem_verifier;
  continue_verifier := pending.continue_verifier;
  logout_verifier := pending.logout_verifier;
  return next;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing guest redemption contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing guest redemption requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing guest redemption' using errcode = '23514';
end;
$$;

revoke all on function opencharter_private.lock_initial_signing_guest_redemption(
  uuid, uuid, uuid, uuid, uuid, text, uuid, bigint, text, bigint, text, text, uuid, bigint, integer, integer
) from public, anon, authenticated, service_role, authenticator;
