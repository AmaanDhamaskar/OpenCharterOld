-- Store the ordered document projection and explicit grants for an immutable review.
create table opencharter_private.signing_envelope_documents (
  company_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  review_revision_number integer not null,
  document_id uuid not null,
  document_version_id uuid not null,
  document_slot smallint not null check (document_slot between 1 and 32),
  page_count integer not null check (page_count between 1 and 10000),
  purpose text collate "C" not null,
  mode text collate "C" not null,
  primary key (company_id, envelope_id, review_revision_id, document_id),
  constraint signing_documents_slot_key
    unique (company_id, envelope_id, review_revision_id, document_slot),
  constraint signing_documents_grant_context_key
    unique (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id, mode),
  constraint signing_documents_envelope_fkey
    foreign key (company_id, envelope_id, purpose, mode)
    references opencharter_private.signing_envelopes (company_id, id, purpose, mode),
  constraint signing_documents_review_fkey
    foreign key (company_id, envelope_id, review_revision_id, review_revision_number)
    references opencharter_private.signing_envelope_reviews (company_id, envelope_id, id, revision_number),
  constraint signing_documents_sealed_purpose check (mode <> 'sealed' or purpose = 'signing')
);

create table opencharter_private.signing_envelope_document_grants (
  company_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  review_revision_number integer not null,
  assignment_id uuid not null,
  document_id uuid not null,
  document_version_id uuid not null,
  mode text collate "C" not null,
  access text collate "C" not null check (access in ('preview-only', 'preview-and-download')),
  primary key (company_id, envelope_id, review_revision_id, assignment_id, document_id),
  constraint signing_document_grants_document_fkey
    foreign key (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id, mode)
    references opencharter_private.signing_envelope_documents
      (company_id, envelope_id, review_revision_id, review_revision_number, document_id, document_version_id, mode),
  -- The review GUID already fixes the same revision number in the document and recipient parents.
  constraint signing_document_grants_recipient_fkey
    foreign key (company_id, envelope_id, review_revision_id, assignment_id)
    references opencharter_private.signing_envelope_recipients (company_id, envelope_id, review_revision_id, assignment_id),
  constraint signing_document_grants_sealed_access check (mode <> 'sealed' or access = 'preview-and-download')
);

alter table opencharter_private.signing_envelope_documents enable row level security;
alter table opencharter_private.signing_envelope_document_grants enable row level security;
revoke all on opencharter_private.signing_envelope_documents, opencharter_private.signing_envelope_document_grants
  from public, anon, authenticated, service_role;

create policy signing_documents_read on opencharter_private.signing_envelope_documents for select using (false);
create policy signing_documents_create on opencharter_private.signing_envelope_documents for insert with check (false);
create policy signing_documents_change on opencharter_private.signing_envelope_documents
  for update using (false) with check (false);
create policy signing_documents_remove on opencharter_private.signing_envelope_documents for delete using (false);

create policy signing_document_grants_read on opencharter_private.signing_envelope_document_grants for select using (false);
create policy signing_document_grants_create on opencharter_private.signing_envelope_document_grants for insert with check (false);
create policy signing_document_grants_change on opencharter_private.signing_envelope_document_grants
  for update using (false) with check (false);
create policy signing_document_grants_remove on opencharter_private.signing_envelope_document_grants for delete using (false);

create trigger signing_documents_keep_history before update or delete
  on opencharter_private.signing_envelope_documents
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_documents_keep_history_on_truncate before truncate
  on opencharter_private.signing_envelope_documents
  for each statement execute function opencharter_private.reject_history_mutation();
create trigger signing_document_grants_keep_history before update or delete
  on opencharter_private.signing_envelope_document_grants
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_document_grants_keep_history_on_truncate before truncate
  on opencharter_private.signing_envelope_document_grants
  for each statement execute function opencharter_private.reject_history_mutation();
