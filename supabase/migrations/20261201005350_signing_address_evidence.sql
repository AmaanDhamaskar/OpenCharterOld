-- The journal key already identifies one event. This additional key lets
-- the projection also match the review, action, recipient and evidence ID by FK.
alter table opencharter_private.signing_events
  add constraint signing_events_address_context_key unique
    (company_id, envelope_id, sequence, review_revision_id, event_type, recipient_assignment_id, evidence_id);

create table opencharter_private.signing_address_evidence (
  company_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  mode text collate "C" not null,
  assignment_id uuid not null,
  event_sequence integer not null,
  evidence_id uuid not null,
  wrapped_address jsonb not null,
  envelope_purpose text collate "C" generated always as ('signing'::text) stored,
  event_type text collate "C" generated always as ('signed'::text) stored,
  constraint signing_address_evidence_pkey primary key (company_id, evidence_id),
  constraint signing_address_evidence_event_key unique (company_id, envelope_id, event_sequence),
  constraint signing_address_evidence_envelope_fkey
    foreign key (company_id, envelope_id, envelope_purpose, mode)
    references opencharter_private.signing_envelopes (company_id, id, purpose, mode),
  -- The event supplies a recipient assignment only for a recipient principal.
  -- The existing event FK pins that assignment to the same immutable review.
  constraint signing_address_evidence_event_fkey
    foreign key (company_id, envelope_id, event_sequence, review_revision_id, event_type, assignment_id, evidence_id)
    references opencharter_private.signing_events
      (company_id, envelope_id, sequence, review_revision_id, event_type, recipient_assignment_id, evidence_id),
  constraint signing_address_evidence_wrapper check (
    -- Use the shared four-field wrapper validator with T15's 384-byte bound.
    case when octet_length(wrapped_address ->> 'ciphertext') between 2 and 512
      then opencharter_private.valid_agent_envelope(wrapped_address)
      else false
    end
  )
);

alter table opencharter_private.signing_address_evidence enable row level security;
revoke all on opencharter_private.signing_address_evidence
  from public, anon, authenticated, service_role, authenticator;

create policy signing_address_evidence_read on opencharter_private.signing_address_evidence
  for select using (false);
create policy signing_address_evidence_create on opencharter_private.signing_address_evidence
  for insert with check (false);
create policy signing_address_evidence_change on opencharter_private.signing_address_evidence
  for update using (false) with check (false);
create policy signing_address_evidence_remove on opencharter_private.signing_address_evidence
  for delete using (false);

create trigger signing_address_evidence_keep_history
  before update or delete on opencharter_private.signing_address_evidence
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_address_evidence_keep_history_on_truncate
  before truncate on opencharter_private.signing_address_evidence
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_address_evidence
  enable always trigger signing_address_evidence_keep_history;
alter table opencharter_private.signing_address_evidence
  enable always trigger signing_address_evidence_keep_history_on_truncate;
