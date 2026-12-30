-- The exact notice is recorded independently of document and signature history.
create table opencharter_private.signing_guest_notice_audits (
  company_id uuid not null,
  operation_id uuid not null,
  flow_id uuid not null,
  session_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  review_revision_number integer not null check (review_revision_number > 0),
  assignment_id uuid not null,
  service_principal_id uuid not null,
  login_role name not null,
  execution_role name not null,
  backend_pid integer not null check (backend_pid > 0),
  transaction_id xid8 not null,
  purpose text collate "C" not null,
  mode text collate "C" not null,
  review_commitment bytea not null check (octet_length(review_commitment) = 32),
  disclosure_version integer not null check (disclosure_version = 1),
  access_logging_version integer not null check (access_logging_version = 1),
  consent_version integer,
  retention_version integer,
  retention_days integer,
  journal_count integer not null check (journal_count > 0),
  journal_head bytea not null check (octet_length(journal_head) = 32),
  review_expires_at timestamptz not null check (isfinite(review_expires_at)),
  workload_expires_at_ms bigint not null,
  authority_expires_at_ms bigint not null,
  session_expires_at_ms bigint not null,
  response_expires_at_ms bigint not null,
  checked_at timestamptz not null check (isfinite(checked_at)),
  recorded_at timestamptz not null check (isfinite(recorded_at)),
  verifiers jsonb not null check (octet_length(verifiers::text) <= 1152),
  check (
    (purpose = 'sign' and mode in ('standard', 'sealed')
      and consent_version is not distinct from 1
      and retention_version is not null and retention_version > 0
      and retention_days is not null and retention_days > 0)
    or (purpose = 'view' and mode = 'standard'
      and num_nonnulls(consent_version, retention_version, retention_days) = 0)
  ),
  check (recorded_at >= checked_at and recorded_at < review_expires_at
    and floor(extract(epoch from recorded_at) * 1000) <
      least(workload_expires_at_ms, authority_expires_at_ms, session_expires_at_ms, response_expires_at_ms)),
  primary key (company_id, operation_id),
  unique (company_id, flow_id),
  unique (company_id, session_id),
  foreign key (company_id, flow_id)
    references opencharter_private.signing_verified_guest_flows (company_id, flow_id),
  foreign key (company_id, session_id)
    references opencharter_private.signing_verified_guest_flows (company_id, session_id),
  foreign key (company_id, envelope_id, review_revision_id, review_revision_number)
    references opencharter_private.signing_envelope_reviews (company_id, envelope_id, id, revision_number),
  foreign key (company_id, envelope_id, review_revision_id, assignment_id)
    references opencharter_private.signing_envelope_recipients (company_id, envelope_id, review_revision_id, assignment_id),
  foreign key (company_id, envelope_id, review_revision_id)
    references opencharter_private.signing_review_terms (company_id, envelope_id, review_revision_id),
  foreign key (company_id, envelope_id, journal_count, journal_head)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest)
);

alter table opencharter_private.signing_guest_notice_audits enable row level security;
alter table opencharter_private.signing_guest_notice_audits force row level security;
revoke all on opencharter_private.signing_guest_notice_audits
  from public, anon, authenticated, service_role, authenticator;

create policy signing_guest_notice_audits_read on opencharter_private.signing_guest_notice_audits for select using (false);
create policy signing_guest_notice_audits_create on opencharter_private.signing_guest_notice_audits for insert with check (false);
create policy signing_guest_notice_audits_change on opencharter_private.signing_guest_notice_audits for update using (false) with check (false);
create policy signing_guest_notice_audits_remove on opencharter_private.signing_guest_notice_audits for delete using (false);

create trigger signing_guest_notice_audits_keep_history
  before update or delete on opencharter_private.signing_guest_notice_audits
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_guest_notice_audits_keep_history_on_truncate
  before truncate on opencharter_private.signing_guest_notice_audits
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_guest_notice_audits enable always trigger signing_guest_notice_audits_keep_history;
alter table opencharter_private.signing_guest_notice_audits enable always trigger signing_guest_notice_audits_keep_history_on_truncate;

-- Call with the T206 locks held. The envelope lock also fences T10 appends.
-- Keep the worker projection free of principal, contact and evidence records.
create function opencharter_private.read_locked_signing_guest_notice(p_locked jsonb)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  target jsonb := p_locked #> '{state,slot,source,challenge,scope}';
  company uuid := (target->>'companyId')::uuid;
  envelope uuid := (target->>'envelopeId')::uuid;
  revision uuid := (target->>'reviewRevisionId')::uuid;
  assignment uuid := (target->>'assignmentId')::uuid;
  reviewed record;
  grants jsonb;
begin
  select t.review_revision_number, t.mode, t.expires_at, t.disclosure_version, t.access_logging_version,
    t.electronic_consent_version, t.private_evidence_retention_version, p.retention_days,
    r.review_commitment, e.journal_head_sequence, e.journal_head_digest
  into strict reviewed
  from opencharter_private.signing_envelopes as e
  join opencharter_private.signing_envelope_reviews as r
    on (r.company_id, r.envelope_id, r.id, r.revision_number) =
      (e.company_id, e.id, e.current_review_revision_id, e.current_review_revision_number)
  join opencharter_private.signing_review_terms as t
    on (t.company_id, t.envelope_id, t.review_revision_id, t.review_revision_number, t.purpose, t.mode) =
      (r.company_id, r.envelope_id, r.id, r.revision_number, e.purpose, e.mode)
  join opencharter_private.signing_envelope_recipients as a
    on (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number, a.purpose, a.mode) =
      (t.company_id, t.envelope_id, t.review_revision_id, t.review_revision_number, t.purpose, t.mode)
  left join opencharter_private.signing_review_policy_versions as p
    on (p.company_id, p.purpose, p.mode, p.kind, p.version) =
      (t.company_id, t.purpose, t.mode, t.private_evidence_retention_kind, t.private_evidence_retention_version)
  where (e.company_id, e.id, r.id, a.assignment_id) = (company, envelope, revision, assignment)
    and (target->>'purpose', t.purpose, a.role) in
      (('sign', 'signing', 'signer'), ('view', 'secure-send', 'viewer'))
    and t.disclosure_version = 1 and t.access_logging_version = 1
    and e.journal_head_sequence is not null
    and ((t.purpose = 'secure-send' and t.mode = 'standard' and t.electronic_consent_version is null
      and t.private_evidence_retention_version is null)
      or (t.purpose = 'signing' and t.electronic_consent_version = 1 and p.retention_days > 0));

  select jsonb_agg(jsonb_build_object('documentId', d.document_id,
    'documentVersionId', d.document_version_id, 'access', g.access) order by d.document_slot)
  into grants
  from opencharter_private.signing_envelope_document_grants as g
  join opencharter_private.signing_envelope_documents as d
    on (d.company_id, d.envelope_id, d.review_revision_id, d.review_revision_number, d.document_id, d.document_version_id, d.mode) =
      (g.company_id, g.envelope_id, g.review_revision_id, g.review_revision_number, g.document_id, g.document_version_id, g.mode)
  where (g.company_id, g.envelope_id, g.review_revision_id, g.review_revision_number, g.assignment_id) =
    (company, envelope, revision, reviewed.review_revision_number, assignment);

  -- T229 uses the eight-document reviewed PDF processing profile.
  if grants is null or jsonb_array_length(grants) not between 1 and 8 then
    raise check_violation;
  end if;

  return target || jsonb_build_object(
    'reviewRevisionNumber', reviewed.review_revision_number,
    'commitment', encode(reviewed.review_commitment, 'hex'),
    'mode', reviewed.mode,
    'expiresAt', to_char(reviewed.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'policies', jsonb_build_object('disclosure', reviewed.disclosure_version, 'accessLogging', reviewed.access_logging_version,
      'consent', reviewed.electronic_consent_version, 'retention', reviewed.private_evidence_retention_version,
      'retentionDays', reviewed.retention_days),
    'documents', grants,
    'journal', jsonb_build_object('count', reviewed.journal_head_sequence, 'head', encode(reviewed.journal_head_digest, 'hex'))
  );
end;
$$;

create function opencharter_private.check_signing_guest_notice_verifiers(p_scope jsonb, p_verifiers jsonb, p_locked jsonb)
returns void
language plpgsql immutable security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  pattern constant text := '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$';
  v record;
  seen text[];
begin
  if p_verifiers is null or octet_length(p_verifiers::text) > 1152
    or jsonb_typeof(p_verifiers) <> 'object'
    or (p_verifiers - array['binding', 'documents', 'consent']) <> '{}'::jsonb
    or not (p_verifiers ?& array['binding', 'documents', 'consent'])
    or jsonb_typeof(p_verifiers->'binding') <> 'string'
    or (p_verifiers->>'binding') collate "C" !~ pattern
    or jsonb_typeof(p_verifiers->'documents') <> 'array'
  then
    raise check_violation;
  end if;
  if jsonb_array_length(p_verifiers->'documents') <> jsonb_array_length(p_scope->'documents')
    or (case when p_scope->>'purpose' = 'sign'
      then jsonb_typeof(p_verifiers->'consent') <> 'string' or (p_verifiers->>'consent') collate "C" !~ pattern
      else p_verifiers->'consent' <> 'null'::jsonb
    end)
  then
    raise check_violation;
  end if;

  seen := array_remove(array[p_locked #>> '{state,session,verifier}', p_locked #>> '{durable,tabVerifier}',
    p_locked #>> '{durable,open-notice}', p_locked #>> '{durable,logout}', p_verifiers->>'consent'], null);
  if (p_verifiers->>'binding') collate "C" = any(seen)
    or (p_verifiers->>'consent') collate "C" = any(seen[1:4])
  then
    raise check_violation;
  end if;
  seen := seen || array[p_verifiers->>'binding'];

  for v in
    select proofs.item, grants.item->>'access' as access
    from jsonb_array_elements(p_verifiers->'documents') with ordinality as proofs(item, ordinal)
    join jsonb_array_elements(p_scope->'documents') with ordinality as grants(item, ordinal) using (ordinal)
  loop
    if jsonb_typeof(v.item) <> 'object' or v.item - array['preview', 'download'] <> '{}'::jsonb
      or not (v.item ?& array['preview', 'download'])
      or jsonb_typeof(v.item->'preview') <> 'string' or (v.item->>'preview') collate "C" !~ pattern
      or (case when v.access = 'preview-and-download'
        then jsonb_typeof(v.item->'download') <> 'string' or (v.item->>'download') collate "C" !~ pattern
        else v.item->'download' <> 'null'::jsonb
      end)
      or (v.item->>'preview') collate "C" = any(seen)
      or (v.item->>'download') collate "C" = any(seen)
      or (v.item->>'preview') collate "C" = (v.item->>'download') collate "C"
    then
      raise check_violation;
    end if;
    seen := seen || array_remove(array[v.item->>'preview', v.item->>'download'], null);
  end loop;
end;
$$;

-- The T184 overlay is transaction-only. The prepared projection digest also
-- binds the T206 keyed state, and keeps the exact ordered grant projection transient.
create function opencharter_private.prepare_verified_signing_guest_notice(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text,
  p_session_id uuid, p_workload_expires_at_ms bigint, p_response_expires_at_ms bigint, p_operation_id uuid
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  locked jsonb;
  scope jsonb;
  proof_check jsonb;
  checked_at timestamptz;
begin
  locked := opencharter_private.lock_verified_signing_guest_session(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_active_credential_key_version,
    p_service_principal_id, p_purpose, 'open-notice', p_session_id, p_workload_expires_at_ms);

  if p_operation_id is null or p_operation_id::text collate "C" !~
      '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or p_operation_id = (locked #>> '{state,slot,operationId}')::uuid
    or p_response_expires_at_ms is null or p_response_expires_at_ms not between 1 and 9007199254740991
    or exists (
      select 1 from opencharter_private.signing_guest_notice_audits as a
      where a.company_id = p_company_id
        and (a.flow_id = p_flow_id or a.session_id = p_session_id or a.operation_id = p_operation_id)
    )
  then
    raise check_violation;
  end if;

  scope := opencharter_private.read_locked_signing_guest_notice(locked);
  checked_at := clock_timestamp();
  if checked_at >= (scope->>'expiresAt')::timestamptz
    or floor(extract(epoch from checked_at) * 1000) not between (locked->>'checkedAt')::bigint
      and least((locked #>> '{state,authorityExpiresAt}')::bigint, (locked #>> '{state,session,expiresAt}')::bigint,
        p_response_expires_at_ms) - 1
  then
    raise check_violation;
  end if;

  proof_check := jsonb_build_object(
    'stage', 'verified', 'command', 'open-notice', 'operationId', p_operation_id,
    'companyId', p_company_id, 'flowId', p_flow_id, 'sessionId', p_session_id,
    'backendPid', pg_backend_pid(), 'xid', pg_current_xact_id()::text,
    'loginRole', session_user, 'executionRole', current_user, 'principal', p_service_principal_id,
    'workloadExpiresAt', p_workload_expires_at_ms, 'responseExpiresAt', p_response_expires_at_ms,
    'checkedAt', to_char(checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'projection', encode(sha256(convert_to(jsonb_build_array(locked - 'checkedAt', scope)::text, 'UTF8')), 'hex')
  );

  update opencharter_private.signing_code_entry_current as c set pending = proof_check
  where (c.company_id, c.flow_id) = (p_company_id, p_flow_id)
    and c.retired_at is not null and c.pending is null;
  if not found then
    raise check_violation;
  end if;
  return locked || jsonb_build_object('noticeScope', scope, 'proofCheck', proof_check);
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing guest notice contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing guest notice requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing guest notice unavailable' using errcode = '42501';
end;
$$;

-- Consume the exact finish frame after insert RLS and foreign keys. The
-- retired overlay's deferred guard rejects preparation-only commits.
create function opencharter_private.check_signing_guest_notice_insert()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  checked_at timestamptz := clock_timestamp();
begin
  if current_setting('transaction_isolation') <> 'read committed'
    or (new.backend_pid, new.login_role, new.execution_role) is distinct from (pg_backend_pid(), session_user, current_user)
    or new.transaction_id is distinct from pg_current_xact_id_if_assigned()
    or checked_at < new.recorded_at or checked_at >= new.review_expires_at
    or floor(extract(epoch from checked_at) * 1000) >=
      least(new.workload_expires_at_ms, new.authority_expires_at_ms, new.session_expires_at_ms, new.response_expires_at_ms)
  then
    raise check_violation;
  end if;

  update opencharter_private.signing_code_entry_current as c set pending = null
  where (c.company_id, c.flow_id) = (new.company_id, new.flow_id)
    and c.retired_at is not null and c.pending = jsonb_build_object(
      'command', 'record-open-notice', 'receipt', encode(sha256(convert_to(to_jsonb(new)::text, 'UTF8')), 'hex'));
  if not found then
    raise check_violation;
  end if;
  return null;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing guest notice contention' using errcode = '40001';
  when others then
    raise exception 'Signing guest notice unavailable' using errcode = '42501';
end;
$$;

create trigger signing_guest_notice_audits_check after insert on opencharter_private.signing_guest_notice_audits
  for each row execute function opencharter_private.check_signing_guest_notice_insert();
alter table opencharter_private.signing_guest_notice_audits enable always trigger signing_guest_notice_audits_check;

create function opencharter_private.finish_verified_signing_guest_notice(
  p_company_id uuid, p_origin text, p_active_proof_key_generation bigint, p_flow_id uuid,
  p_active_credential_key_version bigint, p_service_principal_id uuid, p_purpose text,
  p_session_id uuid, p_workload_expires_at_ms bigint, p_response_expires_at_ms bigint, p_operation_id uuid, p_verdict jsonb
)
returns jsonb
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  xid xid8 := pg_current_xact_id_if_assigned();
  proof_check jsonb;
  locked jsonb;
  scope jsonb;
  receipt opencharter_private.signing_guest_notice_audits;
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
      proof_check->>'workloadExpiresAt', proof_check->>'responseExpiresAt')
    is distinct from ('verified', 'open-notice', p_operation_id::text, p_company_id::text, p_flow_id::text,
      p_session_id::text, pg_backend_pid()::text, xid::text, session_user::text, current_user::text,
      p_service_principal_id::text, p_workload_expires_at_ms::text, p_response_expires_at_ms::text)
  then
    raise check_violation;
  end if;

  -- T206 requires an empty overlay. A failed finish restores the preparation
  -- within this transaction, so the worker must roll back on any rejection.
  update opencharter_private.signing_code_entry_current as c set pending = null
  where (c.company_id, c.flow_id, c.pending) = (p_company_id, p_flow_id, proof_check);
  if not found then
    raise check_violation;
  end if;
  locked := opencharter_private.lock_verified_signing_guest_session(
    p_company_id, p_origin, p_active_proof_key_generation, p_flow_id, p_active_credential_key_version,
    p_service_principal_id, p_purpose, 'open-notice', p_session_id, p_workload_expires_at_ms);
  scope := opencharter_private.read_locked_signing_guest_notice(locked);

  if proof_check->>'projection' is distinct from
      encode(sha256(convert_to(jsonb_build_array(locked - 'checkedAt', scope)::text, 'UTF8')), 'hex')
    or p_verdict is distinct from proof_check || jsonb_build_object(
      'verified', true, 'review', scope - 'journal',
      'progress', jsonb_build_object('scope', scope - 'journal', 'journal', scope->'journal',
        'stage', case p_purpose when 'sign' then 'individual-signing' else 'viewer-only' end,
        'eligible', true),
      'verifiers', p_verdict->'verifiers')
  then
    raise check_violation;
  end if;
  perform opencharter_private.check_signing_guest_notice_verifiers(scope, p_verdict->'verifiers', locked);
  if exists (
    select 1 from opencharter_private.signing_guest_notice_audits as a
    where a.company_id = p_company_id and a.verifiers->>'binding' = p_verdict #>> '{verifiers,binding}'
  ) then
    raise check_violation;
  end if;

  receipt.company_id := p_company_id;
  receipt.operation_id := p_operation_id;
  receipt.flow_id := p_flow_id;
  receipt.session_id := p_session_id;
  receipt.envelope_id := (scope->>'envelopeId')::uuid;
  receipt.review_revision_id := (scope->>'reviewRevisionId')::uuid;
  receipt.review_revision_number := (scope->>'reviewRevisionNumber')::integer;
  receipt.assignment_id := (scope->>'assignmentId')::uuid;
  receipt.service_principal_id := p_service_principal_id;
  receipt.login_role := session_user;
  receipt.execution_role := current_user;
  receipt.backend_pid := pg_backend_pid();
  receipt.transaction_id := xid;
  receipt.purpose := p_purpose;
  receipt.mode := scope->>'mode';
  receipt.review_commitment := decode(scope->>'commitment', 'hex');
  receipt.disclosure_version := (scope #>> '{policies,disclosure}')::integer;
  receipt.access_logging_version := (scope #>> '{policies,accessLogging}')::integer;
  receipt.consent_version := (scope #>> '{policies,consent}')::integer;
  receipt.retention_version := (scope #>> '{policies,retention}')::integer;
  receipt.retention_days := (scope #>> '{policies,retentionDays}')::integer;
  receipt.journal_count := (scope #>> '{journal,count}')::integer;
  receipt.journal_head := decode(scope #>> '{journal,head}', 'hex');
  receipt.review_expires_at := (scope->>'expiresAt')::timestamptz;
  receipt.workload_expires_at_ms := p_workload_expires_at_ms;
  receipt.authority_expires_at_ms := (locked #>> '{state,authorityExpiresAt}')::bigint;
  receipt.session_expires_at_ms := (locked #>> '{state,session,expiresAt}')::bigint;
  receipt.response_expires_at_ms := p_response_expires_at_ms;
  receipt.checked_at := (proof_check->>'checkedAt')::timestamptz;
  receipt.recorded_at := clock_timestamp();
  receipt.verifiers := p_verdict->'verifiers';

  if floor(extract(epoch from receipt.recorded_at) * 1000) < (locked->>'checkedAt')::bigint then
    raise check_violation;
  end if;

  update opencharter_private.signing_code_entry_current as c set pending = jsonb_build_object(
    'command', 'record-open-notice', 'receipt', encode(sha256(convert_to(to_jsonb(receipt)::text, 'UTF8')), 'hex'))
  where (c.company_id, c.flow_id) = (p_company_id, p_flow_id) and c.retired_at is not null and c.pending is null;
  if not found then
    raise check_violation;
  end if;

  insert into opencharter_private.signing_guest_notice_audits select (receipt).*;
  set constraints opencharter_private.signing_code_entry_current_no_pending_commit immediate;
  set constraints opencharter_private.signing_code_entry_current_no_pending_commit deferred;

  if clock_timestamp() >= receipt.review_expires_at
    or floor(extract(epoch from clock_timestamp()) * 1000) >= least(
      receipt.authority_expires_at_ms, receipt.session_expires_at_ms, receipt.response_expires_at_ms)
  then
    raise check_violation;
  end if;
  return '{"status":"recorded"}'::jsonb;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing guest notice contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing guest notice requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing guest notice unavailable' using errcode = '42501';
end;
$$;

revoke all on function
  opencharter_private.read_locked_signing_guest_notice(jsonb),
  opencharter_private.check_signing_guest_notice_verifiers(jsonb, jsonb, jsonb),
  opencharter_private.check_signing_guest_notice_insert(),
  opencharter_private.prepare_verified_signing_guest_notice(uuid, text, bigint, uuid, bigint, uuid, text, uuid, bigint, bigint, uuid),
  opencharter_private.finish_verified_signing_guest_notice(uuid, text, bigint, uuid, bigint, uuid, text, uuid, bigint, bigint, uuid, jsonb)
from public, anon, authenticated, service_role, authenticator;
