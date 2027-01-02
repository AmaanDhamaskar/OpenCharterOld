-- Protected projection of the reconciled primary selection. Certificate
-- control must change this row under the company and scope locks.
create table opencharter_private.signing_standard_seal_scopes (
  company_id uuid not null references public.companies (company_id),
  deployment_id uuid not null,
  certificate_facts jsonb not null check (jsonb_typeof(certificate_facts) = 'array'
    and octet_length(certificate_facts::text) <= 1024),
  active boolean not null,
  not_before_ms bigint not null,
  not_after_ms bigint not null,
  check (not_before_ms >= 0 and not_after_ms > not_before_ms and not_after_ms <= 253402300799999),
  primary key (company_id, deployment_id)
);

-- The authenticated human observer and independent manifest verifier write
-- different records under different principals. Stamp physical identity here.
create table opencharter_private.signing_standard_seal_observations (
  company_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  decision_id uuid not null,
  body_digest bytea not null check (octet_length(body_digest) = 32),
  observed_at timestamptz not null check (isfinite(observed_at)),
  observer_login name not null,
  observer_role name not null,
  observer_transaction_id xid8 not null,
  primary key (company_id, decision_id),
  foreign key (company_id, envelope_id, review_revision_id)
    references opencharter_private.signing_standard_freezes (company_id, envelope_id, review_revision_id)
);

create table opencharter_private.signing_standard_seal_proofs (
  company_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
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
  primary key (company_id, backend_pid, transaction_id, login_role, execution_role),
  unique (company_id, admission_id),
  unique (company_id, permit_id),
  check (admission_id <> permit_id),
  foreign key (company_id, envelope_id, review_revision_id)
    references opencharter_private.signing_standard_freezes (company_id, envelope_id, review_revision_id),
  check (login_role <> execution_role and verifier_login <> login_role
    and verifier_role <> execution_role and verifier_transaction_id <> transaction_id)
);

-- The decision is the restricted audit record and the source of the receipt.
-- Keep the approved body intact for exact recovery and downstream slot checks.
create table opencharter_private.signing_standard_seal_decisions (
  company_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  attempt_id uuid not null,
  decision_id uuid not null,
  operation_id uuid not null,
  receipt_id uuid not null,
  audit_id uuid not null,
  administrator_membership_id uuid not null,
  auth_generation bigint not null,
  deployment_id uuid not null,
  nonce bytea not null check (octet_length(nonce) = 32),
  manifest_digest bytea not null check (octet_length(manifest_digest) = 32),
  body jsonb not null check (jsonb_typeof(body) = 'object' and octet_length(body::text) <= 8192),
  event_sequence integer not null,
  event_digest bytea not null,
  backend_pid integer not null,
  transaction_id xid8 not null unique,
  login_role name not null,
  execution_role name not null,
  decided_at timestamptz not null check (isfinite(decided_at)),
  valid_until_ms bigint not null,
  commit_deadline_ms bigint not null,
  primary key (company_id, decision_id),
  unique (company_id, operation_id),
  unique (company_id, envelope_id, review_revision_id),
  unique (company_id, attempt_id),
  unique (company_id, nonce),
  unique (company_id, receipt_id),
  unique (company_id, audit_id),
  unique (company_id, decision_id, envelope_id, review_revision_id),
  foreign key (company_id, envelope_id, review_revision_id)
    references opencharter_private.signing_standard_freezes (company_id, envelope_id, review_revision_id),
  foreign key (company_id, attempt_id)
    references opencharter_private.signing_standard_freezes (company_id, attempt_id),
  foreign key (company_id, deployment_id)
    references opencharter_private.signing_standard_seal_scopes (company_id, deployment_id),
  foreign key (company_id, decision_id)
    references opencharter_private.signing_standard_seal_observations (company_id, decision_id),
  foreign key (company_id, auth_generation)
    references opencharter_private.signing_auth_generations (company_id, generation),
  foreign key (company_id, administrator_membership_id)
    references opencharter_private.used_membership_ids (company_id, id),
  foreign key (company_id, envelope_id, event_sequence, event_digest)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest),
  foreign key (company_id, backend_pid, transaction_id, login_role, execution_role)
    references opencharter_private.signing_standard_seal_proofs
      (company_id, backend_pid, transaction_id, login_role, execution_role),
  check (floor(extract(epoch from decided_at) * 1000) < commit_deadline_ms
    and commit_deadline_ms <= valid_until_ms)
);

create table opencharter_private.signing_standard_seal_slots (
  company_id uuid not null,
  decision_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  document_slot smallint not null check (document_slot between 1 and 8),
  document_id uuid not null,
  document_version_id uuid not null,
  candidate_resource_id uuid not null,
  candidate_version_id uuid not null,
  frame_digest bytea not null check (octet_length(frame_digest) = 32),
  pdf_digest bytea not null check (octet_length(pdf_digest) = 32),
  covered_digest bytea not null check (octet_length(covered_digest) = 32),
  pdf_bytes integer not null check (pdf_bytes between 1 and 33554432),
  primary key (company_id, decision_id, document_slot),
  unique (company_id, decision_id, candidate_resource_id),
  unique (company_id, decision_id, candidate_version_id),
  foreign key (company_id, decision_id, envelope_id, review_revision_id)
    references opencharter_private.signing_standard_seal_decisions
      (company_id, decision_id, envelope_id, review_revision_id),
  foreign key (company_id, envelope_id, review_revision_id, document_slot)
    references opencharter_private.signing_envelope_documents (company_id, envelope_id, review_revision_id, document_slot),
  foreign key (company_id, envelope_id, review_revision_id, document_id)
    references opencharter_private.signing_envelope_documents (company_id, envelope_id, review_revision_id, document_id)
);

-- A receipt recovery queues its own terminal check against its fresh proof.
-- The committed row records only the authorization to return an existing receipt.
create table opencharter_private.signing_standard_seal_recoveries (
  company_id uuid not null,
  decision_id uuid not null,
  backend_pid integer not null,
  transaction_id xid8 not null,
  login_role name not null,
  execution_role name not null,
  decided_at timestamptz not null check (isfinite(decided_at)),
  commit_deadline_ms bigint not null,
  primary key (company_id, transaction_id),
  foreign key (company_id, decision_id)
    references opencharter_private.signing_standard_seal_decisions (company_id, decision_id),
  foreign key (company_id, backend_pid, transaction_id, login_role, execution_role)
    references opencharter_private.signing_standard_seal_proofs
      (company_id, backend_pid, transaction_id, login_role, execution_role),
  check (floor(extract(epoch from decided_at) * 1000) < commit_deadline_ms)
);

do $$
declare
  target regclass;
begin
  foreach target in array array[
    'opencharter_private.signing_standard_seal_scopes',
    'opencharter_private.signing_standard_seal_observations',
    'opencharter_private.signing_standard_seal_proofs',
    'opencharter_private.signing_standard_seal_decisions',
    'opencharter_private.signing_standard_seal_slots',
    'opencharter_private.signing_standard_seal_recoveries'
  ]::regclass[] loop
    execute format('alter table %s enable row level security', target);
    execute format('alter table %s force row level security', target);
    execute format('revoke all on %s from public, anon, authenticated, service_role, authenticator', target);
    execute format('create policy deny_read on %s for select using (false)', target);
    execute format('create policy deny_create on %s for insert with check (false)', target);
    execute format('create policy deny_change on %s for update using (false) with check (false)', target);
    execute format('create policy deny_remove on %s for delete using (false)', target);
    execute format('create trigger keep_history before %sdelete on %s
      for each row execute function opencharter_private.reject_history_mutation()',
      case when target = 'opencharter_private.signing_standard_seal_scopes'::regclass
        then '' else 'update or ' end, target);
    execute format('create trigger keep_history_on_truncate before truncate on %s
      for each statement execute function opencharter_private.reject_history_mutation()', target);
    execute format('alter table %s enable always trigger keep_history', target);
    execute format('alter table %s enable always trigger keep_history_on_truncate', target);
  end loop;
end;
$$;

create function opencharter_private.stamp_signing_standard_seal_observation()
returns trigger language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  new.observer_login := session_user;
  new.observer_role := current_user;
  new.observer_transaction_id := pg_current_xact_id();
  new.observed_at := clock_timestamp();
  return new;
end;
$$;

create trigger stamp_observation before insert on opencharter_private.signing_standard_seal_observations
  for each row execute function opencharter_private.stamp_signing_standard_seal_observation();
alter table opencharter_private.signing_standard_seal_observations enable always trigger stamp_observation;

create function opencharter_private.stamp_signing_standard_seal_proof()
returns trigger language plpgsql volatile security invoker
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

create trigger stamp_proof before insert on opencharter_private.signing_standard_seal_proofs
  for each row execute function opencharter_private.stamp_signing_standard_seal_proof();
alter table opencharter_private.signing_standard_seal_proofs enable always trigger stamp_proof;

-- Every authority lock remains on the accepting physical connection until
-- the original login commits. Only immutable deadline evidence is read here.
create function opencharter_private.check_signing_standard_seal_commit()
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
  raise exception 'Signing standard seal approval unavailable' using errcode = '42501';
end;
$$;

create constraint trigger signing_standard_seal_check_commit
  after insert on opencharter_private.signing_standard_seal_decisions
  deferrable initially deferred for each row
  execute function opencharter_private.check_signing_standard_seal_commit();
alter table opencharter_private.signing_standard_seal_decisions
  enable always trigger signing_standard_seal_check_commit;

create constraint trigger signing_standard_seal_recovery_check_commit
  after insert on opencharter_private.signing_standard_seal_recoveries
  deferrable initially deferred for each row
  execute function opencharter_private.check_signing_standard_seal_commit();
alter table opencharter_private.signing_standard_seal_recoveries
  enable always trigger signing_standard_seal_recovery_check_commit;

-- A fixed private wrapper chooses approval or recovery. The verifier binds
-- the exact SQL, binary request, physical connection and transaction. All
-- verification of PDFs, storage, Auth JWT and supervisor happens off-lock.
create function opencharter_private.decide_signing_standard_seal(p_request bytea, p_recover boolean)
returns jsonb language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  request_text text;
  request jsonb;
  decision_body jsonb;
  certificate jsonb;
  profile jsonb;
  slots jsonb;
  choice jsonb;
  reviewed_slot jsonb;
  artifact jsonb;
  company uuid;
  envelope uuid;
  review uuid;
  administrator uuid;
  member_session uuid;
  membership uuid;
  membership_version timestamptz;
  token_expiry_ms bigint;
  token_not_before_ms bigint;
  commit_ms bigint;
  workload_ms bigint;
  admitted_ms bigint;
  permit_ms bigint;
  admission_end_ms bigint;
  permit_end_ms bigint;
  checked_admission_id uuid;
  checked_permit_id uuid;
  checked_at timestamptz;
  checked_ms bigint;
  director_deadline_ms bigint;
  recovery_deadline_ms bigint;
  authority_memberships uuid[];
  authority_users uuid[];
  session_grant record;
  selection opencharter_private.signing_standard_seal_scopes;
  reservation opencharter_private.signing_standard_freezes;
  human opencharter_private.signing_standard_seal_observations;
  proof opencharter_private.signing_standard_seal_proofs;
  result opencharter_private.signing_standard_seal_decisions;
  checked_slot opencharter_private.signing_standard_seal_slots;
  occupied uuid[] := array[]::uuid[];
  checked_slots opencharter_private.signing_standard_seal_slots[] := array[]::opencharter_private.signing_standard_seal_slots[];
  maximum_ms constant bigint := 253402300799999;
  hex_digest constant text := '^[0-9a-f]{64}$';
  slot_number integer := 0;
  total_bytes integer := 0;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  perform opencharter_private.assert_signing_guest_transaction_open();
  if p_recover is null or p_request is null or octet_length(p_request) not between 1 and 12288 then
    raise check_violation;
  end if;
  request_text := convert_from(p_request, 'UTF8');
  if request_text is not json object with unique keys then
    raise check_violation;
  end if;
  request := request_text::jsonb;
  decision_body := request->'decision';
  certificate := decision_body->'certificate';
  profile := request->'authProfile';
  slots := decision_body->'slots';
  company := (decision_body->>'companyId')::uuid;
  envelope := (decision_body->>'envelopeId')::uuid;
  review := (decision_body->>'reviewRevisionId')::uuid;
  administrator := (decision_body->>'administratorId')::uuid;
  member_session := (decision_body->>'sessionId')::uuid;
  membership := (decision_body->>'membershipId')::uuid;
  membership_version := (decision_body->>'membershipVersion')::timestamptz;
  result.company_id := company;
  result.envelope_id := envelope;
  result.review_revision_id := review;
  result.attempt_id := (decision_body->>'attemptId')::uuid;
  result.decision_id := (decision_body->>'decisionId')::uuid;
  result.operation_id := (decision_body->>'operationId')::uuid;
  result.administrator_membership_id := membership;
  result.auth_generation := (decision_body->>'authGeneration')::bigint;
  result.deployment_id := (decision_body->>'deploymentId')::uuid;
  result.nonce := decode(decision_body->>'nonce', 'hex');
  result.manifest_digest := decode(decision_body->>'manifestSha256', 'hex');
  result.body := decision_body;
  result.login_role := session_user;
  result.execution_role := current_user;
  result.backend_pid := pg_backend_pid();
  result.transaction_id := pg_current_xact_id();
  token_expiry_ms := (request->>'tokenExpiresAtMs')::bigint;
  token_not_before_ms := (request->>'tokenNotBeforeMs')::bigint;
  commit_ms := (request->>'commitDeadlineMs')::bigint;
  workload_ms := (request->>'workloadDeadlineMs')::bigint;
  admitted_ms := (request #>> '{admission,issuedAtMs}')::bigint;
  permit_ms := (request #>> '{admission,permitAtMs}')::bigint;
  admission_end_ms := (request #>> '{admission,expiresAtMs}')::bigint;
  permit_end_ms := (request #>> '{admission,permitExpiresAtMs}')::bigint;
  checked_admission_id := (request #>> '{admission,id}')::uuid;
  checked_permit_id := (request #>> '{admission,permitId}')::uuid;

  if num_nulls(company, envelope, review, administrator, member_session, membership, membership_version,
      result.attempt_id, result.decision_id, result.operation_id, result.auth_generation, result.deployment_id,
      result.nonce, result.manifest_digest, token_expiry_ms, commit_ms, workload_ms, admitted_ms, permit_ms,
      admission_end_ms, permit_end_ms, checked_admission_id, checked_permit_id) <> 0
    or not isfinite(membership_version)
    or result.decision_id = result.operation_id
    or (decision_body->>'action') collate "C" is distinct from 'approve-standard-seal'
    or (decision_body->>'operationId') collate "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or (decision_body->>'nonce') collate "C" !~ hex_digest or result.nonce = decode(repeat('00', 32), 'hex')
    or (decision_body->>'manifestSha256') collate "C" !~ hex_digest
    or (jsonb_typeof(slots) = 'array' and jsonb_array_length(slots) between 1 and 8) is distinct from true
    or (jsonb_typeof(profile) = 'array' and jsonb_array_length(profile) = 6) is distinct from true
    or (jsonb_typeof(certificate) = 'array' and jsonb_array_length(certificate) = 10
      and (certificate->>0) collate "C" ~ '^[1-9][0-9]{0,18}$'
      and (certificate->>1) collate "C" ~ '^[1-9][0-9]{0,18}$'
      and 0 < (certificate->>1)::bigint and (certificate->>1)::bigint <= (certificate->>0)::bigint
      and (certificate->>9)::uuid is not null) is distinct from true
    or exists (select from generate_series(2, 8) as field
      where ((certificate->>field) collate "C" ~ hex_digest) is distinct from true)
    or exists (select from generate_series(1, 5) as field
      where ((profile->>field) collate "C" ~ hex_digest) is distinct from true)
    or request is distinct from jsonb_build_object(
      'decision', decision_body, 'authProfile', profile, 'recover', p_recover,
      'tokenExpiresAtMs', token_expiry_ms, 'tokenNotBeforeMs', token_not_before_ms,
      'commitDeadlineMs', commit_ms, 'workloadDeadlineMs', workload_ms,
      'admission', jsonb_build_object('id', checked_admission_id, 'permitId', checked_permit_id,
        'issuedAtMs', admitted_ms, 'permitAtMs', permit_ms, 'expiresAtMs', admission_end_ms,
        'permitExpiresAtMs', permit_end_ms))
    or decision_body - array['action', 'companyId', 'envelopeId', 'reviewRevisionId', 'fence',
      'attemptId', 'freezeOperationId', 'decisionId', 'operationId', 'administratorId', 'sessionId',
      'membershipId', 'membershipVersion', 'authGeneration', 'deploymentId', 'serviceId',
      'serviceVersionId', 'directorTimeZone', 'nonce', 'manifestSha256', 'certificate', 'slots'] <> '{}'::jsonb
    or (0 <= admitted_ms and admitted_ms <= permit_ms and permit_ms < permit_end_ms
      and permit_end_ms <= admission_end_ms and admission_end_ms <= maximum_ms
      and token_expiry_ms between 1 and maximum_ms and workload_ms between 1 and maximum_ms
      and commit_ms between 1 and maximum_ms
      and (token_not_before_ms is null or token_not_before_ms between 0 and maximum_ms)
      and checked_admission_id <> checked_permit_id) is distinct from true
  then
    raise check_violation;
  end if;

  -- T135 comes before the T51 lock order. Resolve the complete authority
  -- set in fresh statements after waiting for the company's row lock.
  perform opencharter_private.require_signing_auth_generation(company, result.auth_generation,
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

  -- T111 requires all Auth users to be locked before any Auth session.
  -- Include the T254 authorities so its later recheck only re-locks these users.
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
  where (s.company_id, s.deployment_id) = (company, result.deployment_id) for share of s;
  if not found then
    raise check_violation;
  end if;
  select s.* into strict selection from opencharter_private.signing_standard_seal_scopes as s
  where (s.company_id, s.deployment_id, s.active, s.certificate_facts) =
    (company, result.deployment_id, true, certificate);

  perform 1 from opencharter_private.signing_envelopes as e
  where (e.company_id, e.id) = (company, envelope) for no key update of e;
  if not found then
    raise check_violation;
  end if;
  select f.* into strict reservation from opencharter_private.signing_standard_freezes as f
  where (f.company_id, f.envelope_id, f.review_revision_id, f.attempt_id) =
    (company, envelope, review, result.attempt_id) for share of f;
  perform opencharter_private.lock_signing_standard_freeze(company, envelope, review,
    result.attempt_id, (decision_body->>'freezeOperationId')::uuid, (decision_body->>'fence')::integer,
    result.deployment_id, (decision_body->>'serviceId')::uuid, (decision_body->>'serviceVersionId')::uuid,
    workload_ms, decision_body->>'directorTimeZone');

  if result.operation_id in (reservation.operation_id, reservation.send_operation_id)
    or result.decision_id in (reservation.operation_id, reservation.send_operation_id)
    or result.nonce = reservation.nonce
    or jsonb_array_length(slots) <> jsonb_array_length(reservation.inputs->'artifacts')
    or not (decision_body ? 'directorTimeZone')
  then
    raise check_violation;
  end if;

  select h.* into strict human from opencharter_private.signing_standard_seal_observations as h
  where (h.company_id, h.envelope_id, h.review_revision_id, h.decision_id) =
    (company, envelope, review, result.decision_id)
    and h.body_digest = sha256(convert_to(decision_body::text, 'UTF8'))
    and h.observer_login not in (session_user, current_user)
    and h.observer_role not in (session_user, current_user)
    and h.observer_transaction_id not in (result.transaction_id, reservation.transaction_id);

  select v.* into strict proof from opencharter_private.signing_standard_seal_proofs as v
  where (v.company_id, v.envelope_id, v.review_revision_id, v.backend_pid, v.transaction_id,
      v.login_role, v.execution_role) =
    (company, envelope, review, pg_backend_pid(), result.transaction_id, session_user, current_user)
    and v.statement_digest = sha256(convert_to(btrim(current_query(), E' \t\r\n;'), 'UTF8'))
    and v.request_digest = sha256(p_request)
    and (v.admission_id, v.permit_id) = (checked_admission_id, checked_permit_id)
    and v.verifier_login not in (session_user, current_user, human.observer_login, human.observer_role)
    and v.verifier_role not in (session_user, current_user, human.observer_login, human.observer_role)
    and v.verifier_transaction_id <> human.observer_transaction_id;

  checked_at := clock_timestamp();
  checked_ms := floor(extract(epoch from checked_at) * 1000)::bigint;
  director_deadline_ms := opencharter_private.signing_standard_director_deadline_ms(
    reservation.director_term, reservation.director_time_zone);
  result.valid_until_ms := least(reservation.expires_at_ms, workload_ms, selection.not_after_ms,
    director_deadline_ms, floor(extract(epoch from session_grant.valid_until) * 1000)::bigint);
  result.commit_deadline_ms := least(commit_ms, result.valid_until_ms, permit_end_ms,
    floor(extract(epoch from (proof.verified_at + interval '5 seconds')) * 1000)::bigint);
  if human.observed_at < reservation.issued_at or human.observed_at > proof.verified_at
    or (not p_recover and checked_at >= human.observed_at + interval '60 seconds')
    or checked_at < proof.verified_at
    or permit_ms > floor(extract(epoch from proof.verified_at) * 1000)
    or admitted_ms < floor(extract(epoch from reservation.issued_at) * 1000)
    or admission_end_ms > reservation.expires_at_ms
    or checked_ms < selection.not_before_ms or checked_ms >= result.commit_deadline_ms
    or commit_ms > checked_ms + 5000
  then
    raise check_violation;
  end if;

  if p_recover then
    recovery_deadline_ms := result.commit_deadline_ms;
    select d.* into strict result from opencharter_private.signing_standard_seal_decisions as d
    where (d.company_id, d.decision_id, d.operation_id, d.body) =
      (company, result.decision_id, result.operation_id, decision_body)
      and d.transaction_id <> pg_current_xact_id() and checked_ms < d.valid_until_ms;

    set constraints opencharter_private.signing_standard_seal_recovery_check_commit deferred;
    insert into opencharter_private.signing_standard_seal_recoveries (
      company_id, decision_id, backend_pid, transaction_id, login_role, execution_role,
      decided_at, commit_deadline_ms
    ) values (
      company, result.decision_id, pg_backend_pid(), pg_current_xact_id(), session_user, current_user,
      checked_at, least(recovery_deadline_ms, result.valid_until_ms)
    );
  else
    if exists (
      select from opencharter_private.signing_standard_seal_decisions as d
      where (d.company_id, d.envelope_id, d.review_revision_id) = (company, envelope, review)
    ) then
      raise check_violation;
    end if;

    for reviewed_slot in select value from jsonb_array_elements(reservation.inputs->'artifacts') loop
      occupied := occupied || array[(reviewed_slot->>1)::uuid, (reviewed_slot->>2)::uuid];
      for artifact in select value from jsonb_array_elements(reviewed_slot->4) loop
        occupied := occupied || array[(artifact->>1)::uuid, (artifact->>2)::uuid];
      end loop;
    end loop;

    for choice in select value from jsonb_array_elements(slots) loop
      slot_number := slot_number + 1;
      reviewed_slot := reservation.inputs->'artifacts'->(slot_number - 1);
      checked_slot.company_id := company;
      checked_slot.decision_id := result.decision_id;
      checked_slot.envelope_id := envelope;
      checked_slot.review_revision_id := review;
      checked_slot.document_slot := slot_number;
      checked_slot.document_id := (choice->>1)::uuid;
      checked_slot.document_version_id := (choice->>2)::uuid;
      checked_slot.candidate_resource_id := (choice->>3)::uuid;
      checked_slot.candidate_version_id := (choice->>4)::uuid;
      checked_slot.frame_digest := decode(choice->>5, 'hex');
      checked_slot.pdf_digest := decode(choice->>6, 'hex');
      checked_slot.covered_digest := decode(choice->>7, 'hex');
      checked_slot.pdf_bytes := (choice->>8)::integer;
      if choice is distinct from jsonb_build_array(slot_number, checked_slot.document_id,
          checked_slot.document_version_id, checked_slot.candidate_resource_id, checked_slot.candidate_version_id,
          encode(checked_slot.frame_digest, 'hex'), encode(checked_slot.pdf_digest, 'hex'),
          encode(checked_slot.covered_digest, 'hex'), checked_slot.pdf_bytes)
        or (choice->0, choice->1, choice->2) is distinct from (reviewed_slot->0, reviewed_slot->1, reviewed_slot->2)
        or (checked_slot.candidate_resource_id <> checked_slot.candidate_version_id
          and checked_slot.candidate_resource_id <> all(occupied)
          and checked_slot.candidate_version_id <> all(occupied)
          and octet_length(checked_slot.frame_digest) = 32 and octet_length(checked_slot.pdf_digest) = 32
          and octet_length(checked_slot.covered_digest) = 32 and checked_slot.pdf_bytes between 1 and 33554432)
          is distinct from true
      then
        raise check_violation;
      end if;
      occupied := occupied || array[checked_slot.candidate_resource_id, checked_slot.candidate_version_id];
      checked_slots := array_append(checked_slots, checked_slot);
      total_bytes := total_bytes + checked_slot.pdf_bytes;
    end loop;

    result.decided_at := clock_timestamp();
    result.commit_deadline_ms := least(result.commit_deadline_ms,
      floor(extract(epoch from (human.observed_at + interval '60 seconds')) * 1000)::bigint);
    if total_bytes > 33554432 or result.decided_at < checked_at
      or floor(extract(epoch from result.decided_at) * 1000) >= result.commit_deadline_ms
    then
      raise check_violation;
    end if;
    result.audit_id := gen_random_uuid();
    result.receipt_id := gen_random_uuid();
    select e.event_count, e.head_digest into strict result.event_sequence, result.event_digest
    from opencharter_private.append_signing_event(company, envelope, review, 'seal_authorized', 'member',
      membership, result.manifest_digest, result.audit_id) as e;
    set constraints opencharter_private.signing_standard_seal_check_commit deferred;
    insert into opencharter_private.signing_standard_seal_decisions select (result).*;
    insert into opencharter_private.signing_standard_seal_slots select * from unnest(checked_slots);
  end if;

  if not pg_try_advisory_xact_lock_shared(205776, pg_backend_pid()) then
    raise check_violation;
  end if;

  return jsonb_build_object('decisionId', result.decision_id, 'receiptId', result.receipt_id,
    'operationId', result.operation_id, 'attemptId', result.attempt_id);
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing standard seal approval contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing standard seal approval requires Read Committed' using errcode = '25000';
  when others then
    raise exception 'Signing standard seal approval unavailable' using errcode = '42501';
end;
$$;

revoke all on function
  opencharter_private.stamp_signing_standard_seal_observation(),
  opencharter_private.stamp_signing_standard_seal_proof(),
  opencharter_private.check_signing_standard_seal_commit(),
  opencharter_private.decide_signing_standard_seal(bytea, boolean)
from public, anon, authenticated, service_role, authenticator;
