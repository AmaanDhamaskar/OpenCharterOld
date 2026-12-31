-- Keep the active T248 verifiers separate from permanent transition evidence.
create table opencharter_private.signing_draft_transitions (
  company_id uuid not null,
  flow_id uuid not null,
  operation_id uuid not null,
  request_id uuid not null,
  consent_receipt_id uuid not null,
  predecessor_operation_id uuid,
  action text collate "C" not null check (action in (
    'field-plan', 'submit-draft', 'confirm-draft', 'consume', 'edit', 'cancel', 'replace', 'revoke'
  )),
  draft_version uuid,
  draft_expires_at_ms bigint,
  service_principal_id uuid not null,
  login_role name not null,
  execution_role name not null,
  backend_pid integer not null check (backend_pid > 0),
  transaction_id xid8 not null,
  recorded_at_ms bigint not null,
  workload_expires_at_ms bigint not null,
  response_expires_at_ms bigint not null,
  deadline_ms bigint not null,
  check (recorded_at_ms < deadline_ms and deadline_ms <= least(workload_expires_at_ms, response_expires_at_ms)),
  check ((action = 'field-plan') = (predecessor_operation_id is null)),
  check ((draft_version is null) = (draft_expires_at_ms is null)),
  check (action not in ('confirm-draft', 'consume') or draft_version is not null),
  check (action not in ('field-plan', 'submit-draft') or draft_version is null),
  primary key (company_id, flow_id, operation_id),
  unique (company_id, operation_id),
  unique (company_id, request_id),
  unique (company_id, flow_id, predecessor_operation_id),
  foreign key (company_id, flow_id)
    references opencharter_private.signing_verified_guest_flows (company_id, flow_id),
  foreign key (company_id, consent_receipt_id)
    references opencharter_private.signing_electronic_consents (company_id, receipt_id),
  foreign key (company_id, flow_id, predecessor_operation_id)
    references opencharter_private.signing_draft_transitions (company_id, flow_id, operation_id)
);

create unique index signing_draft_transitions_bootstrap_once
  on opencharter_private.signing_draft_transitions (company_id, consent_receipt_id) where action = 'field-plan';

create table opencharter_private.signing_draft_issuances (
  company_id uuid not null,
  flow_id uuid not null,
  operation_id uuid not null,
  issued_at_ms bigint not null,
  expires_at_ms bigint not null check (expires_at_ms > issued_at_ms),
  verifier text collate "C" not null check (verifier ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
  binding text collate "C" not null check (binding ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
  primary key (company_id, flow_id),
  foreign key (company_id, flow_id, operation_id)
    references opencharter_private.signing_draft_transitions (company_id, flow_id, operation_id)
);

alter table opencharter_private.signing_draft_transitions enable row level security;
alter table opencharter_private.signing_draft_transitions force row level security;
revoke all on opencharter_private.signing_draft_transitions from public, anon, authenticated, service_role, authenticator;
create policy signing_draft_transitions_read on opencharter_private.signing_draft_transitions for select using (false);
create policy signing_draft_transitions_create on opencharter_private.signing_draft_transitions for insert with check (false);
create policy signing_draft_transitions_change on opencharter_private.signing_draft_transitions for update using (false) with check (false);
create policy signing_draft_transitions_remove on opencharter_private.signing_draft_transitions for delete using (false);

alter table opencharter_private.signing_draft_issuances enable row level security;
alter table opencharter_private.signing_draft_issuances force row level security;
revoke all on opencharter_private.signing_draft_issuances from public, anon, authenticated, service_role, authenticator;
create policy signing_draft_issuances_read on opencharter_private.signing_draft_issuances for select using (false);
create policy signing_draft_issuances_create on opencharter_private.signing_draft_issuances for insert with check (false);
create policy signing_draft_issuances_change on opencharter_private.signing_draft_issuances for update using (false) with check (false);
create policy signing_draft_issuances_remove on opencharter_private.signing_draft_issuances for delete using (false);

create trigger signing_draft_transitions_keep_history
  before update or delete on opencharter_private.signing_draft_transitions
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_draft_transitions_keep_history_on_truncate
  before truncate on opencharter_private.signing_draft_transitions
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_draft_transitions enable always trigger signing_draft_transitions_keep_history;
alter table opencharter_private.signing_draft_transitions enable always trigger signing_draft_transitions_keep_history_on_truncate;

-- Read the active token only under the live authority lock, or within the
-- independent worker snapshot. A T113 acknowledgement is separate evidence.
create function opencharter_private.read_signing_draft_issuance(p_company uuid, p_flow uuid)
returns jsonb
language sql stable security invoker
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object(
    'draftVersion', t.draft_version,
    'token', jsonb_build_object('operationId', t.operation_id, 'requestId', t.request_id,
      'command', t.action, 'issuedAt', a.issued_at_ms, 'expiresAt', a.expires_at_ms,
      'checkedDraft', case when t.draft_version is not null then
        jsonb_build_object('version', t.draft_version, 'expiresAt', t.draft_expires_at_ms) end,
      'responseExpiresAt', t.response_expires_at_ms, 'verifier', a.verifier, 'binding', a.binding,
      'transaction', jsonb_build_object('xid', t.transaction_id::text,
        'loginRole', t.login_role, 'backendPid', t.backend_pid)))
  from opencharter_private.signing_draft_issuances as a
  join opencharter_private.signing_draft_transitions as t using (company_id, flow_id, operation_id)
  where (a.company_id, a.flow_id) = (p_company, p_flow);
$$;

-- T233 obtains T51/T206 locks in order, using separate live reads after
-- each wait. Its consent selection resolves all ordered grants and bars a
-- signer that already signed. Here the committed consent is required.
create function opencharter_private.lock_signing_draft_issuance(
  p_company uuid, p_origin text, p_proof_generation bigint, p_flow uuid,
  p_key_version bigint, p_principal uuid, p_session uuid,
  p_workload_deadline bigint, p_response_deadline bigint
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  scope jsonb;
  result jsonb;
  consent opencharter_private.signing_electronic_consents;
  notice opencharter_private.signing_guest_notice_audits;
  checked_ms bigint;
  deadline bigint;
begin
  scope := opencharter_private.lock_disclosed_signing_guest_command(
    p_company, p_origin, p_proof_generation, p_flow, p_key_version, p_principal, 'sign',
    p_session, p_workload_deadline, p_response_deadline, '{"command":"consent","version":1,"accepted":true}'::jsonb);
  if scope #>> '{review,mode}' is distinct from 'standard' then
    raise check_violation;
  end if;

  select a.* into strict notice
  from opencharter_private.signing_guest_notice_audits as a
  where (a.company_id, a.operation_id) = (p_company, (scope #>> '{receipt,operationId}')::uuid);
  -- Prior operations share the authenticated guest login. Each fixed
  -- operation may have a distinct effective executor.
  select c.* into strict consent
  from opencharter_private.signing_electronic_consents as c
  join opencharter_private.signing_envelope_recipients as a
    on (a.company_id, a.envelope_id, a.review_revision_id, a.assignment_id, a.principal_id, a.contact_version_id) =
       (c.company_id, c.envelope_id, c.review_revision_id, c.assignment_id, c.signer_principal_id, c.contact_version_id)
  join opencharter_private.signing_events as e
    on (e.company_id, e.envelope_id, e.review_revision_id, e.sequence, e.event_digest, e.event_type,
        e.principal_kind, e.principal_id, e.source_commitment, e.evidence_id, e.occurred_at) =
       (c.company_id, c.envelope_id, c.review_revision_id, c.event_sequence, c.event_digest, 'consented',
        'recipient', c.assignment_id, c.review_commitment, c.evidence_id, c.occurred_at)
  where (c.company_id, c.envelope_id, c.review_revision_id, c.review_revision_number, c.assignment_id,
        c.flow_id, c.session_id, c.disclosure_operation_id, c.service_principal_id, c.login_role,
        c.mode, c.purpose, c.verification_operation_id, c.review_commitment, c.review_expires_at) =
    (p_company, notice.envelope_id, notice.review_revision_id, notice.review_revision_number, notice.assignment_id,
      p_flow, p_session, notice.operation_id, p_principal, session_user,
      'standard', 'signing', (scope #>> '{locked,state,slot,operationId}')::uuid, notice.review_commitment, notice.review_expires_at)
    and a.role = 'signer' and c.assigned_documents = scope #> '{selection,documents}'
    and c.transaction_id <> notice.transaction_id and c.transaction_id is distinct from pg_current_xact_id_if_assigned()
    and c.event_sequence > notice.journal_count and c.event_sequence <= (scope #>> '{journal,count}')::integer
    and c.occurred_at >= date_trunc('milliseconds', notice.recorded_at, 'UTC');

  deadline := least(p_workload_deadline, p_response_deadline, notice.session_expires_at_ms, notice.authority_expires_at_ms,
    floor(extract(epoch from notice.review_expires_at) * 1000)::bigint);
  checked_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  if checked_ms >= deadline then
    raise check_violation;
  end if;
  result := jsonb_build_object(
    'locked', scope->'locked', 'checkedAt', scope #>> '{access,checkedAt}', 'journal', scope->'journal',
    'review', scope->'review', 'consentExecutionRole', consent.execution_role,
    'disclosure', jsonb_build_object(
      'companyId', p_company, 'flowId', p_flow, 'sessionId', p_session, 'operationId', notice.operation_id,
      'envelopeId', notice.envelope_id, 'reviewRevisionId', notice.review_revision_id,
      'reviewRevisionNumber', notice.review_revision_number, 'assignmentId', notice.assignment_id,
      'mode', notice.mode, 'purpose', notice.purpose, 'commitment', encode(notice.review_commitment, 'hex'),
      'expiresAt', scope #>> '{review,expiresAt}', 'policies', scope #> '{review,policies}',
      'journal', jsonb_build_object('count', notice.journal_count, 'head', encode(notice.journal_head, 'hex')),
      'verifiers', notice.verifiers, 'servicePrincipalId', p_principal,
      'transaction', jsonb_build_object('xid', notice.transaction_id::text, 'loginRole', notice.login_role, 'backendPid', notice.backend_pid),
      'executionRole', notice.execution_role,
      'workloadExpiresAt', notice.workload_expires_at_ms, 'responseExpiresAt', notice.response_expires_at_ms,
      'authorityExpiresAt', notice.authority_expires_at_ms, 'sessionExpiresAt', notice.session_expires_at_ms,
      'checkedAt', to_char(notice.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'recordedAt', to_char(notice.recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),
    'consent', jsonb_build_object(
      'companyId', p_company, 'envelopeId', consent.envelope_id, 'reviewRevisionId', consent.review_revision_id,
      'reviewRevisionNumber', consent.review_revision_number, 'mode', consent.mode, 'purpose', consent.purpose,
      'reviewCommitment', encode(consent.review_commitment, 'hex'), 'reviewExpiresAt', scope #>> '{review,expiresAt}',
      'assignmentId', consent.assignment_id, 'signerPrincipalId', consent.signer_principal_id,
      'contactVersionId', consent.contact_version_id, 'flowId', p_flow, 'sessionId', p_session,
      'verificationOperationId', consent.verification_operation_id, 'disclosureOperationId', notice.operation_id,
      'operationId', consent.operation_id, 'receiptId', consent.receipt_id, 'accepted', consent.accepted,
      'consentVersion', consent.consent_version, 'assignedDocuments', consent.assigned_documents,
      'evidenceId', consent.evidence_id, 'eventSequence', consent.event_sequence, 'eventDigest', encode(consent.event_digest, 'hex'),
      'occurredAt', to_char(consent.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'deadline', consent.deadline_ms, 'servicePrincipalId', p_principal,
      'transaction', jsonb_build_object('xid', consent.transaction_id::text, 'loginRole', consent.login_role, 'backendPid', consent.backend_pid)),
    'active', opencharter_private.read_signing_draft_issuance(p_company, p_flow));
  return result || jsonb_build_object('deadline', deadline,
    'scopeDigest', encode(sha256(convert_to((result - 'checkedAt' #- '{locked,checkedAt}')::text, 'UTF8')), 'hex'));
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing draft issuance contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing draft issuance requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing draft issuance unavailable' using errcode = '42501';
end;
$$;

-- The protected writer checks its executor and the slot before returning.
-- At COMMIT the guest login is back in effect. Only transition data and
-- physical transaction metadata may be used by this deferred check.
create function opencharter_private.check_signing_draft_commit()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  checked_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  if checked_ms < new.recorded_at_ms or checked_ms >= new.deadline_ms
    or (new.login_role, new.backend_pid, new.transaction_id)
      is distinct from (session_user, pg_backend_pid(), pg_current_xact_id_if_assigned())
  then
    raise check_violation;
  end if;
  return null;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing draft issuance contention' using errcode = '40001';
  when others then
    raise exception 'Signing draft issuance unavailable' using errcode = '42501';
end;
$$;

create constraint trigger signing_draft_transitions_check_commit after insert on opencharter_private.signing_draft_transitions
  deferrable initially deferred for each row execute function opencharter_private.check_signing_draft_commit();
alter table opencharter_private.signing_draft_transitions enable always trigger signing_draft_transitions_check_commit;

-- The caller does T248 and the full T79/T231 checks before calling. This
-- function matches that exact verdict against a fresh locked projection.
create function opencharter_private.apply_signing_draft_issuance(
  p_company uuid, p_origin text, p_proof_generation bigint, p_flow uuid,
  p_key_version bigint, p_principal uuid, p_session uuid,
  p_workload_deadline bigint, p_response_deadline bigint, p_verdict jsonb
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  live jsonb;
  physical jsonb;
  action text := p_verdict->>'action';
  token jsonb := p_verdict->'token';
  prior jsonb;
  active jsonb;
  checked_draft jsonb;
  transition opencharter_private.signing_draft_transitions;
  verified_at bigint;
  checked_ms bigint;
  token_deadline bigint;
  draft_deadline bigint;
  issuing boolean;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  if p_verdict is null or jsonb_typeof(p_verdict) <> 'object' or octet_length(p_verdict::text) > 2048
    or action is null or action collate "C" not in ('field-plan', 'submit-draft', 'confirm-draft', 'consume')
    or p_verdict - array['verified', 'action', 'command', 'operationId', 'requestId', 'scopeDigest', 'verifiedAt',
      'transaction', 'executionRole', 'workloadExpiresAt', 'responseExpiresAt', 'consentOperationId',
      'consentTransaction', 'predecessorOperationId', 'draftVersion', 'draftExpiresAt', 'token'] <> '{}'::jsonb
    or not p_verdict ?& array['verified', 'action', 'command', 'operationId', 'requestId', 'scopeDigest', 'verifiedAt',
      'transaction', 'executionRole', 'workloadExpiresAt', 'responseExpiresAt', 'consentOperationId',
      'consentTransaction', 'predecessorOperationId', 'draftVersion', 'draftExpiresAt', 'token']
    or p_verdict->'verified' is distinct from 'true'::jsonb
  then
    raise check_violation;
  end if;

  live := opencharter_private.lock_signing_draft_issuance(
    p_company, p_origin, p_proof_generation, p_flow, p_key_version, p_principal, p_session, p_workload_deadline, p_response_deadline);
  checked_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  physical := jsonb_build_object('xid', pg_current_xact_id()::text, 'loginRole', session_user, 'backendPid', pg_backend_pid());
  verified_at := (p_verdict->>'verifiedAt')::bigint;
  issuing := action <> 'consume';
  prior := live #> '{active,token}';
  draft_deadline := (p_verdict->>'draftExpiresAt')::bigint;
  checked_draft := case when action in ('confirm-draft', 'consume') then
    jsonb_build_object('version', p_verdict->>'draftVersion', 'expiresAt', draft_deadline)
    else 'null'::jsonb end;

  if p_verdict->'transaction' is distinct from physical
    or p_verdict->>'executionRole' is distinct from current_user::text
    or p_verdict->'workloadExpiresAt' is distinct from to_jsonb(p_workload_deadline)
    or p_verdict->'responseExpiresAt' is distinct from to_jsonb(p_response_deadline)
    or p_verdict->>'scopeDigest' is distinct from live->>'scopeDigest'
    or p_verdict->>'consentOperationId' is distinct from live #>> '{consent,operationId}'
    or p_verdict->'consentTransaction' is distinct from live #> '{consent,transaction}'
    or p_verdict->>'predecessorOperationId' is distinct from prior->>'operationId'
    or p_verdict->>'command' is distinct from
      (case action when 'field-plan' then 'consent' when 'submit-draft' then 'field-plan'
        when 'confirm-draft' then 'submit-draft' else 'confirm-draft' end)
    or prior->>'command' is distinct from nullif(p_verdict->>'command', 'consent')
    or (prior #>> '{transaction,xid}') = (physical->>'xid')
    or verified_at is null or verified_at > checked_ms or verified_at < checked_ms - 30000
    or p_response_deadline > verified_at + 30000
    or p_verdict->>'operationId' is null or p_verdict->>'requestId' is null
    or (p_verdict->>'operationId') collate "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or (p_verdict->>'requestId') collate "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or p_verdict->>'operationId' in (live #>> '{consent,operationId}', live #>> '{disclosure,operationId}',
      live #>> '{consent,verificationOperationId}')
    or (action = 'field-plan' and p_response_deadline > (live #>> '{consent,deadline}')::bigint)
    or (action in ('field-plan', 'submit-draft') and (p_verdict->>'draftVersion' is not null or draft_deadline is not null))
    or (action in ('confirm-draft', 'consume') and (
      p_verdict->>'draftVersion' is null or (p_verdict->>'draftVersion') collate "C" !~
        '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      or draft_deadline is null or draft_deadline <= checked_ms))
    or (action = 'consume' and checked_draft is distinct from prior->'checkedDraft')
  then
    raise check_violation;
  end if;
  if issuing then
    token_deadline := (token->>'expiresAt')::bigint;
    if token is distinct from jsonb_build_object(
      'operationId', p_verdict->>'operationId', 'requestId', p_verdict->>'requestId', 'transaction', physical,
      'responseExpiresAt', p_response_deadline, 'command', action, 'issuedAt', verified_at,
      'expiresAt', token_deadline, 'checkedDraft', checked_draft,
      'verifier', token->>'verifier', 'binding', token->>'binding')
      or token->>'binding' is null or token->>'verifier' is null
      or token_deadline is null or token_deadline > least(
        p_workload_deadline, (live #>> '{locked,state,authorityExpiresAt}')::bigint,
        (live #>> '{locked,state,session,expiresAt}')::bigint,
        floor(extract(epoch from (live #>> '{review,expiresAt}')::timestamptz) * 1000)::bigint,
        (prior->>'expiresAt')::bigint, draft_deadline
      )
    then
      raise check_violation;
    end if;
  elsif token is distinct from 'null'::jsonb then
    raise check_violation;
  end if;

  transition.company_id := p_company;
  transition.flow_id := p_flow;
  transition.operation_id := (p_verdict->>'operationId')::uuid;
  transition.request_id := (p_verdict->>'requestId')::uuid;
  transition.consent_receipt_id := (live #>> '{consent,receiptId}')::uuid;
  transition.predecessor_operation_id := (prior->>'operationId')::uuid;
  transition.action := action;
  transition.draft_version := (checked_draft->>'version')::uuid;
  transition.draft_expires_at_ms := (checked_draft->>'expiresAt')::bigint;
  transition.service_principal_id := p_principal;
  transition.login_role := session_user;
  transition.execution_role := current_user;
  transition.backend_pid := pg_backend_pid();
  transition.transaction_id := pg_current_xact_id();
  transition.recorded_at_ms := checked_ms;
  transition.workload_expires_at_ms := p_workload_deadline;
  transition.response_expires_at_ms := p_response_deadline;
  transition.deadline_ms := least((live->>'deadline')::bigint, (prior->>'expiresAt')::bigint, token_deadline, draft_deadline);

  if transition.deadline_ms <= checked_ms then
    raise check_violation;
  end if;
  set constraints opencharter_private.signing_draft_transitions_check_commit deferred;
  insert into opencharter_private.signing_draft_transitions select (transition).*;
  if prior is not null then
    delete from opencharter_private.signing_draft_issuances as a
    where (a.company_id, a.flow_id, a.operation_id) = (p_company, p_flow, transition.predecessor_operation_id);
    if not found then
      raise check_violation;
    end if;
  end if;
  if issuing then
    insert into opencharter_private.signing_draft_issuances
      (company_id, flow_id, operation_id, issued_at_ms, expires_at_ms, verifier, binding)
    values (p_company, p_flow, transition.operation_id, verified_at, token_deadline, token->>'verifier', token->>'binding');
  end if;
  active := opencharter_private.read_signing_draft_issuance(p_company, p_flow);
  if (issuing and active->'token' is distinct from token)
    or (not issuing and active is not null)
  then
    raise check_violation;
  end if;
  return jsonb_build_object('operationId', transition.operation_id, 'active', active);
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing draft issuance contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing draft issuance requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing draft issuance unavailable' using errcode = '42501';
end;
$$;

-- A later effect transaction can lock only its exact committed confirmation.
-- Applying the independently verified consume verdict removes it in that
-- transaction, so any rollback of the later effect restores the proof too.
create function opencharter_private.lock_signing_draft_confirmation(
  p_company uuid, p_origin text, p_proof_generation bigint, p_flow uuid,
  p_key_version bigint, p_principal uuid, p_session uuid,
  p_workload_deadline bigint, p_response_deadline bigint, p_operation uuid, p_draft_version uuid
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  live jsonb;
  checked_ms bigint;
begin
  live := opencharter_private.lock_signing_draft_issuance(
    p_company, p_origin, p_proof_generation, p_flow, p_key_version, p_principal, p_session, p_workload_deadline, p_response_deadline);
  checked_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  if p_operation is null or p_draft_version is null
    or (live #>> '{active,token,operationId}', live #>> '{active,draftVersion}', live #>> '{active,token,command}')
      is distinct from (p_operation::text, p_draft_version::text, 'confirm-draft')
    or (live #>> '{active,token,transaction,xid}')::xid8 is not distinct from pg_current_xact_id_if_assigned()
    or checked_ms >= least((live->>'deadline')::bigint, (live #>> '{active,token,expiresAt}')::bigint)
  then
    raise exception 'Signing draft issuance unavailable' using errcode = '42501';
  end if;
  return live;
end;
$$;

-- Retiring an exact owned proof grants no authority to look it up again.
-- In particular, a verified worker may retire after live authority is lost.
create function opencharter_private.retire_signing_draft_issuance(
  p_company uuid, p_flow uuid, p_principal uuid, p_session uuid, p_predecessor uuid,
  p_operation uuid, p_request uuid, p_reason text, p_deadline bigint
)
returns void
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  prior opencharter_private.signing_draft_transitions;
  checked_ms bigint;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  perform 1 from public.companies as c where c.id = p_company for update of c;
  if not found then
    raise check_violation;
  end if;
  select t.* into strict prior
  from opencharter_private.signing_draft_issuances as a
  join opencharter_private.signing_draft_transitions as t using (company_id, flow_id, operation_id)
  join opencharter_private.signing_electronic_consents as c
    on (c.company_id, c.receipt_id) = (t.company_id, t.consent_receipt_id)
  where (a.company_id, a.flow_id, a.operation_id, t.service_principal_id, t.login_role, c.session_id) =
    (p_company, p_flow, p_predecessor, p_principal, session_user, p_session)
    and t.transaction_id is distinct from pg_current_xact_id_if_assigned();
  checked_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  if p_reason is null or p_reason collate "C" not in ('edit', 'cancel', 'replace', 'revoke')
    or p_deadline is null or p_deadline <= checked_ms or p_deadline > checked_ms + 30000
  then
    raise check_violation;
  end if;
  set constraints opencharter_private.signing_draft_transitions_check_commit deferred;
  insert into opencharter_private.signing_draft_transitions (
    company_id, flow_id, operation_id, request_id, consent_receipt_id, predecessor_operation_id, action,
    draft_version, draft_expires_at_ms, service_principal_id, login_role, execution_role, backend_pid,
    transaction_id, recorded_at_ms, workload_expires_at_ms, response_expires_at_ms, deadline_ms
  ) values (p_company, p_flow, p_operation, p_request, prior.consent_receipt_id, p_predecessor, p_reason,
    prior.draft_version, prior.draft_expires_at_ms, p_principal, session_user, current_user, pg_backend_pid(), pg_current_xact_id(),
    checked_ms, p_deadline, p_deadline, p_deadline);
  delete from opencharter_private.signing_draft_issuances as a
    where (a.company_id, a.flow_id, a.operation_id) = (p_company, p_flow, p_predecessor);
  if not found then
    raise check_violation;
  end if;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing draft issuance contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing draft issuance requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing draft issuance unavailable' using errcode = '42501';
end;
$$;

revoke all on function
  opencharter_private.read_signing_draft_issuance(uuid, uuid),
  opencharter_private.lock_signing_draft_issuance(uuid, text, bigint, uuid, bigint, uuid, uuid, bigint, bigint),
  opencharter_private.apply_signing_draft_issuance(uuid, text, bigint, uuid, bigint, uuid, uuid, bigint, bigint, jsonb),
  opencharter_private.lock_signing_draft_confirmation(uuid, text, bigint, uuid, bigint, uuid, uuid, bigint, bigint, uuid, uuid),
  opencharter_private.retire_signing_draft_issuance(uuid, uuid, uuid, uuid, uuid, uuid, uuid, text, bigint),
  opencharter_private.check_signing_draft_commit()
from public, anon, authenticated, service_role, authenticator;
