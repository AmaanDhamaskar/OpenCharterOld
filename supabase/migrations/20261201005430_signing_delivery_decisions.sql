-- This row is the initial administrator disposition and the journal evidence.
create table opencharter_private.signing_delivery_decisions (
  company_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  review_revision_number integer not null,
  purpose text collate "C" not null,
  mode text collate "C" not null,
  review_commitment bytea not null check (octet_length(review_commitment) = 32),
  administrator_id uuid not null,
  administrator_membership_id uuid not null,
  administrator_membership_updated_at timestamptz not null,
  action text collate "C" not null,
  decided_at timestamptz not null,
  operation_id uuid not null,
  evidence_id uuid not null,
  event_sequence integer,
  event_digest bytea,
  primary key (company_id, envelope_id, review_revision_id),
  unique (company_id, operation_id),
  unique (company_id, evidence_id),
  foreign key (company_id, envelope_id, purpose, mode)
    references opencharter_private.signing_envelopes (company_id, id, purpose, mode),
  foreign key (company_id, envelope_id, review_revision_id, review_revision_number)
    references opencharter_private.signing_envelope_reviews (company_id, envelope_id, id, revision_number),
  foreign key (company_id, envelope_id, review_revision_id)
    references opencharter_private.signing_review_terms (company_id, envelope_id, review_revision_id),
  foreign key (company_id, administrator_membership_id)
    references opencharter_private.used_membership_ids (company_id, id),
  foreign key (company_id, envelope_id, event_sequence, event_digest)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest),
  constraint signing_delivery_decisions_action check (
    (action = 'reject' and event_sequence is null and event_digest is null)
    or (event_sequence is not null and event_digest is not null and (
      (action = 'approve_send' and purpose = 'signing')
      or (action = 'approve_share' and purpose = 'secure-send' and mode = 'standard')
    ))
  ),
  constraint signing_delivery_decisions_time check (
    isfinite(decided_at) and isfinite(administrator_membership_updated_at)
    and decided_at >= administrator_membership_updated_at
  )
);

alter table opencharter_private.signing_delivery_decisions enable row level security;
revoke all on opencharter_private.signing_delivery_decisions
  from public, anon, authenticated, service_role, authenticator;

create policy signing_delivery_decisions_read on opencharter_private.signing_delivery_decisions
  for select using (false);
create policy signing_delivery_decisions_create on opencharter_private.signing_delivery_decisions
  for insert with check (false);
create policy signing_delivery_decisions_change on opencharter_private.signing_delivery_decisions
  for update using (false) with check (false);
create policy signing_delivery_decisions_remove on opencharter_private.signing_delivery_decisions
  for delete using (false);

create trigger signing_delivery_decisions_keep_history
  before update or delete on opencharter_private.signing_delivery_decisions
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_delivery_decisions_keep_history_on_truncate
  before truncate on opencharter_private.signing_delivery_decisions
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_delivery_decisions
  enable always trigger signing_delivery_decisions_keep_history;
alter table opencharter_private.signing_delivery_decisions
  enable always trigger signing_delivery_decisions_keep_history_on_truncate;

create function opencharter_private.prepare_signing_delivery_decision()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  terms opencharter_private.signing_review_terms;
  consent_link opencharter_private.governance_consent_review_links;
  consent_author_membership_id uuid;
begin
  -- A role without the private terms lookup cannot prepare a decision.
  -- Leave denial to INSERT RLS and make a resulting unprepared row impossible.
  if not has_function_privilege(current_user,
    'opencharter_private.current_signing_review_terms(uuid, uuid, uuid, integer, timestamptz)', 'EXECUTE')
  then
    new.decided_at := null;
    new.review_commitment := null;
    new.event_sequence := null;
    new.event_digest := null;
    return new;
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Signing delivery decisions require Read Committed' using errcode = '25000';
  end if;

  if num_nulls(new.company_id, new.envelope_id, new.review_revision_id, new.review_revision_number,
    new.purpose, new.mode, new.review_commitment, new.administrator_id, new.administrator_membership_id,
    new.administrator_membership_updated_at, new.action, new.operation_id, new.evidence_id) <> 0
    or num_nonnulls(new.decided_at, new.event_sequence, new.event_digest) <> 0
    or not isfinite(new.administrator_membership_updated_at)
    or octet_length(new.review_commitment) <> 32
    or new.action not in ('approve_send', 'approve_share', 'reject')
    or (new.action = 'approve_send' and new.purpose <> 'signing')
    or (new.action = 'approve_share' and (new.purpose, new.mode) <> ('secure-send', 'standard'))
  then
    raise check_violation;
  end if;

  perform 1 from public.companies as c where c.id = new.company_id for update of c nowait;
  if not found then
    raise check_violation;
  end if;

  -- Fresh statements after the tenant lock see any earlier committed decision
  -- and resolve the complete T77/T56 membership set before locking any grants.
  if exists (
    select 1 from opencharter_private.signing_delivery_decisions as d
    where d.company_id = new.company_id and (
      (d.envelope_id, d.review_revision_id) = (new.envelope_id, new.review_revision_id)
      or d.operation_id = new.operation_id or d.evidence_id = new.evidence_id
    )
  ) then
    raise unique_violation;
  end if;

  select t.* into terms
  from opencharter_private.signing_review_terms as t
  where (t.company_id, t.envelope_id, t.review_revision_id, t.review_revision_number, t.purpose, t.mode) =
    (new.company_id, new.envelope_id, new.review_revision_id, new.review_revision_number, new.purpose, new.mode);
  if not found then
    raise check_violation;
  end if;

  select l.* into consent_link
  from opencharter_private.governance_consent_review_links as l
  where (l.company_id, l.envelope_id, l.review_revision_id) =
    (new.company_id, new.envelope_id, new.review_revision_id);
  if consent_link.approval_revision_id is distinct from terms.consent_approval_revision_id then
    raise check_violation;
  end if;

  if terms.consent_approval_revision_id is not null then
    select a.actor_membership_id into strict consent_author_membership_id
    from opencharter_private.governance_consent_approval_revisions as a
    where (a.company_id, a.approval_id, a.subject_id, a.id, a.revision_number) =
      (new.company_id, consent_link.approval_id, consent_link.subject_id,
        consent_link.approval_revision_id, consent_link.approval_revision_number);
  end if;

  perform m.id from public.memberships as m
  where m.company_id = new.company_id and m.id in (
    new.administrator_membership_id, terms.reviewer_membership_id, terms.assembler_membership_id,
    consent_link.reviewer_membership_id, consent_author_membership_id
  )
  order by m.id for share of m;

  -- Recheck the deciding grant in a fresh statement after acquiring all locks.
  -- T77 rechecks the other versions and fences the selected review and link.
  if not exists (
    select 1 from public.memberships as m
    where (m.company_id, m.id, m.user_id, m.updated_at) =
      (new.company_id, new.administrator_membership_id, new.administrator_id, new.administrator_membership_updated_at)
      and m.role = 'admin'
  ) then
    raise check_violation;
  end if;

  if not exists (
    select 1 from opencharter_private.current_signing_review_terms(
      new.company_id, new.envelope_id, new.review_revision_id, new.review_revision_number, clock_timestamp()
    )
  ) then
    raise check_violation;
  end if;

  -- The terms lookup can wait on the envelope and accepts later lifecycle
  -- states. Take a fresh snapshot after it has acquired the envelope lock.
  if not exists (
    select 1 from opencharter_private.signing_envelopes as e
    join opencharter_private.signing_envelope_reviews as r
      on (r.company_id, r.envelope_id, r.id, r.revision_number) =
        (e.company_id, e.id, e.current_review_revision_id, e.current_review_revision_number)
    where (e.company_id, e.id, r.id, r.revision_number) =
      (new.company_id, new.envelope_id, new.review_revision_id, new.review_revision_number)
      and e.state = 'reviewed' and r.review_commitment = new.review_commitment
  ) then
    raise check_violation;
  end if;

  if new.action <> 'reject' then
    -- T77 holds the envelope FOR SHARE. Upgrade before calling T10, with a
    -- bounded failure if another transaction also holds an envelope lock.
    perform 1 from opencharter_private.signing_envelopes as e
    where (e.company_id, e.id) = (new.company_id, new.envelope_id) for no key update of e nowait;
  end if;

  new.decided_at := clock_timestamp();
  if new.decided_at >= terms.expires_at or new.decided_at < new.administrator_membership_updated_at then
    raise check_violation;
  end if;

  if new.action <> 'reject' then
    select event.event_count, event.head_digest into strict new.event_sequence, new.event_digest
    from opencharter_private.append_signing_event(
      new.company_id, new.envelope_id, new.review_revision_id, 'send_authorized', 'member',
      new.administrator_membership_id, new.review_commitment, new.evidence_id
    ) as event;

    if clock_timestamp() >= terms.expires_at then
      raise check_violation;
    end if;
  end if;

  return new;
exception
  when lock_not_available or deadlock_detected or serialization_failure then
    raise exception 'Signing delivery decision contention' using errcode = '40001';
  when invalid_transaction_state then
    raise exception 'Signing delivery decisions require Read Committed' using errcode = '25000';
  when unique_violation then
    raise exception 'Signing delivery decision identity already used' using errcode = '23505';
  when others then
    raise exception 'Invalid signing delivery decision' using errcode = '23514';
end;
$$;

revoke all on function opencharter_private.prepare_signing_delivery_decision()
  from public, anon, authenticated, service_role, authenticator;

create trigger signing_delivery_decisions_prepare
  before insert on opencharter_private.signing_delivery_decisions
  for each row execute function opencharter_private.prepare_signing_delivery_decision();
alter table opencharter_private.signing_delivery_decisions
  enable always trigger signing_delivery_decisions_prepare;
