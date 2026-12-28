-- Historical decisions retain a null marker. Only the prepared T95 INSERT sets it.
alter table opencharter_private.signing_delivery_decisions
  add column initial_invitation_set_version smallint,
  add constraint signing_decision_invitation_set_check check (
    initial_invitation_set_version is null or (
      initial_invitation_set_version = 1 and action in ('approve_send', 'approve_share')
    )
  ),
  add constraint signing_decision_invitation_context_key unique (
    company_id, envelope_id, review_revision_id, review_revision_number, operation_id,
    action, administrator_membership_id, purpose, mode, initial_invitation_set_version
  );

alter table opencharter_private.signing_envelope_recipients
  add constraint signing_recipient_invitation_intent_key unique (
    company_id, envelope_id, review_revision_id, review_revision_number, assignment_id,
    principal_id, contact_version_id, purpose, mode, role
  );

alter table opencharter_private.governance_consent_review_links
  add constraint consent_review_invitation_intent_key unique (
    company_id, envelope_id, review_revision_id, approval_revision_id
  );

create table opencharter_private.signing_invitation_intents (
  company_id uuid not null,
  operation_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  review_revision_number integer not null,
  decision_operation_id uuid not null,
  authorizing_action text collate "C" not null,
  authorizing_membership_id uuid not null,
  assignment_id uuid not null,
  principal_id uuid not null,
  contact_version_id uuid not null,
  purpose text collate "C" not null,
  mode text collate "C" not null,
  recipient_role text collate "C" not null,
  consent_approval_revision_id uuid,
  kind text collate "C" generated always as ('invitation'::text) stored,
  credential_purpose text collate "C" generated always as (
    case purpose when 'signing' then 'sign'::text else 'view'::text end
  ) stored,
  generation smallint generated always as (1::smallint) stored,
  predecessor_operation_id uuid generated always as (null::uuid) stored,
  attempt_id uuid generated always as (null::uuid) stored,
  attempt_authorization_id uuid generated always as (null::uuid) stored,
  decision_invitation_set_version smallint generated always as (1::smallint) stored,
  primary key (company_id, operation_id),
  unique (company_id, envelope_id, review_revision_id, assignment_id),
  constraint signing_invitation_intents_distinct_operations check (operation_id <> decision_operation_id),
  constraint signing_invitation_intents_decision_fkey foreign key (
    company_id, envelope_id, review_revision_id, review_revision_number, decision_operation_id,
    authorizing_action, authorizing_membership_id, purpose, mode, decision_invitation_set_version
  ) references opencharter_private.signing_delivery_decisions (
    company_id, envelope_id, review_revision_id, review_revision_number, operation_id,
    action, administrator_membership_id, purpose, mode, initial_invitation_set_version
  ),
  constraint signing_invitation_intents_recipient_fkey foreign key (
    company_id, envelope_id, review_revision_id, review_revision_number, assignment_id,
    principal_id, contact_version_id, purpose, mode, recipient_role
  ) references opencharter_private.signing_envelope_recipients (
    company_id, envelope_id, review_revision_id, review_revision_number, assignment_id,
    principal_id, contact_version_id, purpose, mode, role
  ),
  constraint signing_invitation_intents_consent_fkey foreign key (
    company_id, envelope_id, review_revision_id, consent_approval_revision_id
  ) references opencharter_private.governance_consent_review_links (
    company_id, envelope_id, review_revision_id, approval_revision_id
  )
);

alter table opencharter_private.signing_invitation_intents enable row level security;
alter table opencharter_private.signing_invitation_intents force row level security;
revoke all on opencharter_private.signing_invitation_intents
  from public, anon, authenticated, service_role, authenticator;

create policy signing_invitation_intents_read on opencharter_private.signing_invitation_intents
  for select using (false);
create policy signing_invitation_intents_create on opencharter_private.signing_invitation_intents
  for insert with check (false);
create policy signing_invitation_intents_change on opencharter_private.signing_invitation_intents
  for update using (false) with check (false);
create policy signing_invitation_intents_remove on opencharter_private.signing_invitation_intents
  for delete using (false);

create trigger signing_invitation_intents_keep_history
  before update or delete on opencharter_private.signing_invitation_intents
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_invitation_intents_keep_history_on_truncate
  before truncate on opencharter_private.signing_invitation_intents
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_invitation_intents
  enable always trigger signing_invitation_intents_keep_history;
alter table opencharter_private.signing_invitation_intents
  enable always trigger signing_invitation_intents_keep_history_on_truncate;

create function opencharter_private.mark_initial_signing_invitation_set()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if new.initial_invitation_set_version is not null then
    raise exception 'Invalid signing delivery decision' using errcode = '23514';
  end if;
  -- PostgreSQL runs this trigger after T95 preparation in name order.
  -- A rejection or an unprepared row under INSERT RLS has no event.
  if new.event_sequence is not null then
    new.initial_invitation_set_version := 1;
  end if;
  return new;
end;
$$;

create trigger signing_delivery_decisions_prepare_invitation_set
  before insert on opencharter_private.signing_delivery_decisions
  for each row execute function opencharter_private.mark_initial_signing_invitation_set();
alter table opencharter_private.signing_delivery_decisions
  enable always trigger signing_delivery_decisions_prepare_invitation_set;

create function opencharter_private.commit_initial_signing_invitation_set()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  review_routing text;
  expires_at timestamptz;
  expected_consent_revision uuid;
  consent_link opencharter_private.governance_consent_review_links;
  recipient_count integer;
  coherent boolean;
  first_slot integer;
  last_slot integer;
  inserted_count integer;
begin
  -- T95 and T77 already hold the company, membership, envelope and review
  -- locks. Read the selected review and its recipients in fresh statements.
  select r.recipient_routing, t.expires_at, t.consent_approval_revision_id
    into strict review_routing, expires_at, expected_consent_revision
  from opencharter_private.signing_envelope_reviews as r
  join opencharter_private.signing_review_terms as t
    on (t.company_id, t.envelope_id, t.review_revision_id, t.review_revision_number) =
      (r.company_id, r.envelope_id, r.id, r.revision_number)
  where (r.company_id, r.envelope_id, r.id, r.revision_number) =
    (new.company_id, new.envelope_id, new.review_revision_id, new.review_revision_number);

  select l.* into consent_link
  from opencharter_private.governance_consent_review_links as l
  where (l.company_id, l.envelope_id, l.review_revision_id) =
    (new.company_id, new.envelope_id, new.review_revision_id);
  if consent_link.approval_revision_id is distinct from expected_consent_revision then
    raise check_violation;
  end if;

  select count(*), bool_and(
    (r.review_revision_number, r.purpose, r.mode, r.routing) =
      (new.review_revision_number, new.purpose, new.mode, review_routing)
    and case new.action
      when 'approve_send' then r.role = 'signer'
      when 'approve_share' then r.role = 'viewer' and r.routing = 'parallel'
      else false
    end
    and (expected_consent_revision is null or
      (r.assignment_id, r.contact_version_id) in (
        (consent_link.first_assignment_id, consent_link.first_delivery_contact_version_id),
        (consent_link.second_assignment_id, consent_link.second_delivery_contact_version_id)
      ))
  ), min(r.serial_slot), max(r.serial_slot)
  into recipient_count, coherent, first_slot, last_slot
  from (
    select review_revision_number, purpose, mode, routing, role, assignment_id, contact_version_id, serial_slot
    from opencharter_private.signing_envelope_recipients
    where (company_id, envelope_id, review_revision_id) =
      (new.company_id, new.envelope_id, new.review_revision_id)
    limit 65
  ) as r;

  if recipient_count not between 1 and 64 or coherent is distinct from true
    or (expected_consent_revision is not null and recipient_count <> 2)
    or (review_routing = 'serial' and (first_slot, last_slot) is distinct from (1, recipient_count))
    or clock_timestamp() >= expires_at
  then
    raise check_violation;
  end if;

  insert into opencharter_private.signing_invitation_intents (
    company_id, operation_id, envelope_id, review_revision_id, review_revision_number,
    decision_operation_id, authorizing_action, authorizing_membership_id,
    assignment_id, principal_id, contact_version_id, purpose, mode, recipient_role, consent_approval_revision_id
  )
  select new.company_id, gen_random_uuid(), new.envelope_id, new.review_revision_id, new.review_revision_number,
    new.operation_id, new.action, new.administrator_membership_id,
    r.assignment_id, r.principal_id, r.contact_version_id, new.purpose, new.mode, r.role, expected_consent_revision
  from opencharter_private.signing_envelope_recipients as r
  where (r.company_id, r.envelope_id, r.review_revision_id) =
    (new.company_id, new.envelope_id, new.review_revision_id)
  order by r.serial_slot nulls last, r.assignment_id;

  get diagnostics inserted_count = row_count;
  if inserted_count <> recipient_count or clock_timestamp() >= expires_at then
    raise check_violation;
  end if;

  return null;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing delivery decision contention' using errcode = '40001';
  when unique_violation then
    raise exception 'Signing delivery decision identity already used' using errcode = '23505';
  when others then
    raise exception 'Invalid signing delivery decision' using errcode = '23514';
end;
$$;

create trigger signing_delivery_decisions_commit_invitation_set
  after insert on opencharter_private.signing_delivery_decisions
  for each row when (new.initial_invitation_set_version = 1)
  execute function opencharter_private.commit_initial_signing_invitation_set();
alter table opencharter_private.signing_delivery_decisions
  enable always trigger signing_delivery_decisions_commit_invitation_set;

create function opencharter_private.guard_signing_invitation_recipient_set()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Signing recipient writes require Read Committed' using errcode = '25000';
  end if;
  -- Fail fast if the INSERT already holds a foreign-key lock. T88 writers
  -- must take the company lock first. The next statement sees commits made
  -- before that lock was acquired, including a same-transaction decision.
  perform 1 from public.companies as c where c.id = new.company_id for update of c nowait;
  if not found or exists (
    select 1 from opencharter_private.signing_delivery_decisions as d
    where (d.company_id, d.envelope_id, d.review_revision_id) =
      (new.company_id, new.envelope_id, new.review_revision_id)
      and d.initial_invitation_set_version = 1
  ) then
    raise check_violation;
  end if;
  return null;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing review recipient contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing recipient writes require Read Committed' using errcode = '25000';
  when others then
    raise exception 'Invalid signing review recipient addition' using errcode = '23514';
end;
$$;

create trigger signing_recipients_guard_invitation_set
  after insert on opencharter_private.signing_envelope_recipients
  for each row execute function opencharter_private.guard_signing_invitation_recipient_set();
alter table opencharter_private.signing_envelope_recipients
  enable always trigger signing_recipients_guard_invitation_set;

revoke all on function
  opencharter_private.mark_initial_signing_invitation_set(),
  opencharter_private.commit_initial_signing_invitation_set(),
  opencharter_private.guard_signing_invitation_recipient_set()
from public, anon, authenticated, service_role, authenticator;
