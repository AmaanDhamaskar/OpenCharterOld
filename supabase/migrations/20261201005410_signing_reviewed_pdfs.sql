-- Pin both PDF artifacts to the exact immutable document slot and envelope key.
alter table opencharter_private.signing_envelope_documents
  add constraint signing_documents_pdf_context_key unique (
    company_id, envelope_id, review_revision_id, review_revision_number,
    document_id, document_version_id, document_slot, purpose, mode
  );

alter table opencharter_private.signing_envelopes
  add constraint signing_envelopes_pdf_key_revision_key unique (company_id, id, key_version);

create table opencharter_private.signing_reviewed_pdfs (
  company_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  review_revision_number integer not null,
  document_id uuid not null,
  document_version_id uuid not null,
  document_slot smallint not null,
  purpose text collate "C" not null,
  mode text collate "C" not null,
  artifact_purpose text collate "C" not null,
  resource_id uuid not null,
  ciphertext_version_id uuid not null,
  key_version bigint,
  sealed_upload_id uuid,
  frame bytea not null,
  frame_sha256 bytea not null,
  primary key (company_id, envelope_id, review_revision_id, document_slot, artifact_purpose),
  constraint signing_reviewed_pdfs_resource_key unique (company_id, resource_id),
  constraint signing_reviewed_pdfs_ciphertext_version_key unique (company_id, ciphertext_version_id),
  constraint signing_reviewed_pdfs_upload_key unique (company_id, sealed_upload_id),
  constraint signing_reviewed_pdfs_document_fkey foreign key (
    company_id, envelope_id, review_revision_id, review_revision_number,
    document_id, document_version_id, document_slot, purpose, mode
  ) references opencharter_private.signing_envelope_documents (
    company_id, envelope_id, review_revision_id, review_revision_number,
    document_id, document_version_id, document_slot, purpose, mode
  ),
  constraint signing_reviewed_pdfs_envelope_key_fkey
    foreign key (company_id, envelope_id, key_version)
    references opencharter_private.signing_envelopes (company_id, id, key_version)
);

alter table opencharter_private.signing_reviewed_pdfs enable row level security;
revoke all on opencharter_private.signing_reviewed_pdfs from public, anon, authenticated, service_role, authenticator;

create policy signing_reviewed_pdfs_read on opencharter_private.signing_reviewed_pdfs for select using (false);
create policy signing_reviewed_pdfs_create on opencharter_private.signing_reviewed_pdfs for insert with check (false);
create policy signing_reviewed_pdfs_change on opencharter_private.signing_reviewed_pdfs
  for update using (false) with check (false);
create policy signing_reviewed_pdfs_remove on opencharter_private.signing_reviewed_pdfs for delete using (false);

-- Native CHECK and NOT NULL errors can include the rejected row in DETAIL.
-- Validate every required column and shape before PostgreSQL sees the tuple.
create function opencharter_private.validate_signing_reviewed_pdf_insert()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  failed_check text;
  max_pdf_bytes integer;
begin
  -- The unconditional insert policy rejects these roles before native
  -- constraints run. Preserve their RLS diagnostic even for malformed rows.
  if row_security_active(tg_relid) then
    return new;
  end if;

  if new.company_id is null or new.envelope_id is null or new.review_revision_id is null
    or new.review_revision_number is null or new.document_id is null or new.document_version_id is null
    or new.document_slot is null or new.purpose is null or new.mode is null or new.artifact_purpose is null
    or new.resource_id is null or new.ciphertext_version_id is null
    or new.frame is null or new.frame_sha256 is null then
    raise exception 'Reviewed PDF row is missing a required value' using errcode = '23502';
  end if;

  if new.document_slot not between 1 and 8 then
    failed_check := 'signing_reviewed_pdfs_document_slot_check';
  elsif new.purpose not in ('signing', 'secure-send') then
    failed_check := 'signing_reviewed_pdfs_purpose_check';
  elsif new.mode not in ('standard', 'sealed') then
    failed_check := 'signing_reviewed_pdfs_mode_check';
  elsif not (
    (new.mode = 'standard' and new.key_version is not null and new.artifact_purpose in ('input-pdf', 'normalized-pdf'))
    or (new.mode = 'sealed' and new.key_version is null and new.purpose = 'signing'
      and new.artifact_purpose in ('document', 'normalized-pdf'))
  ) then
    failed_check := 'signing_reviewed_pdfs_context';
  elsif new.resource_id in (new.ciphertext_version_id, new.document_id, new.document_version_id)
    or new.ciphertext_version_id in (new.document_id, new.document_version_id)
    or (new.sealed_upload_id is not null) <> (new.mode = 'sealed' and new.artifact_purpose = 'document')
    or (new.sealed_upload_id is not null and new.sealed_upload_id in
      (new.resource_id, new.ciphertext_version_id, new.document_id, new.document_version_id)) then
    failed_check := 'signing_reviewed_pdfs_ids';
  else
    max_pdf_bytes := case
      when new.artifact_purpose in ('input-pdf', 'document') then 8 * 1024 * 1024
      when new.mode = 'sealed' then 16 * 1024 * 1024
      else 24 * 1024 * 1024
    end;
    -- T69 and T70 both add 33 bytes. Check the size before detoasting
    -- the frame to validate its header or hash it.
    if octet_length(new.frame) - 33 not between 1 and max_pdf_bytes
      or octet_length(new.frame_sha256) <> 32 then
      failed_check := 'signing_reviewed_pdfs_frame';
    elsif substring(new.frame for 5) <> (case new.mode
      when 'standard' then decode('4f43535001', 'hex')
      when 'sealed' then decode('4f43534c02', 'hex')
    end) or sha256(new.frame) <> new.frame_sha256 then
      failed_check := 'signing_reviewed_pdfs_frame';
    end if;
  end if;

  if failed_check is not null then
    raise exception 'Reviewed PDF row violates a storage requirement'
      using errcode = '23514', constraint = failed_check;
  end if;

  return new;
end;
$$;

create trigger signing_reviewed_pdfs_validate_insert before insert on opencharter_private.signing_reviewed_pdfs
  for each row execute function opencharter_private.validate_signing_reviewed_pdf_insert();
alter table opencharter_private.signing_reviewed_pdfs enable always trigger signing_reviewed_pdfs_validate_insert;

create function opencharter_private.lock_signing_reviewed_pdf_insert()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Reviewed PDF storage requires Read Committed' using errcode = '25000';
  end if;
  -- The private service locks the company first. A direct insert might
  -- already hold foreign-key locks, so fail immediately on contention.
  perform 1 from public.companies as c where c.id = new.company_id for update of c nowait;
  return null;
end;
$$;

create trigger signing_reviewed_pdfs_lock_insert after insert on opencharter_private.signing_reviewed_pdfs
  for each row execute function opencharter_private.lock_signing_reviewed_pdf_insert();
create trigger signing_reviewed_pdfs_keep_history before update or delete on opencharter_private.signing_reviewed_pdfs
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_reviewed_pdfs_keep_history_on_truncate before truncate
  on opencharter_private.signing_reviewed_pdfs for each statement
  execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_reviewed_pdfs enable always trigger signing_reviewed_pdfs_lock_insert;
alter table opencharter_private.signing_reviewed_pdfs enable always trigger signing_reviewed_pdfs_keep_history;
alter table opencharter_private.signing_reviewed_pdfs enable always trigger signing_reviewed_pdfs_keep_history_on_truncate;

-- Structural gate. All arguments come from independently authorized records.
-- Each query after a lock uses a fresh snapshot at Read Committed.
create function opencharter_private.check_signing_reviewed_pdf_set(
  p_company_id uuid, p_envelope_id uuid, p_review_revision_id uuid, p_review_revision_number integer,
  p_purpose text, p_mode text, p_expected_document_count integer, p_consent_revision_id uuid,
  p_expected_memberships public.memberships[]
)
returns boolean
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  binding opencharter_private.governance_consent_review_links;
  original_purpose text;
  complete_set boolean;
  locked_memberships integer;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Reviewed PDF storage requires Read Committed' using errcode = '25000';
  end if;
  if p_expected_document_count is null or p_expected_document_count not between 1 and 8
    or coalesce(cardinality(p_expected_memberships), 0) = 0 then
    return false;
  end if;

  perform 1 from public.companies as c where c.id = p_company_id for update of c;
  if not found then
    return false;
  end if;

  perform m.id from public.memberships as m
  where m.company_id = p_company_id
    and exists (
      select 1 from unnest(p_expected_memberships) as g
      where (g.company_id, g.user_id, g.id) = (m.company_id, m.user_id, m.id)
    )
  order by m.id for share of m;
  get diagnostics locked_memberships = row_count;
  if locked_memberships <> cardinality(p_expected_memberships) then
    return false;
  end if;

  -- Versions can change while waiting even when the role and scopes agree.
  if exists (
    select 1 from unnest(p_expected_memberships) as g
    where g.company_id is distinct from p_company_id or not exists (
      select 1 from public.memberships as m
      where (m.company_id, m.user_id, m.id, m.updated_at, m.role, m.workspace_scopes)
        = (g.company_id, g.user_id, g.id, g.updated_at, g.role, g.workspace_scopes)
    )
  ) then
    return false;
  end if;

  -- Lock the exact review to fence foreign-key-backed document and link
  -- inserts. Check their complete set only in subsequent statements.
  perform 1 from opencharter_private.signing_envelope_reviews as r
  join opencharter_private.signing_envelopes as e on (e.company_id, e.id) = (r.company_id, r.envelope_id)
  where (r.company_id, r.envelope_id, r.id, r.revision_number, e.purpose, r.mode) =
    (p_company_id, p_envelope_id, p_review_revision_id, p_review_revision_number, p_purpose, p_mode)
    and (r.mode = 'standard' or (r.mode = 'sealed' and e.purpose = 'signing'))
  for update of r nowait;
  if not found then
    return false;
  end if;

  select l.* into binding
  from opencharter_private.governance_consent_review_links as l
  where (l.company_id, l.envelope_id, l.review_revision_id) = (p_company_id, p_envelope_id, p_review_revision_id);
  if binding.approval_revision_id is distinct from p_consent_revision_id then
    return false;
  end if;

  if p_consent_revision_id is not null and not exists (
    select 1
    from opencharter_private.governance_consent_approval_revisions as a
    where (a.company_id, a.approval_id, a.subject_id, a.revision_number, a.id) =
      (p_company_id, binding.approval_id, binding.subject_id, binding.approval_revision_number, p_consent_revision_id)
      and exists (
        select 1 from unnest(p_expected_memberships) as g
        where (g.id, g.user_id, g.updated_at, g.role) =
          (a.actor_membership_id, a.actor_id, a.actor_membership_updated_at, 'admin'::text)
      )
      and exists (
        select 1 from unnest(p_expected_memberships) as g
        where (g.id, g.user_id, g.updated_at, g.role) =
          (binding.reviewer_membership_id, binding.reviewer_id, binding.reviewer_membership_updated_at, 'admin'::text)
      )
  ) then
    return false;
  end if;

  original_purpose := case p_mode when 'standard' then 'input-pdf' else 'document' end;

  -- T29 applies each byte budget separately. A valid GCM frame measures the
  -- PDF length as the complete frame length less the fixed 33-byte overhead.
  select count(*) = p_expected_document_count
      and min(d.document_slot) = 1 and max(d.document_slot) = p_expected_document_count
      and count(distinct d.document_version_id) = p_expected_document_count
      and max(d.page_count) <= 128 and sum(d.page_count) <= 200
      and count(src.resource_id) = p_expected_document_count
      and count(rendition.resource_id) = p_expected_document_count
      and sum(octet_length(src.frame) - 33) <= 32 * 1024 * 1024
      and sum(octet_length(rendition.frame) - 33) <= 32 * 1024 * 1024
  into complete_set
  from opencharter_private.signing_envelope_documents as d
  left join opencharter_private.signing_reviewed_pdfs as src
    on (src.company_id, src.envelope_id, src.review_revision_id, src.document_slot, src.artifact_purpose)
      = (d.company_id, d.envelope_id, d.review_revision_id, d.document_slot, original_purpose)
  left join opencharter_private.signing_reviewed_pdfs as rendition
    on (rendition.company_id, rendition.envelope_id, rendition.review_revision_id,
      rendition.document_slot, rendition.artifact_purpose)
      = (d.company_id, d.envelope_id, d.review_revision_id, d.document_slot, 'normalized-pdf')
  where (d.company_id, d.envelope_id, d.review_revision_id) = (p_company_id, p_envelope_id, p_review_revision_id);
  if complete_set is distinct from true then
    return false;
  end if;

  if p_consent_revision_id is not null and (
    (select req.source_count from opencharter_private.governance_consent_requirements as req
      where (req.company_id, req.revision_id, req.source_mode) =
        (p_company_id, p_consent_revision_id, p_mode)) is distinct from p_expected_document_count
    or (select count(*) from opencharter_private.governance_consent_sources as s
      where (s.company_id, s.revision_id) = (p_company_id, p_consent_revision_id)) <> p_expected_document_count
    or exists (
      select 1 from opencharter_private.signing_reviewed_pdfs as src
      left join opencharter_private.governance_consent_sources as s
        on (s.company_id, s.revision_id, s.source_mode, s.document_id, s.document_version_id)
          = (src.company_id, p_consent_revision_id, src.mode, src.document_id, src.document_version_id)
      where (src.company_id, src.envelope_id, src.review_revision_id, src.artifact_purpose)
        = (p_company_id, p_envelope_id, p_review_revision_id, original_purpose)
        and (s.document_id is null or (p_mode = 'sealed'
          and (src.sealed_upload_id, src.ciphertext_version_id, src.frame_sha256) is distinct from
            (s.sealed_upload_id, s.sealed_artifact_version_id, s.sealed_content_binding)))
    )
  ) then
    return false;
  end if;

  return not exists (
    select 1 from opencharter_private.signing_reviewed_pdfs as a
    where (a.company_id, a.envelope_id, a.review_revision_id) = (p_company_id, p_envelope_id, p_review_revision_id)
      and sha256(a.frame) is distinct from a.frame_sha256
  );
end;
$$;

revoke all on function
  opencharter_private.validate_signing_reviewed_pdf_insert(),
  opencharter_private.lock_signing_reviewed_pdf_insert(),
  opencharter_private.check_signing_reviewed_pdf_set(uuid, uuid, uuid, integer, text, text, integer, uuid, public.memberships[])
from public, anon, authenticated, service_role, authenticator;
