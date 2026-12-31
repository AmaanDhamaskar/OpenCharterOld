-- Protected finishes keep their authority locks through COMMIT. A transaction
-- lock marks the completed write so another command on the same connection
-- cannot change the scope, pending records or journal behind those locks.
-- The two-key advisory lock uses a reserved namespace and this backend's PID.
-- Session-level unlocks cannot remove a transaction-level lock.
create function opencharter_private.reject_signing_guest_write_after_finish()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if pg_current_xact_id_if_assigned() is not null and exists (
    select from pg_catalog.pg_locks
    where locktype = 'advisory' and pid = pg_backend_pid() and granted
      and classid = 205776::oid and objid = pg_backend_pid()::oid and objsubid = 2
  ) then
    raise exception 'Signing guest transaction requires commit or rollback' using errcode = '42501';
  end if;
  return null;
end;
$$;
revoke all on function opencharter_private.reject_signing_guest_write_after_finish()
  from public, anon, authenticated, service_role, authenticator;

-- These are the locked authority, source, journal and receipt relations that
-- support T233 and the three protected writes. Statement triggers cover
-- DML inside any later command, including writes through another routine.
do $$
declare
  target regclass;
begin
  foreach target in array array[
    'auth.users',
    'public.companies',
    'public.memberships',
    'public.roles_held',
    'opencharter_private.governance_consent_approval_revisions',
    'opencharter_private.governance_consent_requirements',
    'opencharter_private.governance_consent_review_links',
    'opencharter_private.governance_consent_sources',
    'opencharter_private.signing_code_entry_current',
    'opencharter_private.signing_code_verification_admissions',
    'opencharter_private.signing_code_verification_finishes',
    'opencharter_private.signing_code_verification_preparations',
    'opencharter_private.signing_delivery_decisions',
    'opencharter_private.signing_director_contact_revisions',
    'opencharter_private.signing_document_preparations',
    'opencharter_private.signing_document_releases',
    'opencharter_private.signing_electronic_consents',
    'opencharter_private.signing_envelope_document_grants',
    'opencharter_private.signing_envelope_documents',
    'opencharter_private.signing_envelope_recipients',
    'opencharter_private.signing_envelope_reviews',
    'opencharter_private.signing_envelopes',
    'opencharter_private.signing_events',
    'opencharter_private.signing_guest_challenges',
    'opencharter_private.signing_guest_code_flows',
    'opencharter_private.signing_guest_code_receipts',
    'opencharter_private.signing_guest_invitations',
    'opencharter_private.signing_guest_notice_audits',
    'opencharter_private.signing_guest_sessions',
    'opencharter_private.signing_initial_code_work',
    'opencharter_private.signing_invitation_claims',
    'opencharter_private.signing_invitation_intents',
    'opencharter_private.signing_review_policy_versions',
    'opencharter_private.signing_review_terms',
    'opencharter_private.signing_reviewed_pdfs',
    'opencharter_private.signing_verified_guest_flows'
  ]::regclass[] loop
    execute format('create trigger signing_guest_terminal_write
      before insert or update or delete or truncate on %s
      for each statement execute function opencharter_private.reject_signing_guest_write_after_finish()', target);
    -- Auth owns its schema. The T88 command roles cannot change the replication role.
    if target <> 'auth.users'::regclass then
      execute format('alter table %s enable always trigger signing_guest_terminal_write', target);
    end if;
  end loop;
end;
$$;

-- Earlier releases keep their exact evidence. Only new inserts must carry
-- the physical caller and immutable ceilings needed at deferred trigger time.
alter table opencharter_private.signing_document_releases
  add column login_role name,
  add column backend_pid integer,
  add column review_expires_at timestamptz,
  add column deadline_ms bigint;

-- At COMMIT PostgreSQL runs these invoker triggers under the original
-- caller. They use only the inserted row, wall clock and physical session.
-- A caller cannot discharge one early with SET CONSTRAINTS.
create or replace function opencharter_private.check_signing_electronic_consent_commit()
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
    raise exception 'Signing electronic consent contention' using errcode = '40001';
  when others then
    raise exception 'Signing electronic consent unavailable' using errcode = '42501';
end;
$$;

create or replace function opencharter_private.check_signing_document_preparation_commit()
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
    or checked_at < new.prepared_at or checked_at >= new.review_expires_at
    or floor(extract(epoch from checked_at) * 1000) >= new.deadline_ms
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

create or replace function opencharter_private.check_signing_document_release_commit()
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
    or checked_at < new.accepted_at or checked_at >= new.review_expires_at
    or floor(extract(epoch from checked_at) * 1000) >= new.deadline_ms
    or num_nulls(new.login_role, new.backend_pid, new.review_expires_at, new.deadline_ms) <> 0
  then
    raise check_violation;
  end if;
  return null;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing document release contention' using errcode = '40001';
  when others then
    raise exception 'Signing document release unavailable' using errcode = '42501';
end;
$$;

create or replace function opencharter_private.check_signing_document_release_insert()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if current_setting('transaction_isolation') <> 'read committed'
    or (new.login_role, new.backend_pid, new.transaction_id)
      is distinct from (session_user, pg_backend_pid(), pg_current_xact_id_if_assigned())
  then
    raise check_violation;
  end if;

  update opencharter_private.signing_code_entry_current as c set pending = null
  from opencharter_private.signing_document_preparations as p
  where (p.company_id, p.preparation_id, p.operation_id, p.envelope_id) =
    (new.company_id, new.preparation_id, new.operation_id, new.envelope_id)
    and p.transaction_id <> new.transaction_id
    and (p.login_role, p.execution_role) = (session_user, current_user)
    and (new.review_expires_at, new.deadline_ms) = (p.review_expires_at, p.deadline_ms)
    and (c.company_id, c.flow_id) = (p.company_id, p.flow_id) and c.retired_at is not null
    and c.pending = jsonb_build_object('command', 'record-document-release',
      'receipt', encode(sha256(convert_to(to_jsonb(new)::text, 'UTF8')), 'hex'));
  if not found then
    raise check_violation;
  end if;
  return null;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing document release contention' using errcode = '40001';
  when others then
    raise exception 'Signing document release unavailable' using errcode = '42501';
end;
$$;

create or replace function opencharter_private.finish_signing_electronic_consent(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_session_id uuid,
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
  receipt opencharter_private.signing_electronic_consents;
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
  if (proof_check->>'stage', proof_check->>'command', proof_check->>'operationId', proof_check->>'companyId',
      proof_check->>'flowId', proof_check->>'sessionId', proof_check->>'backendPid', proof_check->>'xid',
      proof_check->>'loginRole', proof_check->>'executionRole', proof_check->>'principal',
      proof_check->>'workloadExpiresAt', proof_check->>'requestExpiresAt')
    is distinct from ('verified', 'consent', p_operation_id::text, p_company_id::text, p_flow_id::text,
      p_session_id::text, pg_backend_pid()::text, xid::text, session_user::text, current_user::text,
      p_service_principal_id::text, p_workload_expires_at_ms::text, p_request_expires_at_ms::text)
  then
    raise check_violation;
  end if;

  update opencharter_private.signing_code_entry_current as c set pending = null
  where (c.company_id, c.flow_id, c.pending) = (p_company_id, p_flow_id, proof_check);
  if not found then
    raise check_violation;
  end if;
  projection := opencharter_private.lock_signing_electronic_consent(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_active_credential_key_version,
    p_service_principal_id, p_session_id, p_workload_expires_at_ms, p_request_expires_at_ms, p_operation_id, p_selection);

  if proof_check->>'projection' is distinct from
      encode(sha256(convert_to((projection #- '{locked,checkedAt}' #- '{access,checkedAt}')::text, 'UTF8')), 'hex')
    or (projection #>> '{access,checkedAt}')::timestamptz < (proof_check->>'checkedAt')::timestamptz
    or p_verdict is distinct from proof_check || jsonb_build_object(
      'verified', true, 'review', projection->'review', 'journal', projection->'journal',
      'signer', projection->'signer', 'disclosureOperationId', projection #>> '{receipt,operationId}',
      'stageResult', 'individual-signing', 'eligible', true, 'selection', projection->'selection')
  then
    raise check_violation;
  end if;

  receipt.company_id := p_company_id;
  receipt.receipt_id := gen_random_uuid();
  receipt.operation_id := p_operation_id;
  receipt.envelope_id := (projection #>> '{review,envelopeId}')::uuid;
  receipt.review_revision_id := (projection #>> '{review,reviewRevisionId}')::uuid;
  receipt.review_revision_number := (projection #>> '{review,reviewRevisionNumber}')::integer;
  receipt.review_commitment := decode(projection #>> '{review,commitment}', 'hex');
  receipt.mode := projection #>> '{review,mode}';
  receipt.purpose := 'signing';
  receipt.assignment_id := (projection #>> '{signer,assignmentId}')::uuid;
  receipt.signer_principal_id := (projection #>> '{signer,signerPrincipalId}')::uuid;
  receipt.contact_version_id := (projection #>> '{signer,contactVersionId}')::uuid;
  receipt.flow_id := p_flow_id;
  receipt.session_id := p_session_id;
  receipt.verification_operation_id := (projection #>> '{signer,verificationOperationId}')::uuid;
  receipt.disclosure_operation_id := (projection #>> '{receipt,operationId}')::uuid;
  receipt.accepted := (projection #>> '{selection,accepted}')::boolean;
  receipt.consent_version := (projection #>> '{selection,version}')::integer;
  receipt.assigned_documents := projection #> '{selection,documents}';
  receipt.evidence_id := gen_random_uuid();
  receipt.previous_sequence := (projection #>> '{journal,count}')::integer;
  receipt.previous_digest := decode(projection #>> '{journal,head}', 'hex');
  receipt.review_expires_at := (projection #>> '{access,expiresAt}')::timestamptz;
  receipt.deadline_ms := least(p_workload_expires_at_ms, p_request_expires_at_ms,
    (projection #>> '{locked,state,authorityExpiresAt}')::bigint, (projection #>> '{locked,state,session,expiresAt}')::bigint);
  receipt.service_principal_id := p_service_principal_id;
  receipt.login_role := session_user;
  receipt.execution_role := current_user;
  receipt.backend_pid := pg_backend_pid();
  receipt.transaction_id := xid;

  select j.event_count, j.head_digest into strict receipt.event_sequence, receipt.event_digest
  from opencharter_private.append_signing_event(receipt.company_id, receipt.envelope_id, receipt.review_revision_id,
    'consented', 'recipient', receipt.assignment_id, receipt.review_commitment, receipt.evidence_id) as j;

  select e.occurred_at into strict receipt.occurred_at
  from opencharter_private.signing_events as e
  where (e.company_id, e.envelope_id, e.review_revision_id, e.sequence, e.event_digest, e.previous_digest,
    e.event_type, e.principal_kind, e.principal_id, e.source_commitment, e.evidence_id) =
    (receipt.company_id, receipt.envelope_id, receipt.review_revision_id, receipt.event_sequence, receipt.event_digest,
      receipt.previous_digest, 'consented', 'recipient', receipt.assignment_id, receipt.review_commitment, receipt.evidence_id);

  update opencharter_private.signing_code_entry_current as c set pending = jsonb_build_object(
    'command', 'record-consent', 'receipt', encode(sha256(convert_to(to_jsonb(receipt)::text, 'UTF8')), 'hex'))
  where (c.company_id, c.flow_id) = (p_company_id, p_flow_id) and c.retired_at is not null and c.pending is null;
  if not found then
    raise check_violation;
  end if;
  -- Keep the deadline check queued even if the caller checked other constraints earlier.
  -- The qualified caller commits next and leaves this trigger deferred.
  set constraints opencharter_private.signing_electronic_consents_check_commit deferred;
  insert into opencharter_private.signing_electronic_consents select (receipt).*;
  set constraints opencharter_private.signing_code_entry_current_no_pending_commit immediate;
  set constraints opencharter_private.signing_code_entry_current_no_pending_commit deferred;

  checked_at := clock_timestamp();
  if receipt.occurred_at < date_trunc('milliseconds', (projection #>> '{access,checkedAt}')::timestamptz, 'UTC')
    or checked_at < receipt.occurred_at or checked_at >= receipt.review_expires_at
    or floor(extract(epoch from checked_at) * 1000) >= receipt.deadline_ms
    or not exists (
      select 1 from opencharter_private.signing_envelopes as e
      where (e.company_id, e.id, e.current_review_revision_id, e.current_review_revision_number,
        e.journal_head_sequence, e.journal_head_digest) =
        (receipt.company_id, receipt.envelope_id, receipt.review_revision_id, receipt.review_revision_number, receipt.event_sequence, receipt.event_digest)
    )
  then
    raise check_violation;
  end if;

  -- No more protected writes can follow this finish in the transaction.
  if not pg_try_advisory_xact_lock_shared(205776, pg_backend_pid()) then
    raise lock_not_available;
  end if;

  return jsonb_build_object('status', 'recorded', 'operationId', p_operation_id, 'receiptId', receipt.receipt_id,
    'evidenceId', receipt.evidence_id, 'occurredAt', to_char(receipt.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'journal', jsonb_build_object('companyId', p_company_id, 'envelopeId', receipt.envelope_id,
      'count', receipt.event_sequence, 'head', encode(receipt.event_digest, 'hex')));
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing electronic consent contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing electronic consent requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing electronic consent unavailable' using errcode = '42501';
end;
$$;

create or replace function opencharter_private.finish_signing_document_preparation(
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
  receipt.release_request := jsonb_build_object(
    'arguments', jsonb_build_object('origin', p_origin, 'proofKeyGeneration', p_active_proof_key_generation,
      'credentialKeyVersion', p_active_credential_key_version,
      'workloadExpiresAt', p_workload_expires_at_ms, 'requestExpiresAt', p_request_expires_at_ms),
    'scope', opencharter_private.signing_document_release_scope_digest(projection - 'link' - 'recipient' - 'stageResult'),
    'link', projection->'link', 'recipient', projection->'recipient', 'stageResult', projection->'stageResult'
  );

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
    or not exists (
      select 1 from opencharter_private.signing_envelopes as e
      where (e.company_id, e.id, e.current_review_revision_id, e.current_review_revision_number,
        e.journal_head_sequence, e.journal_head_digest) =
        (receipt.company_id, receipt.envelope_id, receipt.review_revision_id, receipt.review_revision_number, receipt.journal_count, receipt.journal_head)
        and e.state = 'reviewed'
    )
    or not exists (
      select 1 from opencharter_private.signing_guest_sessions as s
      where (s.company_id, s.id) = (receipt.company_id, receipt.session_id)
        and s.revoked_at is null and s.expires_at > checked_at
    )
  then
    raise check_violation;
  end if;

  -- No more protected writes can follow this finish in the transaction.
  if not pg_try_advisory_xact_lock_shared(205776, pg_backend_pid()) then
    raise lock_not_available;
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

create or replace function opencharter_private.accept_signing_document_release(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text, p_session_id uuid,
  p_workload_expires_at_ms bigint, p_request_expires_at_ms bigint, p_operation_id uuid, p_selection jsonb,
  p_preparation_id uuid, p_output jsonb, p_verdict jsonb
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  prep opencharter_private.signing_document_preparations;
  receipt opencharter_private.signing_document_releases;
  projection jsonb;
  final_scope jsonb;
  checked_at timestamptz;
  artifacts jsonb;
  rendition jsonb;
  request_arguments jsonb;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  if p_verdict is null or octet_length(p_verdict::text) > 65536
    or p_output is null or octet_length(p_output::text) > 256
  then
    raise check_violation;
  end if;

  projection := opencharter_private.lock_disclosed_signing_guest_command(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_active_credential_key_version,
    p_service_principal_id, p_purpose, p_session_id, p_workload_expires_at_ms, p_request_expires_at_ms, p_selection);
  receipt.transaction_id := pg_current_xact_id();
  select p.* into strict prep from opencharter_private.signing_document_preparations as p
  where (p.company_id, p.preparation_id, p.operation_id) = (p_company_id, p_preparation_id, p_operation_id);

  request_arguments := jsonb_build_object('origin', p_origin, 'proofKeyGeneration', p_active_proof_key_generation,
    'credentialKeyVersion', p_active_credential_key_version, 'workloadExpiresAt', p_workload_expires_at_ms,
    'requestExpiresAt', p_request_expires_at_ms);
  if prep.transaction_id = receipt.transaction_id
    or (prep.login_role, prep.execution_role, prep.service_principal_id, prep.flow_id, prep.session_id, prep.command, prep.ordinal)
      is distinct from (session_user, current_user, p_service_principal_id, p_flow_id, p_session_id,
        p_selection->>'command', (p_selection->>'ordinal')::integer)
    or request_arguments is distinct from prep.release_request->'arguments'
    or opencharter_private.signing_document_release_scope_digest(projection) is distinct from prep.release_request->>'scope'
    or exists (select 1 from opencharter_private.signing_document_releases as r
      where (r.company_id, r.preparation_id) = (p_company_id, p_preparation_id))
  then
    raise check_violation;
  end if;

  artifacts := opencharter_private.measure_signing_document_preparation(
    prep.company_id, prep.envelope_id, prep.review_revision_id);
  select a into strict rendition from jsonb_array_elements(artifacts) as a
  where (a->>'documentSlot', a->>'artifactPurpose') = (prep.document_slot::text, 'normalized-pdf');

  if artifacts is distinct from prep.artifacts
    or opencharter_private.check_signing_document_release_output(prep.mode, prep.command, rendition, p_output)
      is distinct from true
    or p_verdict is distinct from jsonb_build_object(
      'verified', true, 'eligible', true, 'preparationId', prep.preparation_id, 'operationId', prep.operation_id,
      'request', request_arguments, 'loginRole', session_user, 'executionRole', current_user,
      'principal', p_service_principal_id, 'scope', projection #- '{locked,checkedAt}' #- '{access,checkedAt}',
      'link', prep.release_request->'link', 'recipient', prep.release_request->'recipient',
      'stageResult', prep.release_request->'stageResult', 'artifacts', artifacts, 'output', p_output)
  then
    raise check_violation;
  end if;

  receipt.accepted_at := clock_timestamp();
  if receipt.accepted_at < prep.prepared_at or receipt.accepted_at < (projection #>> '{access,checkedAt}')::timestamptz
    or receipt.accepted_at >= prep.review_expires_at
    or floor(extract(epoch from receipt.accepted_at) * 1000) >= prep.deadline_ms
  then
    raise check_violation;
  end if;
  receipt.login_role := session_user;
  receipt.backend_pid := pg_backend_pid();
  receipt.review_expires_at := prep.review_expires_at;
  receipt.deadline_ms := prep.deadline_ms;
  receipt.company_id := prep.company_id;
  receipt.release_id := gen_random_uuid();
  receipt.preparation_id := prep.preparation_id;
  receipt.operation_id := prep.operation_id;
  receipt.envelope_id := prep.envelope_id;
  receipt.output_kind := p_output->>'kind';
  receipt.output_sha256 := decode(p_output->>'sha256', 'hex');
  receipt.output_bytes := (p_output->>'bytes')::integer;

  select e.event_count, e.head_digest into strict receipt.event_count, receipt.event_digest
  from opencharter_private.append_signing_event(
    prep.company_id, prep.envelope_id, prep.review_revision_id,
    case prep.command when 'preview' then 'viewed' else 'downloaded' end,
    'recipient', prep.assignment_id, prep.review_commitment, receipt.release_id) as e;

  update opencharter_private.signing_code_entry_current as c set pending = jsonb_build_object(
    'command', 'record-document-release', 'receipt', encode(sha256(convert_to(to_jsonb(receipt)::text, 'UTF8')), 'hex'))
  where (c.company_id, c.flow_id) = (prep.company_id, prep.flow_id) and c.retired_at is not null and c.pending is null;
  if not found then
    raise check_violation;
  end if;

  set constraints opencharter_private.signing_document_releases_check_commit deferred;
  insert into opencharter_private.signing_document_releases select (receipt).*;
  set constraints opencharter_private.signing_code_entry_current_no_pending_commit immediate;
  set constraints opencharter_private.signing_code_entry_current_no_pending_commit deferred;

  -- Re-resolve live authorization and the exact journal advance while
  -- the execution role and the original lock set are still in effect.
  final_scope := opencharter_private.lock_disclosed_signing_guest_command(
    prep.company_id, request_arguments->>'origin', (request_arguments->>'proofKeyGeneration')::bigint, prep.flow_id,
    (request_arguments->>'credentialKeyVersion')::bigint, prep.service_principal_id,
    case prep.purpose when 'signing' then 'sign' else 'view' end, prep.session_id,
    (request_arguments->>'workloadExpiresAt')::bigint, (request_arguments->>'requestExpiresAt')::bigint,
    jsonb_build_object('command', prep.command, 'ordinal', prep.ordinal));
  checked_at := clock_timestamp();
  if checked_at < receipt.accepted_at or checked_at >= prep.review_expires_at
    or floor(extract(epoch from checked_at) * 1000) >= prep.deadline_ms
    or (final_scope #>> '{journal,count}', final_scope #>> '{journal,head}')
      is distinct from (receipt.event_count::text, encode(receipt.event_digest, 'hex'))
    or opencharter_private.signing_document_release_scope_digest(final_scope || jsonb_build_object('journal',
        final_scope->'journal' || jsonb_build_object('count', prep.journal_count, 'head', encode(prep.journal_head, 'hex'))))
      is distinct from prep.release_request->>'scope'
    or not exists (
      select 1 from opencharter_private.signing_events as e
      where (e.company_id, e.envelope_id, e.sequence, e.event_digest, e.previous_digest,
        e.review_revision_id, e.event_type, e.principal_kind, e.principal_id, e.source_commitment, e.evidence_id) =
        (receipt.company_id, receipt.envelope_id, receipt.event_count, receipt.event_digest, prep.journal_head,
          prep.review_revision_id, case prep.command when 'preview' then 'viewed' else 'downloaded' end,
          'recipient', prep.assignment_id, prep.review_commitment, receipt.release_id)
        and e.sequence = prep.journal_count::bigint + 1
        and e.occurred_at >= date_trunc('milliseconds', receipt.accepted_at, 'UTC')
        and floor(extract(epoch from e.occurred_at) * 1000) < prep.deadline_ms
    )
  then
    raise check_violation;
  end if;

  -- No more protected writes can follow this finish in the transaction.
  if not pg_try_advisory_xact_lock_shared(205776, pg_backend_pid()) then
    raise lock_not_available;
  end if;

  return jsonb_build_object('status', 'released', 'operationId', receipt.operation_id, 'releaseId', receipt.release_id,
    'preparationId', receipt.preparation_id, 'selection', projection->'selection', 'output', p_output,
    'deadline', prep.deadline_ms,
    'journal', projection->'journal' || jsonb_build_object('count', receipt.event_count, 'head', encode(receipt.event_digest, 'hex')));
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing document release contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing document release requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing document release unavailable' using errcode = '42501';
end;
$$;
