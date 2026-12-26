-- The stable envelope keeps one journal across all immutable review revisions.
create table opencharter_private.signing_events (
  company_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  version integer not null default 1,
  sequence integer not null,
  occurred_at timestamptz not null,
  event_type text collate "C" not null,
  principal_kind text collate "C" not null,
  principal_id uuid not null check (principal_id <> '00000000-0000-0000-0000-000000000000'),
  source_commitment bytea not null,
  evidence_id uuid not null,
  previous_digest bytea not null,
  event_digest bytea not null,
  previous_sequence integer generated always as (
    case when sequence > 1 then sequence - 1 end
  ) stored,
  recipient_assignment_id uuid generated always as (
    case when principal_kind = 'recipient' then principal_id end
  ) stored,
  primary key (company_id, envelope_id, sequence),
  unique (company_id, envelope_id, sequence, event_digest),
  constraint signing_events_review_fkey
    foreign key (company_id, envelope_id, review_revision_id)
    references opencharter_private.signing_envelope_reviews (company_id, envelope_id, id),
  constraint signing_events_recipient_fkey
    foreign key (company_id, envelope_id, review_revision_id, recipient_assignment_id)
    references opencharter_private.signing_envelope_recipients
      (company_id, envelope_id, review_revision_id, assignment_id),
  constraint signing_events_previous_fkey
    foreign key (company_id, envelope_id, previous_sequence, previous_digest)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest),
  constraint signing_events_genesis check (sequence <> 1 or previous_digest = decode(repeat('00', 32), 'hex')),
  constraint signing_events_canonical_digest check (event_digest = opencharter_private.signing_event_digest(
    version, company_id, envelope_id, review_revision_id, sequence, occurred_at,
    event_type, principal_kind, principal_id, source_commitment, evidence_id, previous_digest
  ))
);

alter table opencharter_private.signing_events enable row level security;
revoke all on opencharter_private.signing_events from public, anon, authenticated, service_role, authenticator;

create policy signing_events_read on opencharter_private.signing_events for select using (false);
create policy signing_events_create on opencharter_private.signing_events for insert with check (false);
create policy signing_events_change on opencharter_private.signing_events
  for update using (false) with check (false);
create policy signing_events_remove on opencharter_private.signing_events for delete using (false);

create trigger signing_events_keep_history before update or delete on opencharter_private.signing_events
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_events_keep_history_on_truncate before truncate on opencharter_private.signing_events
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_events enable always trigger signing_events_keep_history;
alter table opencharter_private.signing_events enable always trigger signing_events_keep_history_on_truncate;

-- A null pointer means count zero and the implicit genesis digest.
alter table opencharter_private.signing_envelopes
  add column journal_head_sequence integer,
  add column journal_head_digest bytea,
  add constraint signing_envelopes_journal_head_fkey
    foreign key (company_id, id, journal_head_sequence, journal_head_digest)
    references opencharter_private.signing_events (company_id, envelope_id, sequence, event_digest),
  add constraint signing_envelopes_journal_head_pair check (
    (journal_head_sequence is null) = (journal_head_digest is null)
  );

create function opencharter_private.advance_signing_journal_head()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if new.journal_head_sequence is distinct from coalesce(old.journal_head_sequence, 0)::bigint + 1 then
    raise exception 'Signing journal head must advance by one event' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function opencharter_private.advance_signing_journal_head()
  from public, anon, authenticated, service_role, authenticator;

create trigger signing_envelopes_advance_journal_head
  before update of journal_head_sequence, journal_head_digest on opencharter_private.signing_envelopes
  for each row execute function opencharter_private.advance_signing_journal_head();

create function opencharter_private.append_signing_event(
  p_company_id uuid,
  p_envelope_id uuid,
  p_review_revision_id uuid,
  p_event_type text,
  p_principal_kind text,
  p_principal_id uuid,
  p_source_commitment bytea,
  p_evidence_id uuid
)
returns table (event_count integer, head_digest bytea)
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  prior_sequence integer;
  prior_digest bytea;
  event_time timestamptz;
begin
  -- This row also serializes the first append and changes to the current review.
  select envelope.journal_head_sequence, envelope.journal_head_digest
    into prior_sequence, prior_digest
    from opencharter_private.signing_envelopes as envelope
    where (envelope.company_id, envelope.id) = (p_company_id, p_envelope_id)
    for no key update;
  if not found or not exists (
    select 1 from opencharter_private.signing_envelope_reviews as review
    where (review.company_id, review.envelope_id, review.id) = (p_company_id, p_envelope_id, p_review_revision_id)
  ) then
    raise exception 'Invalid signing event origin' using errcode = '22023';
  end if;

  -- Member references identify the current tenant membership, preserving its historical ID
  -- in the event after revocation. Recipient references use the exact reviewed assignment.
  if p_principal_kind collate "C" = 'member' then
    perform 1 from public.memberships as membership
      where (membership.company_id, membership.id) = (p_company_id, p_principal_id)
      for share;
    if not found then
      raise exception 'Invalid signing event origin' using errcode = '22023';
    end if;
  elsif p_principal_kind collate "C" = 'recipient' and not exists (
    select 1 from opencharter_private.signing_envelope_recipients as recipient
    where (recipient.company_id, recipient.envelope_id, recipient.review_revision_id, recipient.assignment_id) =
      (p_company_id, p_envelope_id, p_review_revision_id, p_principal_id)
  ) then
    raise exception 'Invalid signing event origin' using errcode = '22023';
  end if;

  if prior_sequence = 2147483647 then
    raise exception 'Signing journal sequence exhausted' using errcode = '22003';
  end if;

  event_count := coalesce(prior_sequence, 0) + 1;
  prior_digest := coalesce(prior_digest, decode(repeat('00', 32), 'hex'));
  event_time := date_trunc('milliseconds', clock_timestamp(), 'UTC');
  head_digest := opencharter_private.signing_event_digest(
    1, p_company_id, p_envelope_id, p_review_revision_id, event_count, event_time,
    p_event_type, p_principal_kind, p_principal_id, p_source_commitment, p_evidence_id, prior_digest
  );

  insert into opencharter_private.signing_events (
    company_id, envelope_id, review_revision_id, version, sequence, occurred_at, event_type,
    principal_kind, principal_id, source_commitment, evidence_id, previous_digest, event_digest
  ) values (
    p_company_id, p_envelope_id, p_review_revision_id, 1, event_count, event_time, p_event_type,
    p_principal_kind, p_principal_id, p_source_commitment, p_evidence_id, prior_digest, head_digest
  );

  update opencharter_private.signing_envelopes
    set journal_head_sequence = event_count, journal_head_digest = head_digest
    where (company_id, id) = (p_company_id, p_envelope_id);

  return next;
end;
$$;

revoke all on function opencharter_private.append_signing_event(uuid, uuid, uuid, text, text, uuid, bytea, uuid)
  from public, anon, authenticated, service_role, authenticator;
