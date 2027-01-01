-- Only the independent verifier can publish a T79/T231 observation. The
-- accepting connection cannot manufacture or reuse it on another transaction.
create table opencharter_private.signing_standard_freeze_proofs (
  company_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  backend_pid integer not null check (backend_pid > 0),
  transaction_id xid8 not null,
  login_role name not null,
  execution_role name not null,
  statement_digest bytea not null check (octet_length(statement_digest) = 32),
  request_digest bytea not null check (octet_length(request_digest) = 32),
  input_digest bytea not null check (octet_length(input_digest) = 32),
  verifier_login name not null,
  verifier_role name not null,
  verifier_transaction_id xid8 not null,
  director_time_zone text collate "C",
  verified_at timestamptz not null check (isfinite(verified_at)),
  primary key (company_id, backend_pid, transaction_id, login_role, execution_role),
  foreign key (company_id, envelope_id, review_revision_id)
    references opencharter_private.signing_review_terms (company_id, envelope_id, review_revision_id),
  check (login_role <> execution_role and verifier_login <> login_role
    and verifier_role <> execution_role and verifier_transaction_id <> transaction_id)
);

-- This append-only row is both the preparation fence and its private access
-- audit. References pin the input rows without copying PDF or evidence bytes.
create table opencharter_private.signing_standard_freezes (
  company_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  review_revision_number integer not null check (review_revision_number > 0),
  operation_id uuid not null,
  attempt_id uuid not null,
  send_operation_id uuid not null,
  director_time_zone text collate "C",
  director_term daterange,
  nonce bytea not null check (octet_length(nonce) = 32 and nonce <> decode(repeat('00', 32), 'hex')),
  journal_count integer not null check (journal_count between 1 and 32768),
  journal_head bytea not null check (octet_length(journal_head) = 32),
  inputs jsonb not null check (jsonb_typeof(inputs) = 'object' and octet_length(inputs::text) <= 65536),
  deployment_id uuid not null,
  service_id uuid not null,
  service_version_id uuid not null,
  login_role name not null,
  execution_role name not null,
  backend_pid integer not null check (backend_pid > 0),
  transaction_id xid8 not null unique,
  issued_at timestamptz not null check (isfinite(issued_at)),
  review_expires_at timestamptz not null check (isfinite(review_expires_at)),
  workload_deadline_ms bigint not null check (workload_deadline_ms between 1 and 253402300799999),
  commit_deadline_ms bigint not null,
  expires_at_ms bigint not null,
  access_purpose text collate "C" generated always as ('standard-document-seal'::text) stored,
  primary key (company_id, envelope_id, review_revision_id),
  unique (company_id, operation_id),
  unique (company_id, attempt_id),
  unique (company_id, nonce),
  check (operation_id <> send_operation_id),
  check ((director_time_zone is null) = (director_term is null)
    and (director_term is null or (issued_at at time zone director_time_zone)::date <@ director_term)),
  check (login_role <> execution_role and issued_at < review_expires_at
    and floor(extract(epoch from issued_at) * 1000) < commit_deadline_ms
    and commit_deadline_ms <= expires_at_ms
    and expires_at_ms <= least(workload_deadline_ms,
      floor(extract(epoch from review_expires_at) * 1000))
    and expires_at_ms <= floor(extract(epoch from issued_at) * 1000) + 900000),
  foreign key (company_id, envelope_id, review_revision_id, review_revision_number)
    references opencharter_private.signing_envelope_reviews (company_id, envelope_id, id, revision_number),
  foreign key (company_id, send_operation_id)
    references opencharter_private.signing_delivery_decisions (company_id, operation_id),
  foreign key (company_id, envelope_id, journal_count, journal_head)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest),
  foreign key (company_id, backend_pid, transaction_id, login_role, execution_role)
    references opencharter_private.signing_standard_freeze_proofs
      (company_id, backend_pid, transaction_id, login_role, execution_role)
);

alter table opencharter_private.signing_standard_freeze_proofs enable row level security;
alter table opencharter_private.signing_standard_freeze_proofs force row level security;
revoke all on opencharter_private.signing_standard_freeze_proofs
  from public, anon, authenticated, service_role, authenticator;

create policy signing_standard_freeze_proofs_read
  on opencharter_private.signing_standard_freeze_proofs for select using (false);
create policy signing_standard_freeze_proofs_create
  on opencharter_private.signing_standard_freeze_proofs for insert with check (false);
create policy signing_standard_freeze_proofs_change
  on opencharter_private.signing_standard_freeze_proofs for update using (false) with check (false);
create policy signing_standard_freeze_proofs_remove
  on opencharter_private.signing_standard_freeze_proofs for delete using (false);

create trigger signing_standard_freeze_proofs_keep_history
  before update or delete on opencharter_private.signing_standard_freeze_proofs
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_standard_freeze_proofs_keep_history_on_truncate
  before truncate on opencharter_private.signing_standard_freeze_proofs
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_standard_freeze_proofs
  enable always trigger signing_standard_freeze_proofs_keep_history;
alter table opencharter_private.signing_standard_freeze_proofs
  enable always trigger signing_standard_freeze_proofs_keep_history_on_truncate;

alter table opencharter_private.signing_standard_freezes enable row level security;
alter table opencharter_private.signing_standard_freezes force row level security;
revoke all on opencharter_private.signing_standard_freezes
  from public, anon, authenticated, service_role, authenticator;

create policy signing_standard_freezes_read
  on opencharter_private.signing_standard_freezes for select using (false);
create policy signing_standard_freezes_create
  on opencharter_private.signing_standard_freezes for insert with check (false);
create policy signing_standard_freezes_change
  on opencharter_private.signing_standard_freezes for update using (false) with check (false);
create policy signing_standard_freezes_remove
  on opencharter_private.signing_standard_freezes for delete using (false);

create trigger signing_standard_freezes_keep_history
  before update or delete on opencharter_private.signing_standard_freezes
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_standard_freezes_keep_history_on_truncate
  before truncate on opencharter_private.signing_standard_freezes
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_standard_freezes
  enable always trigger signing_standard_freezes_keep_history;
alter table opencharter_private.signing_standard_freezes
  enable always trigger signing_standard_freezes_keep_history_on_truncate;

create function opencharter_private.stamp_signing_standard_freeze_proof()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  new.verifier_login := session_user;
  new.verifier_role := current_user;
  new.verifier_transaction_id := pg_current_xact_id();
  new.verified_at := clock_timestamp();
  return new;
end;
$$;

create trigger signing_standard_freeze_proofs_stamp
  before insert on opencharter_private.signing_standard_freeze_proofs
  for each row execute function opencharter_private.stamp_signing_standard_freeze_proof();
alter table opencharter_private.signing_standard_freeze_proofs
  enable always trigger signing_standard_freeze_proofs_stamp;

-- T266: deferred checks run as the original login after the executor returns.
-- Keep all protected lookups in the locked invoker, and use only NEW here.
create function opencharter_private.check_signing_standard_freeze_commit()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  checked_at timestamptz := clock_timestamp();
begin
  if (current_query() collate "C" ~* '^[[:space:]]*commit[[:space:]]*;?[[:space:]]*$') is distinct from true
    or (new.login_role, new.backend_pid, new.transaction_id) is distinct from
      (session_user, pg_backend_pid(), pg_current_xact_id_if_assigned())
    or checked_at < new.issued_at or checked_at >= new.review_expires_at
    or (new.director_term is not null
      and not ((checked_at at time zone new.director_time_zone)::date <@ new.director_term))
    or floor(extract(epoch from checked_at) * 1000) >= new.commit_deadline_ms
  then
    raise check_violation;
  end if;
  return null;
exception when others then
  raise exception 'Signing standard freeze unavailable' using errcode = '42501';
end;
$$;

create constraint trigger signing_standard_freezes_check_commit
  after insert on opencharter_private.signing_standard_freezes
  deferrable initially deferred for each row
  execute function opencharter_private.check_signing_standard_freeze_commit();
alter table opencharter_private.signing_standard_freezes
  enable always trigger signing_standard_freezes_check_commit;

-- A single lock order applies to reservation and later fence validation.
-- Accepting a freeze uses the live head; subsequent checks use the saved
-- prefix and compare the original inputs even if the live journal has grown.
create function opencharter_private.lock_signing_standard_freeze_inputs(
  p_company uuid, p_envelope uuid, p_review uuid, p_prefix_count integer, p_prefix_head bytea
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  decision opencharter_private.signing_delivery_decisions;
  terms opencharter_private.signing_review_terms;
  binding opencharter_private.governance_consent_review_links;
  author opencharter_private.governance_consent_approval_revisions;
  locked_review record;
  authority_ids uuid[];
  journal_count integer;
  journal_head bytea;
  assignment_count integer;
  pair_count integer;
  signatures jsonb;
  artifacts jsonb;
  complete_set boolean;
  checked_at timestamptz;
  xid xid8 := pg_current_xact_id();
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;

  -- Resolve the scope in fresh statements after a possible company lock wait.
  perform 1 from public.companies as c where c.id = p_company for update of c;
  if not found then
    raise check_violation;
  end if;

  select d.* into strict decision
  from opencharter_private.signing_delivery_decisions as d
  join opencharter_private.signing_events as j
    on (j.company_id, j.envelope_id, j.review_revision_id, j.sequence, j.event_digest,
      j.event_type, j.principal_kind, j.principal_id, j.source_commitment, j.evidence_id) =
      (d.company_id, d.envelope_id, d.review_revision_id, d.event_sequence, d.event_digest,
        'send_authorized', 'member', d.administrator_membership_id, d.review_commitment, d.evidence_id)
  where (d.company_id, d.envelope_id, d.review_revision_id, d.action, d.purpose, d.mode) =
    (p_company, p_envelope, p_review, 'approve_send', 'signing', 'standard');

  select t.* into strict terms
  from opencharter_private.signing_review_terms as t
  where (t.company_id, t.envelope_id, t.review_revision_id, t.review_revision_number, t.purpose, t.mode) =
    (p_company, p_envelope, p_review, decision.review_revision_number, 'signing', 'standard');

  select l.* into binding
  from opencharter_private.governance_consent_review_links as l
  where (l.company_id, l.envelope_id, l.review_revision_id) = (p_company, p_envelope, p_review);
  if binding.approval_revision_id is distinct from terms.consent_approval_revision_id then
    raise check_violation;
  end if;
  if binding.approval_revision_id is not null then
    select a.* into strict author
    from opencharter_private.governance_consent_approval_revisions as a
    where (a.company_id, a.approval_id, a.subject_id, a.id, a.revision_number) =
      (p_company, binding.approval_id, binding.subject_id,
        binding.approval_revision_id, binding.approval_revision_number);
  end if;

  perform m.id from public.memberships as m
  where m.company_id = p_company and m.id in (
    decision.administrator_membership_id, terms.reviewer_membership_id,
    binding.reviewer_membership_id, author.actor_membership_id
  )
  order by m.id for share of m;

  if not exists (
    select from public.memberships as m
    where (m.company_id, m.id, m.user_id, m.updated_at, m.role) =
      (p_company, decision.administrator_membership_id, decision.administrator_id,
        decision.administrator_membership_updated_at, 'admin')
  ) then
    raise check_violation;
  end if;

  authority_ids := array_remove(array[decision.administrator_id, terms.reviewer_id,
    binding.reviewer_id, author.actor_id], null);
  perform u.id from auth.users as u where u.id = any(authority_ids) order by u.id for share of u;

  -- T77 rechecks the locked membership versions. For a linked review it
  -- also calls T56 to lock the current appointments and check their latest
  -- contact revisions, pending approval, authorized sources and exact roster.
  if not exists (
    select from opencharter_private.current_signing_review_terms(
      p_company, p_envelope, p_review, terms.review_revision_number, clock_timestamp())
  ) then
    raise check_violation;
  end if;

  select e.key_version, e.journal_head_sequence, e.journal_head_digest, r.recipient_routing
  into strict locked_review
  from opencharter_private.signing_envelopes as e
  join opencharter_private.signing_envelope_reviews as r
    on (r.company_id, r.envelope_id, r.id, r.revision_number) =
      (e.company_id, e.id, e.current_review_revision_id, e.current_review_revision_number)
  where (e.company_id, e.id, r.id, r.revision_number, r.review_commitment, e.purpose, e.mode, r.mode) =
    (p_company, p_envelope, p_review, terms.review_revision_number, decision.review_commitment,
      'signing', 'standard', 'standard')
    and e.state in ('reviewed', 'sent') and r.recipient_routing in ('parallel', 'serial');

  journal_count := coalesce(p_prefix_count, locked_review.journal_head_sequence);
  journal_head := coalesce(p_prefix_head, locked_review.journal_head_digest);
  if (p_prefix_count is null) <> (p_prefix_head is null)
    or (journal_count between 1 and 32768 and decision.event_sequence < journal_count
      and journal_count <= locked_review.journal_head_sequence) is distinct from true
    or not exists (
      select from opencharter_private.signing_events as j
      where (j.company_id, j.envelope_id, j.sequence, j.event_digest) =
        (p_company, p_envelope, journal_count, journal_head)
    )
  then
    raise check_violation;
  end if;

  perform a.assignment_id from opencharter_private.signing_envelope_recipients as a
  where (a.company_id, a.envelope_id, a.review_revision_id) = (p_company, p_envelope, p_review)
  order by a.assignment_id for share of a;
  get diagnostics assignment_count = row_count;

  -- T71 checks integrity on insert. Compare the exact immutable, bounded
  -- artifact inventory to the independent T79 verification without opening
  -- or hashing PDF frames while holding locks.
  with slots as (
    select d.document_slot, d.document_id, d.document_version_id, d.page_count,
      count(a.resource_id) = 2
        and count(*) filter (where a.artifact_purpose = 'input-pdf') = 1
        and count(*) filter (where a.artifact_purpose = 'normalized-pdf') = 1
        and bool_and(a.key_version = locked_review.key_version and a.sealed_upload_id is null)
        as paired,
      sum(octet_length(a.frame) - 33) filter (where a.artifact_purpose = 'input-pdf') as source_bytes,
      sum(octet_length(a.frame) - 33) filter (where a.artifact_purpose = 'normalized-pdf') as normalized_bytes,
      jsonb_agg(jsonb_build_array(a.artifact_purpose, a.resource_id, a.ciphertext_version_id,
        encode(a.frame_sha256, 'hex'), a.key_version) order by a.artifact_purpose) as versions
    from opencharter_private.signing_envelope_documents as d
    left join opencharter_private.signing_reviewed_pdfs as a
      on (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number,
        a.document_id, a.document_version_id, a.document_slot, a.purpose, a.mode) =
        (d.company_id, d.envelope_id, d.review_revision_id, d.review_revision_number,
          d.document_id, d.document_version_id, d.document_slot, d.purpose, d.mode)
    where (d.company_id, d.envelope_id, d.review_revision_id, d.review_revision_number, d.purpose, d.mode) =
      (p_company, p_envelope, p_review, terms.review_revision_number, 'signing', 'standard')
    group by d.document_slot, d.document_id, d.document_version_id, d.page_count
  )
  select count(*) between 1 and 8 and min(document_slot) = 1 and max(document_slot) = count(*)
      and count(distinct document_version_id) = count(*) and bool_and(paired)
      and max(page_count) <= 128 and sum(page_count) <= 200
      and sum(source_bytes) <= 33554432 and sum(normalized_bytes) <= 33554432,
    jsonb_agg(jsonb_build_array(document_slot, document_id, document_version_id, page_count, versions)
      order by document_slot)
  into complete_set, artifacts
  from slots;
  if complete_set is distinct from true then
    raise check_violation;
  end if;

  -- Every selected assignment must match its original verified flow,
  -- invitation, confirmation, consent, and both immutable evidence records.
  with pairs as (
    select a.assignment_id, a.serial_slot, c.receipt_id as consent_receipt, c.evidence_id as consent_evidence,
      c.event_sequence as consent_sequence, c.occurred_at as consent_time,
      s.receipt_id as signature_receipt, s.evidence_id as signature_evidence,
      s.event_sequence as signature_sequence, s.occurred_at as signature_time,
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
    join opencharter_private.signing_verified_guest_flows as v
      on (v.company_id, v.envelope_id, v.review_revision_id, v.assignment_id, v.flow_id,
        v.session_id, v.operation_id, v.login_role) =
        (s.company_id, s.envelope_id, s.review_revision_id, s.assignment_id, s.flow_id,
          s.session_id, s.verification_operation_id, s.login_role)
    join opencharter_private.signing_guest_code_flows as f
      on (f.company_id, f.flow_id, f.challenge_id) = (v.company_id, v.flow_id, v.challenge_id)
    join opencharter_private.signing_initial_code_work as w
      on (w.company_id, w.challenge_id, w.operation_id, w.service_principal_id, w.kind, w.generation, w.fence) =
        (f.company_id, f.challenge_id, f.code_operation_id, s.service_principal_id, 'code', 1, 1)
    join opencharter_private.signing_invitation_intents as i
      on (i.company_id, i.operation_id, i.envelope_id, i.review_revision_id, i.review_revision_number,
        i.assignment_id, i.principal_id, i.contact_version_id, i.purpose, i.mode, i.recipient_role,
        i.decision_operation_id, i.decision_invitation_set_version, i.generation) =
        (w.company_id, w.intent_operation_id, a.envelope_id, a.review_revision_id, a.review_revision_number,
          a.assignment_id, a.principal_id, a.contact_version_id, 'signing', 'standard', 'signer',
          decision.operation_id, decision.initial_invitation_set_version, 1)
    join opencharter_private.signing_draft_transitions as consumed
      on (consumed.company_id, consumed.flow_id, consumed.operation_id, consumed.predecessor_operation_id,
        consumed.draft_version, consumed.consent_receipt_id, consumed.action, consumed.request_id,
        consumed.service_principal_id, consumed.login_role, consumed.execution_role,
        consumed.backend_pid, consumed.transaction_id) =
        (s.company_id, s.flow_id, s.operation_id, s.confirmation_operation_id,
          s.draft_version, c.receipt_id, 'consume', s.request_id, s.service_principal_id,
          s.login_role, s.execution_role, s.backend_pid, s.transaction_id)
    join opencharter_private.signing_draft_transitions as confirmed
      on (confirmed.company_id, confirmed.flow_id, confirmed.operation_id, confirmed.draft_version,
        confirmed.consent_receipt_id, confirmed.action, confirmed.service_principal_id, confirmed.login_role) =
        (s.company_id, s.flow_id, s.confirmation_operation_id, s.draft_version,
          c.receipt_id, 'confirm-draft', s.service_principal_id, s.login_role)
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
    join opencharter_private.signing_standard_entered_fields as fields
      on (fields.company_id, fields.envelope_id, fields.evidence_id, fields.key_version) =
        (s.company_id, s.envelope_id, s.evidence_id, locked_review.key_version)
    where (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number, a.routing,
      a.role, a.purpose, a.mode) =
      (p_company, p_envelope, p_review, terms.review_revision_number, locked_review.recipient_routing,
        'signer', 'signing', 'standard')
      and (c.review_revision_number, c.mode, c.purpose, c.consent_version, c.accepted) =
        (a.review_revision_number, a.mode, a.purpose, terms.electronic_consent_version, true)
      and i.consent_approval_revision_id is not distinct from binding.approval_revision_id
      and xid not in (s.transaction_id, c.transaction_id, v.finish_transaction_id,
        w.issuance_transaction_id, confirmed.transaction_id)
      and s.transaction_id not in (c.transaction_id, confirmed.transaction_id, v.finish_transaction_id)
      and decision.event_sequence < c.event_sequence and c.event_sequence < s.event_sequence
      and s.event_sequence <= journal_count
      and (s.director_person_id, s.director_contact_record_id, s.director_contact_revision_id,
        s.director_evidence_version_id) is not distinct from (
        case a.assignment_id when binding.first_assignment_id then binding.first_person_id
          when binding.second_assignment_id then binding.second_person_id end,
        case a.assignment_id when binding.first_assignment_id then binding.first_contact_record_id
          when binding.second_assignment_id then binding.second_contact_record_id end,
        case a.assignment_id when binding.first_assignment_id then binding.first_contact_revision_id
          when binding.second_assignment_id then binding.second_contact_revision_id end,
        case a.assignment_id when binding.first_assignment_id then binding.first_evidence_version_id
          when binding.second_assignment_id then binding.second_evidence_version_id end)
    window routing as (order by a.serial_slot)
  )
  select count(*), bool_and(case locked_review.recipient_routing
      when 'serial' then serial_slot = expected_slot and consent_sequence > previous_signature
      else serial_slot is null end),
    jsonb_agg(jsonb_build_object('assignmentId', assignment_id,
      'consent', jsonb_build_object('receiptId', consent_receipt, 'evidenceId', consent_evidence,
        'sequence', consent_sequence, 'occurredAt', to_char(consent_time at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      'signature', jsonb_build_object('receiptId', signature_receipt, 'evidenceId', signature_evidence,
        'sequence', signature_sequence, 'occurredAt', to_char(signature_time at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
      order by signature_sequence)
  into pair_count, complete_set, signatures
  from pairs;

  if pair_count = 0 or pair_count <> assignment_count or complete_set is distinct from true
    or exists (
      select from opencharter_private.signing_events as j
      where (j.company_id, j.envelope_id, j.review_revision_id) = (p_company, p_envelope, p_review)
        and j.sequence <= journal_count and j.event_type in ('signed', 'consented')
      group by j.event_type having count(*) <> pair_count
    )
  then
    raise check_violation;
  end if;

  checked_at := clock_timestamp();
  if checked_at < decision.decided_at or checked_at >= terms.expires_at or exists (
    select from unnest(authority_ids) as expected(id)
    where not exists (
      select from auth.users as u where u.id = expected.id and u.is_anonymous is false
        and u.deleted_at is null and (u.banned_until is null or u.banned_until <= checked_at)
    )
  ) then
    raise check_violation;
  end if;

  return jsonb_build_object(
    'review', jsonb_build_object('companyId', p_company, 'envelopeId', p_envelope,
      'reviewRevisionId', p_review, 'reviewRevisionNumber', terms.review_revision_number,
      'purpose', 'signing', 'mode', 'standard', 'reviewCommitment', encode(decision.review_commitment, 'hex')),
    'sendOperationId', decision.operation_id,
    'journal', jsonb_build_object('companyId', p_company, 'envelopeId', p_envelope,
      'count', journal_count, 'head', encode(journal_head, 'hex')),
    'signatures', signatures,
    'artifacts', artifacts
  );
end;
$$;

-- The caller has already taken the company and exact appointment locks via
-- T77 and T56. Read the actual dates in a fresh statement under those locks.
create function opencharter_private.locked_signing_standard_director_term(
  p_company uuid, p_envelope uuid, p_review uuid, p_time_zone text
)
returns daterange
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  binding opencharter_private.governance_consent_review_links;
  common_term daterange;
begin
  select l.* into binding
  from opencharter_private.governance_consent_review_links as l
  where (l.company_id, l.envelope_id, l.review_revision_id) = (p_company, p_envelope, p_review);

  if not found and p_time_zone is null then
    return null;
  end if;
  -- The qualified caller supplies a named zone. Restrict the spelling to
  -- region names or UTC and let AT TIME ZONE reject unknown names.
  if binding.approval_revision_id is null or p_time_zone is null
    or p_time_zone collate "C" !~ '^(UTC|[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)+)
    raise check_violation;
  end if;

  -- PostgreSQL LEAST ignores a null bound. When neither director's term has
  -- an end date, the common term is also open-ended.
  select daterange(greatest(a.starts_on, b.starts_on), least(a.ends_on, b.ends_on), '[]')
  into strict common_term
  from opencharter_private.current_governance_consent_declaration(
    p_company, binding.approval_id, binding.subject_id,
    binding.approval_revision_number, binding.approval_revision_id
  ) as d
  join public.roles_held as a on (a.company_id, a.id) = (p_company, d.first_appointment_id)
  join public.roles_held as b on (b.company_id, b.id) = (p_company, d.second_appointment_id);
  return common_term;
end;
$$;

-- A daterange of inclusive civil dates has an exclusive upper date. Resolve
-- the first instant of that date, including a repeated or skipped midnight.
create function opencharter_private.signing_standard_director_deadline_ms(
  p_term daterange, p_time_zone text
)
returns bigint
language plpgsql stable strict security invoker
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  local_cutoff timestamp := upper(p_term)::timestamp;
  cutoff timestamptz := local_cutoff at time zone p_time_zone;
  prior_day timestamptz := cutoff - interval '24 hours';
  earlier_cutoff timestamptz :=
    prior_day + (local_cutoff - (prior_day at time zone p_time_zone));
  probe timestamptz;
begin
  if earlier_cutoff < cutoff and earlier_cutoff at time zone p_time_zone >= local_cutoff then
    cutoff := earlier_cutoff;
  elsif (cutoff - interval '1 millisecond') at time zone p_time_zone >= local_cutoff then
    -- During a forward jump over midnight, the converted wall time can
    -- land after the transition. Find the first millisecond of the next date.
    while cutoff - prior_day > interval '1 millisecond' loop
      probe := date_trunc('milliseconds', prior_day + (cutoff - prior_day) / 2, 'UTC');
      if probe at time zone p_time_zone >= local_cutoff then
        cutoff := probe;
      else
        prior_day := probe;
      end if;
    end loop;
  end if;
  return floor(extract(epoch from cutoff) * 1000)::bigint;
end;
$$;

-- This is a terminal write. Only COMMIT or ROLLBACK follows an accepted
-- invocation. The T87/T113 caller withholds the result until verified commit.
create function opencharter_private.freeze_signing_standard(p_request bytea)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  request_text text;
  request jsonb;
  reservation opencharter_private.signing_standard_freezes;
  proof opencharter_private.signing_standard_freeze_proofs;
  checked_ms bigint;
  director_deadline_ms bigint;
begin
  perform opencharter_private.assert_signing_guest_transaction_open();
  if p_request is null or octet_length(p_request) not between 1 and 2048 then
    raise check_violation;
  end if;
  request_text := convert_from(p_request, 'UTF8');
  if request_text is not json object with unique keys then
    raise check_violation;
  end if;
  request := request_text::jsonb;
  reservation.company_id := (request->>'companyId')::uuid;
  reservation.envelope_id := (request->>'envelopeId')::uuid;
  reservation.review_revision_id := (request->>'reviewRevisionId')::uuid;
  reservation.operation_id := (request->>'operationId')::uuid;
  reservation.nonce := decode(request->>'nonce', 'hex');
  reservation.deployment_id := (request->>'deploymentId')::uuid;
  reservation.service_id := (request->>'serviceId')::uuid;
  reservation.service_version_id := (request->>'serviceVersionId')::uuid;
  reservation.workload_deadline_ms := (request->>'workloadExpiresAtMs')::bigint;
  reservation.commit_deadline_ms := (request->>'commitDeadlineMs')::bigint;
  reservation.expires_at_ms := (request->>'expiresAtMs')::bigint;

  if num_nulls(reservation.company_id, reservation.envelope_id, reservation.review_revision_id,
      reservation.operation_id, reservation.nonce, reservation.deployment_id, reservation.service_id,
      reservation.service_version_id, reservation.workload_deadline_ms, reservation.commit_deadline_ms, reservation.expires_at_ms) <> 0
    or reservation.operation_id::text collate "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or request is distinct from jsonb_build_object(
      'companyId', reservation.company_id, 'envelopeId', reservation.envelope_id, 'reviewRevisionId', reservation.review_revision_id,
      'operationId', reservation.operation_id, 'nonce', encode(reservation.nonce, 'hex'),
      'deploymentId', reservation.deployment_id, 'serviceId', reservation.service_id, 'serviceVersionId', reservation.service_version_id,
      'workloadExpiresAtMs', reservation.workload_deadline_ms, 'commitDeadlineMs', reservation.commit_deadline_ms,
      'expiresAtMs', reservation.expires_at_ms)
  then
    raise check_violation;
  end if;

  reservation.attempt_id := gen_random_uuid();
  reservation.backend_pid := pg_backend_pid();
  reservation.transaction_id := pg_current_xact_id();
  reservation.login_role := session_user;
  reservation.execution_role := current_user;

  reservation.inputs := opencharter_private.lock_signing_standard_freeze_inputs(
    reservation.company_id, reservation.envelope_id, reservation.review_revision_id, null, null);

  -- A proof from a separate committed verifier transaction matches the
  -- exact physical statement and its complete typed bytea bind. There is no
  -- execution-role identity check at COMMIT because the definer has returned.
  select v.* into strict proof
  from opencharter_private.signing_standard_freeze_proofs as v
  where (v.company_id, v.envelope_id, v.review_revision_id, v.backend_pid,
      v.transaction_id, v.login_role, v.execution_role) =
    (reservation.company_id, reservation.envelope_id, reservation.review_revision_id, reservation.backend_pid,
      reservation.transaction_id, session_user, current_user)
    and v.statement_digest = sha256(convert_to(btrim(current_query(), E' \t\r\n;'), 'UTF8'))
    and v.request_digest = sha256(p_request)
    and v.input_digest = sha256(convert_to(reservation.inputs::text, 'UTF8'));

  reservation.review_revision_number := (reservation.inputs #>> '{review,reviewRevisionNumber}')::integer;
  reservation.send_operation_id := (reservation.inputs->>'sendOperationId')::uuid;
  if reservation.operation_id = reservation.send_operation_id then
    raise check_violation;
  end if;

  reservation.director_time_zone := proof.director_time_zone;
  reservation.director_term := opencharter_private.locked_signing_standard_director_term(
    reservation.company_id, reservation.envelope_id, reservation.review_revision_id, reservation.director_time_zone);
  reservation.journal_count := (reservation.inputs #>> '{journal,count}')::integer;
  reservation.journal_head := decode(reservation.inputs #>> '{journal,head}', 'hex');
  select t.expires_at into strict reservation.review_expires_at
  from opencharter_private.signing_review_terms as t
  where (t.company_id, t.envelope_id, t.review_revision_id) =
    (reservation.company_id, reservation.envelope_id, reservation.review_revision_id);

  -- The T51 company lock serializes every attempt for this review. The
  -- immutable key remains occupied after expiry or supersession.
  if exists (
    select from opencharter_private.signing_standard_freezes as f
    where (f.company_id, f.envelope_id, f.review_revision_id) =
      (reservation.company_id, reservation.envelope_id, reservation.review_revision_id)
  ) then
    raise check_violation;
  end if;

  reservation.issued_at := clock_timestamp();
  checked_ms := floor(extract(epoch from reservation.issued_at) * 1000)::bigint;
  if reservation.issued_at < proof.verified_at or reservation.issued_at >= proof.verified_at + interval '5 seconds'
    or checked_ms >= reservation.commit_deadline_ms or reservation.commit_deadline_ms > checked_ms + 5000
    or reservation.commit_deadline_ms > reservation.expires_at_ms
    or reservation.expires_at_ms > least(reservation.workload_deadline_ms,
      floor(extract(epoch from reservation.review_expires_at) * 1000), checked_ms + 900000)
    or (reservation.director_term is not null
      and not ((reservation.issued_at at time zone reservation.director_time_zone)::date <@ reservation.director_term))
  then
    raise check_violation;
  end if;

  director_deadline_ms := opencharter_private.signing_standard_director_deadline_ms(
    reservation.director_term, reservation.director_time_zone);
  reservation.commit_deadline_ms := least(reservation.commit_deadline_ms, director_deadline_ms);
  reservation.expires_at_ms := least(reservation.expires_at_ms, director_deadline_ms);

  set constraints opencharter_private.signing_standard_freezes_check_commit deferred;
  insert into opencharter_private.signing_standard_freezes (
    company_id, envelope_id, review_revision_id, review_revision_number, operation_id, attempt_id,
    send_operation_id, director_time_zone, director_term, nonce, journal_count, journal_head,
    inputs, deployment_id, service_id,
    service_version_id, login_role, execution_role, backend_pid, transaction_id, issued_at,
    review_expires_at, workload_deadline_ms, commit_deadline_ms, expires_at_ms
  ) values (
    reservation.company_id, reservation.envelope_id, reservation.review_revision_id, reservation.review_revision_number,
    reservation.operation_id, reservation.attempt_id, reservation.send_operation_id, reservation.director_time_zone,
    reservation.director_term, reservation.nonce, reservation.journal_count, reservation.journal_head,
    reservation.inputs, reservation.deployment_id, reservation.service_id,
    reservation.service_version_id, session_user, current_user, reservation.backend_pid, reservation.transaction_id,
    reservation.issued_at, reservation.review_expires_at, reservation.workload_deadline_ms, reservation.commit_deadline_ms,
    reservation.expires_at_ms
  );

  if not pg_try_advisory_xact_lock_shared(205776, pg_backend_pid()) then
    raise check_violation;
  end if;

  return jsonb_build_object(
    'fence', reservation.review_revision_number,
    'freeze', jsonb_build_object(
      'scope', reservation.inputs->'review', 'attemptId', reservation.attempt_id,
      'operationId', reservation.operation_id, 'sendOperationId', reservation.send_operation_id,
      'journalCount', reservation.journal_count, 'journalHead', encode(reservation.journal_head, 'hex'),
      'finalizationPurpose', 'standard-document-seal', 'nonce', encode(reservation.nonce, 'hex'),
      'issuedAtMs', checked_ms, 'expiresAtMs', reservation.expires_at_ms,
      'service', jsonb_build_object('deploymentId', reservation.deployment_id,
        'serviceId', reservation.service_id, 'serviceVersionId', reservation.service_version_id)));
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing standard freeze contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing standard freeze requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing standard freeze unavailable' using errcode = '42501';
end;
$$;

-- A later fixed executor command uses this check under locks before it can
-- authorize access or settle candidate work. It exposes no protected result.
-- It does not supply the separate T251 manifest sealing decision.
create function opencharter_private.lock_signing_standard_freeze(
  p_company uuid, p_envelope uuid, p_review uuid, p_attempt uuid, p_operation uuid, p_fence integer,
  p_deployment uuid, p_service uuid, p_service_version uuid, p_workload_deadline_ms bigint,
  p_director_time_zone text
)
returns boolean
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  reservation opencharter_private.signing_standard_freezes;
  checked_inputs jsonb;
  director_term daterange;
  checked_at timestamptz;
  checked_ms bigint;
begin
  perform opencharter_private.assert_signing_guest_transaction_open();
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;

  perform 1 from public.companies as c where c.id = p_company for update of c;
  if not found then
    raise check_violation;
  end if;

  select f.* into strict reservation
  from opencharter_private.signing_standard_freezes as f
  where (f.company_id, f.envelope_id, f.review_revision_id, f.review_revision_number, f.attempt_id, f.operation_id,
      f.deployment_id, f.service_id, f.service_version_id, f.login_role, f.execution_role) =
    (p_company, p_envelope, p_review, p_fence, p_attempt, p_operation,
      p_deployment, p_service, p_service_version, session_user, current_user)
    and f.transaction_id <> pg_current_xact_id();

  checked_inputs := opencharter_private.lock_signing_standard_freeze_inputs(
    p_company, p_envelope, p_review, reservation.journal_count, reservation.journal_head);
  if p_director_time_zone collate "C" is distinct from reservation.director_time_zone then
    raise check_violation;
  end if;
  director_term := opencharter_private.locked_signing_standard_director_term(
    p_company, p_envelope, p_review, p_director_time_zone);
  checked_at := clock_timestamp();
  checked_ms := floor(extract(epoch from checked_at) * 1000)::bigint;
  if checked_inputs is distinct from reservation.inputs or p_workload_deadline_ms is null
    or director_term is distinct from reservation.director_term
    or (director_term is not null and not ((checked_at at time zone p_director_time_zone)::date <@ director_term))
    or checked_ms < floor(extract(epoch from reservation.issued_at) * 1000)
    or checked_ms >= least(reservation.expires_at_ms, p_workload_deadline_ms)
  then
    raise check_violation;
  end if;
  return true;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing standard freeze contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing standard freeze requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing standard freeze unavailable' using errcode = '42501';
end;
$$;

revoke all on function
  opencharter_private.stamp_signing_standard_freeze_proof(),
  opencharter_private.check_signing_standard_freeze_commit(),
  opencharter_private.lock_signing_standard_freeze_inputs(uuid, uuid, uuid, integer, bytea),
  opencharter_private.locked_signing_standard_director_term(uuid, uuid, uuid, text),
  opencharter_private.signing_standard_director_deadline_ms(daterange, text),
  opencharter_private.freeze_signing_standard(bytea),
  opencharter_private.lock_signing_standard_freeze(uuid, uuid, uuid, uuid, uuid, integer, uuid, uuid, uuid, bigint, text)
from public, anon, authenticated, service_role, authenticator;

  then
    raise check_violation;
  end if;

  -- PostgreSQL LEAST ignores a null bound. When neither director's term has
  -- an end date, the common term is also open-ended.
  select daterange(greatest(a.starts_on, b.starts_on), least(a.ends_on, b.ends_on), '[]')
  into strict common_term
  from opencharter_private.current_governance_consent_declaration(
    p_company, binding.approval_id, binding.subject_id,
    binding.approval_revision_number, binding.approval_revision_id
  ) as d
  join public.roles_held as a on (a.company_id, a.id) = (p_company, d.first_appointment_id)
  join public.roles_held as b on (b.company_id, b.id) = (p_company, d.second_appointment_id);
  return common_term;
end;
$$;

-- A daterange of inclusive civil dates has an exclusive upper date. Resolve
-- the first instant of that date, including a repeated or skipped midnight.
create function opencharter_private.signing_standard_director_deadline_ms(
  p_term daterange, p_time_zone text
)
returns bigint
language plpgsql stable strict security invoker
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  local_cutoff timestamp := upper(p_term)::timestamp;
  cutoff timestamptz := local_cutoff at time zone p_time_zone;
  prior_day timestamptz := cutoff - interval '24 hours';
  earlier_cutoff timestamptz :=
    prior_day + (local_cutoff - (prior_day at time zone p_time_zone));
  probe timestamptz;
begin
  if earlier_cutoff < cutoff and earlier_cutoff at time zone p_time_zone >= local_cutoff then
    cutoff := earlier_cutoff;
  elsif (cutoff - interval '1 millisecond') at time zone p_time_zone >= local_cutoff then
    -- During a forward jump over midnight, the converted wall time can
    -- land after the transition. Find the first millisecond of the next date.
    while cutoff - prior_day > interval '1 millisecond' loop
      probe := date_trunc('milliseconds', prior_day + (cutoff - prior_day) / 2, 'UTC');
      if probe at time zone p_time_zone >= local_cutoff then
        cutoff := probe;
      else
        prior_day := probe;
      end if;
    end loop;
  end if;
  return floor(extract(epoch from cutoff) * 1000)::bigint;
end;
$$;

-- This is a terminal write. Only COMMIT or ROLLBACK follows an accepted
-- invocation. The T87/T113 caller withholds the result until verified commit.
create function opencharter_private.freeze_signing_standard(p_request bytea)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  request_text text;
  request jsonb;
  reservation opencharter_private.signing_standard_freezes;
  proof opencharter_private.signing_standard_freeze_proofs;
  checked_ms bigint;
  director_deadline_ms bigint;
begin
  perform opencharter_private.assert_signing_guest_transaction_open();
  if p_request is null or octet_length(p_request) not between 1 and 2048 then
    raise check_violation;
  end if;
  request_text := convert_from(p_request, 'UTF8');
  if request_text is not json object with unique keys then
    raise check_violation;
  end if;
  request := request_text::jsonb;
  reservation.company_id := (request->>'companyId')::uuid;
  reservation.envelope_id := (request->>'envelopeId')::uuid;
  reservation.review_revision_id := (request->>'reviewRevisionId')::uuid;
  reservation.operation_id := (request->>'operationId')::uuid;
  reservation.nonce := decode(request->>'nonce', 'hex');
  reservation.deployment_id := (request->>'deploymentId')::uuid;
  reservation.service_id := (request->>'serviceId')::uuid;
  reservation.service_version_id := (request->>'serviceVersionId')::uuid;
  reservation.workload_deadline_ms := (request->>'workloadExpiresAtMs')::bigint;
  reservation.commit_deadline_ms := (request->>'commitDeadlineMs')::bigint;
  reservation.expires_at_ms := (request->>'expiresAtMs')::bigint;

  if num_nulls(reservation.company_id, reservation.envelope_id, reservation.review_revision_id,
      reservation.operation_id, reservation.nonce, reservation.deployment_id, reservation.service_id,
      reservation.service_version_id, reservation.workload_deadline_ms, reservation.commit_deadline_ms, reservation.expires_at_ms) <> 0
    or reservation.operation_id::text collate "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or request is distinct from jsonb_build_object(
      'companyId', reservation.company_id, 'envelopeId', reservation.envelope_id, 'reviewRevisionId', reservation.review_revision_id,
      'operationId', reservation.operation_id, 'nonce', encode(reservation.nonce, 'hex'),
      'deploymentId', reservation.deployment_id, 'serviceId', reservation.service_id, 'serviceVersionId', reservation.service_version_id,
      'workloadExpiresAtMs', reservation.workload_deadline_ms, 'commitDeadlineMs', reservation.commit_deadline_ms,
      'expiresAtMs', reservation.expires_at_ms)
  then
    raise check_violation;
  end if;

  reservation.attempt_id := gen_random_uuid();
  reservation.backend_pid := pg_backend_pid();
  reservation.transaction_id := pg_current_xact_id();
  reservation.login_role := session_user;
  reservation.execution_role := current_user;

  reservation.inputs := opencharter_private.lock_signing_standard_freeze_inputs(
    reservation.company_id, reservation.envelope_id, reservation.review_revision_id, null, null);

  -- A proof from a separate committed verifier transaction matches the
  -- exact physical statement and its complete typed bytea bind. There is no
  -- execution-role identity check at COMMIT because the definer has returned.
  select v.* into strict proof
  from opencharter_private.signing_standard_freeze_proofs as v
  where (v.company_id, v.envelope_id, v.review_revision_id, v.backend_pid,
      v.transaction_id, v.login_role, v.execution_role) =
    (reservation.company_id, reservation.envelope_id, reservation.review_revision_id, reservation.backend_pid,
      reservation.transaction_id, session_user, current_user)
    and v.statement_digest = sha256(convert_to(btrim(current_query(), E' \t\r\n;'), 'UTF8'))
    and v.request_digest = sha256(p_request)
    and v.input_digest = sha256(convert_to(reservation.inputs::text, 'UTF8'));

  reservation.review_revision_number := (reservation.inputs #>> '{review,reviewRevisionNumber}')::integer;
  reservation.send_operation_id := (reservation.inputs->>'sendOperationId')::uuid;
  if reservation.operation_id = reservation.send_operation_id then
    raise check_violation;
  end if;

  reservation.director_time_zone := proof.director_time_zone;
  reservation.director_term := opencharter_private.locked_signing_standard_director_term(
    reservation.company_id, reservation.envelope_id, reservation.review_revision_id, reservation.director_time_zone);
  reservation.journal_count := (reservation.inputs #>> '{journal,count}')::integer;
  reservation.journal_head := decode(reservation.inputs #>> '{journal,head}', 'hex');
  select t.expires_at into strict reservation.review_expires_at
  from opencharter_private.signing_review_terms as t
  where (t.company_id, t.envelope_id, t.review_revision_id) =
    (reservation.company_id, reservation.envelope_id, reservation.review_revision_id);

  -- The T51 company lock serializes every attempt for this review. The
  -- immutable key remains occupied after expiry or supersession.
  if exists (
    select from opencharter_private.signing_standard_freezes as f
    where (f.company_id, f.envelope_id, f.review_revision_id) =
      (reservation.company_id, reservation.envelope_id, reservation.review_revision_id)
  ) then
    raise check_violation;
  end if;

  reservation.issued_at := clock_timestamp();
  checked_ms := floor(extract(epoch from reservation.issued_at) * 1000)::bigint;
  if reservation.issued_at < proof.verified_at or reservation.issued_at >= proof.verified_at + interval '5 seconds'
    or checked_ms >= reservation.commit_deadline_ms or reservation.commit_deadline_ms > checked_ms + 5000
    or reservation.commit_deadline_ms > reservation.expires_at_ms
    or reservation.expires_at_ms > least(reservation.workload_deadline_ms,
      floor(extract(epoch from reservation.review_expires_at) * 1000), checked_ms + 900000)
    or (reservation.director_term is not null
      and not ((reservation.issued_at at time zone reservation.director_time_zone)::date <@ reservation.director_term))
  then
    raise check_violation;
  end if;

  director_deadline_ms := opencharter_private.signing_standard_director_deadline_ms(
    reservation.director_term, reservation.director_time_zone);
  reservation.commit_deadline_ms := least(reservation.commit_deadline_ms, director_deadline_ms);
  reservation.expires_at_ms := least(reservation.expires_at_ms, director_deadline_ms);

  set constraints opencharter_private.signing_standard_freezes_check_commit deferred;
  insert into opencharter_private.signing_standard_freezes (
    company_id, envelope_id, review_revision_id, review_revision_number, operation_id, attempt_id,
    send_operation_id, director_time_zone, director_term, nonce, journal_count, journal_head,
    inputs, deployment_id, service_id,
    service_version_id, login_role, execution_role, backend_pid, transaction_id, issued_at,
    review_expires_at, workload_deadline_ms, commit_deadline_ms, expires_at_ms
  ) values (
    reservation.company_id, reservation.envelope_id, reservation.review_revision_id, reservation.review_revision_number,
    reservation.operation_id, reservation.attempt_id, reservation.send_operation_id, reservation.director_time_zone,
    reservation.director_term, reservation.nonce, reservation.journal_count, reservation.journal_head,
    reservation.inputs, reservation.deployment_id, reservation.service_id,
    reservation.service_version_id, session_user, current_user, reservation.backend_pid, reservation.transaction_id,
    reservation.issued_at, reservation.review_expires_at, reservation.workload_deadline_ms, reservation.commit_deadline_ms,
    reservation.expires_at_ms
  );

  if not pg_try_advisory_xact_lock_shared(205776, pg_backend_pid()) then
    raise check_violation;
  end if;

  return jsonb_build_object(
    'fence', reservation.review_revision_number,
    'freeze', jsonb_build_object(
      'scope', reservation.inputs->'review', 'attemptId', reservation.attempt_id,
      'operationId', reservation.operation_id, 'sendOperationId', reservation.send_operation_id,
      'journalCount', reservation.journal_count, 'journalHead', encode(reservation.journal_head, 'hex'),
      'finalizationPurpose', 'standard-document-seal', 'nonce', encode(reservation.nonce, 'hex'),
      'issuedAtMs', checked_ms, 'expiresAtMs', reservation.expires_at_ms,
      'service', jsonb_build_object('deploymentId', reservation.deployment_id,
        'serviceId', reservation.service_id, 'serviceVersionId', reservation.service_version_id)));
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing standard freeze contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing standard freeze requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing standard freeze unavailable' using errcode = '42501';
end;
$$;

-- A later fixed executor command uses this check under locks before it can
-- authorize access or settle candidate work. It exposes no protected result.
-- It does not supply the separate T251 manifest sealing decision.
create function opencharter_private.lock_signing_standard_freeze(
  p_company uuid, p_envelope uuid, p_review uuid, p_attempt uuid, p_operation uuid, p_fence integer,
  p_deployment uuid, p_service uuid, p_service_version uuid, p_workload_deadline_ms bigint,
  p_director_time_zone text
)
returns boolean
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  reservation opencharter_private.signing_standard_freezes;
  checked_inputs jsonb;
  director_term daterange;
  checked_at timestamptz;
  checked_ms bigint;
begin
  perform opencharter_private.assert_signing_guest_transaction_open();
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;

  perform 1 from public.companies as c where c.id = p_company for update of c;
  if not found then
    raise check_violation;
  end if;

  select f.* into strict reservation
  from opencharter_private.signing_standard_freezes as f
  where (f.company_id, f.envelope_id, f.review_revision_id, f.review_revision_number, f.attempt_id, f.operation_id,
      f.deployment_id, f.service_id, f.service_version_id, f.login_role, f.execution_role) =
    (p_company, p_envelope, p_review, p_fence, p_attempt, p_operation,
      p_deployment, p_service, p_service_version, session_user, current_user)
    and f.transaction_id <> pg_current_xact_id();

  checked_inputs := opencharter_private.lock_signing_standard_freeze_inputs(
    p_company, p_envelope, p_review, reservation.journal_count, reservation.journal_head);
  if p_director_time_zone collate "C" is distinct from reservation.director_time_zone then
    raise check_violation;
  end if;
  director_term := opencharter_private.locked_signing_standard_director_term(
    p_company, p_envelope, p_review, p_director_time_zone);
  checked_at := clock_timestamp();
  checked_ms := floor(extract(epoch from checked_at) * 1000)::bigint;
  if checked_inputs is distinct from reservation.inputs or p_workload_deadline_ms is null
    or director_term is distinct from reservation.director_term
    or (director_term is not null and not ((checked_at at time zone p_director_time_zone)::date <@ director_term))
    or checked_ms < floor(extract(epoch from reservation.issued_at) * 1000)
    or checked_ms >= least(reservation.expires_at_ms, p_workload_deadline_ms)
  then
    raise check_violation;
  end if;
  return true;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing standard freeze contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing standard freeze requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing standard freeze unavailable' using errcode = '42501';
end;
$$;

revoke all on function
  opencharter_private.stamp_signing_standard_freeze_proof(),
  opencharter_private.check_signing_standard_freeze_commit(),
  opencharter_private.lock_signing_standard_freeze_inputs(uuid, uuid, uuid, integer, bytea),
  opencharter_private.locked_signing_standard_director_term(uuid, uuid, uuid, text),
  opencharter_private.signing_standard_director_deadline_ms(daterange, text),
  opencharter_private.freeze_signing_standard(bytea),
  opencharter_private.lock_signing_standard_freeze(uuid, uuid, uuid, uuid, uuid, integer, uuid, uuid, uuid, bigint, text)
from public, anon, authenticated, service_role, authenticator;
