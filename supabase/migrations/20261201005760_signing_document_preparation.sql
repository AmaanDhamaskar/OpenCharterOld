-- Audit one private preparation for an exact disclosed document command.
create table opencharter_private.signing_document_preparations (
  company_id uuid not null,
  preparation_id uuid not null,
  operation_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  review_revision_number integer not null check (review_revision_number > 0),
  review_commitment bytea not null check (octet_length(review_commitment) = 32),
  purpose text collate "C" not null,
  mode text collate "C" not null,
  check ((purpose, mode) in (('signing', 'standard'), ('signing', 'sealed'), ('secure-send', 'standard'))),
  assignment_id uuid not null,
  flow_id uuid not null,
  session_id uuid not null,
  verification_operation_id uuid not null,
  disclosure_operation_id uuid not null,
  command text collate "C" not null check (command in ('preview', 'download')),
  ordinal integer not null check (ordinal between 1 and 8),
  document_id uuid not null,
  document_version_id uuid not null,
  document_slot smallint not null check (document_slot between 1 and 8),
  access text collate "C" not null check (access in ('preview-only', 'preview-and-download')),
  check (command = 'preview' or access = 'preview-and-download'),
  rendition_purpose text collate "C" not null check (rendition_purpose = 'normalized-pdf'),
  rendition_resource_id uuid not null,
  rendition_ciphertext_version_id uuid not null,
  artifacts jsonb not null check (octet_length(artifacts::text) <= 12288
    and jsonb_array_length(artifacts) between 2 and 16),
  journal_count integer not null check (journal_count > 0),
  journal_head bytea not null check (octet_length(journal_head) = 32),
  prepared_at timestamptz not null check (isfinite(prepared_at)),
  review_expires_at timestamptz not null check (isfinite(review_expires_at) and prepared_at < review_expires_at),
  deadline_ms bigint not null check (deadline_ms between 1 and 9007199254740991
    and floor(extract(epoch from prepared_at) * 1000) < deadline_ms),
  service_principal_id uuid not null,
  login_role name not null,
  execution_role name not null,
  backend_pid integer not null check (backend_pid > 0),
  transaction_id xid8 not null,
  primary key (company_id, preparation_id),
  unique (company_id, operation_id),
  unique (transaction_id),
  foreign key (company_id, envelope_id, review_revision_id, assignment_id, document_id)
    references opencharter_private.signing_envelope_document_grants
      (company_id, envelope_id, review_revision_id, assignment_id, document_id),
  foreign key (company_id, envelope_id, review_revision_id, review_revision_number, document_id,
    document_version_id, document_slot, purpose, mode)
    references opencharter_private.signing_envelope_documents
      (company_id, envelope_id, review_revision_id, review_revision_number, document_id,
        document_version_id, document_slot, purpose, mode),
  foreign key (company_id, envelope_id, review_revision_id, document_slot, rendition_purpose)
    references opencharter_private.signing_reviewed_pdfs
      (company_id, envelope_id, review_revision_id, document_slot, artifact_purpose),
  foreign key (company_id, rendition_resource_id)
    references opencharter_private.signing_reviewed_pdfs (company_id, resource_id),
  foreign key (company_id, rendition_ciphertext_version_id)
    references opencharter_private.signing_reviewed_pdfs (company_id, ciphertext_version_id),
  foreign key (company_id, flow_id)
    references opencharter_private.signing_verified_guest_flows (company_id, flow_id),
  foreign key (company_id, session_id)
    references opencharter_private.signing_verified_guest_flows (company_id, session_id),
  foreign key (company_id, verification_operation_id)
    references opencharter_private.signing_verified_guest_flows (company_id, operation_id),
  foreign key (company_id, disclosure_operation_id)
    references opencharter_private.signing_guest_notice_audits (company_id, operation_id),
  foreign key (company_id, envelope_id, journal_count, journal_head)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest)
);

-- The T233 company lock serializes active reservations. History remains
-- immutable when the same selection is freshly authorized after expiry.
create index signing_document_preparations_active_lookup
  on opencharter_private.signing_document_preparations (company_id, disclosure_operation_id, command, ordinal, deadline_ms);

alter table opencharter_private.signing_document_preparations enable row level security;
alter table opencharter_private.signing_document_preparations force row level security;
revoke all on opencharter_private.signing_document_preparations
  from public, anon, authenticated, service_role, authenticator;

create policy signing_document_preparations_read on opencharter_private.signing_document_preparations for select using (false);
create policy signing_document_preparations_create on opencharter_private.signing_document_preparations for insert with check (false);
create policy signing_document_preparations_change on opencharter_private.signing_document_preparations for update using (false) with check (false);
create policy signing_document_preparations_remove on opencharter_private.signing_document_preparations for delete using (false);

create trigger signing_document_preparations_keep_history
  before update or delete on opencharter_private.signing_document_preparations
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_document_preparations_keep_history_on_truncate
  before truncate on opencharter_private.signing_document_preparations
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_document_preparations enable always trigger signing_document_preparations_keep_history;
alter table opencharter_private.signing_document_preparations enable always trigger signing_document_preparations_keep_history_on_truncate;

-- Match the worker's T229 and T231 inputs to the T233 lock and its live review.
create function opencharter_private.lock_signing_document_preparation(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text, p_session_id uuid,
  p_workload_expires_at_ms bigint, p_request_expires_at_ms bigint, p_operation_id uuid, p_selection jsonb
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  projection jsonb;
  recipient opencharter_private.signing_envelope_recipients;
  consent_revision uuid;
  disclosure uuid;
  checked_at_ms bigint;
  verification uuid;
  review_digest bytea;
  stage_result text;
begin
  if p_operation_id is null or p_operation_id::text collate "C" !~
      '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or ((p_selection->>'command') collate "C" in ('preview', 'download')) is distinct from true
  then
    raise check_violation;
  end if;

  projection := opencharter_private.lock_disclosed_signing_guest_command(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_active_credential_key_version,
    p_service_principal_id, p_purpose, p_session_id, p_workload_expires_at_ms, p_request_expires_at_ms, p_selection);
  disclosure := (projection #>> '{receipt,operationId}')::uuid;
  checked_at_ms := floor(extract(epoch from (projection #>> '{access,checkedAt}')::timestamptz) * 1000)::bigint;
  verification := (projection #>> '{locked,state,slot,operationId}')::uuid;
  review_digest := decode(projection #>> '{review,commitment}', 'hex');

  select a.* into strict recipient
  from opencharter_private.signing_envelope_recipients as a
  where (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number, a.assignment_id) =
    (p_company_id, (projection #>> '{review,envelopeId}')::uuid, (projection #>> '{review,reviewRevisionId}')::uuid,
      (projection #>> '{review,reviewRevisionNumber}')::integer, (projection #>> '{review,assignmentId}')::uuid)
    and (p_purpose, a.purpose, a.role) in (('sign', 'signing', 'signer'), ('view', 'secure-send', 'viewer'));
  stage_result := case recipient.role when 'signer' then 'individual-signing' else 'viewer-only' end;

  if p_operation_id in (verification, disclosure)
    or exists (
      select 1 from opencharter_private.signing_document_preparations as a
      where a.company_id = p_company_id and (a.operation_id = p_operation_id
        or (a.disclosure_operation_id, a.command, a.ordinal) =
          (disclosure, p_selection->>'command', (p_selection->>'ordinal')::integer)
          and a.deadline_ms > checked_at_ms)
    )
    or exists (
      select 1 from opencharter_private.signing_events as e
      where (e.company_id, e.envelope_id, e.review_revision_id, e.event_type) =
        (p_company_id, recipient.envelope_id, recipient.review_revision_id, 'signed')
        and (recipient.role = 'viewer' or (e.principal_kind, e.principal_id) = ('recipient', recipient.assignment_id))
    )
    or (recipient.routing = 'serial' and exists (
      select 1 from opencharter_private.signing_envelope_recipients as prior
      where (prior.company_id, prior.envelope_id, prior.review_revision_id) =
        (p_company_id, recipient.envelope_id, recipient.review_revision_id)
        and prior.serial_slot < recipient.serial_slot
        and not exists (
          select 1 from opencharter_private.signing_events as e
          where (e.company_id, e.envelope_id, e.review_revision_id, e.event_type,
            e.principal_kind, e.principal_id, e.source_commitment) =
            (p_company_id, recipient.envelope_id, recipient.review_revision_id, 'signed',
              'recipient', prior.assignment_id, review_digest)
        )
    ))
  then
    raise check_violation;
  end if;

  select t.consent_approval_revision_id into strict consent_revision
  from opencharter_private.signing_review_terms as t
  where (t.company_id, t.envelope_id, t.review_revision_id, t.review_revision_number, t.purpose, t.mode) =
    (p_company_id, recipient.envelope_id, recipient.review_revision_id, recipient.review_revision_number,
      recipient.purpose, recipient.mode);

  return projection || jsonb_build_object(
    'recipient', jsonb_build_object('assignmentId', recipient.assignment_id, 'principalId', recipient.principal_id,
      'contactVersionId', recipient.contact_version_id, 'role', recipient.role, 'verificationOperationId', verification),
    'stageResult', stage_result,
    'link', case when consent_revision is null then '{"kind":"none"}'::jsonb
      else jsonb_build_object('kind', 'governance-consent', 'approvalRevisionId', consent_revision) end
  );
end;
$$;

-- T233 already holds the exact company, memberships and review. Use the
-- independently resolved T77 terms, T56 link and grant rows for the T71 check.
create function opencharter_private.measure_signing_document_preparation(
  p_company_id uuid, p_envelope_id uuid, p_review_revision_id uuid
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  terms opencharter_private.signing_review_terms;
  consent_link opencharter_private.governance_consent_review_links;
  consent_author opencharter_private.governance_consent_approval_revisions;
  memberships public.memberships[];
  document_count integer;
  envelope_key bigint;
  artifacts jsonb;
begin
  select t.* into strict terms
  from opencharter_private.signing_review_terms as t
  where (t.company_id, t.envelope_id, t.review_revision_id) = (p_company_id, p_envelope_id, p_review_revision_id);

  select e.key_version into strict envelope_key
  from opencharter_private.signing_envelopes as e
  where (e.company_id, e.id, e.current_review_revision_id, e.current_review_revision_number) =
    (p_company_id, p_envelope_id, p_review_revision_id, terms.review_revision_number);

  select l.* into consent_link
  from opencharter_private.governance_consent_review_links as l
  where (l.company_id, l.envelope_id, l.review_revision_id) = (p_company_id, p_envelope_id, p_review_revision_id);
  if consent_link.approval_revision_id is distinct from terms.consent_approval_revision_id then
    raise check_violation;
  end if;
  if terms.consent_approval_revision_id is not null then
    select a.* into strict consent_author
    from opencharter_private.governance_consent_approval_revisions as a
    where (a.company_id, a.approval_id, a.subject_id, a.id, a.revision_number) =
      (p_company_id, consent_link.approval_id, consent_link.subject_id, consent_link.approval_revision_id,
        consent_link.approval_revision_number);
  end if;

  select array_agg(m order by m.id) into memberships
  from public.memberships as m
  where m.company_id = p_company_id and m.id in (terms.reviewer_membership_id, terms.assembler_membership_id,
    consent_link.reviewer_membership_id, consent_author.actor_membership_id);

  select count(*) into document_count
  from opencharter_private.signing_envelope_documents as d
  where (d.company_id, d.envelope_id, d.review_revision_id) = (p_company_id, p_envelope_id, p_review_revision_id);

  -- Validate sizes before the T71 frame digest pass. The manifest uses only
  -- lengths, verified digests, row coordinates and stored page declarations.
  if document_count not between 1 and 8 or exists (
    select 1
    from opencharter_private.signing_reviewed_pdfs as a
    where (a.company_id, a.envelope_id, a.review_revision_id) = (p_company_id, p_envelope_id, p_review_revision_id)
      and (a.key_version is distinct from envelope_key
        or octet_length(a.frame) - 33 not between 1 and 1024 * 1024 * case
          when a.artifact_purpose <> 'normalized-pdf' then 8
          when a.mode = 'sealed' then 16
          else 24 end)
  ) then
    raise check_violation;
  end if;

  if not opencharter_private.check_signing_reviewed_pdf_set(
    p_company_id, p_envelope_id, p_review_revision_id, terms.review_revision_number, terms.purpose, terms.mode,
    document_count, terms.consent_approval_revision_id, memberships
  ) then
    raise check_violation;
  end if;

  select jsonb_agg(jsonb_build_object(
    'documentSlot', a.document_slot, 'documentId', a.document_id, 'documentVersionId', a.document_version_id,
    'pageCount', d.page_count, 'artifactPurpose', a.artifact_purpose, 'resourceId', a.resource_id,
    'ciphertextVersionId', a.ciphertext_version_id, 'frameBytes', octet_length(a.frame),
    'frameSha256', encode(a.frame_sha256, 'hex'), 'keyVersion', a.key_version, 'sealedUploadId', a.sealed_upload_id
  ) order by a.document_slot, (a.artifact_purpose = 'normalized-pdf')) into artifacts
  from opencharter_private.signing_reviewed_pdfs as a
  join opencharter_private.signing_envelope_documents as d
    on (d.company_id, d.envelope_id, d.review_revision_id, d.review_revision_number, d.document_slot,
      d.document_id, d.document_version_id, d.purpose, d.mode) =
      (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number, a.document_slot,
        a.document_id, a.document_version_id, a.purpose, a.mode)
  where (a.company_id, a.envelope_id, a.review_revision_id) = (p_company_id, p_envelope_id, p_review_revision_id);
  if jsonb_array_length(artifacts) is distinct from 2 * document_count then
    raise check_violation;
  end if;
  return artifacts;
end;
$$;

create function opencharter_private.prepare_signing_document(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text, p_session_id uuid,
  p_workload_expires_at_ms bigint, p_request_expires_at_ms bigint, p_operation_id uuid, p_selection jsonb
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  projection jsonb;
  proof_check jsonb;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;

  projection := opencharter_private.lock_signing_document_preparation(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_active_credential_key_version,
    p_service_principal_id, p_purpose, p_session_id, p_workload_expires_at_ms, p_request_expires_at_ms, p_operation_id, p_selection);
  proof_check := jsonb_build_object(
    'stage', 'verify-document', 'operationId', p_operation_id, 'companyId', p_company_id,
    'flowId', p_flow_id, 'sessionId', p_session_id, 'principal', p_service_principal_id, 'purpose', p_purpose,
    'backendPid', pg_backend_pid(), 'xid', pg_current_xact_id()::text, 'loginRole', session_user,
    'executionRole', current_user, 'workloadExpiresAt', p_workload_expires_at_ms, 'requestExpiresAt', p_request_expires_at_ms,
    'checkedAt', projection #>> '{access,checkedAt}',
    'projection', encode(sha256(convert_to((projection #- '{locked,checkedAt}' #- '{access,checkedAt}')::text, 'UTF8')), 'hex')
  );

  update opencharter_private.signing_code_entry_current as c set pending = proof_check
  where (c.company_id, c.flow_id) = (p_company_id, p_flow_id) and c.retired_at is not null and c.pending is null;
  if not found then
    raise check_violation;
  end if;
  return projection || jsonb_build_object('proofCheck', proof_check);
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing document preparation contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing document preparation requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing document preparation unavailable' using errcode = '42501';
end;
$$;

create function opencharter_private.check_signing_document_preparation_insert()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if current_setting('transaction_isolation') <> 'read committed'
    or (new.backend_pid, new.login_role, new.execution_role) is distinct from (pg_backend_pid(), session_user, current_user)
    or new.transaction_id is distinct from pg_current_xact_id_if_assigned()
  then
    raise check_violation;
  end if;
  update opencharter_private.signing_code_entry_current as c set pending = null
  where (c.company_id, c.flow_id) = (new.company_id, new.flow_id) and c.retired_at is not null
    and c.pending = jsonb_build_object('command', 'record-document-preparation',
      'receipt', encode(sha256(convert_to(to_jsonb(new)::text, 'UTF8')), 'hex'));
  if not found then
    raise check_violation;
  end if;
  return null;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing document preparation contention' using errcode = '40001';
  when others then
    raise exception 'Signing document preparation unavailable' using errcode = '42501';
end;
$$;

create trigger signing_document_preparations_check_insert after insert on opencharter_private.signing_document_preparations
  for each row execute function opencharter_private.check_signing_document_preparation_insert();
alter table opencharter_private.signing_document_preparations enable always trigger signing_document_preparations_check_insert;

create function opencharter_private.check_signing_document_preparation_commit()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  checked_at timestamptz := clock_timestamp();
begin
  if (new.backend_pid, new.login_role, new.execution_role) is distinct from (pg_backend_pid(), session_user, current_user)
    or new.transaction_id is distinct from pg_current_xact_id_if_assigned()
    or checked_at < new.prepared_at or checked_at >= new.review_expires_at
    or floor(extract(epoch from checked_at) * 1000) >= new.deadline_ms
    or not exists (
      select 1 from opencharter_private.signing_envelopes as e
      where (e.company_id, e.id, e.current_review_revision_id, e.current_review_revision_number,
        e.journal_head_sequence, e.journal_head_digest) =
        (new.company_id, new.envelope_id, new.review_revision_id, new.review_revision_number, new.journal_count, new.journal_head)
        and e.state = 'reviewed'
    )
    or not exists (
      select 1 from opencharter_private.signing_guest_sessions as s
      where (s.company_id, s.id) = (new.company_id, new.session_id)
        and s.revoked_at is null and s.expires_at > checked_at
    )
  then
    raise check_violation;
  end if;
  return null;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing document preparation contention' using errcode = '40001';
  when others then
    raise exception 'Signing document preparation unavailable' using errcode = '42501';
end;
$$;

create constraint trigger signing_document_preparations_check_commit after insert on opencharter_private.signing_document_preparations
  deferrable initially deferred for each row execute function opencharter_private.check_signing_document_preparation_commit();
alter table opencharter_private.signing_document_preparations enable always trigger signing_document_preparations_check_commit;

create function opencharter_private.finish_signing_document_preparation(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text, p_session_id uuid,
  p_workload_expires_at_ms bigint, p_request_expires_at_ms bigint, p_operation_id uuid, p_selection jsonb, p_verdict jsonb
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  xid xid8 := pg_current_xact_id_if_assigned();
  proof_check jsonb;
  projection jsonb;
  receipt opencharter_private.signing_document_preparations;
  rendition jsonb;
  checked_at timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  if xid is null or p_verdict is null or octet_length(p_verdict::text) > 8192 then
    raise check_violation;
  end if;

  select c.pending into strict proof_check
  from opencharter_private.signing_code_entry_current as c
  where (c.company_id, c.flow_id) = (p_company_id, p_flow_id)
    and c.retired_at is not null and c.pending is not null;
  if (proof_check->>'stage', proof_check->>'operationId', proof_check->>'companyId',
      proof_check->>'flowId', proof_check->>'sessionId', proof_check->>'principal', proof_check->>'purpose',
      proof_check->>'backendPid', proof_check->>'xid', proof_check->>'loginRole', proof_check->>'executionRole',
      proof_check->>'workloadExpiresAt', proof_check->>'requestExpiresAt')
    is distinct from ('verify-document', p_operation_id::text, p_company_id::text,
      p_flow_id::text, p_session_id::text, p_service_principal_id::text, p_purpose,
      pg_backend_pid()::text, xid::text, session_user::text, current_user::text,
      p_workload_expires_at_ms::text, p_request_expires_at_ms::text)
  then
    raise check_violation;
  end if;

  update opencharter_private.signing_code_entry_current as c set pending = null
  where (c.company_id, c.flow_id, c.pending) = (p_company_id, p_flow_id, proof_check);
  if not found then
    raise check_violation;
  end if;
  projection := opencharter_private.lock_signing_document_preparation(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_active_credential_key_version,
    p_service_principal_id, p_purpose, p_session_id, p_workload_expires_at_ms, p_request_expires_at_ms, p_operation_id, p_selection);

  if proof_check->>'projection' is distinct from
      encode(sha256(convert_to((projection #- '{locked,checkedAt}' #- '{access,checkedAt}')::text, 'UTF8')), 'hex')
    or (projection #>> '{access,checkedAt}')::timestamptz < (proof_check->>'checkedAt')::timestamptz
    or p_verdict is distinct from proof_check || jsonb_build_object(
      'verified', true, 'review', projection->'review', 'journal', projection->'journal', 'link', projection->'link',
      'recipient', projection->'recipient', 'disclosureOperationId', projection #>> '{receipt,operationId}',
      'stageResult', projection->'stageResult', 'eligible', true, 'selection', projection->'selection')
  then
    raise check_violation;
  end if;

  receipt.company_id := p_company_id;
  receipt.preparation_id := gen_random_uuid();
  receipt.operation_id := p_operation_id;
  receipt.envelope_id := (projection #>> '{review,envelopeId}')::uuid;
  receipt.review_revision_id := (projection #>> '{review,reviewRevisionId}')::uuid;
  receipt.review_revision_number := (projection #>> '{review,reviewRevisionNumber}')::integer;
  receipt.review_commitment := decode(projection #>> '{review,commitment}', 'hex');
  receipt.purpose := case p_purpose when 'sign' then 'signing' else 'secure-send' end;
  receipt.mode := projection #>> '{review,mode}';
  receipt.assignment_id := (projection #>> '{recipient,assignmentId}')::uuid;
  receipt.flow_id := p_flow_id;
  receipt.session_id := p_session_id;
  receipt.verification_operation_id := (projection #>> '{recipient,verificationOperationId}')::uuid;
  receipt.disclosure_operation_id := (projection #>> '{receipt,operationId}')::uuid;
  receipt.command := projection #>> '{selection,command}';
  receipt.ordinal := (projection #>> '{selection,ordinal}')::integer;
  receipt.document_id := (projection #>> '{selection,document,documentId}')::uuid;
  receipt.document_version_id := (projection #>> '{selection,document,documentVersionId}')::uuid;
  receipt.document_slot := (projection #>> '{selection,document,slot}')::smallint;
  receipt.access := projection #>> '{selection,document,access}';
  receipt.rendition_purpose := projection #>> '{selection,rendition,artifactPurpose}';
  receipt.rendition_resource_id := (projection #>> '{selection,rendition,resourceId}')::uuid;
  receipt.rendition_ciphertext_version_id := (projection #>> '{selection,rendition,ciphertextVersionId}')::uuid;
  receipt.journal_count := (projection #>> '{journal,count}')::integer;
  receipt.journal_head := decode(projection #>> '{journal,head}', 'hex');
  receipt.review_expires_at := (projection #>> '{access,expiresAt}')::timestamptz;
  receipt.deadline_ms := least(p_workload_expires_at_ms, p_request_expires_at_ms,
    (projection #>> '{locked,state,authorityExpiresAt}')::bigint, (projection #>> '{locked,state,session,expiresAt}')::bigint);
  receipt.service_principal_id := p_service_principal_id;
  receipt.login_role := session_user;
  receipt.execution_role := current_user;
  receipt.backend_pid := pg_backend_pid();
  receipt.transaction_id := xid;

  receipt.artifacts := opencharter_private.measure_signing_document_preparation(
    receipt.company_id, receipt.envelope_id, receipt.review_revision_id);
  select a into strict rendition from jsonb_array_elements(receipt.artifacts) as a
  where (a->>'documentSlot', a->>'artifactPurpose') = (receipt.document_slot::text, receipt.rendition_purpose);
  if rendition - 'documentSlot' - 'documentId' - 'documentVersionId' - 'pageCount' - 'frameBytes' - 'sealedUploadId'
      is distinct from projection #> '{selection,rendition}'
  then
    raise check_violation;
  end if;

  receipt.prepared_at := clock_timestamp();
  if receipt.prepared_at < (projection #>> '{access,checkedAt}')::timestamptz
    or receipt.prepared_at >= receipt.review_expires_at
    or floor(extract(epoch from receipt.prepared_at) * 1000) >= receipt.deadline_ms
  then
    raise check_violation;
  end if;

  update opencharter_private.signing_code_entry_current as c set pending = jsonb_build_object(
    'command', 'record-document-preparation', 'receipt', encode(sha256(convert_to(to_jsonb(receipt)::text, 'UTF8')), 'hex'))
  where (c.company_id, c.flow_id) = (p_company_id, p_flow_id) and c.retired_at is not null and c.pending is null;
  if not found then
    raise check_violation;
  end if;
  set constraints opencharter_private.signing_document_preparations_check_commit deferred;
  insert into opencharter_private.signing_document_preparations select (receipt).*;
  set constraints opencharter_private.signing_code_entry_current_no_pending_commit immediate;
  set constraints opencharter_private.signing_code_entry_current_no_pending_commit deferred;

  checked_at := clock_timestamp();
  if checked_at < receipt.prepared_at or checked_at >= receipt.review_expires_at
    or floor(extract(epoch from checked_at) * 1000) >= receipt.deadline_ms
  then
    raise check_violation;
  end if;

  return jsonb_build_object('status', 'prepared', 'operationId', p_operation_id, 'preparationId', receipt.preparation_id,
    'selection', projection->'selection', 'journal', projection->'journal',
    'deadline', receipt.deadline_ms, 'artifacts', receipt.artifacts);
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing document preparation contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing document preparation requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing document preparation unavailable' using errcode = '42501';
end;
$$;

revoke all on function
  opencharter_private.lock_signing_document_preparation(uuid, text, bigint, uuid, bigint, uuid, text, uuid, bigint, bigint, uuid, jsonb),
  opencharter_private.measure_signing_document_preparation(uuid, uuid, uuid),
  opencharter_private.prepare_signing_document(uuid, text, bigint, uuid, bigint, uuid, text, uuid, bigint, bigint, uuid, jsonb),
  opencharter_private.finish_signing_document_preparation(uuid, text, bigint, uuid, bigint, uuid, text, uuid, bigint, bigint, uuid, jsonb, jsonb),
  opencharter_private.check_signing_document_preparation_insert(),
  opencharter_private.check_signing_document_preparation_commit()
from public, anon, authenticated, service_role, authenticator;
