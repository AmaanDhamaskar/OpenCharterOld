-- Private preparation history for T124 generation-one intents.
create table opencharter_private.signing_invitation_claims (
  company_id uuid not null,
  intent_operation_id uuid not null,
  claim_command_id uuid not null unique,
  worker_instance_id uuid not null,
  fence bigint not null check (fence > 0),
  claimed_at timestamptz not null,
  lease_expires_at timestamptz not null,
  primary key (company_id, intent_operation_id, fence),
  foreign key (company_id, intent_operation_id)
    references opencharter_private.signing_invitation_intents (company_id, operation_id),
  constraint signing_invitation_claims_lease check (
    isfinite(claimed_at) and isfinite(lease_expires_at)
    and claimed_at < lease_expires_at
    and lease_expires_at <= claimed_at + interval '5 seconds'
  )
);

alter table opencharter_private.signing_invitation_claims enable row level security;
alter table opencharter_private.signing_invitation_claims force row level security;
revoke all on opencharter_private.signing_invitation_claims
  from public, anon, authenticated, service_role, authenticator;

create policy signing_invitation_claims_read on opencharter_private.signing_invitation_claims
  for select using (false);
create policy signing_invitation_claims_create on opencharter_private.signing_invitation_claims
  for insert with check (false);
create policy signing_invitation_claims_change on opencharter_private.signing_invitation_claims
  for update using (false) with check (false);
create policy signing_invitation_claims_remove on opencharter_private.signing_invitation_claims
  for delete using (false);

create trigger signing_invitation_claims_keep_history
  before update or delete on opencharter_private.signing_invitation_claims
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_invitation_claims_keep_history_on_truncate
  before truncate on opencharter_private.signing_invitation_claims
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_invitation_claims
  enable always trigger signing_invitation_claims_keep_history;
alter table opencharter_private.signing_invitation_claims
  enable always trigger signing_invitation_claims_keep_history_on_truncate;

create function opencharter_private.prepare_signing_invitation_claim()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  intent opencharter_private.signing_invitation_intents;
  decision opencharter_private.signing_delivery_decisions;
  terms opencharter_private.signing_review_terms;
  consent_link opencharter_private.governance_consent_review_links;
  consent_author opencharter_private.governance_consent_approval_revisions;
  required_accounts uuid[];
  previous_fence bigint;
  previous_lease_expires_at timestamptz;
  checked_at timestamptz;
begin
  -- Unqualified roles can reach this trigger during an INSERT RLS check.
  -- Leave denial to RLS. An unprepared row also cannot pass NOT NULL.
  if not has_function_privilege(current_user,
    'opencharter_private.current_signing_review_terms(uuid, uuid, uuid, integer, timestamptz)', 'EXECUTE')
  then
    new.claimed_at := null;
    new.lease_expires_at := null;
    return new;
  end if;

  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Signing invitation claims require Read Committed' using errcode = '25000';
  end if;
  if num_nulls(new.company_id, new.intent_operation_id, new.claim_command_id, new.worker_instance_id, new.fence) <> 0
    or num_nonnulls(new.claimed_at, new.lease_expires_at) <> 0 or new.fence <= 0
  then
    raise check_violation;
  end if;

  -- BEFORE INSERT runs ahead of the row's foreign keys. Lock the company in
  -- its own statement so all subsequent reads see commits made while waiting.
  perform 1 from public.companies as c where c.id = new.company_id for update of c;
  if not found then
    raise check_violation;
  end if;

  select i.* into strict intent
  from opencharter_private.signing_invitation_intents as i
  where (i.company_id, i.operation_id, i.generation) =
    (new.company_id, new.intent_operation_id, 1);

  select d.* into strict decision
  from opencharter_private.signing_delivery_decisions as d
  where (d.company_id, d.envelope_id, d.review_revision_id, d.review_revision_number, d.operation_id,
    d.action, d.administrator_membership_id, d.purpose, d.mode, d.initial_invitation_set_version) =
    (intent.company_id, intent.envelope_id, intent.review_revision_id, intent.review_revision_number,
      intent.decision_operation_id, intent.authorizing_action, intent.authorizing_membership_id,
      intent.purpose, intent.mode, intent.decision_invitation_set_version)
    and d.event_sequence is not null and d.event_digest is not null
    and ((d.action = 'approve_send' and intent.recipient_role = 'signer')
      or (d.action = 'approve_share' and intent.recipient_role = 'viewer'));

  select t.* into strict terms
  from opencharter_private.signing_review_terms as t
  where (t.company_id, t.envelope_id, t.review_revision_id, t.review_revision_number, t.purpose, t.mode) =
    (intent.company_id, intent.envelope_id, intent.review_revision_id, intent.review_revision_number,
      intent.purpose, intent.mode)
    and t.consent_approval_revision_id is not distinct from intent.consent_approval_revision_id;

  select l.* into consent_link
  from opencharter_private.governance_consent_review_links as l
  where (l.company_id, l.envelope_id, l.review_revision_id) =
    (intent.company_id, intent.envelope_id, intent.review_revision_id);
  if consent_link.approval_revision_id is distinct from terms.consent_approval_revision_id then
    raise check_violation;
  end if;
  if terms.consent_approval_revision_id is not null then
    select a.* into strict consent_author
    from opencharter_private.governance_consent_approval_revisions as a
    where (a.company_id, a.approval_id, a.subject_id, a.id, a.revision_number) =
      (intent.company_id, consent_link.approval_id, consent_link.subject_id,
        consent_link.approval_revision_id, consent_link.approval_revision_number);
  end if;

  perform m.id from public.memberships as m
  where m.company_id = new.company_id and m.id in (
    decision.administrator_membership_id, terms.reviewer_membership_id, terms.assembler_membership_id,
    consent_link.reviewer_membership_id, consent_author.actor_membership_id
  )
  order by m.id for share of m;

  -- T77 checks the remaining exact grants and the T56 appointment, contact and
  -- source bindings. This check adds the decision author's exact grant version.
  if not exists (
    select 1 from public.memberships as m
    where (m.company_id, m.id, m.user_id, m.updated_at) =
      (new.company_id, decision.administrator_membership_id, decision.administrator_id,
        decision.administrator_membership_updated_at)
      and m.role = 'admin'
  ) then
    raise check_violation;
  end if;

  required_accounts := array[decision.administrator_id, terms.reviewer_id, terms.assembler_id,
    consent_link.reviewer_id, consent_author.actor_id];
  perform u.id from auth.users as u
  where u.id = any(required_accounts)
  order by u.id for share of u;

  if not exists (
    select 1 from opencharter_private.current_signing_review_terms(
      intent.company_id, intent.envelope_id, intent.review_revision_id, intent.review_revision_number,
      clock_timestamp()
    )
  ) then
    raise check_violation;
  end if;

  -- T77 holds the envelope and exact review locks. Lock the recipient next
  -- and then recheck the complete binding in a fresh statement.
  perform 1 from opencharter_private.signing_envelope_recipients as a
  where (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number, a.assignment_id) =
    (intent.company_id, intent.envelope_id, intent.review_revision_id, intent.review_revision_number,
      intent.assignment_id)
  for share of a;
  if not found then
    raise check_violation;
  end if;

  -- Initial preparation requires a narrower lifecycle state than T77.
  if not exists (
    select 1 from opencharter_private.signing_envelopes as e
    join opencharter_private.signing_envelope_reviews as r
      on (r.company_id, r.envelope_id, r.id, r.revision_number) =
        (e.company_id, e.id, e.current_review_revision_id, e.current_review_revision_number)
    join opencharter_private.signing_envelope_recipients as a
      on (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number) =
        (r.company_id, r.envelope_id, r.id, r.revision_number)
    where (e.company_id, e.id, r.id, r.revision_number, a.assignment_id) =
      (intent.company_id, intent.envelope_id, intent.review_revision_id, intent.review_revision_number,
        intent.assignment_id)
      and e.state = 'reviewed' and r.review_commitment = decision.review_commitment
      and (a.principal_id, a.contact_version_id, a.purpose, a.mode, a.role, a.routing) =
        (intent.principal_id, intent.contact_version_id, intent.purpose, intent.mode,
          intent.recipient_role, r.recipient_routing)
      and (a.routing = 'parallel' or (a.routing = 'serial' and a.serial_slot = 1))
  ) then
    raise check_violation;
  end if;

  if exists (
    select 1 from opencharter_private.signing_invitation_claims as c
    where c.company_id = new.company_id and c.claim_command_id = new.claim_command_id
  ) then
    raise unique_violation;
  end if;

  -- The company lock serializes all appenders. Read the newest fence after
  -- the locks and before taking the wall time used for both lease boundaries.
  select c.fence, c.lease_expires_at into previous_fence, previous_lease_expires_at
  from opencharter_private.signing_invitation_claims as c
  where (c.company_id, c.intent_operation_id) = (new.company_id, new.intent_operation_id)
  order by c.fence desc limit 1;

  checked_at := clock_timestamp();
  if checked_at < decision.decided_at or checked_at >= terms.expires_at
    or new.fence - 1 <> coalesce(previous_fence, 0)
    or (previous_fence is not null and checked_at < previous_lease_expires_at)
    or exists (
      select 1 from unnest(required_accounts) as expected(id)
      where expected.id is not null and not exists (
        select 1 from auth.users as u
        where u.id = expected.id and u.is_anonymous is false and u.deleted_at is null
          and (u.banned_until is null or u.banned_until <= checked_at)
      )
    )
  then
    raise check_violation;
  end if;

  new.claimed_at := checked_at;
  new.lease_expires_at := least(checked_at + interval '5 seconds', terms.expires_at);
  return new;
end;
$$;

create trigger signing_invitation_claims_prepare
  before insert on opencharter_private.signing_invitation_claims
  for each row execute function opencharter_private.prepare_signing_invitation_claim();
alter table opencharter_private.signing_invitation_claims
  enable always trigger signing_invitation_claims_prepare;

-- A native insert check can block after the BEFORE trigger stamps the
-- lease. Check every inserted row after those waits and any immediate FK
-- checks, while the statement can still roll back the command reservation.
create function opencharter_private.check_inserted_signing_invitation_claims()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (select 1 from inserted_claims as c where clock_timestamp() >= c.lease_expires_at) then
    raise check_violation;
  end if;
  return null;
end;
$$;

create trigger signing_invitation_claims_check_deadline
  after insert on opencharter_private.signing_invitation_claims
  referencing new table as inserted_claims
  for each statement execute function opencharter_private.check_inserted_signing_invitation_claims();
alter table opencharter_private.signing_invitation_claims
  enable always trigger signing_invitation_claims_check_deadline;

-- Owner-only storage write. Enclose the INSERT, its native constraints and
-- the final deadline check in the T87 boundary.
create function opencharter_private.append_signing_invitation_claim(
  p_company_id uuid, p_intent_operation_id uuid, p_claim_command_id uuid,
  p_worker_instance_id uuid, p_fence bigint
)
returns void
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  insert into opencharter_private.signing_invitation_claims
    (company_id, intent_operation_id, claim_command_id, worker_instance_id, fence)
  values (p_company_id, p_intent_operation_id, p_claim_command_id, p_worker_instance_id, p_fence);
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing invitation claim contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing invitation claims require Read Committed' using errcode = '25000';
  when unique_violation then
    raise exception 'Signing invitation claim command already used' using errcode = '23505';
  when others then
    raise exception 'Invalid signing invitation claim' using errcode = '23514';
end;
$$;

revoke all on function opencharter_private.prepare_signing_invitation_claim(),
  opencharter_private.check_inserted_signing_invitation_claims(),
  opencharter_private.append_signing_invitation_claim(uuid, uuid, uuid, uuid, bigint)
from public, anon, authenticated, service_role, authenticator;
