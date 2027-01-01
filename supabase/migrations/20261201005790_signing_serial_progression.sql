-- Only the independent T231 verifier may publish a progress result. The
-- accepting connection holds the company lock while that verifier reads
-- committed state. Neither an API role nor an effect executor can publish it.
-- A proof belongs to one physical transaction and one exact authority check.
create table opencharter_private.signing_serial_progress_proofs (
  company_id uuid not null,
  proof_id uuid not null default gen_random_uuid(),
  backend_pid integer not null check (backend_pid > 0),
  transaction_id xid8 not null,
  login_role name not null,
  execution_role name not null,
  intent_operation_id uuid not null,
  assignment_id uuid not null,
  effect jsonb not null check (jsonb_typeof(effect) = 'object' and octet_length(effect::text) <= 512),
  statement_digest bytea not null check (octet_length(statement_digest) = 32),
  command_name name not null,
  arguments_digest bytea not null check (octet_length(arguments_digest) = 32),
  arguments_checked_in_statement timestamptz,
  projection_digest bytea not null check (octet_length(projection_digest) = 32),
  verified_at timestamptz not null default clock_timestamp(),
  used_in_statement timestamptz,
  primary key (company_id, proof_id),
  foreign key (company_id, intent_operation_id)
    references opencharter_private.signing_invitation_intents (company_id, operation_id)
    deferrable initially deferred
);

create index signing_serial_progress_proofs_lookup
  on opencharter_private.signing_serial_progress_proofs
  (company_id, backend_pid, transaction_id, intent_operation_id, statement_digest, verified_at desc);

alter table opencharter_private.signing_serial_progress_proofs enable row level security;
alter table opencharter_private.signing_serial_progress_proofs force row level security;
revoke all on opencharter_private.signing_serial_progress_proofs
  from public, anon, authenticated, service_role, authenticator;

create policy signing_serial_progress_proofs_read on opencharter_private.signing_serial_progress_proofs
  for select using (false);
create policy signing_serial_progress_proofs_create on opencharter_private.signing_serial_progress_proofs
  for insert with check (false);
create policy signing_serial_progress_proofs_change on opencharter_private.signing_serial_progress_proofs
  for update using (false) with check (false);
create policy signing_serial_progress_proofs_remove on opencharter_private.signing_serial_progress_proofs
  for delete using (false);

-- A prior proof in this statement can serve its internal exact rechecks.
-- T241 and T249 can recheck their authorized append against that prefix.
create function opencharter_private.use_signing_serial_progress(
  p_company uuid, p_intent uuid, p_assignment uuid, p_effect jsonb, p_projection jsonb,
  p_own_append boolean
)
returns void
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  proof opencharter_private.signing_serial_progress_proofs;
begin
  select v.* into strict proof
  from opencharter_private.signing_serial_progress_proofs as v
  where (v.company_id, v.backend_pid, v.transaction_id, v.login_role, v.execution_role,
    v.intent_operation_id, v.assignment_id, v.effect) =
    (p_company, pg_backend_pid(), pg_current_xact_id(), session_user, current_user,
      p_intent, p_assignment, p_effect)
    and v.statement_digest = sha256(convert_to(btrim(current_query(), E' \t\r\n;'), 'UTF8'))
    and v.arguments_checked_in_statement = statement_timestamp()
  order by v.verified_at desc, v.proof_id
  limit 1;

  if proof.projection_digest is distinct from sha256(convert_to(p_projection::text, 'UTF8'))
    or proof.verified_at > clock_timestamp()
    or proof.verified_at + interval '5 seconds' <= clock_timestamp()
  then
    raise check_violation;
  end if;

  if proof.used_in_statement is not distinct from statement_timestamp() then
    return;
  end if;
  if p_own_append or proof.used_in_statement is not null then
    raise check_violation;
  end if;
  update opencharter_private.signing_serial_progress_proofs as v
  set used_in_statement = statement_timestamp()
  where (v.company_id, v.proof_id) = (proof.company_id, proof.proof_id)
    and v.transaction_id = pg_current_xact_id()
    and v.used_in_statement is null;
  if not found then
    raise check_violation;
  end if;
exception when others then
  raise exception 'Signing serial progress unavailable' using errcode = '23514';
end;
$$;
revoke all on function opencharter_private.use_signing_serial_progress(uuid, uuid, uuid, jsonb, jsonb, boolean)
  from public, anon, authenticated, service_role, authenticator;

-- T250 keeps T141 and T206 on the same authority and receipt checks.
-- Credential admission and use both require a fresh qualified T231 worker result.
create function opencharter_private.lock_signing_invitation_authority(
  p_company_id uuid, p_intent_operation_id uuid,
  p_claim_command_id uuid, p_fence bigint, p_verified_session_id uuid, p_effect jsonb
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
  locked_journal_count integer;
  locked_journal_digest bytea;
  selected_key_version bigint;
  caller_xid xid8;
  own_append boolean := false;
  own_previous_digest bytea;
  projection_stage text;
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
    or (p_verified_session_id is not null and p_claim_command_id is not null)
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
    into strict selected_slot, locked_journal_count, locked_journal_digest, selected_key_version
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
    if locked_journal_count is null or locked_journal_digest is null or p_effect is null then
      raise check_violation;
    end if;

    -- T206 supplies the exact previously committed verified session. The
    -- full T206 check still validates its live credential and origin after this
    -- scope check. An earlier signer can retain access as the stage advances.
    if p_verified_session_id is not null and not exists (
      select from opencharter_private.signing_verified_guest_flows as g
      join opencharter_private.signing_guest_code_flows as f using (company_id, flow_id, challenge_id)
      join opencharter_private.signing_initial_code_work as w
        on (w.company_id, w.challenge_id, w.operation_id) = (f.company_id, f.challenge_id, f.code_operation_id)
      where (g.company_id, g.session_id, g.login_role, w.intent_operation_id) =
        (intent.company_id, p_verified_session_id, session_user, intent.operation_id)
        and g.finish_transaction_id <> caller_xid
    ) then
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
        -- T249's terminal T206 recheck can see this session's own finished
        -- signature. That same receipt can never authorize a new credential.
        and (s.transaction_id <> caller_xid or s.session_id = p_verified_session_id)
        and c.transaction_id <> caller_xid and s.transaction_id <> c.transaction_id
        and c.event_sequence < s.event_sequence and s.event_sequence <= locked_journal_count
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
    if not prefix_valid or exists (
      select from opencharter_private.signing_events as j
      where (j.company_id, j.envelope_id, j.review_revision_id) =
        (intent.company_id, intent.envelope_id, intent.review_revision_id)
        and j.event_type = 'signed'
      having count(*) <> prefix_count
    ) then
      raise check_violation;
    end if;

    if p_verified_session_id is not null then
      if selected_slot > prefix_count + 1 or exists (
        select from opencharter_private.signing_events as j
        where (j.company_id, j.envelope_id, j.review_revision_id, j.event_type) =
          (intent.company_id, intent.envelope_id, intent.review_revision_id, 'consented')
          and not exists (
            select from opencharter_private.signing_electronic_consents as c
            join opencharter_private.signing_envelope_recipients as a
              on (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number,
                a.assignment_id, a.principal_id, a.contact_version_id, a.mode, a.purpose) =
                (c.company_id, c.envelope_id, c.review_revision_id, c.review_revision_number,
                  c.assignment_id, c.signer_principal_id, c.contact_version_id, c.mode, c.purpose)
            where (c.company_id, c.envelope_id, c.review_revision_id, c.event_sequence, c.event_digest,
              c.previous_digest, c.evidence_id, c.occurred_at, c.assignment_id, c.review_commitment) =
              (j.company_id, j.envelope_id, j.review_revision_id, j.sequence, j.event_digest,
                j.previous_digest, j.evidence_id, j.occurred_at, j.principal_id, decision.review_commitment)
              and j.principal_kind = 'recipient' and j.source_commitment = decision.review_commitment
              and c.transaction_id <> caller_xid and a.serial_slot <= prefix_count + 1
          )
      ) then
        raise check_violation;
      end if;
    elsif prefix_count <> selected_slot - 1 or exists (
      select from opencharter_private.signing_events as j
      where (j.company_id, j.envelope_id, j.review_revision_id) =
        (intent.company_id, intent.envelope_id, intent.review_revision_id)
        and j.event_type = 'consented'
      having count(*) <> prefix_count
    ) then
      raise check_violation;
    end if;

    -- T241 and T249 recheck after appending their exact tentative event.
    -- Compare to the protected committed prefix from this same statement.
    -- Preserve the original effect's separate terminal receipt and live checks.
    if p_verified_session_id is not null then
      select s.previous_digest into own_previous_digest
      from opencharter_private.signing_standard_signature_receipts as s
      where (s.company_id, s.envelope_id, s.review_revision_id, s.assignment_id,
        s.session_id, s.transaction_id, s.event_sequence, s.event_digest) =
        (intent.company_id, intent.envelope_id, intent.review_revision_id, intent.assignment_id,
          p_verified_session_id, caller_xid, locked_journal_count, locked_journal_digest);
      own_append := found;
      if own_append then
        prefix := prefix - (prefix_count - 1)::integer;
        prefix_count := prefix_count - 1;
      else
        select e.previous_digest into own_previous_digest
        from opencharter_private.signing_document_releases as x
        join opencharter_private.signing_document_preparations as p
          on (p.company_id, p.preparation_id, p.envelope_id, p.operation_id) =
            (x.company_id, x.preparation_id, x.envelope_id, x.operation_id)
        join opencharter_private.signing_events as e
          on (e.company_id, e.envelope_id, e.review_revision_id, e.sequence, e.event_digest,
            e.event_type, e.principal_kind, e.principal_id, e.source_commitment, e.evidence_id) =
            (x.company_id, x.envelope_id, p.review_revision_id, x.event_count, x.event_digest,
              case p.command when 'preview' then 'viewed' else 'downloaded' end,
              'recipient', p.assignment_id, p.review_commitment, x.release_id)
        where (p.company_id, p.envelope_id, p.review_revision_id, p.assignment_id, p.session_id,
          x.transaction_id, x.backend_pid, x.login_role, e.sequence, e.event_digest,
          e.previous_digest, p.journal_count) =
          (intent.company_id, intent.envelope_id, intent.review_revision_id, intent.assignment_id,
            p_verified_session_id, caller_xid, pg_backend_pid(), session_user, locked_journal_count,
            locked_journal_digest, p.journal_head, locked_journal_count - 1);
        own_append := found;
      end if;
      if own_append then
        locked_journal_count := locked_journal_count - 1;
        locked_journal_digest := own_previous_digest;
      end if;
    end if;

    projection_stage := 'individual-signing';
    if p_verified_session_id is not null and prefix_count = (
      select count(*) from opencharter_private.signing_envelope_recipients as a
      where (a.company_id, a.envelope_id, a.review_revision_id) =
        (intent.company_id, intent.envelope_id, intent.review_revision_id)
        and a.role = 'signer'
    ) then
      projection_stage := 'standard-signatures-committed';
    end if;

    perform opencharter_private.use_signing_serial_progress(
      intent.company_id, intent.operation_id, intent.assignment_id, p_effect, jsonb_build_object(
        'stage', projection_stage,
        'review', jsonb_build_object('reviewRevisionId', intent.review_revision_id,
          'reviewRevisionNumber', intent.review_revision_number, 'purpose', intent.purpose,
          'mode', intent.mode, 'reviewCommitment', encode(decision.review_commitment, 'hex')),
        'journal', jsonb_build_object('companyId', intent.company_id, 'envelopeId', intent.envelope_id,
          'count', locked_journal_count, 'head', encode(locked_journal_digest, 'hex')),
        'signatures', prefix
      ), own_append
    );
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

revoke all on function opencharter_private.lock_signing_invitation_authority(uuid, uuid, uuid, bigint, uuid, jsonb)
from public, anon, authenticated, service_role, authenticator;

create or replace function opencharter_private.lock_initial_signing_invitation_eligibility(
  p_company_id uuid, p_intent_operation_id uuid,
  p_claim_command_id uuid default null, p_fence bigint default null
)
returns table (
  envelope_id uuid, review_revision_id uuid, review_revision_number integer,
  assignment_id uuid, purpose text, mode text, recipient_role text,
  checked_at timestamptz, expires_at timestamptz
)
language sql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
  select * from opencharter_private.lock_signing_invitation_authority(
    p_company_id, p_intent_operation_id, p_claim_command_id, p_fence, null,
    jsonb_build_object('command', case when p_claim_command_id is null then 'code' else 'claim' end,
      'operationId', coalesce(p_claim_command_id, p_intent_operation_id), 'fence', p_fence));
$$;

-- Resolve a committed T189 session on the qualified credential worker's
-- transaction. Request selectors identify rows; the worker checks all proofs.
create or replace function opencharter_private.lock_verified_signing_guest_session(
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
  from opencharter_private.lock_signing_invitation_authority(
    p_company_id, work.intent_operation_id, null, null, p_session_id,
    jsonb_build_object('command', p_command, 'flowId', p_flow_id, 'sessionId', p_session_id,
      'originDigest', encode(sha256(convert_to(p_origin, 'UTF8')), 'hex'), 'proofKeyGeneration', p_active_proof_key_generation,
      'credentialKeyVersion', p_active_credential_key_version, 'servicePrincipalId', p_service_principal_id,
      'purpose', p_purpose, 'authorityExpiresAt', p_authority_expires_at_ms));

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

create or replace function opencharter_private.guard_initial_signing_invitation_issuance()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  eligibility record;
begin
  if tg_op = 'UPDATE' then
    if (new.initial_intent_operation_id, new.initial_closure_command_id)
      is distinct from (old.initial_intent_operation_id, old.initial_closure_command_id)
    then
      raise check_violation;
    end if;
    return new;
  end if;
  if num_nonnulls(new.initial_intent_operation_id, new.initial_closure_command_id) = 0 then
    return new;
  end if;
  if num_nulls(new.initial_intent_operation_id, new.initial_closure_command_id) <> 0 then
    raise check_violation;
  end if;

  select * into strict eligibility
  from opencharter_private.lock_signing_invitation_authority(
    new.company_id, new.initial_intent_operation_id, null, null, null,
    jsonb_build_object('command', 'issuance', 'operationId', new.initial_closure_command_id));

  if exists (
    select 1 from opencharter_private.signing_invitation_closures as c
    where (c.company_id, c.intent_operation_id) = (new.company_id, new.initial_intent_operation_id)
  ) or (new.envelope_id, new.review_revision_id, new.assignment_id, new.envelope_purpose,
    new.mode, new.recipient_role, new.purpose) is distinct from (
    eligibility.envelope_id, eligibility.review_revision_id, eligibility.assignment_id, eligibility.purpose,
    eligibility.mode, eligibility.recipient_role, case eligibility.purpose when 'signing' then 'sign' else 'view' end
  ) or new.expires_at is null or new.expires_at <= eligibility.checked_at
    or new.expires_at > least(eligibility.expires_at, eligibility.checked_at + interval '24 hours')
  then
    raise check_violation;
  end if;
  return new;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing invitation closure contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing invitation closure requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing invitation closure' using errcode = '23514';
end;
$$;

create or replace function opencharter_private.prepare_signing_invitation_dispatch()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  eligible record;
  closure opencharter_private.signing_invitation_closures;
  claim opencharter_private.signing_invitation_claims;
  credential record;
begin
  -- Unqualified roles with a test-only table grant still reach the RLS check.
  if not has_function_privilege(current_user,
    'opencharter_private.lock_initial_signing_invitation_eligibility(uuid, uuid, uuid, bigint)', 'EXECUTE')
  then
    new.attempted_at := null;
    return new;
  end if;
  if new.attempted_at is not null then
    raise check_violation;
  end if;

  select * into strict eligible
  from opencharter_private.lock_signing_invitation_authority(
    new.company_id, new.intent_operation_id, null, null, null,
    jsonb_build_object('command', 'dispatch', 'operationId', new.dispatch_id));

  -- T141 keeps the company, exact authorities, review and assignment locked.
  -- Check the immutable closure and latest lease under that company lock.
  select c.* into strict closure
  from opencharter_private.signing_invitation_closures as c
  where (c.company_id, c.intent_operation_id, c.closure_command_id, c.issuance_id) =
    (new.company_id, new.intent_operation_id, new.closure_command_id, new.issuance_id)
    and c.outcome = 'issued' and isfinite(c.dispatch_deadline);

  -- Read Committed also sees this transaction's own writes. A different
  -- top-level ID on the visible, immutable closure proves prior commit.
  if closure.issuance_transaction_id is null
    or closure.issuance_transaction_id = pg_current_xact_id()
  then
    raise check_violation;
  end if;

  select a.* into strict claim
  from opencharter_private.signing_invitation_claims as a
  where (a.company_id, a.intent_operation_id) = (new.company_id, new.intent_operation_id)
  order by a.fence desc limit 1;

  -- A SHARE lock conflicts with consumption, revocation and replacement.
  -- Read the credential's mutable state in a separate statement after any wait.
  perform 1 from opencharter_private.signing_guest_invitations as v
  where (v.company_id, v.issuance_id) = (new.company_id, new.issuance_id)
  for share of v;
  if not found then
    raise check_violation;
  end if;
  select v.issued_at, v.expires_at into strict credential
  from opencharter_private.signing_guest_invitations as v
  where (v.company_id, v.issuance_id, v.initial_intent_operation_id, v.initial_closure_command_id) =
    (new.company_id, new.issuance_id, new.intent_operation_id, new.closure_command_id)
    and (v.envelope_id, v.review_revision_id, v.assignment_id, v.envelope_purpose, v.mode, v.recipient_role, v.purpose) =
    (eligible.envelope_id, eligible.review_revision_id, eligible.assignment_id, eligible.purpose, eligible.mode,
      eligible.recipient_role, case eligible.purpose when 'signing' then 'sign' else 'view' end)
    and num_nonnulls(v.attempt_id, v.consumed_at, v.superseded_at, v.revoked_at) = 0;

  new.attempted_at := clock_timestamp();
  if (closure.claim_command_id, closure.worker_instance_id, closure.fence)
      is distinct from (claim.claim_command_id, claim.worker_instance_id, claim.fence)
    or new.attempted_at < greatest(claim.claimed_at, closure.closed_at, credential.issued_at)
    or new.attempted_at >= closure.dispatch_deadline
    or closure.dispatch_deadline > least(claim.lease_expires_at, eligible.expires_at,
      credential.expires_at, credential.issued_at + interval '30 seconds')
  then
    raise check_violation;
  end if;
  return new;
end;
$$;

-- The frontend transport fixes the outer SQL statement. This additional
-- check uses the typed values PostgreSQL received, including bound arguments.
-- Nested commands can use the authorized frame within that statement.
create function opencharter_private.check_signing_serial_arguments(
  p_company uuid, p_command name, p_arguments jsonb, p_done boolean
)
returns void
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if pg_current_xact_id_if_assigned() is null
    or not has_column_privilege('opencharter_private.signing_serial_progress_proofs',
      'arguments_checked_in_statement', 'UPDATE')
  then
    return;
  end if;

  update opencharter_private.signing_serial_progress_proofs as proof
  set arguments_checked_in_statement = case when p_done then null else statement_timestamp() end
  where (proof.company_id, proof.backend_pid, proof.transaction_id, proof.login_role, proof.execution_role,
    proof.command_name) =
    (p_company, pg_backend_pid(), pg_current_xact_id_if_assigned(), session_user, current_user, p_command)
    and proof.statement_digest = sha256(convert_to(btrim(current_query(), E' \t\r\n;'), 'UTF8'))
    and proof.arguments_digest = sha256(convert_to(p_arguments::text, 'UTF8'))
    and ((not p_done and proof.arguments_checked_in_statement is null and proof.used_in_statement is null)
      or (p_done and proof.arguments_checked_in_statement = statement_timestamp()));
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing serial progress contention' using errcode = '40001';
  when others then
    raise exception 'Signing serial progress unavailable' using errcode = '42501';
end;
$$;
revoke all on function opencharter_private.check_signing_serial_arguments(uuid, name, jsonb, boolean)
  from public, anon, authenticated, service_role, authenticator;

-- Keep the existing typed command signatures, including defaults. Each fixed
-- invoker entry checks its own bound tuple before running the existing body.
-- Protect both routines since only qualified workers can call these paths.
do $serial_commands$
declare
  command_name text;
  routine record;
  entry_name text;
  body_name text;
  args text;
  digest_args text;
  invocation text;
  result_type text;
  scalar_result boolean;
begin
  foreach command_name in array array[
    'lock_initial_signing_invitation_eligibility',
    'append_signing_invitation_claim',
    'close_initial_signing_invitation_claim',
    'record_initial_signing_invitation_dispatch',
    'lock_initial_signing_guest_redemption',
    'admit_initial_signing_guest_code_flow',
    'assign_initial_signing_guest_code_flow',
    'lock_signing_guest_code_flow_inputs',
    'prepare_signing_guest_first_code',
    'issue_signing_guest_first_code',
    'finish_signing_guest_first_code',
    'read_signing_guest_start',
    'create_signing_guest_start',
    'record_initial_signing_code_dispatch',
    'read_initial_signing_code_entry',
    'lock_initial_signing_code_entry',
    'resolve_initial_signing_code_entry_slot',
    'prepare_signing_code_entry_transition',
    'finish_signing_code_entry_transition',
    'confirm_signing_code_verification_admission',
    'lock_admitted_signing_code_verification',
    'prepare_signing_code_verification',
    'finish_signing_code_verification',
    'lock_verified_signing_guest_session',
    'prepare_verified_signing_guest_session_logout',
    'finish_verified_signing_guest_session_logout',
    'prepare_verified_signing_guest_notice',
    'finish_verified_signing_guest_notice',
    'lock_disclosed_signing_guest_command',
    'lock_signing_electronic_consent',
    'prepare_signing_electronic_consent',
    'finish_signing_electronic_consent',
    'lock_signing_document_preparation',
    'prepare_signing_document',
    'finish_signing_document_preparation',
    'accept_signing_document_release',
    'lock_signing_draft_issuance',
    'lock_signing_draft_confirmation',
    'apply_signing_draft_issuance',
    'finish_signing_standard_signature',
    'recover_signing_standard_signature'
  ] loop
    select p.oid, p.proargtypes, p.pronargs, p.proretset, p.prorettype
    into strict routine
    from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'opencharter_private' and p.proname = command_name
      and p.proargtypes[0] = 'uuid'::regtype and not p.prosecdef;

    select string_agg('$' || n, ', ' order by n), string_agg(
      case routine.proargtypes[n - 1]
        when 'timestamp with time zone'::regtype then format('extract(epoch from $%s)', n)
        else '$' || n
      end, ', ' order by n)
    into args, digest_args
    from generate_series(1, routine.pronargs) as n;

    entry_name := format('opencharter_private.%I', command_name);
    body_name := 'serial_body_' || command_name;
    execute format('alter function %s(%s) rename to %I', entry_name,
      pg_get_function_identity_arguments(routine.oid), body_name);

    result_type := pg_get_function_result(routine.oid);
    scalar_result := not routine.proretset and routine.prorettype <> 'void'::regtype;
    invocation := format('opencharter_private.%I(%s)', body_name, args);
    execute format(
      'create function %s(%s) returns %s language plpgsql volatile security invoker
      set search_path = pg_catalog, pg_temp
      as $entry$
      declare
        bound_arguments jsonb := jsonb_build_array(%s);
        %s
      begin
        perform opencharter_private.check_signing_serial_arguments($1, %L, bound_arguments, false);
        %s;
        perform opencharter_private.check_signing_serial_arguments($1, %L, bound_arguments, true);
        %s
      end;
      $entry
    execute format(
      'revoke all on function %s(%s) from public, anon, authenticated, service_role, authenticator',
      entry_name, pg_get_function_identity_arguments(routine.oid)
    );
  end loop;
end;
$serial_commands$;
, entry_name, pg_get_function_arguments(routine.oid), result_type, digest_args,
      case when scalar_result then 'command_result ' || result_type || ';' else '' end, command_name,
      case
        when routine.proretset then 'return query select * from ' || invocation
        when scalar_result then 'command_result := ' || invocation
        else 'perform ' || invocation
      end,
      command_name, case when scalar_result then 'return command_result;' else '' end
    );
    execute format(
      'revoke all on function %s(%s) from public, anon, authenticated, service_role, authenticator',
      entry_name, pg_get_function_identity_arguments(routine.oid)
    );
  end loop;
end;
$serial_commands$;
