-- One T116 receipt for an individual standard signature. The signature and
-- the T43 record use the same freshly allocated evidence identity.
create table opencharter_private.signing_standard_signature_receipts (
  company_id uuid not null,
  receipt_id uuid not null,
  operation_id uuid not null,
  request_id uuid not null,
  flow_id uuid not null,
  session_id uuid not null,
  disclosure_operation_id uuid not null,
  verification_operation_id uuid not null,
  confirmation_operation_id uuid not null,
  draft_version uuid not null,
  display_reference uuid not null,
  verified_access jsonb not null check (octet_length(verified_access::text) <= 4096
    and jsonb_array_length(verified_access) between 1 and 8),
  envelope_id uuid not null,
  review_revision_id uuid not null,
  assignment_id uuid not null,
  signer_principal_id uuid not null,
  contact_version_id uuid not null,
  director_person_id uuid,
  director_contact_record_id uuid,
  director_contact_revision_id uuid,
  director_evidence_version_id uuid,
  consent_receipt_id uuid not null,
  evidence_id uuid not null,
  review_commitment bytea not null check (octet_length(review_commitment) = 32),
  previous_sequence integer not null check (previous_sequence > 0),
  previous_digest bytea not null check (octet_length(previous_digest) = 32),
  event_sequence integer not null check (event_sequence::bigint = previous_sequence::bigint + 1),
  event_digest bytea not null check (octet_length(event_digest) = 32),
  occurred_at timestamptz not null check (isfinite(occurred_at)),
  review_expires_at timestamptz not null check (isfinite(review_expires_at) and occurred_at < review_expires_at),
  deadline_ms bigint not null check (deadline_ms between 1 and 9007199254740991
    and floor(extract(epoch from occurred_at) * 1000) < deadline_ms),
  service_principal_id uuid not null,
  login_role name not null,
  execution_role name not null,
  backend_pid integer not null check (backend_pid > 0),
  transaction_id xid8 not null unique,
  event_type text collate "C" generated always as ('signed'::text) stored,
  director_contact_state text collate "C" generated always as ('active'::text) stored,
  primary key (company_id, receipt_id),
  unique (company_id, operation_id),
  unique (company_id, request_id),
  unique (company_id, envelope_id, review_revision_id, assignment_id),
  unique (company_id, evidence_id),
  unique (company_id, envelope_id, evidence_id),
  check (num_nonnulls(director_person_id, director_contact_record_id,
    director_contact_revision_id, director_evidence_version_id) in (0, 4)),
  foreign key (company_id, flow_id, operation_id)
    references opencharter_private.signing_draft_transitions (company_id, flow_id, operation_id),
  foreign key (company_id, flow_id, confirmation_operation_id)
    references opencharter_private.signing_draft_transitions (company_id, flow_id, operation_id),
  foreign key (company_id, session_id)
    references opencharter_private.signing_verified_guest_flows (company_id, session_id),
  foreign key (company_id, verification_operation_id)
    references opencharter_private.signing_verified_guest_flows (company_id, operation_id),
  foreign key (company_id, disclosure_operation_id)
    references opencharter_private.signing_guest_notice_audits (company_id, operation_id),
  foreign key (company_id, consent_receipt_id)
    references opencharter_private.signing_electronic_consents (company_id, receipt_id),
  foreign key (company_id, envelope_id, review_revision_id, assignment_id, contact_version_id)
    references opencharter_private.signing_envelope_recipients
      (company_id, envelope_id, review_revision_id, assignment_id, contact_version_id),
  foreign key (company_id, director_person_id, director_contact_record_id, director_contact_revision_id,
      director_evidence_version_id, director_contact_state)
    references opencharter_private.signing_director_contact_revisions
      (company_id, person_id, contact_record_id, id, evidence_version_id, state),
  foreign key (company_id, envelope_id, previous_sequence, previous_digest)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest),
  foreign key (company_id, envelope_id, event_sequence, event_digest)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest),
  foreign key (company_id, envelope_id, event_sequence, review_revision_id, event_type, assignment_id, evidence_id)
    references opencharter_private.signing_events
      (company_id, envelope_id, sequence, review_revision_id, event_type, recipient_assignment_id, evidence_id),
  foreign key (company_id, evidence_id)
    references opencharter_private.signing_address_evidence (company_id, evidence_id)
);

-- T218 receives only the protected T17 record, scoped by the same evidence ID.
create table opencharter_private.signing_standard_entered_fields (
  company_id uuid not null,
  envelope_id uuid not null,
  evidence_id uuid not null,
  key_version bigint not null,
  wrapped_fields jsonb not null,
  primary key (company_id, evidence_id),
  foreign key (company_id, envelope_id, evidence_id)
    references opencharter_private.signing_standard_signature_receipts (company_id, envelope_id, evidence_id),
  foreign key (company_id, envelope_id, key_version)
    references opencharter_private.signing_envelopes (company_id, id, key_version),
  check (case when octet_length(wrapped_fields->>'ciphertext') between 2 and 87382
    then opencharter_private.valid_agent_envelope(wrapped_fields) else false end)
);

alter table opencharter_private.signing_standard_signature_receipts enable row level security;
alter table opencharter_private.signing_standard_signature_receipts force row level security;
revoke all on opencharter_private.signing_standard_signature_receipts
  from public, anon, authenticated, service_role, authenticator;

create policy signing_standard_signature_receipts_read on opencharter_private.signing_standard_signature_receipts for select using (false);
create policy signing_standard_signature_receipts_create on opencharter_private.signing_standard_signature_receipts for insert with check (false);
create policy signing_standard_signature_receipts_change on opencharter_private.signing_standard_signature_receipts for update using (false) with check (false);
create policy signing_standard_signature_receipts_remove on opencharter_private.signing_standard_signature_receipts for delete using (false);

create trigger signing_standard_signature_receipts_keep_history
  before update or delete on opencharter_private.signing_standard_signature_receipts
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_standard_signature_receipts_keep_history_on_truncate
  before truncate on opencharter_private.signing_standard_signature_receipts
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_standard_signature_receipts enable always trigger signing_standard_signature_receipts_keep_history;
alter table opencharter_private.signing_standard_signature_receipts enable always trigger signing_standard_signature_receipts_keep_history_on_truncate;

alter table opencharter_private.signing_standard_entered_fields enable row level security;
alter table opencharter_private.signing_standard_entered_fields force row level security;
revoke all on opencharter_private.signing_standard_entered_fields
  from public, anon, authenticated, service_role, authenticator;

create policy signing_standard_entered_fields_read on opencharter_private.signing_standard_entered_fields for select using (false);
create policy signing_standard_entered_fields_create on opencharter_private.signing_standard_entered_fields for insert with check (false);
create policy signing_standard_entered_fields_change on opencharter_private.signing_standard_entered_fields for update using (false) with check (false);
create policy signing_standard_entered_fields_remove on opencharter_private.signing_standard_entered_fields for delete using (false);

create trigger signing_standard_entered_fields_keep_history
  before update or delete on opencharter_private.signing_standard_entered_fields
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_standard_entered_fields_keep_history_on_truncate
  before truncate on opencharter_private.signing_standard_entered_fields
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_standard_entered_fields enable always trigger signing_standard_entered_fields_keep_history;
alter table opencharter_private.signing_standard_entered_fields enable always trigger signing_standard_entered_fields_keep_history_on_truncate;

-- The worker authenticates each T238 private clearance release and its
-- phase. Those two opaque IDs per slot are distinct from the T241 guest
-- access receipt. Check the ordered guest access set against the journal
-- separately, including the page count for pages with no fields.
create function opencharter_private.check_signing_standard_display(
  p_company uuid, p_live jsonb, p_display jsonb, p_transaction xid8
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  selected record;
  slot jsonb;
  private_release jsonb;
  guest_release uuid;
  access_set jsonb := '[]'::jsonb;
  seen uuid[] := '{}'::uuid[];
  document_index integer := 0;
  count_at_display integer := (p_display #>> '{journal,count}')::integer;
  consent jsonb := p_live->'consent';
  link jsonb := p_live->'review';
begin
  if jsonb_typeof(p_display->'slots') is distinct from 'array'
    or jsonb_array_length(p_display->'slots') is distinct from jsonb_array_length(consent->'assignedDocuments')
    or count_at_display not between (consent->>'eventSequence')::integer and (p_live #>> '{journal,count}')::integer
    or not exists (
      select from opencharter_private.signing_events as e
      where (e.company_id, e.envelope_id, e.sequence, e.event_digest) =
        (p_company, (link->>'envelopeId')::uuid, count_at_display, decode(p_display #>> '{journal,head}', 'hex'))
    )
    or p_display->'journal' is distinct from jsonb_build_object(
      'count', count_at_display, 'head', p_display #>> '{journal,head}')
  then
    raise check_violation;
  end if;
  for selected in
    select d.document_slot, d.document_id, d.document_version_id, d.page_count,
      a.resource_id, a.ciphertext_version_id, g.access
    from opencharter_private.signing_envelope_document_grants as g
    join opencharter_private.signing_envelope_documents as d
      on (d.company_id, d.envelope_id, d.review_revision_id, d.document_id, d.document_version_id) =
        (g.company_id, g.envelope_id, g.review_revision_id, g.document_id, g.document_version_id)
    join opencharter_private.signing_reviewed_pdfs as a
      on (a.company_id, a.envelope_id, a.review_revision_id, a.document_slot, a.artifact_purpose) =
        (d.company_id, d.envelope_id, d.review_revision_id, d.document_slot, 'normalized-pdf')
    where (g.company_id, g.envelope_id, g.review_revision_id, g.assignment_id, g.mode) =
      (p_company, (link->>'envelopeId')::uuid, (link->>'reviewRevisionId')::uuid, (link->>'assignmentId')::uuid, 'standard')
    order by d.document_slot
  loop
    slot := p_display->'slots'->document_index;
    document_index := document_index + 1;
    if slot is distinct from jsonb_build_object(
        'documentSlot', selected.document_slot, 'documentId', selected.document_id,
        'documentVersionId', selected.document_version_id, 'resourceId', selected.resource_id,
        'ciphertextVersionId', selected.ciphertext_version_id,
        'accessReleaseId', slot->'accessReleaseId', 'releaseIds', slot->'releaseIds', 'pageCount', selected.page_count)
      or jsonb_typeof(slot->'releaseIds') is distinct from 'array'
      or jsonb_array_length(slot->'releaseIds') is distinct from 2
    then
      raise check_violation;
    end if;
    for private_release in select jsonb_array_elements(slot->'releaseIds')
    loop
      if jsonb_typeof(private_release) is distinct from 'string'
        or (private_release #>> '{}') collate "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        or (private_release #>> '{}')::uuid = any(seen)
        or exists (select from opencharter_private.signing_document_releases as r
          where (r.company_id, r.release_id) = (p_company, (private_release #>> '{}')::uuid))
      then
        raise check_violation;
      end if;
      seen := array_append(seen, (private_release #>> '{}')::uuid);
    end loop;

    guest_release := (slot->>'accessReleaseId')::uuid;
    if guest_release is null or guest_release = any(seen)
      or slot->'accessReleaseId' is distinct from to_jsonb(guest_release)
      or not exists (
        select from opencharter_private.signing_document_releases as r
        join opencharter_private.signing_document_preparations as p
          on (p.company_id, p.preparation_id, p.operation_id, p.envelope_id) =
            (r.company_id, r.preparation_id, r.operation_id, r.envelope_id)
        join opencharter_private.signing_events as e
          on (e.company_id, e.envelope_id, e.sequence, e.event_digest) =
            (r.company_id, r.envelope_id, r.event_count, r.event_digest)
        where (r.company_id, r.release_id, r.output_kind, r.login_role, p.login_role) =
          (p_company, guest_release, 'rendered-preview', session_user, session_user)
          and (p.envelope_id, p.review_revision_id, p.review_revision_number, p.review_commitment,
            p.assignment_id, p.flow_id, p.session_id, p.disclosure_operation_id, p.verification_operation_id,
            p.service_principal_id, p.purpose, p.mode, p.command, p.ordinal, p.document_slot,
            p.document_id, p.document_version_id, p.access, p.rendition_resource_id, p.rendition_ciphertext_version_id) =
          ((link->>'envelopeId')::uuid, (link->>'reviewRevisionId')::uuid, (link->>'reviewRevisionNumber')::integer,
            decode(link->>'commitment', 'hex'), (link->>'assignmentId')::uuid, (consent->>'flowId')::uuid,
            (consent->>'sessionId')::uuid, (consent->>'disclosureOperationId')::uuid,
            (consent->>'verificationOperationId')::uuid, (consent->>'servicePrincipalId')::uuid,
            'signing', 'standard', 'preview', document_index, selected.document_slot,
            selected.document_id, selected.document_version_id, selected.access, selected.resource_id, selected.ciphertext_version_id)
          and (e.review_revision_id, e.event_type, e.principal_kind, e.principal_id, e.source_commitment, e.evidence_id) =
            (p.review_revision_id, 'viewed', 'recipient', p.assignment_id, p.review_commitment, r.release_id)
          and e.sequence > (p_live #>> '{disclosure,journal,count}')::integer and e.sequence <= count_at_display
          and r.transaction_id <> p_transaction and p.transaction_id <> p_transaction
          and r.transaction_id <> p.transaction_id
      )
    then
      raise check_violation;
    end if;
    seen := array_append(seen, guest_release);
    access_set := access_set || jsonb_build_array(slot - 'pageCount');
  end loop;
  if document_index is distinct from jsonb_array_length(p_display->'slots') then
    raise check_violation;
  end if;
  return access_set;
end;
$$;

-- Run only at physical COMMIT after the T88 executor has returned. Exact
-- relational evidence was checked inside the protected operation under lock.
create function opencharter_private.check_signing_standard_receipt_commit()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  checked_at timestamptz := clock_timestamp();
begin
  if (current_query() collate "C" ~* '^[[:space:]]*commit[[:space:]]*;?[[:space:]]*$') is distinct from true
    or (new.login_role, new.backend_pid, new.transaction_id)
      is distinct from (session_user, pg_backend_pid(), pg_current_xact_id_if_assigned())
    or checked_at < new.occurred_at or checked_at >= new.review_expires_at
    or floor(extract(epoch from checked_at) * 1000) >= new.deadline_ms
  then
    raise check_violation;
  end if;
  return null;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing standard receipt contention' using errcode = '40001';
  when others then
    raise exception 'Signing standard receipt unavailable' using errcode = '42501';
end;
$$;

create constraint trigger signing_standard_receipts_check_commit
  after insert on opencharter_private.signing_standard_signature_receipts
  deferrable initially deferred for each row execute function opencharter_private.check_signing_standard_receipt_commit();
alter table opencharter_private.signing_standard_signature_receipts
  enable always trigger signing_standard_receipts_check_commit;

-- Bind the prepared ciphertext bytes without accepting plaintext or storing
-- a hash of a field value. Both wrapper shapes are checked before use.
create function opencharter_private.signing_standard_wrapper_digest(p_wrapper jsonb)
returns text
language sql immutable strict security invoker
set search_path = pg_catalog, pg_temp
return encode(sha256(convert_to(
  (p_wrapper->>'nonce') || ':' || (p_wrapper->>'ciphertext') || ':' || (p_wrapper->>'tag'), 'UTF8')), 'hex');

-- T231 independently checks the full chain and each earlier consent/receipt pair.
create function opencharter_private.assert_signing_standard_serial_predecessors(
  p_company uuid, p_envelope uuid, p_review uuid, p_serial_slot integer,
  p_consent_sequence integer, p_transaction xid8
)
returns void
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (
    select from opencharter_private.signing_envelope_recipients as a
    where (a.company_id, a.envelope_id, a.review_revision_id, a.role) =
      (p_company, p_envelope, p_review, 'signer')
      and a.serial_slot < p_serial_slot
      and not exists (select from opencharter_private.signing_standard_signature_receipts as prior
        where (prior.company_id, prior.envelope_id, prior.review_revision_id, prior.assignment_id) =
          (p_company, p_envelope, p_review, a.assignment_id)
          and prior.event_sequence < p_consent_sequence
          and prior.transaction_id <> p_transaction)
  ) then
    raise check_violation;
  end if;
end;
$$;

create function opencharter_private.finish_signing_standard_signature(
  p_company uuid, p_origin text, p_proof_generation bigint, p_flow uuid,
  p_key_version bigint, p_principal uuid, p_session uuid,
  p_workload_deadline bigint, p_response_deadline bigint,
  p_consume jsonb, p_display jsonb, p_prepared jsonb, p_verdict jsonb
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  live jsonb;
  consent jsonb;
  confirmation jsonb;
  final_scope jsonb;
  receipt opencharter_private.signing_standard_signature_receipts;
  signer opencharter_private.signing_envelope_recipients;
  terms opencharter_private.signing_review_terms;
  binding opencharter_private.governance_consent_review_links;
  entered_fields jsonb := p_prepared->'enteredFields';
  address_evidence jsonb := p_prepared->'addressEvidence';
  field_key_version bigint;
  checked_ms bigint;
  display_deadline bigint;
  consumed jsonb;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  perform opencharter_private.assert_signing_guest_transaction_open();
  if p_consume is null or octet_length(p_consume::text) > 2048
    or p_display is null or octet_length(p_display::text) > 4096
    or p_prepared is null or octet_length(p_prepared::text) > 90000
    or p_verdict is null or octet_length(p_verdict::text) > 8192
  then
    raise check_violation;
  end if;

  receipt.company_id := p_company;
  receipt.flow_id := p_flow;
  receipt.session_id := p_session;
  receipt.operation_id := (p_consume->>'operationId')::uuid;
  receipt.request_id := (p_consume->>'requestId')::uuid;
  receipt.confirmation_operation_id := (p_consume->>'predecessorOperationId')::uuid;
  receipt.draft_version := (p_consume->>'draftVersion')::uuid;
  receipt.display_reference := (p_display->>'reference')::uuid;
  receipt.evidence_id := (p_prepared->>'evidenceId')::uuid;
  receipt.receipt_id := gen_random_uuid();
  receipt.transaction_id := pg_current_xact_id();
  receipt.login_role := session_user;
  receipt.execution_role := current_user;
  receipt.backend_pid := pg_backend_pid();
  receipt.service_principal_id := p_principal;

  live := opencharter_private.lock_signing_draft_confirmation(
    p_company, p_origin, p_proof_generation, p_flow, p_key_version, p_principal,
    p_session, p_workload_deadline, p_response_deadline, receipt.confirmation_operation_id, receipt.draft_version);
  consent := live->'consent';
  confirmation := live #> '{active,token}';
  receipt.envelope_id := (consent->>'envelopeId')::uuid;
  receipt.review_revision_id := (consent->>'reviewRevisionId')::uuid;
  receipt.assignment_id := (consent->>'assignmentId')::uuid;
  receipt.signer_principal_id := (consent->>'signerPrincipalId')::uuid;
  receipt.contact_version_id := (consent->>'contactVersionId')::uuid;
  receipt.consent_receipt_id := (consent->>'receiptId')::uuid;
  receipt.disclosure_operation_id := (consent->>'disclosureOperationId')::uuid;
  receipt.verification_operation_id := (consent->>'verificationOperationId')::uuid;
  receipt.review_commitment := decode(consent->>'reviewCommitment', 'hex');
  receipt.review_expires_at := (consent->>'reviewExpiresAt')::timestamptz;
  receipt.previous_sequence := (live #>> '{journal,count}')::integer;
  receipt.previous_digest := decode(live #>> '{journal,head}', 'hex');
  display_deadline := (p_display->>'expiresAt')::bigint;
  receipt.deadline_ms := least((live->>'deadline')::bigint, (confirmation->>'expiresAt')::bigint, display_deadline);

  select a.* into strict signer from opencharter_private.signing_envelope_recipients as a
    where (a.company_id, a.envelope_id, a.review_revision_id, a.assignment_id,
      a.principal_id, a.contact_version_id, a.role, a.mode, a.purpose) =
    (p_company, receipt.envelope_id, receipt.review_revision_id, receipt.assignment_id,
      receipt.signer_principal_id, receipt.contact_version_id, 'signer', 'standard', 'signing');

  perform opencharter_private.assert_signing_standard_serial_predecessors(
    p_company, receipt.envelope_id, receipt.review_revision_id, signer.serial_slot,
    (consent->>'eventSequence')::integer, receipt.transaction_id);

  -- T206 already revalidates the live T56 link, its authority and sources
  -- under T51 locks. Pin its signer-specific historical contact on the receipt.
  select t.* into strict terms from opencharter_private.signing_review_terms as t
  where (t.company_id, t.envelope_id, t.review_revision_id) =
    (p_company, receipt.envelope_id, receipt.review_revision_id);
  select l.* into binding from opencharter_private.governance_consent_review_links as l
  where (l.company_id, l.envelope_id, l.review_revision_id) =
    (p_company, receipt.envelope_id, receipt.review_revision_id);
  if terms.consent_approval_revision_id is distinct from binding.approval_revision_id then
    raise check_violation;
  end if;
  if terms.consent_approval_revision_id is not null then
    if (signer.assignment_id, signer.contact_version_id) =
        (binding.first_assignment_id, binding.first_delivery_contact_version_id) then
      receipt.director_person_id := binding.first_person_id;
      receipt.director_contact_record_id := binding.first_contact_record_id;
      receipt.director_contact_revision_id := binding.first_contact_revision_id;
      receipt.director_evidence_version_id := binding.first_evidence_version_id;
    elsif (signer.assignment_id, signer.contact_version_id) =
        (binding.second_assignment_id, binding.second_delivery_contact_version_id) then
      receipt.director_person_id := binding.second_person_id;
      receipt.director_contact_record_id := binding.second_contact_record_id;
      receipt.director_contact_revision_id := binding.second_contact_revision_id;
      receipt.director_evidence_version_id := binding.second_evidence_version_id;
    else
      raise check_violation;
    end if;
  end if;

  select e.key_version into strict field_key_version from opencharter_private.signing_envelopes as e
  where (e.company_id, e.id, e.current_review_revision_id, e.mode, e.purpose) =
    (p_company, receipt.envelope_id, receipt.review_revision_id, 'standard', 'signing');

  checked_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  if p_consume->>'action' is distinct from 'consume'
    or receipt.display_reference is null
    or display_deadline is null or checked_ms >= receipt.deadline_ms
    or display_deadline > (confirmation #>> '{checkedDraft,expiresAt}')::bigint
    or p_display is distinct from jsonb_build_object(
      'reference', receipt.display_reference, 'operationId', receipt.operation_id, 'requestId', receipt.request_id,
      'confirmationOperationId', receipt.confirmation_operation_id, 'draftVersion', receipt.draft_version,
      'sessionId', p_session, 'assignmentId', receipt.assignment_id, 'reviewRevisionId', receipt.review_revision_id,
      'reviewCommitment', consent->>'reviewCommitment', 'expiresAt', display_deadline,
      'journal', p_display->'journal', 'slots', p_display->'slots')
    or receipt.evidence_id is null or receipt.evidence_id::text collate "C" !~
      '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or receipt.evidence_id = any(array[receipt.operation_id, receipt.request_id, receipt.confirmation_operation_id,
      receipt.draft_version, receipt.consent_receipt_id, (consent->>'evidenceId')::uuid])
    or exists (select from opencharter_private.signing_events as e where
      (e.company_id, e.envelope_id, e.evidence_id) = (p_company, receipt.envelope_id, receipt.evidence_id))
    or p_prepared is distinct from jsonb_build_object(
      'success', true, 'operationId', receipt.operation_id, 'consentReceiptId', receipt.consent_receipt_id,
      'evidenceId', receipt.evidence_id, 'fieldKeyVersion', field_key_version,
      'enteredFields', entered_fields, 'addressEvidence', address_evidence)
    or (octet_length(entered_fields->>'ciphertext') between 2 and 87382) is distinct from true
    or (octet_length(address_evidence->>'ciphertext') between 2 and 512) is distinct from true
    or opencharter_private.valid_agent_envelope(entered_fields) is distinct from true
    or opencharter_private.valid_agent_envelope(address_evidence) is distinct from true
  then
    raise check_violation;
  end if;

  -- This closed worker verdict is the T248 proof and explicit T245 action
  -- scoped to its authenticated request, pending T231 consent, presentation
  -- and prepared pair. The T255 consume independently checks physical identity,
  -- current scope, exact committed predecessor, issuance, deadlines and role.
  if p_verdict is distinct from jsonb_build_object(
    'confirmation', jsonb_build_object('command', 'confirm-draft', 'intent', 'confirm-signature',
      'operationId', receipt.operation_id, 'requestId', receipt.request_id,
      'predecessorOperationId', receipt.confirmation_operation_id, 'draftVersion', receipt.draft_version,
      'sessionId', p_session, 'displayReference', receipt.display_reference),
    'stage', 'individual-signing', 'eligibleAssignmentId', receipt.assignment_id,
    'pendingConsent', jsonb_build_object('assignmentId', receipt.assignment_id, 'receiptId', receipt.consent_receipt_id,
      'sequence', (consent->>'eventSequence')::integer, 'evidenceId', consent->>'evidenceId',
      'occurredAt', consent->>'occurredAt'),
    'journal', live->'journal',
    'consume', p_consume,
    'display', p_display,
    'protected', jsonb_build_object('evidenceId', receipt.evidence_id, 'fieldKeyVersion', field_key_version,
      'enteredFields', opencharter_private.signing_standard_wrapper_digest(entered_fields),
      'addressEvidence', opencharter_private.signing_standard_wrapper_digest(address_evidence)))
  then
    raise check_violation;
  end if;

  receipt.verified_access := opencharter_private.check_signing_standard_display(
    p_company, live, p_display, receipt.transaction_id);

  consumed := opencharter_private.apply_signing_draft_issuance(
    p_company, p_origin, p_proof_generation, p_flow, p_key_version, p_principal,
    p_session, p_workload_deadline, p_response_deadline, p_consume);
  if consumed is distinct from jsonb_build_object('operationId', receipt.operation_id, 'active', null::jsonb) then
    raise check_violation;
  end if;

  select e.event_count, e.head_digest into strict receipt.event_sequence, receipt.event_digest
  from opencharter_private.append_signing_event(
    p_company, receipt.envelope_id, receipt.review_revision_id, 'signed',
    'recipient', receipt.assignment_id, receipt.review_commitment, receipt.evidence_id) as e;
  select e.occurred_at into strict receipt.occurred_at from opencharter_private.signing_events as e
  where (e.company_id, e.envelope_id, e.sequence, e.event_digest, e.previous_digest, e.source_commitment) =
    (p_company, receipt.envelope_id, receipt.event_sequence, receipt.event_digest,
      receipt.previous_digest, receipt.review_commitment);
  if receipt.occurred_at < (consent->>'occurredAt')::timestamptz
    or floor(extract(epoch from receipt.occurred_at) * 1000) < (p_consume->>'verifiedAt')::bigint
  then
    raise check_violation;
  end if;

  insert into opencharter_private.signing_address_evidence
    (company_id, envelope_id, review_revision_id, mode, assignment_id, event_sequence, evidence_id, wrapped_address)
  values (p_company, receipt.envelope_id, receipt.review_revision_id, 'standard',
    receipt.assignment_id, receipt.event_sequence, receipt.evidence_id, address_evidence);

  set constraints opencharter_private.signing_standard_receipts_check_commit deferred;
  insert into opencharter_private.signing_standard_signature_receipts (
    company_id, receipt_id, operation_id, request_id, flow_id, session_id, disclosure_operation_id,
    verification_operation_id, confirmation_operation_id, draft_version, display_reference, verified_access,
    envelope_id, review_revision_id, assignment_id, signer_principal_id, contact_version_id,
    director_person_id, director_contact_record_id, director_contact_revision_id, director_evidence_version_id,
    consent_receipt_id, evidence_id, review_commitment, previous_sequence, previous_digest, event_sequence,
    event_digest, occurred_at, review_expires_at, deadline_ms, service_principal_id, login_role, execution_role,
    backend_pid, transaction_id
  ) values (
    p_company, receipt.receipt_id, receipt.operation_id, receipt.request_id, p_flow, p_session,
    receipt.disclosure_operation_id, receipt.verification_operation_id, receipt.confirmation_operation_id,
    receipt.draft_version, receipt.display_reference, receipt.verified_access,
    receipt.envelope_id, receipt.review_revision_id, receipt.assignment_id, receipt.signer_principal_id,
    receipt.contact_version_id, receipt.director_person_id, receipt.director_contact_record_id,
    receipt.director_contact_revision_id, receipt.director_evidence_version_id,
    receipt.consent_receipt_id, receipt.evidence_id, receipt.review_commitment, receipt.previous_sequence,
    receipt.previous_digest, receipt.event_sequence, receipt.event_digest, receipt.occurred_at,
    receipt.review_expires_at, receipt.deadline_ms, p_principal, session_user, current_user,
    pg_backend_pid(), receipt.transaction_id
  );
  insert into opencharter_private.signing_standard_entered_fields
    (company_id, envelope_id, evidence_id, key_version, wrapped_fields)
  values (p_company, receipt.envelope_id, receipt.evidence_id, field_key_version, entered_fields);

  -- T233's non-effectful preview selector still works after signing.
  -- Recheck while the executor and all original authority locks are active.
  final_scope := opencharter_private.lock_disclosed_signing_guest_command(
    p_company, p_origin, p_proof_generation, p_flow, p_key_version, p_principal, 'sign',
    p_session, p_workload_deadline, p_response_deadline, '{"command":"preview","ordinal":1}'::jsonb);
  checked_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  if checked_ms >= receipt.deadline_ms
    or ((final_scope->'locked') - 'checkedAt') is distinct from ((live->'locked') - 'checkedAt')
    or final_scope->'review' is distinct from live->'review'
    or (final_scope #>> '{journal,count}', final_scope #>> '{journal,head}') is distinct from
      (receipt.event_sequence::text, encode(receipt.event_digest, 'hex'))
    or not pg_try_advisory_xact_lock_shared(205776, pg_backend_pid())
  then
    raise check_violation;
  end if;

  return jsonb_build_object('status', 'signed', 'operationId', receipt.operation_id,
    'receiptId', receipt.receipt_id, 'evidenceId', receipt.evidence_id,
    'journal', final_scope->'journal');
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing standard receipt contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing standard receipt requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing standard receipt unavailable' using errcode = '42501';
end;
$$;

-- Recovery is a new read under current T206 authority. Do not try to finish
-- the same request again, reissue its proof, or return the protected pair.
create function opencharter_private.recover_signing_standard_signature(
  p_company uuid, p_origin text, p_proof_generation bigint, p_flow uuid,
  p_key_version bigint, p_principal uuid, p_session uuid,
  p_workload_deadline bigint, p_response_deadline bigint, p_operation uuid
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  live jsonb;
  receipt opencharter_private.signing_standard_signature_receipts;
begin
  perform opencharter_private.assert_signing_guest_transaction_open();
  live := opencharter_private.lock_disclosed_signing_guest_command(
    p_company, p_origin, p_proof_generation, p_flow, p_key_version, p_principal, 'sign',
    p_session, p_workload_deadline, p_response_deadline, '{"command":"preview","ordinal":1}'::jsonb);
  select r.* into strict receipt
  from opencharter_private.signing_standard_signature_receipts as r
  join opencharter_private.signing_standard_entered_fields as f using (company_id, envelope_id, evidence_id)
  where (r.company_id, r.operation_id, r.envelope_id, r.review_revision_id, r.review_commitment,
    r.assignment_id, r.flow_id, r.session_id, r.disclosure_operation_id, r.verification_operation_id,
    r.service_principal_id, r.login_role) =
  (p_company, p_operation, (live #>> '{review,envelopeId}')::uuid, (live #>> '{review,reviewRevisionId}')::uuid,
    decode(live #>> '{review,commitment}', 'hex'), (live #>> '{review,assignmentId}')::uuid,
    p_flow, p_session, (live #>> '{receipt,operationId}')::uuid, (live #>> '{locked,state,slot,operationId}')::uuid,
    p_principal, session_user)
    and r.event_sequence <= (live #>> '{journal,count}')::integer
    and r.transaction_id is distinct from pg_current_xact_id_if_assigned();
  return jsonb_build_object('status', 'signed', 'operationId', receipt.operation_id,
    'receiptId', receipt.receipt_id, 'evidenceId', receipt.evidence_id,
    'journal', jsonb_build_object('companyId', p_company, 'envelopeId', receipt.envelope_id,
      'count', receipt.event_sequence, 'head', encode(receipt.event_digest, 'hex')));
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing standard receipt contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing standard receipt requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing standard receipt unavailable' using errcode = '42501';
end;
$$;

revoke all on function
  opencharter_private.assert_signing_standard_serial_predecessors(uuid, uuid, uuid, integer, integer, xid8),
  opencharter_private.check_signing_standard_display(uuid, jsonb, jsonb, xid8),
  opencharter_private.check_signing_standard_receipt_commit(),
  opencharter_private.signing_standard_wrapper_digest(jsonb),
  opencharter_private.finish_signing_standard_signature(uuid, text, bigint, uuid, bigint, uuid, uuid, bigint, bigint,
    jsonb, jsonb, jsonb, jsonb),
  opencharter_private.recover_signing_standard_signature(uuid, text, bigint, uuid, bigint, uuid, uuid, bigint, bigint, uuid)
from public, anon, authenticated, service_role, authenticator;
