-- A single immutable row makes the two director bindings atomic.
create table opencharter_private.governance_consent_requirements (
  company_id uuid not null references public.companies (id),
  approval_id uuid not null,
  subject_id uuid not null,
  revision_number integer not null,
  revision_id uuid not null,
  first_person_id uuid not null,
  first_appointment_id uuid not null,
  first_appointment_updated_at timestamptz not null,
  second_person_id uuid not null,
  second_appointment_id uuid not null,
  second_appointment_updated_at timestamptz not null,
  source_mode text collate "C" not null,
  source_count smallint not null,
  constraint governance_consent_requirements_pkey primary key (company_id, revision_id),
  constraint governance_consent_requirements_revision_fkey
    foreign key (company_id, approval_id, subject_id, revision_number, revision_id)
    references opencharter_private.governance_consent_approval_revisions
      (company_id, approval_id, subject_id, revision_number, id),
  constraint governance_consent_requirements_first_person_fkey
    foreign key (company_id, first_person_id) references public.people (company_id, id),
  constraint governance_consent_requirements_second_person_fkey
    foreign key (company_id, second_person_id) references public.people (company_id, id),
  constraint governance_consent_requirements_first_appointment_fkey
    foreign key (company_id, first_appointment_id) references public.roles_held (company_id, id),
  constraint governance_consent_requirements_second_appointment_fkey
    foreign key (company_id, second_appointment_id) references public.roles_held (company_id, id),
  constraint governance_consent_requirements_distinct check (
    first_person_id <> second_person_id and first_appointment_id <> second_appointment_id
  ),
  constraint governance_consent_requirements_finite_versions check (
    isfinite(first_appointment_updated_at) and isfinite(second_appointment_updated_at)
  ),
  constraint governance_consent_requirements_mode check (source_mode in ('standard', 'sealed')),
  constraint governance_consent_requirements_count check (source_count between 1 and 8)
);

alter table opencharter_private.governance_consent_requirements enable row level security;
revoke all on opencharter_private.governance_consent_requirements
  from public, anon, authenticated, service_role, authenticator;

create policy governance_consent_requirements_read on opencharter_private.governance_consent_requirements
  for select using (false);
create policy governance_consent_requirements_create on opencharter_private.governance_consent_requirements
  for insert with check (false);
create policy governance_consent_requirements_change on opencharter_private.governance_consent_requirements
  for update using (false) with check (false);
create policy governance_consent_requirements_remove on opencharter_private.governance_consent_requirements
  for delete using (false);

create function opencharter_private.check_governance_consent_requirements()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
declare
  head opencharter_private.governance_consent_approval_revisions;
  matched_appointments integer;
begin
  -- A waiting company lock does not refresh a Repeatable Read snapshot.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Consent requirements require Read Committed'
      using errcode = '25000';
  end if;

  -- The service locks the company before doing any protected reads. This
  -- backstop fails fast because a direct inserter may already hold FK locks.
  perform 1 from public.companies as c where c.id = new.company_id for update of c nowait;

  select r.* into head
  from opencharter_private.governance_consent_approval_revisions as r
  where (r.company_id, r.approval_id) = (new.company_id, new.approval_id)
  order by r.revision_number desc
  limit 1;
  if (head.subject_id, head.revision_number, head.id, head.state) is distinct from
     (new.subject_id, new.revision_number, new.revision_id, 'pending'::text) then
    raise exception 'Exact pending Governance consent revision unavailable'
      using errcode = '23514', constraint = 'governance_consent_requirements_pending';
  end if;

  -- This write depends on the single authoring grant from T52. Lock its
  -- exact live row after the company, including the recorded grant version.
  perform 1 from public.memberships as m
  where (m.company_id, m.user_id, m.id, m.updated_at) =
    (new.company_id, head.actor_id, head.actor_membership_id, head.actor_membership_updated_at)
    and m.role = 'admin'
  for share of m;
  if not found then
    raise exception 'Exact Governance consent administrator grant unavailable'
      using errcode = '23503', constraint = 'governance_consent_requirements_admin';
  end if;

  perform a.id from public.roles_held as a
  where a.company_id = new.company_id and a.kind = 'director'
    and (a.id, a.person_id, a.updated_at) in (
      (new.first_appointment_id, new.first_person_id, new.first_appointment_updated_at),
      (new.second_appointment_id, new.second_person_id, new.second_appointment_updated_at)
    )
  order by a.id
  for share of a;
  get diagnostics matched_appointments = row_count;
  if matched_appointments <> 2 then
    raise exception 'Exact Governance director appointments unavailable'
      using errcode = '23503', constraint = 'governance_consent_requirements_directors';
  end if;
  return null;
end;
$$;

-- Call in a separate statement after taking the company and required grant
-- locks. The declaration is an input to later source and commitment checks.
create function opencharter_private.current_governance_consent_declaration(
  p_company_id uuid, p_approval_id uuid, p_subject_id uuid, p_revision_number integer, p_revision_id uuid
)
returns setof opencharter_private.governance_consent_requirements
language sql
stable
security invoker
set search_path = pg_catalog, pg_temp
as $$
  with head as (
    select r.company_id, r.approval_id, r.subject_id, r.revision_number, r.id, r.state
    from opencharter_private.governance_consent_approval_revisions as r
    where (r.company_id, r.approval_id) = (p_company_id, p_approval_id)
    order by r.revision_number desc
    limit 1
  )
  select d.*
  from head as h
  join opencharter_private.governance_consent_requirements as d
    on (d.company_id, d.approval_id, d.subject_id, d.revision_number, d.revision_id) =
       (h.company_id, h.approval_id, h.subject_id, h.revision_number, h.id)
  join public.roles_held as a
    on (a.company_id, a.id, a.person_id, a.updated_at, a.kind) =
       (d.company_id, d.first_appointment_id, d.first_person_id, d.first_appointment_updated_at, 'director')
  join public.roles_held as b
    on (b.company_id, b.id, b.person_id, b.updated_at, b.kind) =
       (d.company_id, d.second_appointment_id, d.second_person_id, d.second_appointment_updated_at, 'director')
  where h.state = 'pending'
    and (h.subject_id, h.revision_number, h.id) = (p_subject_id, p_revision_number, p_revision_id);
$$;

revoke all on function
  opencharter_private.check_governance_consent_requirements(),
  opencharter_private.current_governance_consent_declaration(uuid, uuid, uuid, integer, uuid)
from public, anon, authenticated, service_role, authenticator;

create trigger governance_consent_requirements_check
  after insert on opencharter_private.governance_consent_requirements
  for each row execute function opencharter_private.check_governance_consent_requirements();
alter table opencharter_private.governance_consent_requirements
  enable always trigger governance_consent_requirements_check;

create trigger governance_consent_requirements_keep_history
  before update or delete on opencharter_private.governance_consent_requirements
  for each row execute function opencharter_private.reject_history_mutation();
create trigger governance_consent_requirements_keep_history_on_truncate
  before truncate on opencharter_private.governance_consent_requirements
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.governance_consent_requirements
  enable always trigger governance_consent_requirements_keep_history;
alter table opencharter_private.governance_consent_requirements
  enable always trigger governance_consent_requirements_keep_history_on_truncate;
