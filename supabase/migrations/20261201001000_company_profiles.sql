create table public.company_profiles (
  company_id uuid primary key references public.companies (id),
  jurisdiction text collate "C" not null check (jurisdiction ~ '^[A-Z]{2}(-[A-Z0-9]{1,3})?$'),
  formation_date date not null check (formation_date between date '0001-01-01' and date '9999-12-31'),
  registered_agent jsonb check (registered_agent is null or (
    jsonb_typeof(registered_agent) = 'object' and registered_agent ?& array['kind', 'id']
    and registered_agent - array['kind', 'id'] = '{}'::jsonb
    and registered_agent ->> 'kind' in ('person', 'organization')
    and jsonb_typeof(registered_agent -> 'id') = 'string'
  ) is true),
  charter_document_version_id uuid,
  bylaws_document_version_id uuid,
  created_at timestamptz not null,
  updated_at timestamptz not null check (updated_at >= created_at),
  created_by uuid not null,
  registered_person_id uuid generated always as (
    case when registered_agent ->> 'kind' = 'person' then (registered_agent ->> 'id')::uuid end
  ) stored,
  registered_organization_id uuid generated always as (
    case when registered_agent ->> 'kind' = 'organization' then (registered_agent ->> 'id')::uuid end
  ) stored,
  foreign key (company_id, registered_person_id) references public.people (company_id, id),
  foreign key (company_id, registered_organization_id) references public.organizations (company_id, id),
  foreign key (company_id, charter_document_version_id) references public.document_versions (company_id, id),
  foreign key (company_id, bylaws_document_version_id) references public.document_versions (company_id, id)
);

alter table public.company_profiles enable row level security;
revoke all on public.company_profiles from public, anon, authenticated, service_role;
grant select (company_id, jurisdiction, formation_date, registered_agent, charter_document_version_id,
  bylaws_document_version_id, created_at, updated_at, created_by) on public.company_profiles to authenticated;

create policy company_profiles_read on public.company_profiles for select to authenticated
  using (opencharter_private.has_scope(company_id, 'record'));
create policy company_profiles_create on public.company_profiles for insert to authenticated with check (false);
create policy company_profiles_change on public.company_profiles for update to authenticated using (false) with check (false);
create policy company_profiles_remove on public.company_profiles for delete to authenticated using (false);

create function opencharter_private.require_record_document_version(p_company_id uuid, p_version_id uuid)
returns uuid
language plpgsql
stable
strict
set search_path = ''
as $$
declare
  source_document uuid;
begin
  -- Both the version and its document's company, scope and privilege are immutable.
  select v.document_id into source_document from public.document_versions as v
  join public.documents as d on d.company_id = v.company_id and d.id = v.document_id
  where v.company_id = p_company_id and v.id = p_version_id and d.workspace_scope = 'record' and not d.privileged;
  if not found then
    raise exception 'Record document version unavailable' using errcode = 'P0002';
  end if;
  return source_document;
end;
$$;

create function opencharter_private.check_company_profile_versions()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform opencharter_private.require_record_document_version(new.company_id, new.charter_document_version_id);
  perform opencharter_private.require_record_document_version(new.company_id, new.bylaws_document_version_id);
  return new;
end;
$$;

create trigger company_profiles_check_versions before insert or update on public.company_profiles
  for each row execute function opencharter_private.check_company_profile_versions();

create function opencharter_private.company_profile_state(p_profile public.company_profiles)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'jurisdiction', (p_profile).jurisdiction, 'formation_date', (p_profile).formation_date,
    'registered_agent', (p_profile).registered_agent,
    'charter_document_version_id', (p_profile).charter_document_version_id,
    'bylaws_document_version_id', (p_profile).bylaws_document_version_id
  );
$$;

create function public.save_company_profile(
  p_company_id uuid, p_jurisdiction text, p_formation_date date,
  p_registered_agent_kind text default null, p_registered_agent_id uuid default null,
  p_charter_document_version_id uuid default null, p_bylaws_document_version_id uuid default null,
  p_expected_updated_at timestamptz default null, p_source_document_version_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  actor uuid := opencharter_private.lock_directory_actor(p_company_id);
  agent jsonb;
  source_document uuid;
  source_reference jsonb;
  entry public.company_profiles;
  previous_state jsonb;
  edited_at timestamptz;
begin
  if (p_registered_agent_kind is null) <> (p_registered_agent_id is null)
    or p_registered_agent_kind not in ('person', 'organization') then
    raise exception 'Invalid registered agent reference' using errcode = '22023';
  end if;
  if p_registered_agent_id is not null then
    agent := jsonb_build_object('kind', p_registered_agent_kind, 'id', p_registered_agent_id);
  end if;

  if p_expected_updated_at is not null then
    select * into entry from public.company_profiles where company_id = p_company_id for update;
    if not found or entry.updated_at <> p_expected_updated_at then
      raise exception 'Company profile unavailable or changed' using errcode = 'P0002';
    end if;
    previous_state := opencharter_private.company_profile_state(entry);
  end if;

  source_document := opencharter_private.require_record_document_version(p_company_id, p_source_document_version_id);
  if source_document is not null then
    source_reference := jsonb_build_object('document_id', source_document, 'document_version_id', p_source_document_version_id);
  end if;

  if p_expected_updated_at is null then
    edited_at := clock_timestamp();
    insert into public.company_profiles (company_id, jurisdiction, formation_date, registered_agent,
      charter_document_version_id, bylaws_document_version_id, created_at, updated_at, created_by)
    values (p_company_id, p_jurisdiction, p_formation_date, agent, p_charter_document_version_id,
      p_bylaws_document_version_id, edited_at, edited_at, actor)
    on conflict (company_id) do nothing returning * into entry;
    if not found then
      raise exception 'Company profile unavailable or changed' using errcode = 'P0002';
    end if;
  elsif (entry.jurisdiction collate "C", entry.formation_date, entry.registered_agent,
    entry.charter_document_version_id, entry.bylaws_document_version_id) is distinct from
    (p_jurisdiction, p_formation_date, agent, p_charter_document_version_id, p_bylaws_document_version_id) then
    edited_at := greatest(clock_timestamp(), entry.updated_at + interval '1 microsecond');
    update public.company_profiles set jurisdiction = p_jurisdiction, formation_date = p_formation_date,
      registered_agent = agent, charter_document_version_id = p_charter_document_version_id,
      bylaws_document_version_id = p_bylaws_document_version_id, updated_at = edited_at
    where company_id = p_company_id returning * into entry;
  end if;

  if edited_at is not null then
    insert into public.events (company_id, kind, workspace_scope, privileged, payload, created_at, updated_at, created_by)
    values (p_company_id, case when previous_state is null then 'record.company_profile.created' else 'record.company_profile.updated' end,
      'record', false, jsonb_build_object('record_type', 'company_profile', 'record_id', p_company_id,
        'source', source_reference, 'before', previous_state, 'after', opencharter_private.company_profile_state(entry)),
      edited_at, edited_at, actor);
    if not found then raise exception 'Company profile history unavailable'; end if;
  end if;

  return opencharter_private.company_profile_state(entry) || jsonb_build_object(
    'company_id', entry.company_id, 'created_at', entry.created_at, 'updated_at', entry.updated_at, 'created_by', entry.created_by
  );
end;
$$;

revoke all on function
  opencharter_private.require_record_document_version(uuid, uuid), opencharter_private.check_company_profile_versions(),
  opencharter_private.company_profile_state(public.company_profiles),
  public.save_company_profile(uuid, text, date, text, uuid, uuid, uuid, timestamptz, uuid)
from public, anon, authenticated, service_role;
grant execute on function public.save_company_profile(uuid, text, date, text, uuid, uuid, uuid, timestamptz, uuid)
to authenticated;
