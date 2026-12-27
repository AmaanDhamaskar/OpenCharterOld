-- The Vault pair must identify one immutable version of this exact document.
alter table public.document_versions
  add constraint document_versions_company_document_version_key unique (company_id, document_id, id);

create table opencharter_private.governance_consent_sources (
  company_id uuid not null references public.companies (id),
  revision_id uuid not null,
  source_slot smallint not null check (source_slot between 1 and 8),
  source_mode text collate "C" not null,
  document_id uuid not null,
  document_version_id uuid not null,
  sealed_upload_id uuid,
  sealed_artifact_version_id uuid,
  sealed_content_binding bytea,
  vault_document_id uuid generated always as (case when source_mode = 'standard' then document_id end) stored,
  vault_version_id uuid generated always as (case when source_mode = 'standard' then document_version_id end) stored,
  constraint governance_consent_sources_pkey primary key (company_id, revision_id, document_id),
  constraint governance_consent_sources_slot_key unique (company_id, revision_id, source_slot),
  constraint governance_consent_sources_declaration_fkey
    foreign key (company_id, revision_id)
    references opencharter_private.governance_consent_requirements (company_id, revision_id),
  constraint governance_consent_sources_vault_fkey
    foreign key (company_id, vault_document_id, vault_version_id)
    references public.document_versions (company_id, document_id, id),
  constraint governance_consent_sources_shape check (
    (source_mode = 'standard' and sealed_upload_id is null
      and sealed_artifact_version_id is null and sealed_content_binding is null)
    or
    (source_mode = 'sealed' and sealed_upload_id is not null
      and sealed_artifact_version_id is not null and sealed_content_binding is not null
      and octet_length(sealed_content_binding) = 32
      and sealed_upload_id not in (document_id, document_version_id, sealed_artifact_version_id)
      and sealed_artifact_version_id not in (document_id, document_version_id)
      and document_id <> document_version_id)
  )
);

-- A sealed upload, source version, ciphertext version and encrypted content
-- binding are each reserved to one source in the tenant, including history.
create unique index governance_consent_sources_upload_key
  on opencharter_private.governance_consent_sources (company_id, sealed_upload_id) where source_mode = 'sealed';
create unique index governance_consent_sources_sealed_version_key
  on opencharter_private.governance_consent_sources (company_id, document_version_id) where source_mode = 'sealed';
create unique index governance_consent_sources_artifact_key
  on opencharter_private.governance_consent_sources (company_id, sealed_artifact_version_id) where source_mode = 'sealed';
create unique index governance_consent_sources_binding_key
  on opencharter_private.governance_consent_sources (company_id, sealed_content_binding) where source_mode = 'sealed';

alter table opencharter_private.governance_consent_sources enable row level security;
revoke all on opencharter_private.governance_consent_sources
  from public, anon, authenticated, service_role, authenticator;

create policy governance_consent_sources_read on opencharter_private.governance_consent_sources
  for select using (false);
create policy governance_consent_sources_create on opencharter_private.governance_consent_sources
  for insert with check (false);
create policy governance_consent_sources_change on opencharter_private.governance_consent_sources
  for update using (false) with check (false);
create policy governance_consent_sources_remove on opencharter_private.governance_consent_sources
  for delete using (false);

create function opencharter_private.check_governance_consent_source()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  declaration opencharter_private.governance_consent_requirements;
  head opencharter_private.governance_consent_approval_revisions;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Consent sources require Read Committed' using errcode = '25000';
  end if;

  -- The service takes the company lock first. Fail fast if a direct
  -- inserter already holds FK locks and the company row is contended.
  perform 1 from public.companies as c where c.id = new.company_id for update of c nowait;

  select d.* into declaration
  from opencharter_private.governance_consent_requirements as d
  where (d.company_id, d.revision_id) = (new.company_id, new.revision_id);
  if not found then
    raise exception 'Exact Governance consent declaration unavailable'
      using errcode = '23503', constraint = 'governance_consent_sources_declaration_fkey';
  end if;

  select r.* into head
  from opencharter_private.governance_consent_approval_revisions as r
  where (r.company_id, r.approval_id) = (declaration.company_id, declaration.approval_id)
  order by r.revision_number desc
  limit 1;
  if (head.subject_id, head.revision_number, head.id, head.state) is distinct from
     (declaration.subject_id, declaration.revision_number, declaration.revision_id, 'pending'::text) then
    raise exception 'Exact pending Governance consent revision unavailable'
      using errcode = '23514', constraint = 'governance_consent_sources_pending';
  end if;

  -- The write relies on the exact T52 authoring grant. Other applicable
  -- grants are acquired in stable order by the service before any inserts.
  perform 1 from public.memberships as m
  where (m.company_id, m.user_id, m.id, m.updated_at) =
    (head.company_id, head.actor_id, head.actor_membership_id, head.actor_membership_updated_at)
    and m.role = 'admin'
  for share of m;
  if not found then
    raise exception 'Exact Governance consent administrator grant unavailable'
      using errcode = '23503', constraint = 'governance_consent_sources_admin';
  end if;

  if new.source_mode <> declaration.source_mode or new.source_slot > declaration.source_count then
    raise exception 'Consent source does not match the declaration'
      using errcode = '23514', constraint = 'governance_consent_sources_declared_set';
  end if;
  return null;
end;
$$;

-- Call in a new statement after acquiring and checking the required locks.
-- The complete structural set is an input to live eligibility and T66.
create function opencharter_private.current_governance_consent_sources(
  p_company_id uuid, p_approval_id uuid, p_subject_id uuid, p_revision_number integer, p_revision_id uuid
)
returns table (
  document_id uuid, document_version_id uuid, source_mode text,
  sealed_upload_id uuid, sealed_artifact_version_id uuid, sealed_content_binding bytea
)
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  select bound.document_id, bound.document_version_id, bound.source_mode,
    bound.sealed_upload_id, bound.sealed_artifact_version_id, bound.sealed_content_binding
  from (
    select s.*, d.source_count, count(*) over () as bound_count,
      bool_and(s.source_mode = d.source_mode and s.source_slot <= d.source_count) over () as matches_declaration
    from opencharter_private.current_governance_consent_declaration(
      p_company_id, p_approval_id, p_subject_id, p_revision_number, p_revision_id
    ) as d
    join opencharter_private.governance_consent_sources as s
      on (s.company_id, s.revision_id) = (d.company_id, d.revision_id)
  ) as bound
  where bound.bound_count = bound.source_count and bound.matches_declaration;
$$;

revoke all on function
  opencharter_private.check_governance_consent_source(),
  opencharter_private.current_governance_consent_sources(uuid, uuid, uuid, integer, uuid)
from public, anon, authenticated, service_role, authenticator;

create trigger governance_consent_sources_check
  after insert on opencharter_private.governance_consent_sources
  for each row execute function opencharter_private.check_governance_consent_source();
alter table opencharter_private.governance_consent_sources
  enable always trigger governance_consent_sources_check;

create trigger governance_consent_sources_keep_history
  before update or delete on opencharter_private.governance_consent_sources
  for each row execute function opencharter_private.reject_history_mutation();
create trigger governance_consent_sources_keep_history_on_truncate
  before truncate on opencharter_private.governance_consent_sources
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.governance_consent_sources
  enable always trigger governance_consent_sources_keep_history;
alter table opencharter_private.governance_consent_sources
  enable always trigger governance_consent_sources_keep_history_on_truncate;
