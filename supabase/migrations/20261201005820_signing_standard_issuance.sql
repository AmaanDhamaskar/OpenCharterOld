-- Standard issuance is a private append-only exchange. The verifier records
-- each phase independently, including verification of the native result.
create table opencharter_private.signing_standard_issuance_proofs (
  company_id uuid not null,
  decision_id uuid not null,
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
  primary key (company_id, decision_id, backend_pid, transaction_id, login_role, execution_role),
  unique (company_id, admission_id),
  unique (company_id, permit_id),
  foreign key (company_id, decision_id)
    references opencharter_private.signing_standard_seal_decisions (company_id, decision_id),
  check (admission_id <> permit_id and login_role <> execution_role
    and verifier_login not in (login_role, execution_role)
    and verifier_role not in (login_role, execution_role)
    and verifier_transaction_id <> transaction_id)
);

-- One claim and one committed dispatch per slot. No owner takeover or
-- redispatch after an uncertain native call. An abort closes the whole set.
-- An authorize-assembly row is also the committed sensitive access audit.
create table opencharter_private.signing_standard_issuance_steps (
  company_id uuid not null,
  decision_id uuid not null,
  step_id uuid not null,
  phase text collate "C" not null check (phase in
    ('claim', 'issue', 'settle', 'recover', 'abort', 'authorize-assembly', 'open-assembly')),
  document_slot smallint,
  operation_id uuid not null,
  owner_id uuid not null,
  operation_admission_id uuid not null,
  operation_expires_at_ms bigint not null,
  assembly_set_digest bytea,
  assembly_audit_id uuid,
  backend_pid integer not null,
  transaction_id xid8 not null unique,
  login_role name not null,
  execution_role name not null,
  decided_at timestamptz not null check (isfinite(decided_at)),
  commit_deadline_ms bigint not null,
  primary key (company_id, decision_id, step_id),
  unique (company_id, decision_id, document_slot, step_id, phase),
  foreign key (company_id, decision_id)
    references opencharter_private.signing_standard_seal_decisions (company_id, decision_id),
  foreign key (company_id, decision_id, document_slot)
    references opencharter_private.signing_standard_seal_slots (company_id, decision_id, document_slot),
  foreign key (company_id, decision_id, backend_pid, transaction_id, login_role, execution_role)
    references opencharter_private.signing_standard_issuance_proofs
      (company_id, decision_id, backend_pid, transaction_id, login_role, execution_role),
  foreign key (company_id, decision_id, assembly_audit_id)
    references opencharter_private.signing_standard_issuance_steps (company_id, decision_id, step_id),
  check ((phase = 'authorize-assembly') = (document_slot is null)
    and (phase = 'open-assembly') = (assembly_audit_id is not null)
    and (phase in ('authorize-assembly', 'open-assembly')) = (assembly_set_digest is not null)
    and (assembly_set_digest is null or octet_length(assembly_set_digest) = 32)
    and floor(extract(epoch from decided_at) * 1000) < commit_deadline_ms
    and commit_deadline_ms <= operation_expires_at_ms)
);

create unique index signing_standard_issuance_one_slot_phase
  on opencharter_private.signing_standard_issuance_steps (company_id, decision_id, document_slot, phase)
  where phase in ('claim', 'issue', 'settle');
create unique index signing_standard_issuance_one_attempt_phase
  on opencharter_private.signing_standard_issuance_steps (company_id, decision_id, phase)
  where phase in ('abort', 'authorize-assembly');
create unique index signing_standard_issuance_operation
  on opencharter_private.signing_standard_issuance_steps (company_id, operation_id)
  where phase in ('claim', 'authorize-assembly');
create unique index signing_standard_issuance_operation_admission
  on opencharter_private.signing_standard_issuance_steps (company_id, operation_admission_id)
  where phase in ('claim', 'authorize-assembly');

create table opencharter_private.signing_standard_issuance_receipts (
  company_id uuid not null,
  decision_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  document_slot smallint not null,
  receipt_id uuid not null,
  settlement_id uuid not null,
  settlement_phase text collate "C" generated always as ('settle'::text) stored,
  manifest_digest bytea not null check (octet_length(manifest_digest) = 32),
  certificate_generation bigint not null,
  certificate_version bigint not null,
  leaf_digest bytea not null check (octet_length(leaf_digest) = 32),
  covered_digest bytea not null check (octet_length(covered_digest) = 32),
  token_digest bytea not null check (octet_length(token_digest) = 32),
  cms_digest bytea not null check (octet_length(cms_digest) = 32),
  event_sequence integer not null,
  event_digest bytea not null,
  primary key (company_id, decision_id, document_slot),
  unique (company_id, receipt_id),
  unique (company_id, decision_id, document_slot, receipt_id, cms_digest),
  foreign key (company_id, decision_id, document_slot, settlement_id, settlement_phase)
    references opencharter_private.signing_standard_issuance_steps
      (company_id, decision_id, document_slot, step_id, phase),
  foreign key (company_id, decision_id, envelope_id, review_revision_id)
    references opencharter_private.signing_standard_seal_decisions
      (company_id, decision_id, envelope_id, review_revision_id),
  foreign key (company_id, envelope_id, event_sequence, event_digest)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest),
  check (certificate_version > 0 and certificate_generation >= certificate_version)
);

create table opencharter_private.signing_standard_issuance_staged (
  company_id uuid not null,
  decision_id uuid not null,
  document_slot smallint not null,
  receipt_id uuid not null,
  cms bytea not null check (octet_length(cms) between 1 and 32768),
  cms_digest bytea generated always as (sha256(cms)) stored,
  primary key (company_id, decision_id, document_slot),
  foreign key (company_id, decision_id, document_slot, receipt_id, cms_digest)
    references opencharter_private.signing_standard_issuance_receipts
      (company_id, decision_id, document_slot, receipt_id, cms_digest)
);

do $$
declare
  target regclass;
begin
  foreach target in array array[
    'opencharter_private.signing_standard_issuance_proofs',
    'opencharter_private.signing_standard_issuance_steps',
    'opencharter_private.signing_standard_issuance_receipts',
    'opencharter_private.signing_standard_issuance_staged'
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

create trigger stamp_proof before insert on opencharter_private.signing_standard_issuance_proofs
  for each row execute function opencharter_private.stamp_signing_standard_seal_proof();
alter table opencharter_private.signing_standard_issuance_proofs enable always trigger stamp_proof;

create constraint trigger signing_standard_issuance_check_commit
  after insert on opencharter_private.signing_standard_issuance_steps
  deferrable initially deferred for each row
  execute function opencharter_private.check_signing_standard_seal_commit();
alter table opencharter_private.signing_standard_issuance_steps enable always trigger signing_standard_issuance_check_commit;

-- Preserve T259's lock order and reuse the live T254 recheck. The immutable
-- T259 decision supplies the membership snapshot and supervisor selection.
create function opencharter_private.lock_signing_standard_issuance_authority(
  p_decision opencharter_private.signing_standard_seal_decisions, profile jsonb,
  token_expiry_ms bigint, token_not_before_ms bigint, workload_ms bigint
)
returns bigint language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  company uuid := p_decision.company_id;
  envelope uuid := p_decision.envelope_id;
  review uuid := p_decision.review_revision_id;
  decision_body jsonb := p_decision.body;
  certificate jsonb := decision_body->'certificate';
  administrator uuid := (decision_body->>'administratorId')::uuid;
  member_session uuid := (decision_body->>'sessionId')::uuid;
  membership uuid := p_decision.administrator_membership_id;
  membership_version timestamptz := (decision_body->>'membershipVersion')::timestamptz;
  authority_memberships uuid[];
  authority_users uuid[];
  session_grant record;
  selection opencharter_private.signing_standard_seal_scopes;
  reservation opencharter_private.signing_standard_freezes;
  checked_ms bigint;
begin
  -- T135 comes before the T51 lock order. Resolve the complete authority
  -- set in fresh statements after waiting for the company's row lock.
  perform opencharter_private.require_signing_auth_generation(company, p_decision.auth_generation,
    decode(profile->>1, 'hex'), profile->>0, decode(profile->>2, 'hex'), decode(profile->>3, 'hex'),
    decode(profile->>4, 'hex'), decode(profile->>5, 'hex'));

  perform 1 from public.companies as c where c.id = company for update of c;
  if not found then
    raise check_violation;
  end if;

  select array_agg(a.membership_id), array_agg(a.user_id)
    into authority_memberships, authority_users
  from (
    select membership, administrator
    union all
    select d.administrator_membership_id, d.administrator_id
      from opencharter_private.signing_delivery_decisions as d
      where (d.company_id, d.envelope_id, d.review_revision_id, d.action, d.purpose, d.mode) =
        (company, envelope, review, 'approve_send', 'signing', 'standard')
    union all
    select t.reviewer_membership_id, t.reviewer_id from opencharter_private.signing_review_terms as t
      where (t.company_id, t.envelope_id, t.review_revision_id) = (company, envelope, review)
    union all
    select l.reviewer_membership_id, l.reviewer_id from opencharter_private.governance_consent_review_links as l
      where (l.company_id, l.envelope_id, l.review_revision_id) = (company, envelope, review)
    union all
    select a.actor_membership_id, a.actor_id from opencharter_private.governance_consent_review_links as l
      join opencharter_private.governance_consent_approval_revisions as a
        on (a.company_id, a.approval_id, a.subject_id, a.id, a.revision_number) =
          (l.company_id, l.approval_id, l.subject_id, l.approval_revision_id, l.approval_revision_number)
      where (l.company_id, l.envelope_id, l.review_revision_id) = (company, envelope, review)
  ) as a(membership_id, user_id);

  perform m.id from public.memberships as m
  where m.company_id = company and m.id = any(authority_memberships)
  order by m.id for share of m;
  if not exists (
    select from public.memberships as m
    where (m.company_id, m.id, m.user_id, m.updated_at, m.role) =
      (company, membership, administrator, membership_version, 'admin')
  ) then
    raise check_violation;
  end if;

  -- Take all applicable Auth account locks before taking any session lock.
  perform u.id from auth.users as u
  where u.id = any(authority_users) order by u.id for share of u;

  select * into strict session_grant from opencharter_private.require_signing_member_session(
    company, administrator, member_session,
    to_timestamp(token_expiry_ms::double precision / 1000),
    to_timestamp(token_not_before_ms::double precision / 1000));
  if (session_grant.user_id, session_grant.membership_id, session_grant.membership_updated_at) is distinct from
    (administrator, membership, membership_version)
  then
    raise check_violation;
  end if;

  -- The active scope lock conflicts with certificate control changes. Take
  -- it before touching the envelope head or the exact committed attempt.
  perform 1 from opencharter_private.signing_standard_seal_scopes as s
  where (s.company_id, s.deployment_id) = (company, p_decision.deployment_id) for share of s;
  if not found then
    raise check_violation;
  end if;
  select s.* into strict selection from opencharter_private.signing_standard_seal_scopes as s
  where (s.company_id, s.deployment_id, s.active, s.certificate_facts) =
    (company, p_decision.deployment_id, true, certificate);

  perform 1 from opencharter_private.signing_envelopes as e
  where (e.company_id, e.id) = (company, envelope) for no key update of e;
  if not found then
    raise check_violation;
  end if;
  select f.* into strict reservation from opencharter_private.signing_standard_freezes as f
  where (f.company_id, f.envelope_id, f.review_revision_id, f.attempt_id) =
    (company, envelope, review, p_decision.attempt_id) for share of f;
  perform opencharter_private.lock_signing_standard_freeze(company, envelope, review,
    p_decision.attempt_id, (decision_body->>'freezeOperationId')::uuid, (decision_body->>'fence')::integer,
    p_decision.deployment_id, (decision_body->>'serviceId')::uuid, (decision_body->>'serviceVersionId')::uuid,
    workload_ms, decision_body->>'directorTimeZone');

  perform 1
  from opencharter_private.signing_standard_seal_decisions as d
  join opencharter_private.signing_events as j
    on (j.company_id, j.envelope_id, j.review_revision_id, j.sequence, j.event_digest,
      j.event_type, j.principal_kind, j.principal_id, j.source_commitment, j.evidence_id) =
      (d.company_id, d.envelope_id, d.review_revision_id, d.event_sequence, d.event_digest,
        'seal_authorized', 'member', d.administrator_membership_id, d.manifest_digest, d.audit_id)
  where (d.company_id, d.decision_id, d.attempt_id, d.transaction_id, d.body) =
    (company, p_decision.decision_id, reservation.attempt_id, p_decision.transaction_id, decision_body)
  for share of d;
  if not found then
    raise check_violation;
  end if;

  checked_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  if checked_ms < selection.not_before_ms then
    raise check_violation;
  end if;
  return least(p_decision.valid_until_ms, reservation.expires_at_ms, workload_ms, selection.not_after_ms,
    opencharter_private.signing_standard_director_deadline_ms(reservation.director_term, reservation.director_time_zone),
    floor(extract(epoch from reservation.review_expires_at) * 1000)::bigint,
    floor(extract(epoch from session_grant.valid_until) * 1000)::bigint);
end;
$$;

-- One fixed T88 command on a qualified physical connection. Return values
-- are tentative until T113 confirms COMMIT and the supervisor settles.
create function opencharter_private.exchange_signing_standard_issuance(p_request bytea)
returns jsonb language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  request_text text;
  request jsonb;
  profile jsonb;
  measurement jsonb;
  certificate jsonb;
  generation bigint;
  epoch uuid;
  attempt uuid;
  manifest bytea;
  token_expiry_ms bigint;
  token_not_before_ms bigint;
  workload_ms bigint;
  admitted_ms bigint;
  permit_ms bigint;
  admission_end_ms bigint;
  permit_end_ms bigint;
  commit_ms bigint;
  checked_ms bigint;
  authority_end_ms bigint;
  admission uuid;
  permit uuid;
  cms bytea;
  complete_set jsonb;
  reply jsonb;
  approved opencharter_private.signing_standard_seal_decisions;
  proof opencharter_private.signing_standard_issuance_proofs;
  step opencharter_private.signing_standard_issuance_steps;
  origin opencharter_private.signing_standard_issuance_steps;
  slot opencharter_private.signing_standard_seal_slots;
  receipt opencharter_private.signing_standard_issuance_receipts;
  maximum_ms constant bigint := 253402300799999;
  hex_digest constant text := '^[0-9a-f]{64}$';
  zero_id constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  perform opencharter_private.assert_signing_guest_transaction_open();
  if p_request is null or octet_length(p_request) not between 1 and 69632 then
    raise check_violation;
  end if;
  request_text := convert_from(p_request, 'UTF8');
  if request_text is not json object with unique keys then
    raise check_violation;
  end if;
  request := request_text::jsonb;
  profile := request->'authProfile';
  measurement := request->'measurement';
  step.company_id := (request->>'companyId')::uuid;
  step.decision_id := (request->>'decisionId')::uuid;
  step.phase := request->>'phase';
  step.document_slot := (request->>'slot')::smallint;
  step.operation_id := (request->>'operationId')::uuid;
  step.owner_id := (request->>'ownerId')::uuid;
  step.operation_admission_id := (request->>'operationAdmissionId')::uuid;
  step.operation_expires_at_ms := (request->>'operationExpiresAtMs')::bigint;
  step.assembly_audit_id := (request->>'assemblyAuditId')::uuid;
  attempt := (request->>'attemptId')::uuid;
  manifest := decode(request->>'manifestSha256', 'hex');
  generation := (request->>'certificateGeneration')::bigint;
  epoch := (request->>'supervisorEpoch')::uuid;
  token_expiry_ms := (request->>'tokenExpiresAtMs')::bigint;
  token_not_before_ms := (request->>'tokenNotBeforeMs')::bigint;
  workload_ms := (request->>'workloadDeadlineMs')::bigint;
  commit_ms := (request->>'commitDeadlineMs')::bigint;
  admission := (request #>> '{admission,id}')::uuid;
  permit := (request #>> '{admission,permitId}')::uuid;
  admitted_ms := (request #>> '{admission,issuedAtMs}')::bigint;
  permit_ms := (request #>> '{admission,permitAtMs}')::bigint;
  admission_end_ms := (request #>> '{admission,expiresAtMs}')::bigint;
  permit_end_ms := (request #>> '{admission,permitExpiresAtMs}')::bigint;
  step.backend_pid := pg_backend_pid();
  step.transaction_id := pg_current_xact_id();
  step.login_role := session_user;
  step.execution_role := current_user;

  if num_nulls(step.company_id, step.decision_id, step.phase, step.operation_id, step.owner_id,
      step.operation_admission_id, step.operation_expires_at_ms, attempt, manifest, generation, epoch,
      token_expiry_ms, workload_ms, commit_ms, admission, permit, admitted_ms, permit_ms,
      admission_end_ms, permit_end_ms) <> 0
    or step.phase not in ('claim', 'issue', 'settle', 'recover', 'abort', 'authorize-assembly', 'open-assembly')
    or (step.phase = 'authorize-assembly') <> (step.document_slot is null)
    or (step.document_slot is not null and step.document_slot not between 1 and 8)
    or (step.phase = 'open-assembly') <> (step.assembly_audit_id is not null)
    or step.operation_id = zero_id or step.owner_id = zero_id or step.operation_admission_id = zero_id
    or admission = zero_id or permit = zero_id
    or step.operation_admission_id in (admission, permit) or admission = permit
    or (request->>'manifestSha256') collate "C" !~ hex_digest
    or (jsonb_typeof(profile) = 'array' and jsonb_array_length(profile) = 6) is distinct from true
    or exists (select from generate_series(1, 5) as field
      where ((profile->>field) collate "C" ~ hex_digest) is distinct from true)
    or (step.phase = 'settle') <> (measurement is distinct from 'null'::jsonb)
    or (0 <= admitted_ms and admitted_ms <= permit_ms and permit_ms < permit_end_ms
      and permit_end_ms <= admission_end_ms and admission_end_ms <= step.operation_expires_at_ms
      and step.operation_expires_at_ms <= maximum_ms
      and token_expiry_ms between 1 and maximum_ms and workload_ms between 1 and maximum_ms
      and commit_ms between 1 and maximum_ms
      and (token_not_before_ms is null or token_not_before_ms between 0 and maximum_ms)) is distinct from true
    or request is distinct from jsonb_build_object(
      'companyId', step.company_id, 'decisionId', step.decision_id, 'attemptId', attempt,
      'manifestSha256', encode(manifest, 'hex'), 'certificateGeneration', generation, 'supervisorEpoch', epoch,
      'phase', step.phase, 'slot', step.document_slot, 'operationId', step.operation_id, 'ownerId', step.owner_id,
      'operationAdmissionId', step.operation_admission_id, 'operationExpiresAtMs', step.operation_expires_at_ms,
      'assemblyAuditId', step.assembly_audit_id, 'measurement', measurement, 'authProfile', profile,
      'tokenExpiresAtMs', token_expiry_ms, 'tokenNotBeforeMs', token_not_before_ms,
      'workloadDeadlineMs', workload_ms, 'commitDeadlineMs', commit_ms,
      'admission', jsonb_build_object('id', admission, 'permitId', permit,
        'issuedAtMs', admitted_ms, 'permitAtMs', permit_ms, 'expiresAtMs', admission_end_ms,
        'permitExpiresAtMs', permit_end_ms))
  then
    raise check_violation;
  end if;

  -- These immutable identifiers are needed to choose the authority locks.
  -- The helper repeats the exact decision check after the envelope and attempt locks.
  select d.* into strict approved
  from opencharter_private.signing_standard_seal_decisions as d
  where (d.company_id, d.decision_id, d.attempt_id, d.manifest_digest) =
    (step.company_id, step.decision_id, attempt, manifest)
    and d.transaction_id <> step.transaction_id
    and (d.login_role, d.execution_role) = (step.login_role, step.execution_role);
  certificate := approved.body->'certificate';
  if (generation, epoch) is distinct from ((certificate->>0)::bigint, (certificate->>9)::uuid)
    or step.operation_id in (approved.decision_id, approved.operation_id, (approved.body->>'freezeOperationId')::uuid)
  then
    raise check_violation;
  end if;

  select v.* into strict proof
  from opencharter_private.signing_standard_issuance_proofs as v
  where (v.company_id, v.decision_id, v.backend_pid, v.transaction_id, v.login_role, v.execution_role,
      v.admission_id, v.permit_id) =
    (step.company_id, step.decision_id, step.backend_pid, step.transaction_id, step.login_role, step.execution_role,
      admission, permit)
    and v.statement_digest = sha256(convert_to(btrim(current_query(), E' \t\r\n;'), 'UTF8'))
    and v.request_digest = sha256(p_request)
    and v.verified_at >= approved.decided_at
    and admitted_ms >= floor(extract(epoch from approved.decided_at) * 1000)
    and permit_ms <= floor(extract(epoch from v.verified_at) * 1000)
    and not exists (
      select from opencharter_private.signing_standard_seal_observations as h
      where (h.company_id, h.decision_id) = (approved.company_id, approved.decision_id)
        and (v.verifier_login in (h.observer_login, h.observer_role)
          or v.verifier_role in (h.observer_login, h.observer_role))
    );

  authority_end_ms := opencharter_private.lock_signing_standard_issuance_authority(
    approved, profile, token_expiry_ms, token_not_before_ms, workload_ms);

  if exists (
    select from opencharter_private.signing_standard_issuance_steps as s
    where (s.company_id, s.decision_id, s.phase) = (step.company_id, step.decision_id, 'abort')
  ) then
    raise check_violation;
  end if;

  if step.document_slot is not null then
    perform 1 from opencharter_private.signing_standard_seal_slots as s
    where (s.company_id, s.decision_id, s.document_slot) =
      (step.company_id, step.decision_id, step.document_slot) for share of s;
    if not found then
      raise check_violation;
    end if;
    select s.* into strict slot from opencharter_private.signing_standard_seal_slots as s
    where (s.company_id, s.decision_id, s.document_slot) =
      (step.company_id, step.decision_id, step.document_slot);
    if (approved.body->'slots'->(slot.document_slot - 1)) is distinct from
      jsonb_build_array(slot.document_slot, slot.document_id, slot.document_version_id,
        slot.candidate_resource_id, slot.candidate_version_id, encode(slot.frame_digest, 'hex'),
        encode(slot.pdf_digest, 'hex'), encode(slot.covered_digest, 'hex'), slot.pdf_bytes)
    then
      raise check_violation;
    end if;
  end if;

  if step.phase in ('issue', 'settle', 'recover', 'abort', 'open-assembly') then
    select s.* into strict origin from opencharter_private.signing_standard_issuance_steps as s
    where (s.company_id, s.decision_id, s.operation_id, s.owner_id, s.operation_admission_id, s.operation_expires_at_ms) =
      (step.company_id, step.decision_id, step.operation_id, step.owner_id, step.operation_admission_id,
        step.operation_expires_at_ms)
      and s.transaction_id <> step.transaction_id
      and ((step.phase = 'open-assembly' and s.phase = 'authorize-assembly' and s.step_id = step.assembly_audit_id)
        or (step.phase <> 'open-assembly' and s.phase = 'claim' and s.document_slot = step.document_slot));
  end if;

  if step.phase in ('settle', 'recover') and not exists (
    select from opencharter_private.signing_standard_issuance_steps as s
    where (s.company_id, s.decision_id, s.document_slot, s.operation_id, s.owner_id, s.phase) =
      (step.company_id, step.decision_id, step.document_slot, step.operation_id, step.owner_id, 'issue')
      and s.transaction_id <> step.transaction_id
  ) then
    raise check_violation;
  end if;

  if step.phase in ('authorize-assembly', 'open-assembly') then
    -- Use metadata only. The first opportunity to read CMS is after the
    -- exact ordered receipt set has its own committed access audit.
    select jsonb_agg(jsonb_build_array(s.document_slot, s.document_id, s.document_version_id,
        s.candidate_resource_id, s.candidate_version_id, r.receipt_id, i.operation_id,
        encode(r.covered_digest, 'hex'), encode(r.token_digest, 'hex'), encode(r.cms_digest, 'hex'))
      order by s.document_slot)
    into complete_set
    from opencharter_private.signing_standard_seal_slots as s
    join opencharter_private.signing_standard_issuance_receipts as r
      using (company_id, decision_id, document_slot)
    join opencharter_private.signing_standard_issuance_staged as b
      using (company_id, decision_id, document_slot, receipt_id, cms_digest)
    join opencharter_private.signing_standard_issuance_steps as i
      on (i.company_id, i.decision_id, i.step_id) = (r.company_id, r.decision_id, r.settlement_id)
    where (s.company_id, s.decision_id) = (step.company_id, step.decision_id)
      and (r.manifest_digest, r.certificate_generation, r.certificate_version, r.leaf_digest, r.covered_digest) =
        (approved.manifest_digest, generation, (certificate->>1)::bigint, decode(certificate->>2, 'hex'), s.covered_digest)
      and i.transaction_id <> step.transaction_id
      and (approved.body->'slots'->(s.document_slot - 1)) =
        jsonb_build_array(s.document_slot, s.document_id, s.document_version_id,
          s.candidate_resource_id, s.candidate_version_id, encode(s.frame_digest, 'hex'),
          encode(s.pdf_digest, 'hex'), encode(s.covered_digest, 'hex'), s.pdf_bytes);
    if jsonb_array_length(complete_set) is distinct from jsonb_array_length(approved.body->'slots') then
      raise check_violation;
    end if;
    step.assembly_set_digest := sha256(convert_to(complete_set::text, 'UTF8'));
    if step.phase = 'open-assembly' and step.assembly_set_digest is distinct from origin.assembly_set_digest then
      raise check_violation;
    end if;
  end if;

  if step.phase in ('settle', 'abort') and exists (
    select from opencharter_private.signing_standard_issuance_receipts as r
    where (r.company_id, r.decision_id, r.document_slot) = (step.company_id, step.decision_id, step.document_slot)
  ) then
    raise check_violation;
  end if;

  step.step_id := gen_random_uuid();
  if step.phase = 'settle' then
    -- The independent verifier authenticates canonical DER and detached CMS
    -- over the approved digest under the pinned certificate. The SQL check
    -- binds that result to the exact T19 serialization and T251 covered bytes.
    if (jsonb_typeof(measurement) = 'array' and jsonb_array_length(measurement) = 5
      and octet_length(measurement->>4) between 2 and 65536
      and octet_length(measurement->>4) % 2 = 0 and (measurement->>4) collate "C" ~ '^[0-9a-f]+) is distinct from true
    then
      raise check_violation;
    end if;
    cms := decode(measurement->>4, 'hex');
    receipt.company_id := step.company_id;
    receipt.decision_id := step.decision_id;
    receipt.envelope_id := approved.envelope_id;
    receipt.review_revision_id := approved.review_revision_id;
    receipt.document_slot := step.document_slot;
    receipt.receipt_id := gen_random_uuid();
    receipt.settlement_id := step.step_id;
    receipt.manifest_digest := approved.manifest_digest;
    receipt.certificate_generation := generation;
    receipt.certificate_version := (certificate->>1)::bigint;
    receipt.leaf_digest := decode(certificate->>2, 'hex');
    receipt.covered_digest := slot.covered_digest;
    receipt.cms_digest := sha256(cms);
    receipt.token_digest := sha256(convert_to('<' || upper(encode(cms, 'hex') collate "C")
      || repeat('0', 65536 - octet_length(cms) * 2) || '>', 'UTF8'));
    if cms = decode(repeat('00', octet_length(cms)), 'hex')
      or measurement is distinct from jsonb_build_array(encode(receipt.covered_digest, 'hex'),
        encode(receipt.token_digest, 'hex'), encode(receipt.leaf_digest, 'hex'),
        receipt.certificate_version, encode(cms, 'hex'))
    then
      raise check_violation;
    end if;
  end if;

  step.decided_at := clock_timestamp();
  checked_ms := floor(extract(epoch from step.decided_at) * 1000)::bigint;
  step.commit_deadline_ms := least(authority_end_ms, commit_ms, permit_end_ms, step.operation_expires_at_ms,
    floor(extract(epoch from (proof.verified_at + interval '5 seconds')) * 1000)::bigint);
  if step.decided_at < proof.verified_at or checked_ms >= step.commit_deadline_ms
    or commit_ms > checked_ms + 5000
    or step.operation_expires_at_ms > approved.valid_until_ms
  then
    raise check_violation;
  end if;

  set constraints opencharter_private.signing_standard_issuance_check_commit deferred;
  insert into opencharter_private.signing_standard_issuance_steps select (step).*;
  reply := jsonb_build_object('operationId', step.operation_id, 'attemptId', approved.attempt_id,
    'decisionId', approved.decision_id, 'phase', step.phase, 'slot', step.document_slot);

  if step.phase = 'settle' then
    select e.event_count, e.head_digest into strict receipt.event_sequence, receipt.event_digest
    from opencharter_private.append_signing_event(approved.company_id, approved.envelope_id,
      approved.review_revision_id, 'seal_issued', 'service', (approved.body->>'serviceId')::uuid,
      approved.manifest_digest, receipt.receipt_id) as e;
    insert into opencharter_private.signing_standard_issuance_receipts (
      company_id, decision_id, envelope_id, review_revision_id, document_slot, receipt_id, settlement_id,
      manifest_digest, certificate_generation, certificate_version, leaf_digest, covered_digest,
      token_digest, cms_digest, event_sequence, event_digest
    ) values (
      receipt.company_id, receipt.decision_id, receipt.envelope_id, receipt.review_revision_id,
      receipt.document_slot, receipt.receipt_id, receipt.settlement_id, receipt.manifest_digest,
      receipt.certificate_generation, receipt.certificate_version, receipt.leaf_digest,
      receipt.covered_digest, receipt.token_digest, receipt.cms_digest, receipt.event_sequence, receipt.event_digest
    );
    insert into opencharter_private.signing_standard_issuance_staged (company_id, decision_id, document_slot, receipt_id, cms)
    values (receipt.company_id, receipt.decision_id, receipt.document_slot, receipt.receipt_id, cms);
  elsif step.phase in ('recover', 'open-assembly') then
    select r.* into strict receipt from opencharter_private.signing_standard_issuance_receipts as r
    join opencharter_private.signing_standard_issuance_steps as i
      on (i.company_id, i.decision_id, i.step_id) = (r.company_id, r.decision_id, r.settlement_id)
    where (r.company_id, r.decision_id, r.document_slot) = (step.company_id, step.decision_id, step.document_slot)
      and i.transaction_id <> step.transaction_id
      and (step.phase = 'open-assembly' or (i.operation_id, i.owner_id) = (step.operation_id, step.owner_id));
  end if;

  if step.phase in ('issue', 'settle', 'recover', 'open-assembly') then
    reply := reply || jsonb_build_object('manifestSha256', encode(approved.manifest_digest, 'hex'),
      'profile', 'pdf-seal-v1', 'leafFingerprintSha256', certificate->>2, 'certificateVersion', (certificate->>1)::bigint,
      'documentId', slot.document_id, 'sourceVersionId', slot.document_version_id,
      'candidateResourceId', slot.candidate_resource_id, 'candidateVersionId', slot.candidate_version_id,
      'coveredSha256', encode(slot.covered_digest, 'hex'));
  end if;
  if step.phase in ('settle', 'recover', 'open-assembly') then
    reply := reply || jsonb_build_object('receiptId', receipt.receipt_id,
      'tokenSha256', encode(receipt.token_digest, 'hex'), 'cmsSha256', encode(receipt.cms_digest, 'hex'));
  end if;
  if step.phase = 'authorize-assembly' then
    reply := reply || jsonb_build_object('assemblyAuditId', step.step_id, 'slots', complete_set);
  elsif step.phase = 'open-assembly' then
    select b.cms into strict cms from opencharter_private.signing_standard_issuance_staged as b
    where (b.company_id, b.decision_id, b.document_slot, b.receipt_id, b.cms_digest) =
      (receipt.company_id, receipt.decision_id, receipt.document_slot, receipt.receipt_id, receipt.cms_digest);
    reply := reply || jsonb_build_object('assemblyAuditId', step.assembly_audit_id, 'cmsHex', encode(cms, 'hex'));
  end if;

  if not pg_try_advisory_xact_lock_shared(205776, step.backend_pid) then
    raise check_violation;
  end if;
  return reply;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing standard issuance contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing standard issuance requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing standard issuance unavailable' using errcode = '42501';
end;
$$;

revoke all on function
  opencharter_private.lock_signing_standard_issuance_authority(
    opencharter_private.signing_standard_seal_decisions, jsonb, bigint, bigint, bigint),
  opencharter_private.exchange_signing_standard_issuance(bytea)
from public, anon, authenticated, service_role, authenticator;
) is distinct from true
    then
      raise check_violation;
    end if;
    cms := decode(measurement->>4, 'hex');
    receipt.company_id := step.company_id;
    receipt.decision_id := step.decision_id;
    receipt.envelope_id := approved.envelope_id;
    receipt.review_revision_id := approved.review_revision_id;
    receipt.document_slot := step.document_slot;
    receipt.receipt_id := gen_random_uuid();
    receipt.settlement_id := step.step_id;
    receipt.manifest_digest := approved.manifest_digest;
    receipt.certificate_generation := generation;
    receipt.certificate_version := (certificate->>1)::bigint;
    receipt.leaf_digest := decode(certificate->>2, 'hex');
    receipt.covered_digest := slot.covered_digest;
    receipt.cms_digest := sha256(cms);
    receipt.token_digest := sha256(convert_to('<' || upper(encode(cms, 'hex') collate "C")
      || repeat('0', 65536 - octet_length(cms) * 2) || '>', 'UTF8'));
    if cms = decode(repeat('00', octet_length(cms)), 'hex')
      or measurement is distinct from jsonb_build_array(encode(receipt.covered_digest, 'hex'),
        encode(receipt.token_digest, 'hex'), encode(receipt.leaf_digest, 'hex'),
        receipt.certificate_version, encode(cms, 'hex'))
    then
      raise check_violation;
    end if;
  end if;

  step.decided_at := clock_timestamp();
  checked_ms := floor(extract(epoch from step.decided_at) * 1000)::bigint;
  step.commit_deadline_ms := least(authority_end_ms, commit_ms, permit_end_ms, step.operation_expires_at_ms,
    floor(extract(epoch from (proof.verified_at + interval '5 seconds')) * 1000)::bigint);
  if step.decided_at < proof.verified_at or checked_ms >= step.commit_deadline_ms
    or commit_ms > checked_ms + 5000
    or step.operation_expires_at_ms > approved.valid_until_ms
  then
    raise check_violation;
  end if;

  set constraints opencharter_private.signing_standard_issuance_check_commit deferred;
  insert into opencharter_private.signing_standard_issuance_steps select (step).*;
  reply := jsonb_build_object('operationId', step.operation_id, 'attemptId', approved.attempt_id,
    'decisionId', approved.decision_id, 'phase', step.phase, 'slot', step.document_slot);

  if step.phase = 'settle' then
    select e.event_count, e.head_digest into strict receipt.event_sequence, receipt.event_digest
    from opencharter_private.append_signing_event(approved.company_id, approved.envelope_id,
      approved.review_revision_id, 'seal_issued', 'service', (approved.body->>'serviceId')::uuid,
      approved.manifest_digest, receipt.receipt_id) as e;
    insert into opencharter_private.signing_standard_issuance_receipts (
      company_id, decision_id, envelope_id, review_revision_id, document_slot, receipt_id, settlement_id,
      manifest_digest, certificate_generation, certificate_version, leaf_digest, covered_digest,
      token_digest, cms_digest, event_sequence, event_digest
    ) values (
      receipt.company_id, receipt.decision_id, receipt.envelope_id, receipt.review_revision_id,
      receipt.document_slot, receipt.receipt_id, receipt.settlement_id, receipt.manifest_digest,
      receipt.certificate_generation, receipt.certificate_version, receipt.leaf_digest,
      receipt.covered_digest, receipt.token_digest, receipt.cms_digest, receipt.event_sequence, receipt.event_digest
    );
    insert into opencharter_private.signing_standard_issuance_staged (company_id, decision_id, document_slot, receipt_id, cms)
    values (receipt.company_id, receipt.decision_id, receipt.document_slot, receipt.receipt_id, cms);
  elsif step.phase in ('recover', 'open-assembly') then
    select r.* into strict receipt from opencharter_private.signing_standard_issuance_receipts as r
    join opencharter_private.signing_standard_issuance_steps as i
      on (i.company_id, i.decision_id, i.step_id) = (r.company_id, r.decision_id, r.settlement_id)
    where (r.company_id, r.decision_id, r.document_slot) = (step.company_id, step.decision_id, step.document_slot)
      and i.transaction_id <> step.transaction_id
      and (step.phase = 'open-assembly' or (i.operation_id, i.owner_id) = (step.operation_id, step.owner_id));
  end if;

  if step.phase in ('issue', 'settle', 'recover', 'open-assembly') then
    reply := reply || jsonb_build_object('manifestSha256', encode(approved.manifest_digest, 'hex'),
      'profile', 'pdf-seal-v1', 'leafFingerprintSha256', certificate->>2, 'certificateVersion', (certificate->>1)::bigint,
      'documentId', slot.document_id, 'sourceVersionId', slot.document_version_id,
      'candidateResourceId', slot.candidate_resource_id, 'candidateVersionId', slot.candidate_version_id,
      'coveredSha256', encode(slot.covered_digest, 'hex'));
  end if;
  if step.phase in ('settle', 'recover', 'open-assembly') then
    reply := reply || jsonb_build_object('receiptId', receipt.receipt_id,
      'tokenSha256', encode(receipt.token_digest, 'hex'), 'cmsSha256', encode(receipt.cms_digest, 'hex'));
  end if;
  if step.phase = 'authorize-assembly' then
    reply := reply || jsonb_build_object('assemblyAuditId', step.step_id, 'slots', complete_set);
  elsif step.phase = 'open-assembly' then
    select b.cms into strict cms from opencharter_private.signing_standard_issuance_staged as b
    where (b.company_id, b.decision_id, b.document_slot, b.receipt_id, b.cms_digest) =
      (receipt.company_id, receipt.decision_id, receipt.document_slot, receipt.receipt_id, receipt.cms_digest);
    reply := reply || jsonb_build_object('assemblyAuditId', step.assembly_audit_id, 'cmsHex', encode(cms, 'hex'));
  end if;

  if not pg_try_advisory_xact_lock_shared(205776, step.backend_pid) then
    raise check_violation;
  end if;
  return reply;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing standard issuance contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing standard issuance requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing standard issuance unavailable' using errcode = '42501';
end;
$$;

revoke all on function
  opencharter_private.lock_signing_standard_issuance_authority(
    opencharter_private.signing_standard_seal_decisions, jsonb, bigint, bigint, bigint),
  opencharter_private.exchange_signing_standard_issuance(bytea)
from public, anon, authenticated, service_role, authenticator;
