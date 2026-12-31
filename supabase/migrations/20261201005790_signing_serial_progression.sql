-- T250 extends every existing T141 caller under the original locks.
-- The qualified worker supplies its closed T231 result in the same transaction.
create or replace function opencharter_private.lock_initial_signing_invitation_eligibility(
  p_company_id uuid, p_intent_operation_id uuid,
  p_claim_command_id uuid default null, p_fence bigint default null
)
returns table (
  envelope_id uuid, review_revision_id uuid, review_revision_number integer,
  assignment_id uuid, purpose text, mode text, recipient_role text,
  checked_at timestamptz, expires_at timestamptz
)
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  intent opencharter_private.signing_invitation_intents;
  decision opencharter_private.signing_delivery_decisions;
  terms opencharter_private.signing_review_terms;
  consent_link opencharter_private.governance_consent_review_links;
  consent_author opencharter_private.governance_consent_approval_revisions;
  selected_slot smallint;
  journal_count integer;
  journal_digest bytea;
  selected_key_version bigint;
  caller_xid xid8;
  verdict_text text;
  prefix jsonb;
  prefix_count bigint;
  prefix_valid boolean;
  required_accounts uuid[];
  previous_fence bigint;
  previous_lease_expires_at timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  if num_nulls(p_company_id, p_intent_operation_id) <> 0
    or (p_claim_command_id is null) <> (p_fence is null)
    or (p_fence is not null and p_fence <= 0)
  then
    raise check_violation;
  end if;

  -- Lock the company in its own statement so subsequent reads see any
  -- changes committed while this transaction waited.
  perform 1 from public.companies as c where c.id = p_company_id for update of c;
  if not found then
    raise check_violation;
  end if;

  select i.* into strict intent
  from opencharter_private.signing_invitation_intents as i
  where (i.company_id, i.operation_id, i.generation) =
    (p_company_id, p_intent_operation_id, 1);

  select d.* into strict decision
  from opencharter_private.signing_delivery_decisions as d
  join opencharter_private.signing_events as j
    on (j.company_id, j.envelope_id, j.review_revision_id, j.sequence, j.event_digest) =
      (d.company_id, d.envelope_id, d.review_revision_id, d.event_sequence, d.event_digest)
    and (j.event_type, j.principal_kind, j.principal_id, j.source_commitment, j.evidence_id) =
      ('send_authorized', 'member', d.administrator_membership_id, d.review_commitment, d.evidence_id)
  where (d.company_id, d.envelope_id, d.review_revision_id, d.review_revision_number, d.operation_id,
    d.action, d.administrator_membership_id, d.purpose, d.mode, d.initial_invitation_set_version) =
    (intent.company_id, intent.envelope_id, intent.review_revision_id, intent.review_revision_number,
      intent.decision_operation_id, intent.authorizing_action, intent.authorizing_membership_id,
      intent.purpose, intent.mode, intent.decision_invitation_set_version)
    and ((d.action, intent.purpose, intent.recipient_role) = ('approve_send', 'signing', 'signer')
      or (d.action, intent.purpose, intent.mode, intent.recipient_role) =
        ('approve_share', 'secure-send', 'standard', 'viewer'));

  select t.* into strict terms
  from opencharter_private.signing_review_terms as t
  where (t.company_id, t.envelope_id, t.review_revision_id, t.review_revision_number, t.purpose, t.mode) =
    (intent.company_id, intent.envelope_id, intent.review_revision_id, intent.review_revision_number,
      intent.purpose, intent.mode)
    and t.consent_approval_revision_id is not distinct from intent.consent_approval_revision_id;

  select l.* into consent_link
  from opencharter_private.governance_consent_review_links as l
  where (l.company_id, l.envelope_id, l.review_revision_id) =
    (intent.company_id, intent.envelope_id, intent.review_revision_id);
  if consent_link.approval_revision_id is distinct from terms.consent_approval_revision_id then
    raise check_violation;
  end if;
  if terms.consent_approval_revision_id is not null then
    select a.* into strict consent_author
    from opencharter_private.governance_consent_approval_revisions as a
    where (a.company_id, a.approval_id, a.subject_id, a.id, a.revision_number) =
      (intent.company_id, consent_link.approval_id, consent_link.subject_id,
        consent_link.approval_revision_id, consent_link.approval_revision_number);
  end if;

  perform m.id from public.memberships as m
  where m.company_id = p_company_id and m.id in (
    decision.administrator_membership_id, terms.reviewer_membership_id, terms.assembler_membership_id,
    consent_link.reviewer_membership_id, consent_author.actor_membership_id
  )
  order by m.id for share of m;

  -- T77 checks the remaining exact grants and the T56 appointment, contact and
  -- source bindings. This check adds the decision author's exact grant version.
  if not exists (
    select 1 from public.memberships as m
    where (m.company_id, m.id, m.user_id, m.updated_at) =
      (p_company_id, decision.administrator_membership_id, decision.administrator_id,
        decision.administrator_membership_updated_at)
      and m.role = 'admin'
  ) then
    raise check_violation;
  end if;

  required_accounts := array[decision.administrator_id, terms.reviewer_id, terms.assembler_id,
    consent_link.reviewer_id, consent_author.actor_id];
  perform u.id from auth.users as u
  where u.id = any(required_accounts)
  order by u.id for share of u;

  if not exists (
    select 1 from opencharter_private.current_signing_review_terms(
      intent.company_id, intent.envelope_id, intent.review_revision_id, intent.review_revision_number,
      clock_timestamp()
    )
  ) then
    raise check_violation;
  end if;

  -- T77 holds the envelope and exact review locks. Lock the recipient next
  -- and then recheck the complete binding in a fresh statement.
  perform 1 from opencharter_private.signing_envelope_recipients as a
  where (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number, a.assignment_id) =
    (intent.company_id, intent.envelope_id, intent.review_revision_id, intent.review_revision_number,
      intent.assignment_id)
  for share of a;
  if not found then
    raise check_violation;
  end if;

  -- Initial preparation requires a narrower lifecycle state than T77.
  select a.serial_slot, e.journal_head_sequence, e.journal_head_digest, e.key_version
    into strict selected_slot, journal_count, journal_digest, selected_key_version
    from opencharter_private.signing_envelopes as e
    join opencharter_private.signing_envelope_reviews as r
      on (r.company_id, r.envelope_id, r.id, r.revision_number) =
        (e.company_id, e.id, e.current_review_revision_id, e.current_review_revision_number)
    join opencharter_private.signing_envelope_recipients as a
      on (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number) =
        (r.company_id, r.envelope_id, r.id, r.revision_number)
    where (e.company_id, e.id, r.id, r.revision_number, a.assignment_id) =
      (intent.company_id, intent.envelope_id, intent.review_revision_id, intent.review_revision_number,
        intent.assignment_id)
      and e.state = 'reviewed' and r.review_commitment = decision.review_commitment
      and (a.principal_id, a.contact_version_id, a.purpose, a.mode, a.role, a.routing) =
        (intent.principal_id, intent.contact_version_id, intent.purpose, intent.mode,
          intent.recipient_role, r.recipient_routing)
      and (a.routing = 'parallel' or (a.role = 'signer' and a.routing = 'serial'));

  if selected_slot is not null then
    -- Read the committed prefix under the same company, envelope and review
    -- locks. Claim, issuance and dispatch all run this check. Exact T249
    -- signature and T234 consent receipts must resolve their T10 events
    -- and the authoritative assignment, including their protected evidence.
    caller_xid := pg_current_xact_id();
    verdict_text := nullif(current_setting('opencharter.signing_invitation_progress', true), '');
    if verdict_text is null or octet_length(verdict_text) > 32768
      or journal_count is null or journal_digest is null then
      raise check_violation;
    end if;

    with pairs as (
      select a.serial_slot, a.assignment_id, c.receipt_id as consent_receipt, c.evidence_id as consent_evidence,
        c.event_sequence as consent_sequence, ec.occurred_at as consent_time,
        s.receipt_id as signature_receipt, s.evidence_id as signature_evidence,
        s.event_sequence as signature_sequence, es.occurred_at as signature_time,
        row_number() over routing as expected_slot,
        lag(s.event_sequence, 1, decision.event_sequence) over routing as previous_signature
      from opencharter_private.signing_envelope_recipients as a
      join opencharter_private.signing_standard_signature_receipts as s
        on (s.company_id, s.envelope_id, s.review_revision_id, s.assignment_id,
          s.signer_principal_id, s.contact_version_id, s.review_commitment) =
          (a.company_id, a.envelope_id, a.review_revision_id, a.assignment_id,
            a.principal_id, a.contact_version_id, decision.review_commitment)
      join opencharter_private.signing_electronic_consents as c
        on (c.company_id, c.envelope_id, c.review_revision_id, c.review_commitment, c.assignment_id,
          c.signer_principal_id, c.contact_version_id, c.flow_id, c.session_id, c.receipt_id,
          c.verification_operation_id, c.disclosure_operation_id, c.service_principal_id) =
          (s.company_id, s.envelope_id, s.review_revision_id, s.review_commitment, s.assignment_id,
            s.signer_principal_id, s.contact_version_id, s.flow_id, s.session_id, s.consent_receipt_id,
            s.verification_operation_id, s.disclosure_operation_id, s.service_principal_id)
      join opencharter_private.signing_events as ec
        on (ec.company_id, ec.envelope_id, ec.review_revision_id, ec.sequence, ec.event_digest,
          ec.previous_digest, ec.event_type, ec.principal_kind, ec.principal_id, ec.source_commitment,
          ec.evidence_id, ec.occurred_at) =
          (c.company_id, c.envelope_id, c.review_revision_id, c.event_sequence, c.event_digest,
            c.previous_digest, 'consented', 'recipient', c.assignment_id, c.review_commitment,
            c.evidence_id, c.occurred_at)
      join opencharter_private.signing_events as es
        on (es.company_id, es.envelope_id, es.review_revision_id, es.sequence, es.event_digest,
          es.previous_digest, es.event_type, es.principal_kind, es.principal_id, es.source_commitment,
          es.evidence_id, es.occurred_at) =
          (s.company_id, s.envelope_id, s.review_revision_id, s.event_sequence, s.event_digest,
            s.previous_digest, 'signed', 'recipient', s.assignment_id, s.review_commitment,
            s.evidence_id, s.occurred_at)
      join opencharter_private.signing_address_evidence as evidence
        on (evidence.company_id, evidence.envelope_id, evidence.review_revision_id,
          evidence.assignment_id, evidence.event_sequence, evidence.evidence_id, evidence.mode) =
          (s.company_id, s.envelope_id, s.review_revision_id,
            s.assignment_id, s.event_sequence, s.evidence_id, 'standard')
      join opencharter_private.signing_standard_entered_fields as f
        on (f.company_id, f.envelope_id, f.evidence_id, f.key_version) =
          (s.company_id, s.envelope_id, s.evidence_id, selected_key_version)
      where (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number, a.routing, a.role,
        a.purpose, a.mode) =
        (intent.company_id, intent.envelope_id, intent.review_revision_id, intent.review_revision_number, 'serial',
          'signer', 'signing', 'standard')
        and (c.review_revision_number, c.mode, c.purpose, c.consent_version, c.accepted) =
          (a.review_revision_number, a.mode, a.purpose, terms.electronic_consent_version, true)
        and s.transaction_id <> caller_xid and c.transaction_id <> caller_xid
        and s.transaction_id <> c.transaction_id
        and c.event_sequence < s.event_sequence and s.event_sequence <= journal_count
      window routing as (order by a.serial_slot)
    )
    select count(*), coalesce(bool_and(serial_slot = expected_slot and consent_sequence > previous_signature), true),
      coalesce(jsonb_agg(jsonb_build_object('assignmentId', pairs.assignment_id,
        'consent', jsonb_build_object('receiptId', consent_receipt, 'evidenceId', consent_evidence,
          'sequence', consent_sequence, 'occurredAt', to_char(consent_time at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
        'signature', jsonb_build_object('receiptId', signature_receipt, 'evidenceId', signature_evidence,
          'sequence', signature_sequence, 'occurredAt', to_char(signature_time at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
        order by serial_slot), '[]'::jsonb)
    into prefix_count, prefix_valid, prefix
    from pairs;

    -- Counting all selected-review events rejects missing, isolated and extra
    -- facts, even if the eligible assignment itself has no receipt.
    if prefix_count <> selected_slot - 1 or not prefix_valid or exists (
      select from opencharter_private.signing_events as j
      where (j.company_id, j.envelope_id, j.review_revision_id) =
        (intent.company_id, intent.envelope_id, intent.review_revision_id)
        and j.event_type in ('signed', 'consented')
      having count(*) filter (where j.event_type = 'signed') <> prefix_count
        or count(*) filter (where j.event_type = 'consented') <> prefix_count
    ) or verdict_text::jsonb is distinct from jsonb_build_object(
      'operationId', intent.operation_id, 'assignmentId', intent.assignment_id, 'stage', 'individual-signing',
      'transaction', jsonb_build_object('xid', caller_xid::text, 'backendPid', pg_backend_pid(),
        'loginRole', session_user, 'executionRole', current_user),
      'review', jsonb_build_object('reviewRevisionId', intent.review_revision_id,
        'reviewRevisionNumber', intent.review_revision_number, 'purpose', intent.purpose,
        'mode', intent.mode, 'reviewCommitment', encode(decision.review_commitment, 'hex')),
      'journal', jsonb_build_object('companyId', intent.company_id, 'envelopeId', intent.envelope_id,
        'count', journal_count, 'head', encode(journal_digest, 'hex')),
      'signatures', prefix
    ) then
      raise check_violation;
    end if;
  end if;

  -- Claim admission checks same-tenant command reuse, then history, before
  -- sampling the wall time for the fence and live accounts.
  if p_claim_command_id is not null then
    if exists (
      select 1 from opencharter_private.signing_invitation_claims as c
      where c.company_id = p_company_id and c.claim_command_id = p_claim_command_id
    ) then
      raise unique_violation;
    end if;

    -- The company lock serializes all appenders. Read the newest fence after
    -- the locks and before taking the wall time used for both lease boundaries.
    select c.fence, c.lease_expires_at into previous_fence, previous_lease_expires_at
    from opencharter_private.signing_invitation_claims as c
    where (c.company_id, c.intent_operation_id) = (p_company_id, p_intent_operation_id)
    order by c.fence desc limit 1;
  end if;

  checked_at := clock_timestamp();
  if checked_at < decision.decided_at or checked_at >= terms.expires_at
    or (p_fence is not null and (
      p_fence - 1 <> coalesce(previous_fence, 0)
      or (previous_fence is not null and checked_at < previous_lease_expires_at)
    ))
    or exists (
      select 1 from unnest(required_accounts) as expected(id)
      where expected.id is not null and not exists (
        select 1 from auth.users as u
        where u.id = expected.id and u.is_anonymous is false and u.deleted_at is null
          and (u.banned_until is null or u.banned_until <= checked_at)
      )
    )
  then
    raise check_violation;
  end if;

  envelope_id := intent.envelope_id;
  review_revision_id := intent.review_revision_id;
  review_revision_number := intent.review_revision_number;
  assignment_id := intent.assignment_id;
  purpose := intent.purpose;
  mode := intent.mode;
  recipient_role := intent.recipient_role;
  expires_at := terms.expires_at;
  return next;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing invitation claim contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing invitation claims require Read Committed' using errcode = '25000';
  when unique_violation then
    raise exception 'Signing invitation claim command already used' using errcode = '23505';
  when others then
    raise exception 'Invalid signing invitation claim' using errcode = '23514';
end;
$$;
