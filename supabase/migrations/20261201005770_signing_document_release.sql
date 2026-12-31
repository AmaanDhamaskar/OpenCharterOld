-- Keep the exact original request and T233 scope on new T240 preparations.
-- Preparations from before this migration have no release authority.
alter table opencharter_private.signing_document_preparations
  add column release_request jsonb check (octet_length(release_request::text) <= 4096);

create function opencharter_private.signing_document_release_scope_digest(p_scope jsonb)
returns text
language sql immutable strict security invoker
set search_path = pg_catalog, pg_temp
return encode(sha256(convert_to((p_scope #- '{locked,checkedAt}' #- '{access,checkedAt}')::text, 'UTF8')), 'hex');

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

-- A release is the one immutable consumption of a committed preparation.
-- Its ID is also the opaque protected evidence reference in the T10 event.
create table opencharter_private.signing_document_releases (
  company_id uuid not null,
  release_id uuid not null,
  preparation_id uuid not null,
  operation_id uuid not null,
  envelope_id uuid not null,
  event_count integer not null,
  event_digest bytea not null check (octet_length(event_digest) = 32),
  output_kind text collate "C" not null
    check (output_kind in ('rendered-preview', 'normalized-pdf', 'sealed-ciphertext')),
  output_sha256 bytea not null check (octet_length(output_sha256) = 32),
  output_bytes integer not null check (output_bytes between 1 and 25 * 1024 * 1024),
  accepted_at timestamptz not null check (isfinite(accepted_at)),
  transaction_id xid8 not null,
  primary key (company_id, release_id),
  unique (company_id, preparation_id),
  unique (company_id, operation_id),
  unique (company_id, envelope_id, event_count),
  foreign key (company_id, preparation_id)
    references opencharter_private.signing_document_preparations (company_id, preparation_id),
  foreign key (company_id, operation_id)
    references opencharter_private.signing_document_preparations (company_id, operation_id),
  foreign key (company_id, envelope_id, event_count, event_digest)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest)
);

alter table opencharter_private.signing_document_releases enable row level security;
alter table opencharter_private.signing_document_releases force row level security;
revoke all on opencharter_private.signing_document_releases
  from public, anon, authenticated, service_role, authenticator;

create policy signing_document_releases_read on opencharter_private.signing_document_releases for select using (false);
create policy signing_document_releases_create on opencharter_private.signing_document_releases for insert with check (false);
create policy signing_document_releases_change on opencharter_private.signing_document_releases for update using (false) with check (false);
create policy signing_document_releases_remove on opencharter_private.signing_document_releases for delete using (false);

create trigger signing_document_releases_keep_history
  before update or delete on opencharter_private.signing_document_releases
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_document_releases_keep_history_on_truncate
  before truncate on opencharter_private.signing_document_releases
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_document_releases enable always trigger signing_document_releases_keep_history;
alter table opencharter_private.signing_document_releases enable always trigger signing_document_releases_keep_history_on_truncate;

create function opencharter_private.check_signing_document_release_insert()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if current_setting('transaction_isolation') <> 'read committed'
    or new.transaction_id is distinct from pg_current_xact_id_if_assigned()
  then
    raise check_violation;
  end if;

  update opencharter_private.signing_code_entry_current as c set pending = null
  from opencharter_private.signing_document_preparations as p
  where (p.company_id, p.preparation_id, p.operation_id, p.envelope_id) =
    (new.company_id, new.preparation_id, new.operation_id, new.envelope_id)
    and p.transaction_id <> new.transaction_id
    and (p.login_role, p.execution_role) = (session_user, current_user)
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

create trigger signing_document_releases_check_insert after insert on opencharter_private.signing_document_releases
  for each row execute function opencharter_private.check_signing_document_release_insert();
alter table opencharter_private.signing_document_releases enable always trigger signing_document_releases_check_insert;

create function opencharter_private.check_signing_document_release_commit()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  prep opencharter_private.signing_document_preparations;
  request_arguments jsonb;
  projection jsonb;
  checked_at timestamptz;
begin
  select p.* into strict prep from opencharter_private.signing_document_preparations as p
  where (p.company_id, p.preparation_id) = (new.company_id, new.preparation_id);
  if new.transaction_id is distinct from pg_current_xact_id_if_assigned()
    or (prep.login_role, prep.execution_role) is distinct from (session_user, current_user)
    or prep.transaction_id = new.transaction_id
  then
    raise check_violation;
  end if;
  request_arguments := prep.release_request->'arguments';
  projection := opencharter_private.lock_disclosed_signing_guest_command(
    prep.company_id, request_arguments->>'origin', (request_arguments->>'proofKeyGeneration')::bigint, prep.flow_id,
    (request_arguments->>'credentialKeyVersion')::bigint, prep.service_principal_id,
    case prep.purpose when 'signing' then 'sign' else 'view' end, prep.session_id,
    (request_arguments->>'workloadExpiresAt')::bigint, (request_arguments->>'requestExpiresAt')::bigint,
    jsonb_build_object('command', prep.command, 'ordinal', prep.ordinal));
  checked_at := clock_timestamp();
  if checked_at < new.accepted_at or checked_at >= prep.review_expires_at
    or floor(extract(epoch from checked_at) * 1000) >= prep.deadline_ms
    or (projection #>> '{journal,count}', projection #>> '{journal,head}')
      is distinct from (new.event_count::text, encode(new.event_digest, 'hex'))
    or opencharter_private.signing_document_release_scope_digest(projection || jsonb_build_object('journal',
        projection->'journal' || jsonb_build_object('count', prep.journal_count, 'head', encode(prep.journal_head, 'hex'))))
      is distinct from prep.release_request->>'scope'
    or not exists (
      select 1 from opencharter_private.signing_events as e
      where (e.company_id, e.envelope_id, e.sequence, e.event_digest, e.previous_digest,
        e.review_revision_id, e.event_type, e.principal_kind, e.principal_id, e.source_commitment, e.evidence_id) =
        (new.company_id, new.envelope_id, new.event_count, new.event_digest, prep.journal_head,
          prep.review_revision_id, case prep.command when 'preview' then 'viewed' else 'downloaded' end,
          'recipient', prep.assignment_id, prep.review_commitment, new.release_id)
        and e.sequence = prep.journal_count::bigint + 1
        and e.occurred_at >= date_trunc('milliseconds', new.accepted_at, 'UTC')
        and floor(extract(epoch from e.occurred_at) * 1000) < prep.deadline_ms
    )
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

create constraint trigger signing_document_releases_check_commit after insert on opencharter_private.signing_document_releases
  deferrable initially deferred for each row execute function opencharter_private.check_signing_document_release_commit();
alter table opencharter_private.signing_document_releases enable always trigger signing_document_releases_check_commit;

-- Validate the descriptor independently of the trusted worker's verdict.
-- Only sealed output has a stream digest and length that SQL can remeasure.
create function opencharter_private.check_signing_document_release_output(
  p_mode text, p_command text, p_rendition jsonb, p_output jsonb
)
returns boolean
language plpgsql immutable strict security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  kind text;
  bytes integer;
begin
  if p_command collate "C" not in ('preview', 'download') or p_mode collate "C" not in ('standard', 'sealed')
    or octet_length(p_output::text) > 256 or jsonb_typeof(p_output) <> 'object'
    or p_output - 'kind' - 'sha256' - 'bytes' <> '{}'::jsonb
    or jsonb_typeof(p_output->'sha256') is distinct from 'string'
    or ((p_output->>'sha256') collate "C" ~ '^[0-9a-f]{64}$') is distinct from true
    or jsonb_typeof(p_output->'bytes') is distinct from 'number'
    or ((p_output->>'bytes') collate "C" ~ '^[1-9][0-9]{0,7}$') is distinct from true
  then
    return false;
  end if;

  kind := case when p_mode = 'sealed' then 'sealed-ciphertext'
    when p_command = 'preview' then 'rendered-preview' else 'normalized-pdf' end;
  bytes := (p_output->>'bytes')::integer;
  return p_output->>'kind' is not distinct from kind
    and bytes <= (case kind when 'normalized-pdf' then 24 * 1024 * 1024
      when 'sealed-ciphertext' then 16 * 1024 * 1024 + 33 else 25 * 1024 * 1024 end)
    -- T70 stores ciphertext with the plaintext length and 33 frame bytes.
    and (kind <> 'normalized-pdf' or bytes is not distinct from (p_rendition->>'frameBytes')::integer - 33)
    and (kind <> 'sealed-ciphertext' or (p_output->>'bytes', p_output->>'sha256')
      is not distinct from (p_rendition->>'frameBytes', p_rendition->>'frameSha256'));
end;
$$;

-- The private caller authenticates the same admitted request and verifies
-- the complete review, journal and output outside this short transaction.
create function opencharter_private.accept_signing_document_release(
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

revoke all on function
  opencharter_private.signing_document_release_scope_digest(jsonb),
  opencharter_private.check_signing_document_release_insert(),
  opencharter_private.check_signing_document_release_commit(),
  opencharter_private.check_signing_document_release_output(text, text, jsonb, jsonb),
  opencharter_private.accept_signing_document_release(
    uuid, text, bigint, uuid, bigint, uuid, text, uuid, bigint, bigint, uuid, jsonb, uuid, jsonb, jsonb)
from public, anon, authenticated, service_role, authenticator;
