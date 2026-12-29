-- The first assigned state keeps one binding and one continuation source.
-- T161 owns the correlation to the authenticated invitation and challenge.
create table opencharter_private.signing_guest_code_flows (
  company_id uuid not null references public.companies (id),
  flow_id uuid not null,
  code_operation_id uuid not null,
  challenge_id uuid not null,
  origin text collate "C" not null,
  family text collate "C" not null,
  key_generation bigint not null,
  binding_generation integer not null check (binding_generation = 1),
  started_at_ms bigint not null,
  expires_at_ms bigint not null,
  cookie_verifier text collate "C" not null,
  tab_verifier text collate "C" not null,
  command_generation integer not null check (command_generation = 2),
  bundle_expires_at_ms bigint not null,
  verify_verifier text collate "C" not null,
  resend_verifier text collate "C" not null,
  continue_verifier text collate "C" not null,
  logout_verifier text collate "C" not null,
  source_continue_verifier text collate "C" not null,
  source_expires_at_ms bigint not null,
  last_continue_sequence bigint not null default 0 check (last_continue_sequence = 0),
  primary key (company_id, flow_id),
  unique (company_id, code_operation_id),
  foreign key (company_id, challenge_id, code_operation_id)
    references opencharter_private.signing_initial_code_work (company_id, challenge_id, operation_id),
  constraint signing_guest_code_flows_deadlines check (
    started_at_ms < source_expires_at_ms
    and source_expires_at_ms <= bundle_expires_at_ms and bundle_expires_at_ms <= expires_at_ms
  )
);

-- Each retained flow contributes exactly seven fixed-size index entries.
-- Tenant scope is required even when the verifier array is used for lookup.
create index signing_guest_code_flows_proofs on opencharter_private.signing_guest_code_flows
  using gin ((array[cookie_verifier, tab_verifier, verify_verifier, resend_verifier,
    continue_verifier, logout_verifier, source_continue_verifier]));

alter table opencharter_private.signing_guest_code_flows enable row level security;
alter table opencharter_private.signing_guest_code_flows force row level security;
revoke all on opencharter_private.signing_guest_code_flows
  from public, anon, authenticated, service_role, authenticator;

create policy signing_guest_code_flows_read on opencharter_private.signing_guest_code_flows
  for select using (false);
create policy signing_guest_code_flows_create on opencharter_private.signing_guest_code_flows
  for insert with check (false);
create policy signing_guest_code_flows_change on opencharter_private.signing_guest_code_flows
  for update using (false) with check (false);
create policy signing_guest_code_flows_remove on opencharter_private.signing_guest_code_flows
  for delete using (false);

create trigger signing_guest_code_flows_keep_history
  before update or delete on opencharter_private.signing_guest_code_flows
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_guest_code_flows_keep_history_on_truncate
  before truncate on opencharter_private.signing_guest_code_flows
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_guest_code_flows enable always trigger signing_guest_code_flows_keep_history;
alter table opencharter_private.signing_guest_code_flows
  enable always trigger signing_guest_code_flows_keep_history_on_truncate;

-- The caller pins the exact T160 result and authenticates the tab before
-- issuance. T161's same-transaction receipt permits checking the now-consumed
-- parent. Acquire the same company and authority locks before the credential
-- and flow locks, even when this helper is reached through an INSERT guard.
create function opencharter_private.lock_signing_guest_code_flow_inputs(
  p_company_id uuid, p_operation_id uuid, p_flow_id uuid
)
returns table (
  pending opencharter_private.signing_guest_starts,
  work opencharter_private.signing_initial_code_work,
  authenticated_scope jsonb, invitation_verifier text,
  issued_at_ms bigint, challenge_expires_at_ms bigint, invitation_expires_at_ms bigint,
  bundle_expires_at_ms bigint, source_expires_at_ms bigint
)
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  eligible record;
  invitation opencharter_private.signing_guest_invitations;
  challenge opencharter_private.signing_guest_challenges;
  dispatched_at timestamptz;
  checked_at timestamptz;
  checked_at_ms bigint;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;

  perform 1 from public.companies as c where c.id = p_company_id for update of c;
  if not found then
    raise check_violation;
  end if;
  select w.* into strict work
  from opencharter_private.signing_initial_code_work as w
  where (w.company_id, w.operation_id) = (p_company_id, p_operation_id)
    and w.issuance_transaction_id = pg_current_xact_id_if_assigned();

  select * into strict eligible
  from opencharter_private.lock_initial_signing_invitation_eligibility(p_company_id, work.intent_operation_id);
  perform 1 from opencharter_private.signing_envelope_recipients as a
  where (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number, a.assignment_id) =
    (p_company_id, eligible.envelope_id, eligible.review_revision_id, eligible.review_revision_number, eligible.assignment_id)
  for no key update of a;
  if not found then
    raise check_violation;
  end if;

  select a.attempted_at into strict dispatched_at
  from opencharter_private.signing_invitation_closures as c
  join opencharter_private.signing_invitation_dispatch_attempts as a
    using (company_id, intent_operation_id, closure_command_id, issuance_id)
  where (c.company_id, c.intent_operation_id, c.closure_command_id, c.issuance_id, a.dispatch_id) =
    (p_company_id, work.intent_operation_id, work.closure_command_id, work.issuance_id, work.invitation_dispatch_id)
    and c.outcome = 'issued' and c.issuance_transaction_id <> work.issuance_transaction_id
    and a.dispatch_transaction_id <> work.issuance_transaction_id
    and not exists (
      select 1 from opencharter_private.signing_invitation_observations as o
      where (o.company_id, o.intent_operation_id, o.dispatch_id) =
        (a.company_id, a.intent_operation_id, a.dispatch_id) and o.outcome = 'failed'
    );

  select v.* into strict invitation
  from opencharter_private.signing_guest_invitations as v
  where (v.company_id, v.issuance_id) = (p_company_id, work.issuance_id)
  for update of v;
  select h.* into strict challenge
  from opencharter_private.signing_guest_challenges as h
  where (h.company_id, h.id, h.initial_code_operation_id) = (p_company_id, work.challenge_id, work.operation_id)
  for update of h;
  if (invitation.initial_intent_operation_id, invitation.initial_closure_command_id,
    invitation.envelope_id, invitation.review_revision_id, invitation.assignment_id,
    invitation.envelope_purpose, invitation.mode, invitation.recipient_role, invitation.purpose, invitation.format_version)
    is distinct from (work.intent_operation_id, work.closure_command_id, eligible.envelope_id,
      eligible.review_revision_id, eligible.assignment_id, eligible.purpose, eligible.mode, eligible.recipient_role,
      case eligible.purpose when 'signing' then 'sign' else 'view' end, 1)
    or num_nonnulls(invitation.attempt_id, invitation.revoked_at, invitation.superseded_at,
      challenge.consumed_at, challenge.revoked_at) <> 0
    or invitation.consumed_at is null or invitation.consumed_at < greatest(invitation.issued_at, dispatched_at)
    or challenge.invitation_verifier <> invitation.verifier or challenge.failed_attempts <> 0
    or challenge.issued_at < invitation.consumed_at or work.issued_at < challenge.issued_at
  then
    raise check_violation;
  end if;

  select s.* into strict pending
  from opencharter_private.signing_guest_starts as s
  where (s.company_id, s.flow_id) = (p_company_id, p_flow_id)
  for update of s;

  issued_at_ms := floor(extract(epoch from challenge.issued_at) * 1000)::bigint;
  challenge_expires_at_ms := floor(extract(epoch from challenge.expires_at) * 1000)::bigint;
  invitation_expires_at_ms := floor(extract(epoch from invitation.expires_at) * 1000)::bigint;
  bundle_expires_at_ms := least(pending.expires_at_ms, floor(extract(epoch from eligible.expires_at) * 1000)::bigint);
  source_expires_at_ms := least(bundle_expires_at_ms, challenge_expires_at_ms, invitation_expires_at_ms);
  checked_at := clock_timestamp();
  checked_at_ms := floor(extract(epoch from checked_at) * 1000)::bigint;

  if pending.family <> invitation.recipient_role or pending.started_at_ms > issued_at_ms
    or pending.started_at_ms > floor(extract(epoch from invitation.consumed_at) * 1000)
    or challenge_expires_at_ms <= issued_at_ms or challenge_expires_at_ms > bundle_expires_at_ms
    or checked_at < greatest(eligible.checked_at, work.issued_at) or checked_at_ms >= source_expires_at_ms
    or checked_at >= work.dispatch_deadline
    or extract(epoch from work.dispatch_deadline) * 1000 > pending.expires_at_ms
  then
    raise check_violation;
  end if;
  authenticated_scope := jsonb_build_object(
    'companyId', invitation.company_id, 'envelopeId', invitation.envelope_id,
    'reviewRevisionId', invitation.review_revision_id, 'assignmentId', invitation.assignment_id,
    'purpose', invitation.purpose, 'attemptId', invitation.attempt_id
  );
  invitation_verifier := invitation.verifier;
  return next;
end;
$$;

-- Gate deletion on the exact same-transaction replacement. The old identity,
-- expiry and history checks also continue to apply to ordinary start writes.
create or replace function opencharter_private.guard_signing_guest_start()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  proofs text[];
  checked_at_ms bigint;
  retained_count integer;
  live_count integer;
begin
  if tg_op = 'DELETE' then
    if old.expires_at_ms > floor(extract(epoch from clock_timestamp()) * 1000)
      and not exists (
        select 1 from opencharter_private.signing_guest_code_flows as f
        join opencharter_private.signing_initial_code_work as w
          on (w.company_id, w.challenge_id, w.operation_id) = (f.company_id, f.challenge_id, f.code_operation_id)
        where (f.company_id, f.flow_id, f.origin, f.family, f.key_generation, f.binding_generation,
          f.started_at_ms, f.expires_at_ms, f.cookie_verifier, f.tab_verifier, f.source_continue_verifier) =
          (old.company_id, old.flow_id, old.origin, old.family, old.key_generation, old.binding_generation,
            old.started_at_ms, old.expires_at_ms, old.cookie_verifier, old.tab_verifier, old.continue_verifier)
          and w.issuance_transaction_id = pg_current_xact_id_if_assigned()
      )
    then
      raise exception 'Invalid signing guest start' using errcode = '23514';
    end if;
    return old;
  end if;

  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;

  proofs := array[new.cookie_verifier, new.tab_verifier, new.redeem_verifier,
    new.continue_verifier, new.logout_verifier];
  if (select count(distinct proof collate "C") from unnest(proofs) as p(proof)
      where octet_length(proof) = 43 and proof collate "C" ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$') <> 5
  then
    raise exception 'Invalid signing guest start' using errcode = '23514';
  end if;

  -- The company row exists before every start, including the first. All start
  -- state reads occur in fresh statements after this lock has been acquired.
  perform 1 from public.companies as c where c.id = new.company_id for update of c;
  if not found then
    raise exception 'Invalid signing guest start' using errcode = '23514';
  end if;

  checked_at_ms := floor(extract(epoch from clock_timestamp()) * 1000);
  if not coalesce(new.started_at_ms <= checked_at_ms and checked_at_ms < new.expires_at_ms, false) then
    raise exception 'Invalid signing guest start' using errcode = '23514';
  end if;

  select count(*), count(*) filter (where s.expires_at_ms > checked_at_ms)
    into retained_count, live_count
  from opencharter_private.signing_guest_starts as s
  where s.company_id = new.company_id;

  if exists (
    select 1 from opencharter_private.signing_guest_starts as s
    where s.company_id = new.company_id and (
      s.flow_id = new.flow_id or proofs collate "C" && array[s.cookie_verifier, s.tab_verifier,
        s.redeem_verifier, s.continue_verifier, s.logout_verifier]
    )
  ) then
    raise unique_violation;
  end if;

  if exists (
    select 1 from opencharter_private.signing_guest_code_flows as f
    where f.company_id = new.company_id and (f.flow_id = new.flow_id or proofs collate "C" &&
      array[f.cookie_verifier, f.tab_verifier, f.verify_verifier, f.resend_verifier,
        f.continue_verifier, f.logout_verifier, f.source_continue_verifier])
  ) then
    raise unique_violation;
  end if;

  if live_count >= 16 or retained_count >= 32 then
    raise sqlstate 'OC156';
  end if;
  return new;
end;
$$;

-- Guard direct storage writes too. This runs after RLS and the immediate keys
-- and checks time again at the boundary that occupies the assigned slot.
create function opencharter_private.install_signing_guest_code_flow()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  inputs record;
  pending opencharter_private.signing_guest_starts;
  fresh_proofs text[];
  all_proofs text[];
begin
  select * into strict inputs from opencharter_private.lock_signing_guest_code_flow_inputs(
    new.company_id, new.code_operation_id, new.flow_id
  );
  pending := inputs.pending;
  if (new.origin, new.family, new.key_generation, new.binding_generation, new.started_at_ms,
    new.expires_at_ms, new.cookie_verifier, new.tab_verifier, new.source_continue_verifier,
    new.bundle_expires_at_ms, new.source_expires_at_ms, new.challenge_id)
    is distinct from (pending.origin, pending.family, pending.key_generation, pending.binding_generation,
      pending.started_at_ms, pending.expires_at_ms, pending.cookie_verifier, pending.tab_verifier,
      pending.continue_verifier, inputs.bundle_expires_at_ms, inputs.source_expires_at_ms, (inputs.work).challenge_id)
  then
    raise check_violation;
  end if;

  fresh_proofs := array[new.verify_verifier, new.resend_verifier, new.continue_verifier, new.logout_verifier];
  if (select count(distinct proof collate "C") from unnest(fresh_proofs) as p(proof)
      where octet_length(proof) = 43 and proof collate "C" ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$') <> 4
    or fresh_proofs collate "C" && array[pending.cookie_verifier, pending.tab_verifier,
      pending.redeem_verifier, pending.continue_verifier, pending.logout_verifier]
  then
    raise check_violation;
  end if;

  all_proofs := fresh_proofs || array[new.cookie_verifier, new.tab_verifier, new.source_continue_verifier];
  if exists (
    select 1 from opencharter_private.signing_guest_starts as s
    where s.company_id = new.company_id and s.flow_id <> new.flow_id and all_proofs collate "C" &&
      array[s.cookie_verifier, s.tab_verifier, s.redeem_verifier, s.continue_verifier, s.logout_verifier]
  ) or exists (
    select 1 from opencharter_private.signing_guest_code_flows as f
    where f.company_id = new.company_id and f.flow_id <> new.flow_id and all_proofs collate "C" &&
      array[f.cookie_verifier, f.tab_verifier, f.verify_verifier, f.resend_verifier,
        f.continue_verifier, f.logout_verifier, f.source_continue_verifier]
  ) then
    raise unique_violation;
  end if;

  -- The replacement is visible to the T156 DELETE guard within this write.
  -- Any failure of either half aborts the enclosing INSERT.
  if floor(extract(epoch from clock_timestamp()) * 1000) >= new.source_expires_at_ms
    or clock_timestamp() >= (inputs.work).dispatch_deadline
  then
    raise check_violation;
  end if;
  delete from opencharter_private.signing_guest_starts as s
  where (s.company_id, s.flow_id) = (new.company_id, new.flow_id);
  if not found then
    raise check_violation;
  end if;
  return null;
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing guest code flow contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing guest code flow requires Read Committed' using errcode = '25000';
  when unique_violation then
    raise exception 'Signing guest code flow identity already used' using errcode = '23505';
  when others then
    raise exception 'Invalid signing guest code flow' using errcode = '23514';
end;
$$;

create trigger signing_guest_code_flows_install
  after insert on opencharter_private.signing_guest_code_flows
  for each row execute function opencharter_private.install_signing_guest_code_flow();
alter table opencharter_private.signing_guest_code_flows enable always trigger signing_guest_code_flows_install;

-- The independently supplied coordinates are pinned by the credential worker
-- before issuance. Only the closed issueCodeEntry(...).durable value is bound.
create function opencharter_private.assign_initial_signing_guest_code_flow(
  p_company_id uuid, p_origin text, p_family text, p_flow_id uuid, p_key_generation bigint,
  p_invitation_id uuid, p_operation_id uuid, p_issuance_command_id uuid,
  p_service_principal_id uuid, p_worker_instance_id uuid, p_custody_owner_id uuid, p_durable jsonb
)
returns void
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  inputs record;
  pending opencharter_private.signing_guest_starts;
  work opencharter_private.signing_initial_code_work;
  current_bundle jsonb;
  fresh_proofs text[];
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise invalid_transaction_state;
  end if;
  if num_nulls(p_company_id, p_origin, p_family, p_flow_id, p_key_generation, p_invitation_id, p_operation_id,
    p_issuance_command_id, p_service_principal_id, p_worker_instance_id, p_custody_owner_id, p_durable) <> 0
    or octet_length(p_origin) not between 9 and 512 or octet_length(p_family) > 6
    or octet_length(p_durable::text) > 4096
  then
    raise check_violation;
  end if;

  select * into strict inputs
  from opencharter_private.lock_signing_guest_code_flow_inputs(p_company_id, p_operation_id, p_flow_id);
  pending := inputs.pending;
  work := inputs.work;
  if (pending.origin, pending.family, pending.key_generation, work.issuance_id, work.issuance_command_id,
    work.service_principal_id, work.worker_instance_id, work.custody_owner_id)
    is distinct from (p_origin, p_family, p_key_generation, p_invitation_id, p_issuance_command_id,
      p_service_principal_id, p_worker_instance_id, p_custody_owner_id)
  then
    raise check_violation;
  end if;

  current_bundle := p_durable -> 'current';
  fresh_proofs := array[current_bundle ->> 'verify', current_bundle ->> 'resend',
    current_bundle ->> 'continue', current_bundle ->> 'logout'];
  if p_durable is distinct from jsonb_build_object('current', jsonb_build_object(
    'context', jsonb_build_object(
      'stage', 'code', 'flowId', pending.flow_id, 'generation', 2,
      'issuedAt', inputs.issued_at_ms, 'expiresAt', inputs.bundle_expires_at_ms,
      'challenge', jsonb_build_object(
        'scope', inputs.authenticated_scope,
        'invitationId', work.issuance_id, 'invitationVerifier', inputs.invitation_verifier,
        'invitationExpiresAt', inputs.invitation_expires_at_ms, 'challengeId', work.challenge_id,
        'issuedAt', inputs.issued_at_ms, 'expiresAt', inputs.challenge_expires_at_ms
      )
    ),
    'verify', fresh_proofs[1], 'resend', fresh_proofs[2], 'continue', fresh_proofs[3], 'logout', fresh_proofs[4]
  )) or array_position(fresh_proofs, null) is not null then
    raise check_violation;
  end if;

  insert into opencharter_private.signing_guest_code_flows (
    company_id, flow_id, code_operation_id, challenge_id, origin, family, key_generation, binding_generation,
    started_at_ms, expires_at_ms, cookie_verifier, tab_verifier, command_generation, bundle_expires_at_ms,
    verify_verifier, resend_verifier, continue_verifier, logout_verifier, source_continue_verifier, source_expires_at_ms
  ) values (
    pending.company_id, pending.flow_id, work.operation_id, work.challenge_id,
    pending.origin, pending.family, pending.key_generation, pending.binding_generation,
    pending.started_at_ms, pending.expires_at_ms, pending.cookie_verifier, pending.tab_verifier, 2,
    inputs.bundle_expires_at_ms, fresh_proofs[1], fresh_proofs[2], fresh_proofs[3], fresh_proofs[4],
    pending.continue_verifier, inputs.source_expires_at_ms
  );
exception
  when lock_not_available or deadlock_detected or serialization_failure or query_canceled then
    raise exception 'Signing guest code flow contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing guest code flow requires Read Committed' using errcode = '25000';
  when unique_violation then
    raise exception 'Signing guest code flow identity already used' using errcode = '23505';
  when others then
    raise exception 'Invalid signing guest code flow' using errcode = '23514';
end;
$$;

revoke all on function opencharter_private.guard_signing_guest_start(),
  opencharter_private.lock_signing_guest_code_flow_inputs(uuid, uuid, uuid),
  opencharter_private.install_signing_guest_code_flow(),
  opencharter_private.assign_initial_signing_guest_code_flow(uuid, text, text, uuid, bigint,
    uuid, uuid, uuid, uuid, uuid, uuid, jsonb)
from public, anon, authenticated, service_role, authenticator;
