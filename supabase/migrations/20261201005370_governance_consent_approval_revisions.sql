-- The exact approval's highest revision is its current state, including withdrawal.
create table opencharter_private.governance_consent_approval_revisions (
  company_id uuid not null references public.companies (id),
  approval_id uuid not null,
  subject_id uuid not null,
  id uuid not null,
  revision_number integer not null,
  predecessor_id uuid,
  predecessor_number integer generated always as (
    case when revision_number > 1 then revision_number - 1 end
  ) stored,
  state text collate "C" not null,
  content_commitment bytea,
  actor_id uuid not null,
  actor_membership_id uuid not null,
  actor_membership_updated_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  constraint governance_consent_revision_pkey primary key (company_id, id),
  constraint governance_consent_revision_position_key unique (company_id, approval_id, revision_number),
  constraint governance_consent_revision_reference_key
    unique (company_id, approval_id, subject_id, revision_number, id),
  constraint governance_consent_revision_predecessor_fkey
    foreign key (company_id, approval_id, subject_id, predecessor_number, predecessor_id)
    references opencharter_private.governance_consent_approval_revisions
      (company_id, approval_id, subject_id, revision_number, id),
  -- The reservation keeps the exact authority link after membership revocation.
  constraint governance_consent_revision_membership_fkey
    foreign key (company_id, actor_membership_id)
    references opencharter_private.used_membership_ids (company_id, id),
  constraint governance_consent_revision_identity check (
    id <> approval_id and id <> subject_id and approval_id <> subject_id
  ),
  constraint governance_consent_revision_chain check (
    (revision_number = 1 and predecessor_id is null and state = 'pending')
    or (revision_number > 1 and predecessor_id is not null)
  ),
  constraint governance_consent_revision_commitment check (
    (state = 'pending' and content_commitment is not null and octet_length(content_commitment) = 32)
    or (state = 'withdrawn' and content_commitment is null)
  ),
  constraint governance_consent_revision_time check (
    isfinite(created_at) and isfinite(actor_membership_updated_at)
    and created_at >= actor_membership_updated_at
  )
);

-- A consent subject has one approval. The predecessor key carries the exact
-- subject and approval forward from that root.
create unique index governance_consent_subject_root_key
  on opencharter_private.governance_consent_approval_revisions (company_id, subject_id)
  where revision_number = 1;

alter table opencharter_private.governance_consent_approval_revisions enable row level security;
revoke all on opencharter_private.governance_consent_approval_revisions
  from public, anon, authenticated, service_role, authenticator;

create policy governance_consent_revision_read on opencharter_private.governance_consent_approval_revisions
  for select using (false);
create policy governance_consent_revision_create on opencharter_private.governance_consent_approval_revisions
  for insert with check (false);
create policy governance_consent_revision_change on opencharter_private.governance_consent_approval_revisions
  for update using (false) with check (false);
create policy governance_consent_revision_remove on opencharter_private.governance_consent_approval_revisions
  for delete using (false);

create function opencharter_private.check_governance_consent_revision()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  -- The service acquires this lock before reading state. This backstop fails
  -- fast on contention because a direct inserter may already hold FK locks.
  perform 1 from public.companies as c where c.id = new.company_id for update of c nowait;

  perform 1 from public.memberships as m
  where (m.company_id, m.user_id, m.id, m.updated_at) =
    (new.company_id, new.actor_id, new.actor_membership_id, new.actor_membership_updated_at)
    and m.role = 'admin'
  for share of m;
  if not found then
    raise exception 'Exact Governance consent administrator grant unavailable'
      using errcode = '23503', constraint = 'governance_consent_current_admin';
  end if;

  if exists (
    select 1 from opencharter_private.governance_consent_approval_revisions as prior
    where (prior.company_id, prior.approval_id, prior.subject_id, prior.revision_number, prior.id) =
      (new.company_id, new.approval_id, new.subject_id, new.predecessor_number, new.predecessor_id)
      and (prior.created_at > new.created_at or (new.state = 'withdrawn' and prior.state <> 'pending'))
  ) then
    raise exception 'Invalid Governance consent revision transition'
      using errcode = '23514', constraint = 'governance_consent_revision_transition';
  end if;

  return null;
end;
$$;

revoke all on function opencharter_private.check_governance_consent_revision()
  from public, anon, authenticated, service_role, authenticator;

-- Validate actual inserts only. The exact predecessor and position keys reject
-- substitutions and competing revisions independently of the actor check.
create trigger governance_consent_revision_check
  after insert on opencharter_private.governance_consent_approval_revisions
  for each row execute function opencharter_private.check_governance_consent_revision();
alter table opencharter_private.governance_consent_approval_revisions
  enable always trigger governance_consent_revision_check;

create trigger governance_consent_revision_keep_history
  before update or delete on opencharter_private.governance_consent_approval_revisions
  for each row execute function opencharter_private.reject_history_mutation();
create trigger governance_consent_revision_keep_history_on_truncate
  before truncate on opencharter_private.governance_consent_approval_revisions
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.governance_consent_approval_revisions
  enable always trigger governance_consent_revision_keep_history;
alter table opencharter_private.governance_consent_approval_revisions
  enable always trigger governance_consent_revision_keep_history_on_truncate;
