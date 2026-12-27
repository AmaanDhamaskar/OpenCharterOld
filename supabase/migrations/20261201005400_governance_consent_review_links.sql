-- One row binds both required directors atomically. The declaration retains
-- the exact appointment identities and versions, independently of signing.
alter table opencharter_private.governance_consent_requirements
  add constraint consent_requirements_review_key
    unique (company_id, revision_id, first_person_id, second_person_id, source_mode);

alter table opencharter_private.signing_director_contact_revisions
  add constraint director_contact_review_key
    unique (company_id, person_id, contact_record_id, id, evidence_version_id, state);

alter table opencharter_private.signing_envelope_recipients
  add constraint signing_recipient_delivery_version_key
    unique (company_id, envelope_id, review_revision_id, assignment_id, contact_version_id);

create table opencharter_private.governance_consent_review_links (
  company_id uuid not null,
  approval_id uuid not null,
  subject_id uuid not null,
  approval_revision_number integer not null,
  approval_revision_id uuid not null,
  envelope_id uuid not null,
  review_revision_number integer not null,
  review_revision_id uuid not null,
  mode text collate "C" not null,
  purpose text collate "C" generated always as ('signing'::text) stored,
  contact_state text collate "C" generated always as ('active'::text) stored,
  reviewer_id uuid not null,
  reviewer_membership_id uuid not null,
  reviewer_membership_updated_at timestamptz not null check (isfinite(reviewer_membership_updated_at)),
  first_person_id uuid not null,
  first_contact_record_id uuid not null,
  first_contact_revision_id uuid not null,
  first_evidence_version_id uuid not null,
  first_assignment_id uuid not null,
  first_delivery_contact_version_id uuid not null,
  second_person_id uuid not null,
  second_contact_record_id uuid not null,
  second_contact_revision_id uuid not null,
  second_evidence_version_id uuid not null,
  second_assignment_id uuid not null,
  second_delivery_contact_version_id uuid not null,
  constraint consent_review_links_pkey primary key (company_id, envelope_id, review_revision_id),
  constraint consent_review_approval_fkey
    foreign key (company_id, approval_id, subject_id, approval_revision_number, approval_revision_id)
    references opencharter_private.governance_consent_approval_revisions
      (company_id, approval_id, subject_id, revision_number, id),
  constraint consent_review_declaration_fkey
    foreign key (company_id, approval_revision_id, first_person_id, second_person_id, mode)
    references opencharter_private.governance_consent_requirements
      (company_id, revision_id, first_person_id, second_person_id, source_mode),
  constraint consent_review_envelope_fkey
    foreign key (company_id, envelope_id, purpose, mode)
    references opencharter_private.signing_envelopes (company_id, id, purpose, mode),
  constraint consent_review_revision_fkey
    foreign key (company_id, envelope_id, review_revision_id, review_revision_number)
    references opencharter_private.signing_envelope_reviews (company_id, envelope_id, id, revision_number),
  constraint consent_review_reviewer_fkey
    foreign key (company_id, reviewer_membership_id)
    references opencharter_private.used_membership_ids (company_id, id),
  constraint consent_review_first_contact_fkey
    foreign key (company_id, first_person_id, first_contact_record_id, first_contact_revision_id,
      first_evidence_version_id, contact_state)
    references opencharter_private.signing_director_contact_revisions
      (company_id, person_id, contact_record_id, id, evidence_version_id, state),
  constraint consent_review_second_contact_fkey
    foreign key (company_id, second_person_id, second_contact_record_id, second_contact_revision_id,
      second_evidence_version_id, contact_state)
    references opencharter_private.signing_director_contact_revisions
      (company_id, person_id, contact_record_id, id, evidence_version_id, state),
  constraint consent_review_first_assignment_fkey
    foreign key (company_id, envelope_id, review_revision_id, first_assignment_id, first_delivery_contact_version_id)
    references opencharter_private.signing_envelope_recipients
      (company_id, envelope_id, review_revision_id, assignment_id, contact_version_id),
  constraint consent_review_second_assignment_fkey
    foreign key (company_id, envelope_id, review_revision_id, second_assignment_id, second_delivery_contact_version_id)
    references opencharter_private.signing_envelope_recipients
      (company_id, envelope_id, review_revision_id, assignment_id, contact_version_id),
  constraint consent_review_distinct_assignments check (first_assignment_id <> second_assignment_id),
  constraint consent_review_separate_contacts check (
    first_delivery_contact_version_id <> second_delivery_contact_version_id
    and first_delivery_contact_version_id not in (first_contact_record_id, first_contact_revision_id,
      second_contact_record_id, second_contact_revision_id)
    and second_delivery_contact_version_id not in (first_contact_record_id, first_contact_revision_id,
      second_contact_record_id, second_contact_revision_id)
  )
);

create index consent_review_links_approval_idx
  on opencharter_private.governance_consent_review_links (company_id, approval_revision_id);

alter table opencharter_private.governance_consent_review_links enable row level security;
revoke all on opencharter_private.governance_consent_review_links
  from public, anon, authenticated, service_role, authenticator;

create policy consent_review_links_read on opencharter_private.governance_consent_review_links
  for select using (false);
create policy consent_review_links_create on opencharter_private.governance_consent_review_links
  for insert with check (false);
create policy consent_review_links_change on opencharter_private.governance_consent_review_links
  for update using (false) with check (false);
create policy consent_review_links_remove on opencharter_private.governance_consent_review_links
  for delete using (false);

-- Track selections on the locked envelope row, including successors without
-- links yet. Draft resets can clear the pointer but cannot erase retirement.
alter table opencharter_private.signing_envelopes
  add column retired_consent_review_revision_number integer not null default 0;

create function opencharter_private.track_retired_consent_reviews()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.retired_consent_review_revision_number := 0;
  else
    new.retired_consent_review_revision_number := old.retired_consent_review_revision_number;
    if new.current_review_revision_number is distinct from old.current_review_revision_number
      or (old.state = 'completed' and new.state <> 'completed') then
      new.retired_consent_review_revision_number := greatest(
        new.retired_consent_review_revision_number, old.current_review_revision_number);
    end if;
  end if;

  if new.state in ('declined', 'revoked', 'expired') then
    new.retired_consent_review_revision_number := greatest(
      new.retired_consent_review_revision_number, new.current_review_revision_number);
  end if;
  return new;
end;
$$;

revoke all on function opencharter_private.track_retired_consent_reviews()
  from public, anon, authenticated, service_role, authenticator;

create trigger signing_envelopes_track_retired_consent_reviews
  before insert or update on opencharter_private.signing_envelopes
  for each row execute function opencharter_private.track_retired_consent_reviews();
alter table opencharter_private.signing_envelopes
  enable always trigger signing_envelopes_track_retired_consent_reviews;

-- The authorized service acquires the company lock and all applicable grant
-- locks before doing protected work. This lookup checks the two stored grants
-- and the structural projection, and keeps its locks through transaction end.
create function opencharter_private.current_governance_consent_review_link(
  p_company_id uuid, p_approval_id uuid, p_subject_id uuid, p_approval_revision_id uuid,
  p_envelope_id uuid, p_review_revision_id uuid
)
returns setof opencharter_private.governance_consent_review_links
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  binding opencharter_private.governance_consent_review_links;
  author opencharter_private.governance_consent_approval_revisions;
  declaration opencharter_private.governance_consent_requirements;
  routing_kind text;
  locked_appointments integer;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Consent review linkage requires Read Committed' using errcode = '25000';
  end if;

  -- Fail fast if an inserter reached the trigger holding FK locks before the
  -- company lock. The subsequent statements use fresh visibility.
  perform 1 from public.companies as c where c.id = p_company_id for update of c nowait;

  select l.* into binding
  from opencharter_private.governance_consent_review_links as l
  where (l.company_id, l.envelope_id, l.review_revision_id) =
    (p_company_id, p_envelope_id, p_review_revision_id)
    and (l.approval_id, l.subject_id, l.approval_revision_id) =
      (p_approval_id, p_subject_id, p_approval_revision_id);
  if not found then
    return;
  end if;

  select a.* into author
  from opencharter_private.governance_consent_approval_revisions as a
  where (a.company_id, a.approval_id) = (p_company_id, p_approval_id)
  order by a.revision_number desc
  limit 1;
  if (author.subject_id, author.id, author.state) is distinct from
    (p_subject_id, p_approval_revision_id, 'pending'::text) then
    return;
  end if;

  perform m.id from public.memberships as m
  where m.company_id = p_company_id
    and m.id in (author.actor_membership_id, binding.reviewer_membership_id)
  order by m.id for share of m;

  -- A same-role edit can advance the version while the lock is being taken.
  if exists (
    select 1
    from (values
      (author.actor_membership_id, author.actor_id, author.actor_membership_updated_at),
      (binding.reviewer_membership_id, binding.reviewer_id, binding.reviewer_membership_updated_at)
    ) as expected(id, user_id, updated_at)
    where not exists (
      select 1 from public.memberships as m
      where (m.company_id, m.id, m.user_id, m.updated_at) =
        (p_company_id, expected.id, expected.user_id, expected.updated_at)
        and m.role = 'admin'
    )
  ) then
    return;
  end if;

  select d.* into declaration
  from opencharter_private.current_governance_consent_declaration(
    p_company_id, p_approval_id, p_subject_id, binding.approval_revision_number, p_approval_revision_id
  ) as d;
  if not found then
    return;
  end if;

  perform a.id from public.roles_held as a
  where a.company_id = p_company_id and a.kind = 'director'
    and (a.id, a.person_id, a.updated_at) in (
      (declaration.first_appointment_id, declaration.first_person_id, declaration.first_appointment_updated_at),
      (declaration.second_appointment_id, declaration.second_person_id, declaration.second_appointment_updated_at)
    )
  order by a.id for share of a;
  get diagnostics locked_appointments = row_count;
  if locked_appointments <> 2 then
    return;
  end if;

  -- A lock on the review also fences inserts into its FK-backed resource
  -- tables while the exact recipient and document sets are checked.
  select r.recipient_routing into routing_kind
  from opencharter_private.signing_envelopes as e
  join opencharter_private.signing_envelope_reviews as r
    on (r.company_id, r.envelope_id, r.id, r.revision_number) =
      (e.company_id, e.id, e.current_review_revision_id, e.current_review_revision_number)
  where (e.company_id, e.id, r.id) = (p_company_id, p_envelope_id, p_review_revision_id)
    and r.revision_number > e.retired_consent_review_revision_number
    and e.state in ('reviewed', 'sent', 'completed')
  for share of e for update of r nowait;
  if routing_kind is null then
    return;
  end if;

  -- One envelope keeps one subject. Another envelope cannot carry an
  -- overlapping current link for this approval revision.
  if exists (
    select 1 from opencharter_private.governance_consent_review_links as prior
    where (prior.company_id, prior.envelope_id) = (p_company_id, p_envelope_id)
      and (prior.approval_id, prior.subject_id) <> (p_approval_id, p_subject_id)
  ) or exists (
    select 1 from opencharter_private.governance_consent_review_links as other
    join opencharter_private.signing_envelopes as e
      on (e.company_id, e.id, e.current_review_revision_id) =
        (other.company_id, other.envelope_id, other.review_revision_id)
    where (other.company_id, other.approval_revision_id) = (p_company_id, p_approval_revision_id)
      and other.envelope_id <> p_envelope_id
      and other.review_revision_number > e.retired_consent_review_revision_number
      and e.state in ('reviewed', 'sent', 'completed')
  ) then
    return;
  end if;

  if binding.first_contact_revision_id is distinct from (
    select c.id from opencharter_private.signing_director_contact_revisions as c
    where (c.company_id, c.person_id) = (p_company_id, binding.first_person_id)
    order by c.revision_number desc limit 1
  ) or binding.second_contact_revision_id is distinct from (
    select c.id from opencharter_private.signing_director_contact_revisions as c
    where (c.company_id, c.person_id) = (p_company_id, binding.second_person_id)
    order by c.revision_number desc limit 1
  ) then
    return;
  end if;

  -- Both referenced assignments exist. With two unique recipients, each
  -- serial slot must be 1 or 2, or both slots must be null for parallel.
  if not (
    select count(*) = 2 and bool_and(r.role = 'signer'
      and (routing_kind = 'parallel' or r.serial_slot between 1 and 2))
    from opencharter_private.signing_envelope_recipients as r
    where (r.company_id, r.envelope_id, r.review_revision_id) =
      (p_company_id, p_envelope_id, p_review_revision_id)
  ) then
    return;
  end if;

  if not (
    with sources as (
      select s.document_id, s.document_version_id
      from opencharter_private.current_governance_consent_sources(
        p_company_id, p_approval_id, p_subject_id, binding.approval_revision_number, p_approval_revision_id
      ) as s
    ), reviewed as (
      select d.document_id, d.document_version_id
      from opencharter_private.signing_envelope_documents as d
      where (d.company_id, d.envelope_id, d.review_revision_id) =
        (p_company_id, p_envelope_id, p_review_revision_id)
    )
    select (select count(*) from sources) = declaration.source_count
      and (select count(*) from reviewed) = declaration.source_count
      and not exists (select * from reviewed except select * from sources)
  ) then
    return;
  end if;

  return next binding;
end;
$$;

create function opencharter_private.check_governance_consent_review_link()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  if not exists (
    select 1 from opencharter_private.current_governance_consent_review_link(
      new.company_id, new.approval_id, new.subject_id, new.approval_revision_id,
      new.envelope_id, new.review_revision_id
    )
  ) or not exists (
    select 1 from opencharter_private.signing_envelopes as e
    where (e.company_id, e.id) = (new.company_id, new.envelope_id) and e.state = 'reviewed'
  ) then
    raise exception 'Exact current Governance consent review unavailable'
      using errcode = '23514', constraint = 'consent_review_current_binding';
  end if;
  return null;
end;
$$;

revoke all on function
  opencharter_private.current_governance_consent_review_link(uuid, uuid, uuid, uuid, uuid, uuid),
  opencharter_private.check_governance_consent_review_link()
from public, anon, authenticated, service_role, authenticator;

create trigger consent_review_links_check
  after insert on opencharter_private.governance_consent_review_links
  for each row execute function opencharter_private.check_governance_consent_review_link();
alter table opencharter_private.governance_consent_review_links
  enable always trigger consent_review_links_check;

create trigger consent_review_links_keep_history
  before update or delete on opencharter_private.governance_consent_review_links
  for each row execute function opencharter_private.reject_history_mutation();
create trigger consent_review_links_keep_history_on_truncate
  before truncate on opencharter_private.governance_consent_review_links
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.governance_consent_review_links
  enable always trigger consent_review_links_keep_history;
alter table opencharter_private.governance_consent_review_links
  enable always trigger consent_review_links_keep_history_on_truncate;
