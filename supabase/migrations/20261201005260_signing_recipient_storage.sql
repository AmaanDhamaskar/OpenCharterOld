-- Recipient projections must agree with the stable purpose and mode.
alter table opencharter_private.signing_envelopes
  add constraint signing_envelopes_recipient_context_key unique (company_id, id, purpose, mode);

-- Earlier reviews have no recipient projection. Leave their routing unknown.
alter table opencharter_private.signing_envelope_reviews
  add column recipient_routing text collate "C" check (recipient_routing in ('parallel', 'serial')),
  add constraint signing_reviews_recipient_routing_key
    unique (company_id, envelope_id, id, revision_number, recipient_routing);

create table opencharter_private.signing_envelope_recipients (
  company_id uuid not null references public.company_keys (company_id),
  envelope_id uuid not null,
  review_revision_id uuid not null,
  review_revision_number integer not null,
  assignment_id uuid not null,
  principal_id uuid not null,
  contact_version_id uuid not null,
  purpose text collate "C" not null,
  mode text collate "C" not null,
  role text collate "C" not null,
  routing text collate "C" not null,
  serial_slot smallint,
  wrapped_delivery_contact jsonb not null,
  created_at timestamptz not null default statement_timestamp() check (isfinite(created_at)),
  primary key (company_id, envelope_id, review_revision_id, assignment_id),
  unique (company_id, envelope_id, review_revision_id, principal_id),
  unique (company_id, envelope_id, review_revision_id, contact_version_id),
  unique (company_id, envelope_id, review_revision_id, serial_slot),
  constraint signing_recipients_envelope_fkey
    foreign key (company_id, envelope_id, purpose, mode)
    references opencharter_private.signing_envelopes (company_id, id, purpose, mode),
  constraint signing_recipients_review_fkey
    foreign key (company_id, envelope_id, review_revision_id, review_revision_number, routing)
    references opencharter_private.signing_envelope_reviews
      (company_id, envelope_id, id, revision_number, recipient_routing),
  constraint signing_recipients_distinct_ids check (
    assignment_id <> principal_id and assignment_id <> contact_version_id
    and principal_id <> contact_version_id
  ),
  constraint signing_recipients_purpose_role check (
    (purpose = 'signing' and role = 'signer')
    or (purpose = 'secure-send' and role = 'viewer' and routing = 'parallel')
  ),
  constraint signing_recipients_slot check (
    (routing = 'parallel' and serial_slot is null)
    or (routing = 'serial' and serial_slot is not null and serial_slot between 1 and 64)
  ),
  constraint signing_recipients_contact_format check (
    -- T15 permits at most 384 bytes, or 512 unpadded Base64url characters.
    -- Bound the nonempty ciphertext before checking the shared four-field format.
    case when octet_length(wrapped_delivery_contact ->> 'ciphertext') between 2 and 512
      then opencharter_private.valid_agent_envelope(wrapped_delivery_contact)
      else false
    end
  )
);

alter table opencharter_private.signing_envelope_recipients enable row level security;
revoke all on opencharter_private.signing_envelope_recipients
  from public, anon, authenticated, service_role;

create policy signing_recipients_read on opencharter_private.signing_envelope_recipients for select using (false);
create policy signing_recipients_create on opencharter_private.signing_envelope_recipients for insert with check (false);
create policy signing_recipients_change on opencharter_private.signing_envelope_recipients
  for update using (false) with check (false);
create policy signing_recipients_remove on opencharter_private.signing_envelope_recipients for delete using (false);

create trigger signing_recipients_keep_history before update or delete
  on opencharter_private.signing_envelope_recipients
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_recipients_keep_history_on_truncate before truncate
  on opencharter_private.signing_envelope_recipients
  for each statement execute function opencharter_private.reject_history_mutation();
