-- The last revision, including a withdrawal, is the only current state.
create table opencharter_private.signing_director_contact_revisions (
  company_id uuid not null references public.companies (id),
  person_id uuid not null,
  contact_record_id uuid not null,
  id uuid not null,
  revision_number integer not null,
  predecessor_id uuid,
  predecessor_number integer generated always as (
    case when revision_number > 1 then revision_number - 1 end
  ) stored,
  actor_id uuid not null,
  actor_membership_id uuid not null,
  actor_membership_updated_at timestamptz not null,
  recorded_at timestamptz not null,
  evidence_version_id uuid not null,
  state text collate "C" not null,
  key_version bigint,
  wrapped_mailbox jsonb,
  constraint director_contact_revision_pkey primary key (company_id, id),
  constraint director_contact_person_position_key unique (company_id, person_id, revision_number),
  constraint director_contact_predecessor_target_key
    unique (company_id, person_id, contact_record_id, revision_number, id),
  constraint director_contact_person_fkey foreign key (company_id, person_id)
    references public.people (company_id, id),
  -- The reservation persists after membership edits and revocation.
  constraint director_contact_membership_fkey foreign key (company_id, actor_membership_id)
    references opencharter_private.used_membership_ids (company_id, id),
  constraint director_contact_evidence_fkey foreign key (company_id, evidence_version_id)
    references public.document_versions (company_id, id),
  constraint director_contact_predecessor_fkey
    foreign key (company_id, person_id, contact_record_id, predecessor_number, predecessor_id)
    references opencharter_private.signing_director_contact_revisions
      (company_id, person_id, contact_record_id, revision_number, id),
  constraint director_contact_revision_identity check (id <> contact_record_id),
  constraint director_contact_revision_chain check (
    (revision_number = 1 and predecessor_id is null and state = 'active')
    or (revision_number > 1 and predecessor_id is not null)
  ),
  constraint director_contact_revision_time check (
    isfinite(actor_membership_updated_at) and isfinite(recorded_at)
    and recorded_at >= actor_membership_updated_at
  ),
  constraint director_contact_revision_payload check (
    case state
      when 'active' then key_version is not null
        and key_version between 1 and 9007199254740991
        and case when octet_length(wrapped_mailbox ->> 'ciphertext') between 2 and 339
          -- A 254-byte mailbox encodes to 339 unpadded Base64url characters.
          then opencharter_private.valid_agent_envelope(wrapped_mailbox)
          else false
        end
      when 'withdrawn' then key_version is null and wrapped_mailbox is null
      else false
    end
  )
);

-- Every chain has one root. A record ID cannot identify two people in one
-- company, and the predecessor FK carries the same record ID forward.
create unique index director_contact_record_root_key
  on opencharter_private.signing_director_contact_revisions (company_id, contact_record_id)
  where revision_number = 1;

alter table opencharter_private.signing_director_contact_revisions enable row level security;
revoke all on opencharter_private.signing_director_contact_revisions
  from public, anon, authenticated, service_role, authenticator;

create policy director_contact_revision_read on opencharter_private.signing_director_contact_revisions
  for select using (false);
create policy director_contact_revision_create on opencharter_private.signing_director_contact_revisions
  for insert with check (false);
create policy director_contact_revision_change on opencharter_private.signing_director_contact_revisions
  for update using (false) with check (false);
create policy director_contact_revision_remove on opencharter_private.signing_director_contact_revisions
  for delete using (false);

create function opencharter_private.check_director_contact_revision()
returns trigger
language plpgsql
volatile
security invoker
set search_path = pg_catalog, pg_temp
as $$
begin
  -- The future authorized transaction takes the company lock before reading
  -- state. This backstop also orders direct inserts with that transaction and
  -- company-record changes. Fail fast if the inserter already holds FK locks.
  perform 1 from public.companies as c where c.id = new.company_id for update of c nowait;

  perform 1 from public.memberships as m
  where (m.company_id, m.user_id, m.id, m.updated_at) =
    (new.company_id, new.actor_id, new.actor_membership_id, new.actor_membership_updated_at)
    and m.role = 'admin'
  for share of m;
  if not found then
    raise exception 'Exact director contact administrator grant unavailable'
      using errcode = '23503', constraint = 'director_contact_current_admin';
  end if;

  if exists (
    select 1 from opencharter_private.signing_director_contact_revisions as prior
    where (prior.company_id, prior.person_id, prior.contact_record_id, prior.revision_number, prior.id) =
      (new.company_id, new.person_id, new.contact_record_id, new.predecessor_number, new.predecessor_id)
      and (prior.recorded_at > new.recorded_at or (new.state = 'withdrawn' and prior.state <> 'active'))
  ) then
    raise exception 'Invalid director contact transition'
      using errcode = '23514', constraint = 'director_contact_revision_transition';
  end if;

  return null;
end;
$$;

revoke all on function opencharter_private.check_director_contact_revision()
  from public, anon, authenticated, service_role, authenticator;

-- Validate only actual inserts that passed RLS. The FK and unique keys still
-- arbitrate conflicting positions and reject substitutions independently.
create trigger director_contact_revision_check
  after insert on opencharter_private.signing_director_contact_revisions
  for each row execute function opencharter_private.check_director_contact_revision();
alter table opencharter_private.signing_director_contact_revisions
  enable always trigger director_contact_revision_check;

create trigger director_contact_revision_keep_history
  before update or delete on opencharter_private.signing_director_contact_revisions
  for each row execute function opencharter_private.reject_history_mutation();
create trigger director_contact_revision_keep_history_on_truncate
  before truncate on opencharter_private.signing_director_contact_revisions
  for each statement execute function opencharter_private.reject_history_mutation();
alter table opencharter_private.signing_director_contact_revisions
  enable always trigger director_contact_revision_keep_history;
alter table opencharter_private.signing_director_contact_revisions
  enable always trigger director_contact_revision_keep_history_on_truncate;
