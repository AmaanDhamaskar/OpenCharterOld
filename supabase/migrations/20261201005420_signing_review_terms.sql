-- The policy catalog carries only scoped version identities and retention
-- periods. Fixed policy versions have the definitions in signing-review-terms.md.
create table opencharter_private.signing_review_policy_versions (
  company_id uuid not null references public.companies (id),
  purpose text collate "C" not null,
  mode text collate "C" not null,
  kind text collate "C" not null,
  version integer not null,
  retention_days integer,
  primary key (company_id, purpose, mode, kind, version),
  constraint signing_review_policy_profile check (
    (purpose = 'signing' and mode in ('standard', 'sealed'))
    or (purpose = 'secure-send' and mode = 'standard')
  ),
  constraint signing_review_policy_definition check (
    case kind
      when 'disclosure' then version = 1 and retention_days is null
      when 'access-logging' then version = 1 and retention_days is null
      when 'electronic-consent' then purpose = 'signing' and version = 1 and retention_days is null
      when 'private-evidence-retention' then purpose = 'signing' and version > 0
        and retention_days is not null and retention_days > 0
      else false
    end
  )
);

alter table opencharter_private.governance_consent_review_links
  add constraint consent_review_terms_link_key
  unique (company_id, envelope_id, review_revision_id, approval_revision_id);

create table opencharter_private.signing_review_terms (
  company_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  review_revision_number integer not null,
  purpose text collate "C" not null,
  mode text collate "C" not null,
  reviewer_id uuid not null,
  reviewer_membership_id uuid not null,
  reviewer_membership_updated_at timestamptz not null check (isfinite(reviewer_membership_updated_at)),
  expires_at timestamptz not null check (isfinite(expires_at)),
  disclosure_version integer not null,
  access_logging_version integer not null,
  electronic_consent_version integer,
  private_evidence_retention_version integer,
  assembler_id uuid,
  assembler_membership_id uuid,
  assembler_membership_updated_at timestamptz,
  consent_approval_revision_id uuid,
  disclosure_kind text collate "C" generated always as ('disclosure'::text) stored,
  access_logging_kind text collate "C" generated always as ('access-logging'::text) stored,
  electronic_consent_kind text collate "C" generated always as ('electronic-consent'::text) stored,
  private_evidence_retention_kind text collate "C" generated always as ('private-evidence-retention'::text) stored,
  primary key (company_id, envelope_id, review_revision_id),
  constraint signing_review_terms_envelope_fkey
    foreign key (company_id, envelope_id, purpose, mode)
    references opencharter_private.signing_envelopes (company_id, id, purpose, mode),
  constraint signing_review_terms_revision_fkey
    foreign key (company_id, envelope_id, review_revision_id, review_revision_number)
    references opencharter_private.signing_envelope_reviews (company_id, envelope_id, id, revision_number),
  constraint signing_review_terms_reviewer_fkey
    foreign key (company_id, reviewer_membership_id)
    references opencharter_private.used_membership_ids (company_id, id),
  constraint signing_review_terms_assembler_fkey
    foreign key (company_id, assembler_membership_id)
    references opencharter_private.used_membership_ids (company_id, id),
  constraint signing_review_terms_disclosure_fkey
    foreign key (company_id, purpose, mode, disclosure_kind, disclosure_version)
    references opencharter_private.signing_review_policy_versions (company_id, purpose, mode, kind, version),
  constraint signing_review_terms_access_logging_fkey
    foreign key (company_id, purpose, mode, access_logging_kind, access_logging_version)
    references opencharter_private.signing_review_policy_versions (company_id, purpose, mode, kind, version),
  constraint signing_review_terms_electronic_consent_fkey
    foreign key (company_id, purpose, mode, electronic_consent_kind, electronic_consent_version)
    references opencharter_private.signing_review_policy_versions (company_id, purpose, mode, kind, version),
  constraint signing_review_terms_private_retention_fkey
    foreign key (company_id, purpose, mode, private_evidence_retention_kind, private_evidence_retention_version)
    references opencharter_private.signing_review_policy_versions (company_id, purpose, mode, kind, version),
  constraint signing_review_terms_consent_link_fkey
    foreign key (company_id, envelope_id, review_revision_id, consent_approval_revision_id)
    references opencharter_private.governance_consent_review_links
      (company_id, envelope_id, review_revision_id, approval_revision_id),
  constraint signing_review_terms_purpose check (
    (purpose = 'signing' and electronic_consent_version is not null and private_evidence_retention_version is not null)
    or (purpose = 'secure-send' and mode = 'standard' and electronic_consent_version is null
      and private_evidence_retention_version is null and consent_approval_revision_id is null)
  ),
  constraint signing_review_terms_assembler check (
    (mode = 'sealed' and assembler_id is not null and assembler_membership_id is not null
      and assembler_membership_updated_at is not null and isfinite(assembler_membership_updated_at))
    or (mode = 'standard' and assembler_id is null and assembler_membership_id is null
      and assembler_membership_updated_at is null)
  )
);

alter table opencharter_private.signing_review_policy_versions enable row level security;
alter table opencharter_private.signing_review_terms enable row level security;

revoke all on opencharter_private.signing_review_policy_versions, opencharter_private.signing_review_terms
  from public, anon, authenticated, service_role, authenticator;

create policy signing_review_policy_versions_read on opencharter_private.signing_review_policy_versions
  for select using (false);
create policy signing_review_policy_versions_create on opencharter_private.signing_review_policy_versions
  for insert with check (false);
create policy signing_review_policy_versions_change on opencharter_private.signing_review_policy_versions
  for update using (false) with check (false);
create policy signing_review_policy_versions_remove on opencharter_private.signing_review_policy_versions
  for delete using (false);

create policy signing_review_terms_read on opencharter_private.signing_review_terms
  for select using (false);
create policy signing_review_terms_create on opencharter_private.signing_review_terms
  for insert with check (false);
create policy signing_review_terms_change on opencharter_private.signing_review_terms
  for update using (false) with check (false);
create policy signing_review_terms_remove on opencharter_private.signing_review_terms
  for delete using (false);

create trigger signing_review_policy_versions_keep_history
  before update or delete on opencharter_private.signing_review_policy_versions
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_review_policy_versions_keep_history_on_truncate
  before truncate on opencharter_private.signing_review_policy_versions
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_review_policy_versions
  enable always trigger signing_review_policy_versions_keep_history;
alter table opencharter_private.signing_review_policy_versions
  enable always trigger signing_review_policy_versions_keep_history_on_truncate;

create trigger signing_review_terms_keep_history
  before update or delete on opencharter_private.signing_review_terms
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_review_terms_keep_history_on_truncate
  before truncate on opencharter_private.signing_review_terms
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_review_terms
  enable always trigger signing_review_terms_keep_history;
alter table opencharter_private.signing_review_terms
  enable always trigger signing_review_terms_keep_history_on_truncate;

-- This projection is an input to private review and authorization workflows.
-- Callers prelock the union of their applicable grants and hold them to commit.
create function opencharter_private.current_signing_review_terms(
  p_company_id uuid, p_envelope_id uuid, p_review_revision_id uuid,
  p_review_revision_number integer, p_operation_at timestamptz
)
returns setof opencharter_private.signing_review_terms
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  terms opencharter_private.signing_review_terms;
  consent_link opencharter_private.governance_consent_review_links;
  consent_author opencharter_private.governance_consent_approval_revisions;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Signing review terms require Read Committed' using errcode = '25000';
  end if;
  if p_operation_at is null or not isfinite(p_operation_at) then
    return;
  end if;

  -- An insert trigger can already hold FK locks. Fail fast on contention.
  perform 1 from public.companies as c where c.id = p_company_id for update of c nowait;
  if not found then
    return;
  end if;

  select t.* into terms
  from opencharter_private.signing_review_terms as t
  where (t.company_id, t.envelope_id, t.review_revision_id, t.review_revision_number) =
    (p_company_id, p_envelope_id, p_review_revision_id, p_review_revision_number);
  if not found then
    return;
  end if;

  -- Resolve the stored T56 identities before locking the union of grants.
  select l.* into consent_link
  from opencharter_private.governance_consent_review_links as l
  where (l.company_id, l.envelope_id, l.review_revision_id) =
    (p_company_id, p_envelope_id, p_review_revision_id);
  if consent_link.approval_revision_id is distinct from terms.consent_approval_revision_id then
    return;
  end if;

  if terms.consent_approval_revision_id is not null then
    select a.* into consent_author
    from opencharter_private.governance_consent_approval_revisions as a
    where (a.company_id, a.approval_id, a.subject_id, a.id, a.revision_number) =
      (p_company_id, consent_link.approval_id, consent_link.subject_id,
        consent_link.approval_revision_id, consent_link.approval_revision_number);
    if not found then
      return;
    end if;
  end if;

  perform m.id from public.memberships as m
  where m.company_id = p_company_id and m.id in (
    terms.reviewer_membership_id, terms.assembler_membership_id,
    consent_link.reviewer_membership_id, consent_author.actor_membership_id
  )
  order by m.id for share of m;

  -- Read live values in a separate statement after acquiring all locks.
  -- Even an update preserving role and scopes advances the grant version.
  if exists (
    select 1 from (values
      (terms.reviewer_membership_id, terms.reviewer_id, terms.reviewer_membership_updated_at),
      (terms.assembler_membership_id, terms.assembler_id, terms.assembler_membership_updated_at),
      (consent_link.reviewer_membership_id, consent_link.reviewer_id, consent_link.reviewer_membership_updated_at),
      (consent_author.actor_membership_id, consent_author.actor_id, consent_author.actor_membership_updated_at)
    ) as expected(id, user_id, updated_at)
    where expected.id is not null and not exists (
      select 1 from public.memberships as m
      where (m.company_id, m.id, m.user_id, m.updated_at) =
        (p_company_id, expected.id, expected.user_id, expected.updated_at)
        and m.role = 'admin'
    )
  ) then
    return;
  end if;

  if terms.consent_approval_revision_id is not null and not exists (
    select 1 from opencharter_private.current_governance_consent_review_link(
      p_company_id, consent_link.approval_id, consent_link.subject_id, consent_link.approval_revision_id,
      p_envelope_id, p_review_revision_id
    )
  ) then
    return;
  end if;

  -- T56 tracks every selection on the envelope, including unlinked reviews.
  -- Completed reviews may support closure or a scoped release under the
  -- service's own stage rules. Leaving completed retires that selection.
  perform 1 from opencharter_private.signing_envelopes as e
  join opencharter_private.signing_envelope_reviews as r
    on (r.company_id, r.envelope_id, r.id, r.revision_number) =
      (e.company_id, e.id, e.current_review_revision_id, e.current_review_revision_number)
  where (e.company_id, e.id, r.id, r.revision_number, e.purpose, e.mode) =
    (p_company_id, p_envelope_id, p_review_revision_id, p_review_revision_number, terms.purpose, terms.mode)
    and r.revision_number > e.retired_consent_review_revision_number
    and e.state in ('reviewed', 'sent', 'completed')
  for share of e for update of r nowait;
  if not found then
    return;
  end if;

  -- The review lock fences FK-backed links. Check absence after the lock for
  -- reviews that declared no consent link. FKs keep all policy versions pinned.
  if terms.consent_approval_revision_id is null and exists (
    select 1 from opencharter_private.governance_consent_review_links as l
    where (l.company_id, l.envelope_id, l.review_revision_id) =
      (p_company_id, p_envelope_id, p_review_revision_id)
  ) then
    return;
  end if;

  -- Use wall time at the checked boundary too, so lock waits cannot carry an
  -- earlier trusted operation time past expiry.
  if greatest(p_operation_at, clock_timestamp()) < terms.expires_at then
    return next terms;
  end if;
end;
$$;

create function opencharter_private.check_signing_review_terms_insert()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if not exists (
    select 1 from opencharter_private.current_signing_review_terms(
      new.company_id, new.envelope_id, new.review_revision_id, new.review_revision_number, clock_timestamp()
    )
  ) or not exists (
    select 1 from opencharter_private.signing_envelopes as e
    where (e.company_id, e.id) = (new.company_id, new.envelope_id) and e.state = 'reviewed'
  ) then
    raise exception 'Exact current signing review terms unavailable'
      using errcode = '23514', constraint = 'signing_review_terms_current';
  end if;
  return null;
end;
$$;

revoke all on function
  opencharter_private.current_signing_review_terms(uuid, uuid, uuid, integer, timestamptz),
  opencharter_private.check_signing_review_terms_insert()
from public, anon, authenticated, service_role, authenticator;

create trigger signing_review_terms_check
  after insert on opencharter_private.signing_review_terms
  for each row execute function opencharter_private.check_signing_review_terms_insert();
alter table opencharter_private.signing_review_terms enable always trigger signing_review_terms_check;
