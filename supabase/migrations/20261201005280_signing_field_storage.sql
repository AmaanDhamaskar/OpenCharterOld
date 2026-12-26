-- Bind immutable field definitions to their exact reviewed page, signer and document grant.
alter table opencharter_private.signing_envelope_documents
  add constraint signing_documents_field_context_key unique
    (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id, mode, page_count);

alter table opencharter_private.signing_envelope_recipients
  add constraint signing_recipients_field_role_key unique
    (company_id, envelope_id, review_revision_id, assignment_id, role);

create table opencharter_private.signing_envelope_fields (
  company_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  review_revision_number integer not null,
  field_id uuid not null,
  field_slot smallint not null,
  assignment_id uuid not null,
  document_id uuid not null,
  document_version_id uuid not null,
  mode text collate "C" not null,
  recipient_role text collate "C" not null default 'signer',
  kind text collate "C" not null,
  page_count integer not null,
  page_number smallint not null,
  x smallint not null,
  y smallint not null,
  width smallint not null,
  height smallint not null,
  constraint signing_fields_pkey primary key (company_id, envelope_id, review_revision_id, field_id),
  constraint signing_fields_slot_key unique (company_id, envelope_id, review_revision_id, field_slot),
  constraint signing_fields_placement_key unique
    (company_id, envelope_id, review_revision_id, assignment_id, document_id, page_number, kind, x, y, width, height),
  constraint signing_fields_document_fkey
    foreign key
      (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id, mode, page_count)
    references opencharter_private.signing_envelope_documents
      (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id, mode, page_count),
  constraint signing_fields_recipient_fkey
    foreign key (company_id, envelope_id, review_revision_id, assignment_id, recipient_role)
    references opencharter_private.signing_envelope_recipients
      (company_id, envelope_id, review_revision_id, assignment_id, role),
  -- In this review the document ID identifies exactly one version in both foreign keys.
  constraint signing_fields_grant_fkey
    foreign key (company_id, envelope_id, review_revision_id, assignment_id, document_id)
    references opencharter_private.signing_envelope_document_grants
      (company_id, envelope_id, review_revision_id, assignment_id, document_id),
  constraint signing_fields_signer_role check (recipient_role = 'signer'),
  constraint signing_fields_slot_range check (field_slot between 1 and 1024),
  constraint signing_fields_kind check (kind in ('signature', 'initials', 'date', 'text', 'checkbox')),
  constraint signing_fields_page check (page_number between 1 and page_count),
  constraint signing_fields_rectangle check (
    x >= 0 and y >= 0 and width > 0 and height > 0
    and x::integer + width <= 10000 and y::integer + height <= 10000
  )
);

alter table opencharter_private.signing_envelope_fields enable row level security;
revoke all on opencharter_private.signing_envelope_fields from public, anon, authenticated, service_role;

create policy signing_fields_read on opencharter_private.signing_envelope_fields for select using (false);
create policy signing_fields_create on opencharter_private.signing_envelope_fields for insert with check (false);
create policy signing_fields_change on opencharter_private.signing_envelope_fields
  for update using (false) with check (false);
create policy signing_fields_remove on opencharter_private.signing_envelope_fields for delete using (false);

create trigger signing_fields_keep_history before update or delete on opencharter_private.signing_envelope_fields
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_fields_keep_history_on_truncate before truncate on opencharter_private.signing_envelope_fields
  for each statement execute function opencharter_private.reject_history_mutation();
