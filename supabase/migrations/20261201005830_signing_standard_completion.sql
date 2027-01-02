-- Publish one immutable standard set and close its exact pending board consent.
create table opencharter_private.signing_standard_completion_proofs (
  company_id uuid not null,
  decision_id uuid not null,
  phase text collate "C" not null check (phase in ('prepare', 'finish')),
  backend_pid integer not null check (backend_pid > 0),
  transaction_id xid8 not null,
  login_role name not null,
  execution_role name not null,
  statement_digest bytea not null check (octet_length(statement_digest) = 32),
  request_digest bytea not null check (octet_length(request_digest) = 32),
  admission_id uuid not null,
  permit_id uuid not null,
  verifier_login name not null,
  verifier_role name not null,
  verifier_transaction_id xid8 not null,
  verified_at timestamptz not null check (isfinite(verified_at)),
  primary key (company_id, decision_id, phase, backend_pid, transaction_id, login_role, execution_role),
  unique (company_id, phase, admission_id),
  unique (company_id, phase, permit_id),
  foreign key (company_id, decision_id)
    references opencharter_private.signing_standard_seal_decisions (company_id, decision_id),
  check (admission_id <> permit_id and login_role <> execution_role
    and verifier_login not in (login_role, execution_role)
    and verifier_role not in (login_role, execution_role)
    and verifier_transaction_id <> transaction_id)
);

-- Persist the ordered checked references. The private custodian keeps the
-- already encrypted frames in immutable storage and requires this set's
-- committed certificate before treating them as published.
create table opencharter_private.signing_standard_completion_sets (
  company_id uuid not null,
  completion_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  decision_id uuid not null,
  assembly_audit_id uuid not null,
  approval_id uuid,
  subject_id uuid,
  approval_revision_number integer,
  approval_revision_id uuid,
  certificate_resource_id uuid not null,
  certificate_version_id uuid not null,
  key_version bigint not null,
  outputs jsonb not null check (jsonb_typeof(outputs) = 'array' and octet_length(outputs::text) <= 8192),
  event_sequence integer not null check (event_sequence between 1 and 32768),
  event_digest bytea not null,
  event_time timestamptz not null check (isfinite(event_time)),
  backend_pid integer not null,
  transaction_id xid8 not null unique,
  login_role name not null,
  execution_role name not null,
  admission_id uuid not null,
  permit_id uuid not null,
  decided_at timestamptz not null check (isfinite(decided_at)),
  commit_deadline_ms bigint not null,
  proof_phase text collate "C" generated always as ('prepare'::text) stored,
  primary key (company_id, completion_id),
  unique (company_id, envelope_id),
  unique (company_id, decision_id),
  unique (company_id, assembly_audit_id),
  unique (company_id, approval_id),
  unique (company_id, certificate_resource_id),
  unique (company_id, certificate_version_id),
  unique (company_id, approval_id, subject_id, approval_revision_number, approval_revision_id, completion_id),
  foreign key (company_id, decision_id, envelope_id, review_revision_id)
    references opencharter_private.signing_standard_seal_decisions
      (company_id, decision_id, envelope_id, review_revision_id),
  foreign key (company_id, decision_id, assembly_audit_id)
    references opencharter_private.signing_standard_issuance_steps (company_id, decision_id, step_id),
  foreign key (company_id, approval_id, subject_id, approval_revision_number, approval_revision_id)
    references opencharter_private.governance_consent_approval_revisions
      (company_id, approval_id, subject_id, revision_number, id),
  foreign key (company_id, envelope_id, event_sequence, event_digest)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest),
  foreign key (company_id, decision_id, proof_phase, backend_pid, transaction_id, login_role, execution_role)
    references opencharter_private.signing_standard_completion_proofs
      (company_id, decision_id, phase, backend_pid, transaction_id, login_role, execution_role),
  check (num_nonnulls(approval_id, subject_id, approval_revision_number, approval_revision_id) in (0, 4)
    and key_version > 0 and certificate_resource_id <> certificate_version_id
    and floor(extract(epoch from decided_at) * 1000) < commit_deadline_ms)
);

-- Keep the original pending and withdrawn rules. The signed state is
-- possible only with an exact bound publication for its pending predecessor.
alter table opencharter_private.governance_consent_approval_revisions
  drop constraint governance_consent_revision_commitment,
  add constraint governance_consent_revision_commitment check (
    (state = 'pending' and content_commitment is not null and octet_length(content_commitment) = 32)
    or (state in ('withdrawn', 'signed') and content_commitment is null)
  ),
  add column signed_completion_id uuid generated always as (
    case when state = 'signed' then id end
  ) stored,
  add constraint governance_consent_signed_completion_fkey
    foreign key (company_id, approval_id, subject_id, predecessor_number, predecessor_id, signed_completion_id)
    references opencharter_private.signing_standard_completion_sets
      (company_id, approval_id, subject_id, approval_revision_number, approval_revision_id, completion_id);

create table opencharter_private.signing_standard_completion_certificates (
  company_id uuid not null,
  completion_id uuid not null,
  signed_revision_id uuid,
  decision_id uuid not null,
  wrapper jsonb not null check (jsonb_typeof(wrapper) = 'object' and octet_length(wrapper::text) <= 350000),
  backend_pid integer not null,
  transaction_id xid8 not null unique,
  login_role name not null,
  execution_role name not null,
  decided_at timestamptz not null check (isfinite(decided_at)),
  commit_deadline_ms bigint not null,
  proof_phase text collate "C" generated always as ('finish'::text) stored,
  primary key (company_id, completion_id),
  foreign key (company_id, decision_id, proof_phase, backend_pid, transaction_id, login_role, execution_role)
    references opencharter_private.signing_standard_completion_proofs
      (company_id, decision_id, phase, backend_pid, transaction_id, login_role, execution_role),
  foreign key (company_id, completion_id)
    references opencharter_private.signing_standard_completion_sets (company_id, completion_id),
  foreign key (company_id, signed_revision_id)
    references opencharter_private.governance_consent_approval_revisions (company_id, id),
  check ((signed_revision_id is null or signed_revision_id = completion_id)
    and floor(extract(epoch from decided_at) * 1000) < commit_deadline_ms)
);

-- A bare commit after the first call cannot keep the tentative event, since
-- its checkpoint requires the second call's authenticated certificate.
alter table opencharter_private.signing_standard_completion_sets
  add constraint signing_standard_completion_requires_certificate
    foreign key (company_id, completion_id)
    references opencharter_private.signing_standard_completion_certificates (company_id, completion_id)
    deferrable initially deferred;

do $$
declare
  target regclass;
begin
  foreach target in array array[
    'opencharter_private.signing_standard_completion_proofs',
    'opencharter_private.signing_standard_completion_sets',
    'opencharter_private.signing_standard_completion_certificates'
  ]::regclass[] loop
    execute format('alter table %s enable row level security', target);
    execute format('alter table %s force row level security', target);
    execute format('revoke all on %s from public, anon, authenticated, service_role, authenticator', target);
    execute format('create policy deny_read on %s for select using (false)', target);
    execute format('create policy deny_create on %s for insert with check (false)', target);
    execute format('create policy deny_change on %s for update using (false) with check (false)', target);
    execute format('create policy deny_remove on %s for delete using (false)', target);
    execute format('create trigger keep_history before update or delete on %s
      for each row execute function opencharter_private.reject_history_mutation()', target);
    execute format('create trigger keep_history_on_truncate before truncate on %s
      for each statement execute function opencharter_private.reject_history_mutation()', target);
    execute format('alter table %s enable always trigger keep_history', target);
    execute format('alter table %s enable always trigger keep_history_on_truncate', target);
  end loop;
end;
$$;

create trigger stamp_proof before insert on opencharter_private.signing_standard_completion_proofs
  for each row execute function opencharter_private.stamp_signing_standard_seal_proof();
alter table opencharter_private.signing_standard_completion_proofs enable always trigger stamp_proof;

-- T266. This deferred invoker runs as the execute-only login. Complete all
-- protected relation checks in the executor before returning to that login.
create function opencharter_private.check_signing_standard_completion_commit()
returns trigger language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  checked_at timestamptz := clock_timestamp();
begin
  if (current_query() collate "C" ~* '^[[:space:]]*commit[[:space:]]*;?[[:space:]]*$') is distinct from true
    or (new.login_role, new.backend_pid, new.transaction_id) is distinct from
      (session_user, pg_backend_pid(), pg_current_xact_id_if_assigned())
    or checked_at < new.decided_at
    or floor(extract(epoch from checked_at) * 1000) >= new.commit_deadline_ms
  then
    raise check_violation;
  end if;
  return null;
exception when others then
  raise exception 'Signing standard completion unavailable' using errcode = '42501';
end;
$$;

create constraint trigger signing_standard_completion_check_commit
  after insert on opencharter_private.signing_standard_completion_certificates
  deferrable initially deferred for each row
  execute function opencharter_private.check_signing_standard_completion_commit();
alter table opencharter_private.signing_standard_completion_certificates
  enable always trigger signing_standard_completion_check_commit;

create or replace function opencharter_private.check_governance_consent_revision()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  -- The service acquires this lock before reading state. This backstop fails
  -- fast on contention because a direct inserter may already hold FK locks.
  perform 1 from public.companies as c where c.id = new.company_id for update of c nowait;

  perform 1 from public.memberships as m
  where (m.company_id, m.user_id, m.id, m.updated_at) =
    (new.company_id, new.actor_id, new.actor_membership_id, new.actor_membership_updated_at)
    and m.role = 'admin'
  for share of m;
  if not found then
    raise exception 'Exact Governance consent administrator grant unavailable'
      using errcode = '23503', constraint = 'governance_consent_current_admin';
  end if;

  if exists (
    select 1 from opencharter_private.governance_consent_approval_revisions as prior
    where (prior.company_id, prior.approval_id, prior.subject_id, prior.revision_number, prior.id) =
      (new.company_id, new.approval_id, new.subject_id, new.predecessor_number, new.predecessor_id)
      and (prior.created_at > new.created_at or prior.state = 'signed'
        or (new.state in ('withdrawn', 'signed') and prior.state <> 'pending'))
  ) then
    raise exception 'Invalid Governance consent revision transition'
      using errcode = '23514', constraint = 'governance_consent_revision_transition';
  end if;

  return null;
end;
$$;

-- A separate verifier authenticates the exact bound frame and command in
-- both phases. It verifies T66/T79, T231, the current T258 permit and T261
-- measurements before prepare, then authenticates the T246 wrapper at finish.
create function opencharter_private.require_signing_standard_completion_proof(
  p_approved opencharter_private.signing_standard_seal_decisions, p_phase text,
  p_request bytea, p_admission uuid, p_permit uuid
)
returns timestamptz language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  attested_at timestamptz;
begin
  select v.verified_at into strict attested_at
  from opencharter_private.signing_standard_completion_proofs as v
  where (v.company_id, v.decision_id, v.phase, v.backend_pid, v.transaction_id,
      v.login_role, v.execution_role, v.admission_id, v.permit_id) =
    (p_approved.company_id, p_approved.decision_id, p_phase, pg_backend_pid(), pg_current_xact_id(),
      session_user, current_user, p_admission, p_permit)
    and v.statement_digest = sha256(convert_to(btrim(current_query(), E' \t\r\n;'), 'UTF8'))
    and v.request_digest = sha256(p_request)
    and v.verified_at >= p_approved.decided_at
    and not exists (
      select from opencharter_private.signing_standard_seal_observations as h
      where (h.company_id, h.decision_id) = (v.company_id, v.decision_id)
        and (v.verifier_login in (h.observer_login, h.observer_role)
          or v.verifier_role in (h.observer_login, h.observer_role))
    );
  return attested_at;
end;
$$;

create function opencharter_private.prepare_signing_standard_completion(p_request bytea)
returns jsonb language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  request_text text;
  request jsonb;
  profile jsonb;
  permit jsonb;
  certificate jsonb;
  outputs jsonb;
  release_set jsonb;
  old_checkpoint jsonb;
  approval_binding jsonb;
  request_count integer;
  request_head bytea;
  checked_ms bigint;
  token_end_ms bigint;
  token_start_ms bigint;
  workload_end_ms bigint;
  requested_commit_ms bigint;
  admitted_ms bigint;
  permit_ms bigint;
  admission_end_ms bigint;
  permit_end_ms bigint;
  attested_at timestamptz;
  latest_event timestamptz;
  review_commitment bytea;
  approved opencharter_private.signing_standard_seal_decisions;
  assembly opencharter_private.signing_standard_issuance_steps;
  staged opencharter_private.signing_standard_completion_sets;
  maximum_ms constant bigint := 253402300799999;
  hex_digest constant text := '^[0-9a-f]{64}$';
  zero_id constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  perform opencharter_private.assert_signing_guest_transaction_open();
  if p_request is null or octet_length(p_request) not between 1 and 16384 then
    raise check_violation;
  end if;
  request_text := convert_from(p_request, 'UTF8');
  if request_text is not json object with unique keys then
    raise check_violation;
  end if;
  request := request_text::jsonb;
  if (request - array['companyId', 'decisionId', 'attemptId', 'manifestSha256',
      'certificateGeneration', 'supervisorEpoch', 'assemblyAuditId', 'operationId', 'ownerId',
      'operationAdmissionId', 'operationExpiresAtMs', 'authProfile', 'tokenExpiresAtMs',
      'tokenNotBeforeMs', 'workloadDeadlineMs', 'commitDeadlineMs', 'admission', 'journal',
      'approval', 'certificateResourceId', 'certificateVersionId', 'outputs']) <> '{}'::jsonb
    or not (request ?& array['tokenNotBeforeMs', 'approval'])
  then
    raise check_violation;
  end if;

  staged.company_id := (request->>'companyId')::uuid;
  staged.decision_id := (request->>'decisionId')::uuid;
  staged.assembly_audit_id := (request->>'assemblyAuditId')::uuid;
  staged.certificate_resource_id := (request->>'certificateResourceId')::uuid;
  staged.certificate_version_id := (request->>'certificateVersionId')::uuid;
  staged.backend_pid := pg_backend_pid();
  staged.transaction_id := pg_current_xact_id();
  staged.login_role := session_user;
  staged.execution_role := current_user;
  staged.completion_id := gen_random_uuid();
  profile := request->'authProfile';
  permit := request->'admission';
  staged.admission_id := (permit->>'id')::uuid;
  staged.permit_id := (permit->>'permitId')::uuid;
  token_end_ms := (request->>'tokenExpiresAtMs')::bigint;
  token_start_ms := (request->>'tokenNotBeforeMs')::bigint;
  workload_end_ms := (request->>'workloadDeadlineMs')::bigint;
  requested_commit_ms := (request->>'commitDeadlineMs')::bigint;
  admitted_ms := (permit->>'issuedAtMs')::bigint;
  permit_ms := (permit->>'permitAtMs')::bigint;
  admission_end_ms := (permit->>'expiresAtMs')::bigint;
  permit_end_ms := (permit->>'permitExpiresAtMs')::bigint;
  outputs := request->'outputs';

  select d.* into strict approved
  from opencharter_private.signing_standard_seal_decisions as d
  where (d.company_id, d.decision_id, d.attempt_id, d.manifest_digest, d.login_role, d.execution_role) =
    (staged.company_id, staged.decision_id, (request->>'attemptId')::uuid,
      decode(request->>'manifestSha256', 'hex'), staged.login_role, staged.execution_role)
    and d.transaction_id <> staged.transaction_id;

  select s.* into strict assembly
  from opencharter_private.signing_standard_issuance_steps as s
  where (s.company_id, s.decision_id, s.step_id, s.phase, s.operation_id,
      s.owner_id, s.operation_admission_id, s.operation_expires_at_ms, s.login_role, s.execution_role) =
    (staged.company_id, staged.decision_id, staged.assembly_audit_id, 'authorize-assembly',
      (request->>'operationId')::uuid, (request->>'ownerId')::uuid,
      (request->>'operationAdmissionId')::uuid, (request->>'operationExpiresAtMs')::bigint,
      staged.login_role, staged.execution_role)
    and s.transaction_id <> staged.transaction_id;

  certificate := approved.body->'certificate';
  if ((request->>'certificateGeneration')::bigint, (request->>'supervisorEpoch')::uuid) is distinct from
      ((certificate->>0)::bigint, (certificate->>9)::uuid)
    or ((request->>'manifestSha256') collate "C" ~ hex_digest
      and jsonb_typeof(profile) = 'array' and jsonb_array_length(profile) = 6
      and jsonb_typeof(outputs) = 'array'
      and jsonb_array_length(outputs) = jsonb_array_length(approved.body->'slots')
      and staged.certificate_resource_id <> staged.certificate_version_id
      and staged.admission_id not in (zero_id, assembly.operation_admission_id)
      and staged.permit_id not in (zero_id, assembly.operation_admission_id, staged.admission_id)
      and floor(extract(epoch from assembly.decided_at) * 1000) <= admitted_ms
      and admitted_ms <= permit_ms and permit_ms < permit_end_ms
      and permit_end_ms <= admission_end_ms and admission_end_ms <= assembly.operation_expires_at_ms
      and token_end_ms between 1 and maximum_ms and workload_end_ms between 1 and maximum_ms
      and requested_commit_ms between 1 and maximum_ms
      and (token_start_ms is null or token_start_ms between 0 and maximum_ms)) is distinct from true
    or exists (select from generate_series(1, 5) field
      where ((profile->>field) collate "C" ~ hex_digest) is distinct from true)
    or permit is distinct from jsonb_build_object('id', staged.admission_id, 'permitId', staged.permit_id,
      'issuedAtMs', admitted_ms, 'permitAtMs', permit_ms, 'expiresAtMs', admission_end_ms,
      'permitExpiresAtMs', permit_end_ms)
  then
    raise check_violation;
  end if;

  attested_at := opencharter_private.require_signing_standard_completion_proof(
    approved, 'prepare', p_request, staged.admission_id, staged.permit_id);
  if permit_ms > floor(extract(epoch from attested_at) * 1000) then
    raise check_violation;
  end if;

  -- Reuse the T259/T260 scope lock, T51 exact grant set, and T254 checks
  -- for the immutable inputs, named appointments, contacts and receipt pairs.
  staged.commit_deadline_ms := least(
    opencharter_private.lock_signing_standard_issuance_authority(
      approved, profile, token_end_ms, token_start_ms, workload_end_ms),
    requested_commit_ms, permit_end_ms, assembly.operation_expires_at_ms,
    floor(extract(epoch from (attested_at + interval '5 seconds')) * 1000)::bigint);
  staged.envelope_id := approved.envelope_id;
  staged.review_revision_id := approved.review_revision_id;

  if exists (
    select from opencharter_private.signing_standard_issuance_steps as s
    where (s.company_id, s.decision_id, s.phase) = (staged.company_id, staged.decision_id, 'abort')
  ) or exists (
    select from opencharter_private.signing_events as e
    where (e.company_id, e.envelope_id, e.event_type) = (staged.company_id, staged.envelope_id, 'completed')
  ) then
    raise check_violation;
  end if;

  select e.key_version, e.journal_head_sequence, e.journal_head_digest, j.occurred_at, r.review_commitment
    into strict staged.key_version, request_count, request_head, latest_event, review_commitment
  from opencharter_private.signing_envelopes as e
  join opencharter_private.signing_envelope_reviews as r
    on (r.company_id, r.envelope_id, r.id) = (e.company_id, e.id, e.current_review_revision_id)
  join opencharter_private.signing_events as j
    on (j.company_id, j.envelope_id, j.sequence, j.event_digest) =
      (e.company_id, e.id, e.journal_head_sequence, e.journal_head_digest)
  where (e.company_id, e.id, e.current_review_revision_id) =
    (staged.company_id, staged.envelope_id, staged.review_revision_id);
  old_checkpoint := jsonb_build_array(request_count, encode(request_head, 'hex'));
  if request_count >= 32768 or request->'journal' is distinct from old_checkpoint then
    raise check_violation;
  end if;

  -- T56 already holds the source and director roster locks. The independent
  -- verifier resolved the canonical T66 content; compare its current stored
  -- commitment and exact subject, approval, and revision in this snapshot.
  select l.approval_id, l.subject_id, l.approval_revision_number, l.approval_revision_id,
    jsonb_build_array(l.approval_id, l.subject_id, l.approval_revision_number,
      l.approval_revision_id, encode(a.content_commitment, 'hex'))
    into staged.approval_id, staged.subject_id, staged.approval_revision_number,
      staged.approval_revision_id, approval_binding
  from opencharter_private.governance_consent_review_links as l
  join opencharter_private.governance_consent_approval_revisions as a
    on (a.company_id, a.approval_id, a.subject_id, a.revision_number, a.id, a.state) =
      (l.company_id, l.approval_id, l.subject_id, l.approval_revision_number, l.approval_revision_id, 'pending')
  where (l.company_id, l.envelope_id, l.review_revision_id) =
    (staged.company_id, staged.envelope_id, staged.review_revision_id);
  if request->'approval' is distinct from coalesce(approval_binding, 'null'::jsonb) then
    raise check_violation;
  end if;

  -- Rebuild the original audited T260 ordered set from committed receipts.
  -- Compare each final output to the exact slot, receipt, hashes and key
  -- version. Native work and encrypted PDF reopens happened off-lock in T261.
  select jsonb_agg(jsonb_build_array(s.document_slot, s.document_id, s.document_version_id,
      s.candidate_resource_id, s.candidate_version_id, r.receipt_id, i.operation_id,
      encode(r.covered_digest, 'hex'), encode(r.token_digest, 'hex'), encode(r.cms_digest, 'hex'))
    order by s.document_slot)
  into release_set
  from opencharter_private.signing_standard_seal_slots as s
  join opencharter_private.signing_standard_issuance_receipts as r
    using (company_id, decision_id, document_slot)
  join opencharter_private.signing_standard_issuance_staged as b
    using (company_id, decision_id, document_slot, receipt_id, cms_digest)
  join opencharter_private.signing_standard_issuance_steps as i
    on (i.company_id, i.decision_id, i.step_id) = (r.company_id, r.decision_id, r.settlement_id)
  join opencharter_private.signing_events as e
    on (e.company_id, e.envelope_id, e.review_revision_id, e.sequence, e.event_digest, e.event_type,
      e.principal_kind, e.principal_id, e.source_commitment, e.evidence_id) =
      (r.company_id, r.envelope_id, r.review_revision_id, r.event_sequence, r.event_digest, 'seal_issued',
        'service', (approved.body->>'serviceId')::uuid, approved.manifest_digest, r.receipt_id)
  where (s.company_id, s.decision_id) = (staged.company_id, staged.decision_id)
    and (r.manifest_digest, r.certificate_generation, r.certificate_version, r.leaf_digest, r.covered_digest) =
      (approved.manifest_digest, (certificate->>0)::bigint, (certificate->>1)::bigint,
        decode(certificate->>2, 'hex'), s.covered_digest)
    and e.sequence <= request_count and i.transaction_id <> staged.transaction_id
    and approved.body->'slots'->(s.document_slot - 1) =
      jsonb_build_array(s.document_slot, s.document_id, s.document_version_id, s.candidate_resource_id,
        s.candidate_version_id, encode(s.frame_digest, 'hex'), encode(s.pdf_digest, 'hex'),
        encode(s.covered_digest, 'hex'), s.pdf_bytes)
    and exists (
      select from opencharter_private.signing_standard_issuance_steps as o
      where (o.company_id, o.decision_id, o.document_slot, o.phase, o.assembly_audit_id,
          o.operation_id, o.owner_id, o.operation_admission_id, o.operation_expires_at_ms,
          o.login_role, o.execution_role, o.assembly_set_digest) =
        (assembly.company_id, assembly.decision_id, s.document_slot, 'open-assembly', assembly.step_id,
          assembly.operation_id, assembly.owner_id, assembly.operation_admission_id, assembly.operation_expires_at_ms,
          assembly.login_role, assembly.execution_role, assembly.assembly_set_digest)
        and o.transaction_id <> staged.transaction_id and o.decided_at >= assembly.decided_at
    );
  if jsonb_array_length(release_set) is distinct from jsonb_array_length(outputs)
    or sha256(convert_to(release_set::text, 'UTF8')) is distinct from assembly.assembly_set_digest
    or exists (
      select from jsonb_array_elements(outputs) with ordinality as item(value, slot)
      cross join lateral (select release_set->(item.slot::integer - 1) as issued) as binding
      where (jsonb_typeof(item.value) = 'array' and jsonb_array_length(item.value) = 9
        and item.value->0 = binding.issued->0 and item.value->1 = binding.issued->5
        and item.value->2 = to_jsonb((item.value->>2)::uuid) and (item.value->>2)::uuid <> zero_id
        and item.value->3 = to_jsonb((item.value->>3)::uuid) and (item.value->>3)::uuid <> zero_id
        and (item.value->>4) collate "C" ~ hex_digest
        and item.value->5 = binding.issued->7 and item.value->6 = binding.issued->8
        and (item.value->>7) collate "C" ~ hex_digest and item.value->8 = to_jsonb(staged.key_version))
          is distinct from true
    )
  then
    raise check_violation;
  end if;

  -- Do not let an output borrow any of this finalization's source, candidate,
  -- receipt, certificate, or other output resource/version identifiers.
  if exists (
    with fresh(id) as (
      select staged.certificate_resource_id
      union all select staged.certificate_version_id
      union all select (value->>2)::uuid from jsonb_array_elements(outputs)
      union all select (value->>3)::uuid from jsonb_array_elements(outputs)
    )
    select from fresh where id in (zero_id, staged.completion_id, approved.attempt_id)
    union all select from fresh group by id having count(*) <> 1
    union all select from fresh join jsonb_array_elements(release_set) as issued
      on fresh.id in ((issued->>1)::uuid, (issued->>2)::uuid, (issued->>3)::uuid, (issued->>4)::uuid, (issued->>5)::uuid)
    union all select from fresh join opencharter_private.signing_reviewed_pdfs as p
      on fresh.id in (p.resource_id, p.ciphertext_version_id)
      where (p.company_id, p.envelope_id, p.review_revision_id) =
        (staged.company_id, staged.envelope_id, staged.review_revision_id)
  ) then
    raise check_violation;
  end if;

  staged.decided_at := clock_timestamp();
  checked_ms := floor(extract(epoch from staged.decided_at) * 1000)::bigint;
  if staged.decided_at < greatest(attested_at, latest_event)
    or checked_ms >= staged.commit_deadline_ms or requested_commit_ms > checked_ms + 5000
  then
    raise check_violation;
  end if;

  select event_count, head_digest into strict staged.event_sequence, staged.event_digest
  from opencharter_private.append_signing_event(staged.company_id, staged.envelope_id,
    staged.review_revision_id, 'completed', 'service', (approved.body->>'serviceId')::uuid,
    review_commitment, staged.completion_id);
  select j.occurred_at into strict staged.event_time from opencharter_private.signing_events as j
    where (j.company_id, j.envelope_id, j.sequence, j.event_digest) =
      (staged.company_id, staged.envelope_id, staged.event_sequence, staged.event_digest);
  staged.outputs := outputs;

  set constraints opencharter_private.signing_standard_completion_requires_certificate deferred;
  insert into opencharter_private.signing_standard_completion_sets (
    company_id, completion_id, envelope_id, review_revision_id, decision_id, assembly_audit_id,
    approval_id, subject_id, approval_revision_number, approval_revision_id, certificate_resource_id,
    certificate_version_id, key_version, outputs, event_sequence, event_digest, event_time,
    backend_pid, transaction_id, login_role, execution_role, admission_id, permit_id, decided_at, commit_deadline_ms
  ) values (
    staged.company_id, staged.completion_id, staged.envelope_id, staged.review_revision_id,
    staged.decision_id, staged.assembly_audit_id, staged.approval_id, staged.subject_id,
    staged.approval_revision_number, staged.approval_revision_id, staged.certificate_resource_id,
    staged.certificate_version_id, staged.key_version, staged.outputs, staged.event_sequence,
    staged.event_digest, staged.event_time, staged.backend_pid, staged.transaction_id, staged.login_role,
    staged.execution_role, staged.admission_id, staged.permit_id, staged.decided_at, staged.commit_deadline_ms
  );
  if not pg_try_advisory_xact_lock_shared(205776, staged.backend_pid) then
    raise check_violation;
  end if;
  return jsonb_build_object('completionId', staged.completion_id, 'count', staged.event_sequence,
    'head', encode(staged.event_digest, 'hex'), 'occurredAt',
    to_char(staged.event_time at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'commitDeadlineMs', staged.commit_deadline_ms);
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing standard completion contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing standard completion requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing standard completion unavailable' using errcode = '42501';
end;
$$;

create function opencharter_private.finish_signing_standard_completion(p_request bytea)
returns jsonb language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  request_text text;
  request jsonb;
  wrapper jsonb;
  approved opencharter_private.signing_standard_seal_decisions;
  staged opencharter_private.signing_standard_completion_sets;
  attested_at timestamptz;
  checked_at timestamptz;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  if p_request is null or octet_length(p_request) not between 1 and 351000 then
    raise check_violation;
  end if;
  request_text := convert_from(p_request, 'UTF8');
  if request_text is not json object with unique keys then
    raise check_violation;
  end if;
  request := request_text::jsonb;
  wrapper := request->'certificate';

  -- The pending row is usable only on the same original physical transaction.
  -- The prepare holds the original locks and reserves the terminal marker.
  select s.* into strict staged
  from opencharter_private.signing_standard_completion_sets as s
  where (s.company_id, s.completion_id, s.backend_pid, s.transaction_id, s.login_role, s.execution_role) =
    ((request->>'companyId')::uuid, (request->>'completionId')::uuid,
      pg_backend_pid(), pg_current_xact_id(), session_user, current_user);

  if request is distinct from jsonb_build_object('companyId', staged.company_id,
      'completionId', staged.completion_id, 'count', staged.event_sequence, 'head', encode(staged.event_digest, 'hex'),
      'certificateResourceId', staged.certificate_resource_id, 'certificateVersionId', staged.certificate_version_id,
      'certificate', wrapper)
    or (jsonb_typeof(wrapper) = 'object' and octet_length(wrapper::text) <= 350000
      and wrapper - array['formatVersion', 'nonce', 'ciphertext', 'tag'] = '{}'::jsonb
      and wrapper->'formatVersion' = '1'::jsonb
      and jsonb_typeof(wrapper->'nonce') = 'string' and (wrapper->>'nonce') collate "C" ~ '^[A-Za-z0-9_-]{16}$'
      and jsonb_typeof(wrapper->'tag') = 'string' and (wrapper->>'tag') collate "C" ~ '^[A-Za-z0-9_-]{22}$'
      and jsonb_typeof(wrapper->'ciphertext') = 'string' and octet_length(wrapper->>'ciphertext') between 2 and 349526
      and (wrapper->>'ciphertext') collate "C" ~ '^[A-Za-z0-9_-]+$') is distinct from true
  then
    raise check_violation;
  end if;

  select d.* into strict approved from opencharter_private.signing_standard_seal_decisions as d
  where (d.company_id, d.decision_id) = (staged.company_id, staged.decision_id);
  attested_at := opencharter_private.require_signing_standard_completion_proof(
    approved, 'finish', p_request, staged.admission_id, staged.permit_id);
  checked_at := clock_timestamp();
  if attested_at < staged.event_time or checked_at < attested_at
    or floor(extract(epoch from checked_at) * 1000) >= staged.commit_deadline_ms
  then
    raise check_violation;
  end if;

  -- Check the tentative event is still the actual head before closing the
  -- envelope. The journal and approved source inputs stay immutable.
  update opencharter_private.signing_envelopes as e set state = 'completed'
  where (e.company_id, e.id, e.current_review_revision_id, e.journal_head_sequence, e.journal_head_digest) =
    (staged.company_id, staged.envelope_id, staged.review_revision_id, staged.event_sequence, staged.event_digest)
    and e.state in ('reviewed', 'sent');
  if not found then
    raise check_violation;
  end if;

  if staged.approval_id is not null then
    insert into opencharter_private.governance_consent_approval_revisions
      (company_id, approval_id, subject_id, id, revision_number, predecessor_id, state, content_commitment,
        actor_id, actor_membership_id, actor_membership_updated_at)
    values (staged.company_id, staged.approval_id, staged.subject_id, staged.completion_id,
      staged.approval_revision_number + 1, staged.approval_revision_id, 'signed', null,
      (approved.body->>'administratorId')::uuid, approved.administrator_membership_id,
      (approved.body->>'membershipVersion')::timestamptz);
  end if;

  set constraints opencharter_private.signing_standard_completion_check_commit deferred;
  insert into opencharter_private.signing_standard_completion_certificates (
    company_id, completion_id, signed_revision_id, decision_id, wrapper, backend_pid, transaction_id,
    login_role, execution_role, decided_at, commit_deadline_ms
  ) values (
    staged.company_id, staged.completion_id, case when staged.approval_id is not null then staged.completion_id end,
    approved.decision_id, wrapper, staged.backend_pid, staged.transaction_id, staged.login_role, staged.execution_role,
    checked_at, staged.commit_deadline_ms
  );
  set constraints opencharter_private.signing_standard_completion_requires_certificate immediate;
  return jsonb_build_object('completionId', staged.completion_id, 'count', staged.event_sequence,
    'head', encode(staged.event_digest, 'hex'));
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing standard completion contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing standard completion requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing standard completion unavailable' using errcode = '42501';
end;
$$;

revoke all on function
  opencharter_private.check_signing_standard_completion_commit(),
  opencharter_private.require_signing_standard_completion_proof(
    opencharter_private.signing_standard_seal_decisions, text, bytea, uuid, uuid),
  opencharter_private.prepare_signing_standard_completion(bytea),
  opencharter_private.finish_signing_standard_completion(bytea)
from public, anon, authenticated, service_role, authenticator;
