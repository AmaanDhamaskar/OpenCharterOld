-- One explicit electronic consent for the exact reviewed signer assignment.
create table opencharter_private.signing_electronic_consents (
  company_id uuid not null,
  receipt_id uuid not null,
  operation_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  review_revision_number integer not null check (review_revision_number > 0),
  review_commitment bytea not null check (octet_length(review_commitment) = 32),
  mode text collate "C" not null check (mode in ('standard', 'sealed')),
  purpose text collate "C" not null check (purpose = 'signing'),
  assignment_id uuid not null,
  signer_principal_id uuid not null,
  contact_version_id uuid not null,
  flow_id uuid not null,
  session_id uuid not null,
  verification_operation_id uuid not null,
  disclosure_operation_id uuid not null,
  accepted boolean not null check (accepted),
  consent_version integer not null check (consent_version = 1),
  assigned_documents jsonb not null check (octet_length(assigned_documents::text) <= 2048
    and jsonb_array_length(assigned_documents) between 1 and 8),
  evidence_id uuid not null,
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
  transaction_id xid8 not null,
  primary key (company_id, receipt_id),
  unique (company_id, operation_id),
  unique (company_id, envelope_id, review_revision_id, assignment_id),
  unique (company_id, evidence_id),
  unique (company_id, envelope_id, event_sequence),
  foreign key (company_id, envelope_id, review_revision_id, review_revision_number)
    references opencharter_private.signing_envelope_reviews (company_id, envelope_id, id, revision_number),
  foreign key (company_id, envelope_id, review_revision_id, assignment_id)
    references opencharter_private.signing_envelope_recipients (company_id, envelope_id, review_revision_id, assignment_id),
  foreign key (company_id, flow_id)
    references opencharter_private.signing_verified_guest_flows (company_id, flow_id),
  foreign key (company_id, session_id)
    references opencharter_private.signing_verified_guest_flows (company_id, session_id),
  foreign key (company_id, verification_operation_id)
    references opencharter_private.signing_verified_guest_flows (company_id, operation_id),
  foreign key (company_id, disclosure_operation_id)
    references opencharter_private.signing_guest_notice_audits (company_id, operation_id),
  foreign key (company_id, envelope_id, previous_sequence, previous_digest)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest),
  foreign key (company_id, envelope_id, event_sequence, event_digest)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest)
);

alter table opencharter_private.signing_electronic_consents enable row level security;
alter table opencharter_private.signing_electronic_consents force row level security;
revoke all on opencharter_private.signing_electronic_consents
  from public, anon, authenticated, service_role, authenticator;

create policy signing_electronic_consents_read on opencharter_private.signing_electronic_consents for select using (false);
create policy signing_electronic_consents_create on opencharter_private.signing_electronic_consents for insert with check (false);
create policy signing_electronic_consents_change on opencharter_private.signing_electronic_consents for update using (false) with check (false);
create policy signing_electronic_consents_remove on opencharter_private.signing_electronic_consents for delete using (false);

create trigger signing_electronic_consents_keep_history
  before update or delete on opencharter_private.signing_electronic_consents
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_electronic_consents_keep_history_on_truncate
  before truncate on opencharter_private.signing_electronic_consents
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_electronic_consents enable always trigger signing_electronic_consents_keep_history;
alter table opencharter_private.signing_electronic_consents enable always trigger signing_electronic_consents_keep_history_on_truncate;

-- T233 holds the T206 locks through commit. Keep the exact T79 inputs and
-- T231 checkpoint in the frame; the qualified worker authenticates both.
create function opencharter_private.lock_signing_electronic_consent(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_session_id uuid,
  p_workload_expires_at_ms bigint, p_request_expires_at_ms bigint, p_operation_id uuid, p_selection jsonb
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  projection jsonb;
  signer opencharter_private.signing_envelope_recipients;
  commitment bytea;
  verification uuid;
  disclosure uuid;
begin
  if p_operation_id is null or p_operation_id::text collate "C" !~
      '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or p_selection is distinct from '{"command":"consent","version":1,"accepted":true}'::jsonb
  then
    raise check_violation;
  end if;
  projection := opencharter_private.lock_disclosed_signing_guest_command(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_active_credential_key_version,
    p_service_principal_id, 'sign', p_session_id, p_workload_expires_at_ms, p_request_expires_at_ms, p_selection);
  commitment := decode(projection #>> '{review,commitment}', 'hex');
  verification := (projection #>> '{locked,state,slot,operationId}')::uuid;
  disclosure := (projection #>> '{receipt,operationId}')::uuid;

  select a.* into strict signer
  from opencharter_private.signing_envelope_recipients as a
  where (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number, a.assignment_id, a.purpose, a.role) =
    (p_company_id, (projection #>> '{review,envelopeId}')::uuid, (projection #>> '{review,reviewRevisionId}')::uuid,
      (projection #>> '{review,reviewRevisionNumber}')::integer, (projection #>> '{review,assignmentId}')::uuid,
      'signing', 'signer');

  if p_operation_id in (verification, disclosure)
    or exists (
      select 1 from opencharter_private.signing_electronic_consents as r
      where r.company_id = p_company_id and (r.operation_id = p_operation_id or
        (r.envelope_id, r.review_revision_id, r.assignment_id) = (signer.envelope_id, signer.review_revision_id, signer.assignment_id))
    )
    or exists (
      select 1 from opencharter_private.signing_events as e
      where (e.company_id, e.envelope_id, e.review_revision_id, e.principal_kind, e.principal_id) =
        (p_company_id, signer.envelope_id, signer.review_revision_id, 'recipient', signer.assignment_id)
        and e.event_type = 'consented'
    )
    or (signer.routing = 'serial' and exists (
      select 1 from opencharter_private.signing_envelope_recipients as prior
      where (prior.company_id, prior.envelope_id, prior.review_revision_id) =
          (p_company_id, signer.envelope_id, signer.review_revision_id)
        and prior.serial_slot < signer.serial_slot
        and not exists (
          select 1 from opencharter_private.signing_events as e
          where (e.company_id, e.envelope_id, e.review_revision_id, e.principal_kind, e.principal_id,
            e.event_type, e.source_commitment) =
            (p_company_id, signer.envelope_id, signer.review_revision_id, 'recipient', prior.assignment_id,
              'signed', commitment)
        )
    ))
  then
    raise check_violation;
  end if;

  return projection || jsonb_build_object('signer', jsonb_build_object(
    'assignmentId', signer.assignment_id, 'signerPrincipalId', signer.principal_id,
    'contactVersionId', signer.contact_version_id, 'verificationOperationId', verification));
end;
$$;

create function opencharter_private.prepare_signing_electronic_consent(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_session_id uuid,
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

  projection := opencharter_private.lock_signing_electronic_consent(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_active_credential_key_version,
    p_service_principal_id, p_session_id, p_workload_expires_at_ms, p_request_expires_at_ms, p_operation_id, p_selection);
  proof_check := jsonb_build_object(
    'stage', 'verified', 'command', 'consent', 'operationId', p_operation_id, 'companyId', p_company_id,
    'flowId', p_flow_id, 'sessionId', p_session_id, 'principal', p_service_principal_id,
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
    raise exception 'Signing electronic consent contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing electronic consent requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing electronic consent unavailable' using errcode = '42501';
end;
$$;

-- Consume the exact finish frame only after insert RLS and foreign keys.
-- T206 requires an empty overlay and the deferred T195 guard rejects any
-- preparation left unfinished at commit.
create function opencharter_private.check_signing_electronic_consent_insert()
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
    and c.pending = jsonb_build_object('command', 'record-consent',
      'receipt', encode(sha256(convert_to(to_jsonb(new)::text, 'UTF8')), 'hex'));
  if not found then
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

create trigger signing_electronic_consents_check_insert after insert on opencharter_private.signing_electronic_consents
  for each row execute function opencharter_private.check_signing_electronic_consent_insert();
alter table opencharter_private.signing_electronic_consents enable always trigger signing_electronic_consents_check_insert;

create function opencharter_private.check_signing_electronic_consent_commit()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  checked_at timestamptz := clock_timestamp();
begin
  if checked_at < new.occurred_at or checked_at >= new.review_expires_at
    or floor(extract(epoch from checked_at) * 1000) >= new.deadline_ms
    or not exists (
      select 1 from opencharter_private.signing_envelopes as e
      where (e.company_id, e.id, e.current_review_revision_id, e.current_review_revision_number,
        e.journal_head_sequence, e.journal_head_digest) =
        (new.company_id, new.envelope_id, new.review_revision_id, new.review_revision_number, new.event_sequence, new.event_digest)
    )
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

create constraint trigger signing_electronic_consents_check_commit after insert on opencharter_private.signing_electronic_consents
  deferrable initially deferred for each row execute function opencharter_private.check_signing_electronic_consent_commit();
alter table opencharter_private.signing_electronic_consents enable always trigger signing_electronic_consents_check_commit;

create function opencharter_private.finish_signing_electronic_consent(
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
  then
    raise check_violation;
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

revoke all on function
  opencharter_private.lock_signing_electronic_consent(uuid, text, bigint, uuid, bigint, uuid, uuid, bigint, bigint, uuid, jsonb),
  opencharter_private.prepare_signing_electronic_consent(uuid, text, bigint, uuid, bigint, uuid, uuid, bigint, bigint, uuid, jsonb),
  opencharter_private.finish_signing_electronic_consent(uuid, text, bigint, uuid, bigint, uuid, uuid, bigint, bigint, uuid, jsonb, jsonb),
  opencharter_private.check_signing_electronic_consent_insert(),
  opencharter_private.check_signing_electronic_consent_commit()
from public, anon, authenticated, service_role, authenticator;
