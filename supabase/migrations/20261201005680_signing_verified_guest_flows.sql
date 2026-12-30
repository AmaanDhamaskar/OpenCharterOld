-- One immutable T189 result for the exact T195 admission, T36 session and
-- T112 outcome. The associated T196 preparation exists only during finish.
create table opencharter_private.signing_verified_guest_flows (
  company_id uuid not null,
  flow_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  assignment_id uuid not null,
  challenge_id uuid not null,
  session_id uuid not null,
  operation_id uuid not null,
  login_role name not null,
  finish_transaction_id xid8 not null,
  source_generation bigint not null check (source_generation between 2 and 4294967294),
  source_issued_at_ms bigint not null check (source_issued_at_ms between 0 and 9007199254740991),
  verified_generation bigint not null check (verified_generation = source_generation + 1),
  verified_at_ms bigint not null check (verified_at_ms between source_issued_at_ms and 9007199254740991),
  authority_expires_at_ms bigint not null check (
    authority_expires_at_ms > verified_at_ms and authority_expires_at_ms <= 9007199254740991
  ),
  tab_verifier text collate "C" not null check (tab_verifier ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
  open_notice_verifier text collate "C" not null check (open_notice_verifier ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
  logout_verifier text collate "C" not null check (logout_verifier ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
  check (tab_verifier <> open_notice_verifier and tab_verifier <> logout_verifier
    and open_notice_verifier <> logout_verifier),
  primary key (company_id, flow_id),
  unique (company_id, operation_id),
  unique (company_id, session_id),
  foreign key (company_id, flow_id, challenge_id, source_generation, operation_id, login_role)
    references opencharter_private.signing_code_verification_admissions
      (company_id, flow_id, challenge_id, generation, operation_id, login_role),
  foreign key (company_id, envelope_id, review_revision_id, assignment_id)
    references opencharter_private.signing_envelope_recipients
      (company_id, envelope_id, review_revision_id, assignment_id),
  foreign key (company_id, challenge_id)
    references opencharter_private.signing_guest_challenges (company_id, id),
  foreign key (company_id, session_id)
    references opencharter_private.signing_guest_sessions (company_id, id),
  foreign key (company_id, operation_id)
    references opencharter_private.signing_guest_code_receipts (company_id, operation_id)
);

create index signing_verified_guest_flows_proofs on opencharter_private.signing_verified_guest_flows
  using gin ((array[tab_verifier, open_notice_verifier, logout_verifier]));

alter table opencharter_private.signing_verified_guest_flows enable row level security;
alter table opencharter_private.signing_verified_guest_flows force row level security;
revoke all on opencharter_private.signing_verified_guest_flows
  from public, anon, authenticated, service_role, authenticator;

create policy signing_verified_guest_flows_read on opencharter_private.signing_verified_guest_flows
  for select using (false);
create policy signing_verified_guest_flows_create on opencharter_private.signing_verified_guest_flows
  for insert with check (false);
create policy signing_verified_guest_flows_change on opencharter_private.signing_verified_guest_flows
  for update using (false) with check (false);
create policy signing_verified_guest_flows_remove on opencharter_private.signing_verified_guest_flows
  for delete using (false);

-- Run after insert RLS. Finish must still hold the T196 locks and have
-- inserted the T112 receipt on the very same backend and transaction.
create function opencharter_private.check_signing_verified_guest_flow()
returns trigger
language plpgsql volatile security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  prepared opencharter_private.signing_code_verification_preparations;
  work opencharter_private.signing_initial_code_work;
  eligible record;
  live record;
  checked_at timestamptz;
  checked_at_ms bigint;
  verify_before_ms bigint;
  issued_at_ms bigint;
  session_expires_at_ms bigint;
  proofs text[] := array[new.tab_verifier, new.open_notice_verifier, new.logout_verifier];
begin
  if current_setting('transaction_isolation') <> 'read committed'
    or new.login_role <> session_user
    or new.finish_transaction_id is distinct from pg_current_xact_id_if_assigned()
  then
    raise check_violation;
  end if;

  select p.* into strict prepared
  from opencharter_private.signing_code_verification_preparations as p
  where (p.company_id, p.flow_id, p.challenge_id, p.generation, p.operation_id, p.login_role) =
    (new.company_id, new.flow_id, new.challenge_id, new.source_generation, new.operation_id, session_user)
    and (p.backend_pid, p.transaction_id, p.envelope_id, p.review_revision_id, p.assignment_id) =
      (pg_backend_pid(), new.finish_transaction_id, new.envelope_id, new.review_revision_id, new.assignment_id)
    and p.authority_expires_at_ms = new.authority_expires_at_ms;

  select w.* into strict work
  from opencharter_private.signing_guest_code_flows as f
  join opencharter_private.signing_initial_code_work as w
    on (w.company_id, w.challenge_id, w.operation_id) = (f.company_id, f.challenge_id, f.code_operation_id)
  where (f.company_id, f.flow_id, f.challenge_id, f.binding_generation, f.key_generation) =
    (new.company_id, new.flow_id, new.challenge_id, prepared.binding_generation, prepared.proof_key_generation)
    and (w.issuance_id, w.service_principal_id, w.kind, w.generation, w.fence) =
      (prepared.invitation_id, prepared.service_principal_id, 'code', 1, 1)
    and w.issuance_transaction_id <> prepared.transaction_id;

  -- This rechecks the company lock, approval, contact, review, assignment,
  -- exact membership versions and live accounts retained from prepare.
  select * into strict eligible
  from opencharter_private.lock_initial_signing_invitation_eligibility(new.company_id, work.intent_operation_id);

  select a.expires_at_ms as slot_expires_at_ms, f.started_at_ms, f.expires_at_ms as binding_expires_at_ms,
    f.bundle_expires_at_ms, case c.generation when 2 then floor(extract(epoch from h.issued_at) * 1000)::bigint
      else c.issued_at_ms end as source_issued_at_ms,
    h.expires_at as challenge_expires_at, h.consumed_at, s.issued_at, s.expires_at as session_expires_at,
    s.verifier as session_verifier
  into strict live
  from opencharter_private.signing_code_verification_admissions as a
  join opencharter_private.signing_guest_code_flows as f using (company_id, flow_id, challenge_id)
  join opencharter_private.signing_code_entry_current as c using (company_id, flow_id, generation)
  join opencharter_private.signing_guest_challenges as h
    on (h.company_id, h.id, h.initial_code_operation_id) = (f.company_id, f.challenge_id, f.code_operation_id)
  join opencharter_private.signing_guest_invitations as v
    on (v.company_id, v.verifier, v.issuance_id, v.initial_intent_operation_id, v.initial_closure_command_id) =
      (h.company_id, h.invitation_verifier, work.issuance_id, work.intent_operation_id, work.closure_command_id)
  join opencharter_private.signing_guest_sessions as s
    on (s.company_id, s.challenge_id, s.id) = (h.company_id, h.id, new.session_id)
  join opencharter_private.signing_guest_code_receipts as r
    on (r.company_id, r.operation_id) = (a.company_id, a.operation_id)
  where (a.company_id, a.flow_id, a.generation, a.operation_id, a.login_role) =
    (new.company_id, new.flow_id, new.source_generation, new.operation_id, new.login_role)
    and not a.invalidated and a.transaction_id <> prepared.transaction_id
    and c.retired_at is not null and c.pending is null
    and (v.envelope_id, v.review_revision_id, v.assignment_id, v.envelope_purpose, v.mode, v.recipient_role) =
      (eligible.envelope_id, eligible.review_revision_id, eligible.assignment_id, eligible.purpose, eligible.mode, eligible.recipient_role)
    and (v.envelope_id, v.review_revision_id, v.assignment_id, v.purpose, v.key_version, v.format_version) =
      (new.envelope_id, new.review_revision_id, new.assignment_id, prepared.purpose, prepared.credential_key_version, 1)
    and (v.envelope_purpose, v.recipient_role, v.purpose) in
      (('signing', 'signer', 'sign'), ('secure-send', 'viewer', 'view'))
    and v.recipient_role = f.family and v.attempt_id is null
    and v.consumed_at >= v.issued_at and v.consumed_at < v.expires_at and v.consumed_at <= h.issued_at
    and num_nonnulls(v.superseded_at, v.revoked_at, h.revoked_at, s.revoked_at) = 0
    and h.failed_attempts = prepared.challenge_failures
    and h.consumed_at >= greatest(h.issued_at, transaction_timestamp())
    and s.issued_at >= h.consumed_at
    and (r.envelope_id, r.review_revision_id, r.assignment_id, r.purpose, r.challenge_id, r.guest_login, r.command, r.outcome) =
      (new.envelope_id, new.review_revision_id, new.assignment_id, v.purpose, new.challenge_id,
        session_user, 'verify_code', 'session_created')
    and r.attempt_id is null;

  -- The company lock serializes proof installation across flows. Check
  -- all three roles as a set, including previously retired pending proofs.
  if live.session_verifier = any(proofs)
    or exists (
      select 1 from opencharter_private.signing_verified_guest_flows as g
      where g.company_id = new.company_id and g.flow_id <> new.flow_id
        and proofs collate "C" && array[g.tab_verifier, g.open_notice_verifier, g.logout_verifier]
    )
    or exists (
      select 1 from opencharter_private.signing_guest_starts as g
      where g.company_id = new.company_id
        and proofs collate "C" && array[g.cookie_verifier, g.tab_verifier, g.redeem_verifier, g.continue_verifier, g.logout_verifier]
    )
    or exists (
      select 1 from opencharter_private.signing_guest_code_flows as f
      where f.company_id = new.company_id and proofs collate "C" && array[f.cookie_verifier, f.tab_verifier,
        f.verify_verifier, f.resend_verifier, f.continue_verifier, f.logout_verifier, f.source_continue_verifier]
    )
    or opencharter_private.signing_code_entry_proofs_in_use(new.company_id, proofs)
  then
    raise check_violation;
  end if;

  checked_at := clock_timestamp();
  checked_at_ms := floor(extract(epoch from checked_at) * 1000)::bigint;
  verify_before_ms := least(prepared.finish_before_ms, live.slot_expires_at_ms, live.binding_expires_at_ms,
    live.bundle_expires_at_ms, floor(extract(epoch from live.challenge_expires_at) * 1000)::bigint);
  issued_at_ms := ceil(extract(epoch from live.issued_at) * 1000)::bigint;
  session_expires_at_ms := (extract(epoch from live.session_expires_at) * 1000)::bigint;
  if new.source_issued_at_ms is distinct from live.source_issued_at_ms
    or new.source_issued_at_ms < live.started_at_ms
    or new.verified_at_ms < prepared.checked_at_ms
    or new.verified_at_ms > floor(extract(epoch from live.consumed_at) * 1000)::bigint
    or new.verified_at_ms > issued_at_ms or live.issued_at > checked_at
    or issued_at_ms >= verify_before_ms or checked_at_ms >= verify_before_ms
    or session_expires_at_ms <= greatest(issued_at_ms, checked_at_ms)
    or session_expires_at_ms > least(new.verified_at_ms + 900000, new.authority_expires_at_ms,
      floor(extract(epoch from eligible.expires_at) * 1000)::bigint)
  then
    raise check_violation;
  end if;
  return null;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing verified guest flow contention' using errcode = '40001';
  when others then
    raise exception 'Invalid signing verified guest flow' using errcode = '23514';
end;
$$;

revoke all on function opencharter_private.check_signing_verified_guest_flow()
  from public, anon, authenticated, service_role, authenticator;

create trigger signing_verified_guest_flows_check
  after insert on opencharter_private.signing_verified_guest_flows
  for each row execute function opencharter_private.check_signing_verified_guest_flow();
create trigger signing_verified_guest_flows_keep_history
  before update or delete on opencharter_private.signing_verified_guest_flows
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_verified_guest_flows_keep_history_on_truncate
  before truncate on opencharter_private.signing_verified_guest_flows
  for each statement execute function opencharter_private.reject_history_mutation();

alter table opencharter_private.signing_verified_guest_flows enable always trigger signing_verified_guest_flows_check;
alter table opencharter_private.signing_verified_guest_flows enable always trigger signing_verified_guest_flows_keep_history;
alter table opencharter_private.signing_verified_guest_flows enable always trigger signing_verified_guest_flows_keep_history_on_truncate;
