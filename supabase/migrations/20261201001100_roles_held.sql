create table public.roles_held (
  id uuid not null default gen_random_uuid(),
  company_id uuid not null references public.companies (id),
  person_id uuid not null,
  kind text collate "C" not null check (kind in ('director', 'officer')),
  title text collate "C" not null check (title = opencharter_private.directory_name(title)),
  starts_on date not null check (starts_on between date '0001-01-01' and date '9999-12-31'),
  ends_on date check (ends_on between starts_on and date '9999-12-31'),
  created_at timestamptz not null,
  updated_at timestamptz not null check (updated_at >= created_at),
  created_by uuid not null,
  primary key (company_id, id),
  foreign key (company_id, person_id) references public.people (company_id, id)
);

create index roles_held_company_person_start_idx on public.roles_held (company_id, person_id, starts_on, id);

alter table public.roles_held enable row level security;
revoke all on public.roles_held from public, anon, authenticated, service_role;
grant select on public.roles_held to authenticated;

create policy roles_held_read on public.roles_held for select to authenticated
  using (opencharter_private.has_scope(company_id, 'record'));
create policy roles_held_create on public.roles_held for insert to authenticated with check (false);
create policy roles_held_change on public.roles_held for update to authenticated using (false) with check (false);
create policy roles_held_remove on public.roles_held for delete to authenticated using (false);

create function opencharter_private.role_held_state(p_role public.roles_held)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'person_id', (p_role).person_id, 'kind', (p_role).kind, 'title', (p_role).title,
    'starts_on', (p_role).starts_on, 'ends_on', (p_role).ends_on
  );
$$;

create function public.save_role_held(
  p_company_id uuid, p_person_id uuid, p_kind text, p_title text, p_starts_on date,
  p_ends_on date default null, p_id uuid default null, p_expected_updated_at timestamptz default null,
  p_source_document_version_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  actor uuid := opencharter_private.lock_directory_actor(p_company_id);
  canonical_title text := opencharter_private.directory_name(p_title);
  entry public.roles_held;
  previous_state jsonb;
  source_document uuid;
  source_reference jsonb;
  edited_at timestamptz;
begin
  if p_id is null then
    if p_expected_updated_at is not null then
      raise exception 'Creation does not take a version' using errcode = '22023';
    end if;
  else
    select * into entry from public.roles_held where company_id = p_company_id and id = p_id for update;
    if not found or entry.updated_at is distinct from p_expected_updated_at then
      raise exception 'Role appointment unavailable or changed' using errcode = 'P0002';
    end if;
    previous_state := opencharter_private.role_held_state(entry);
  end if;

  source_document := opencharter_private.require_record_document_version(p_company_id, p_source_document_version_id);
  if source_document is not null then
    source_reference := jsonb_build_object('document_id', source_document, 'document_version_id', p_source_document_version_id);
  end if;

  if p_id is null then
    edited_at := clock_timestamp();
    insert into public.roles_held (company_id, person_id, kind, title, starts_on, ends_on, created_at, updated_at, created_by)
    values (p_company_id, p_person_id, p_kind, canonical_title, p_starts_on, p_ends_on, edited_at, edited_at, actor)
    returning * into strict entry;
  elsif source_document is not null
    or (entry.person_id, entry.kind collate "C", entry.title collate "C", entry.starts_on, entry.ends_on)
      is distinct from (p_person_id, p_kind, canonical_title, p_starts_on, p_ends_on) then
    edited_at := greatest(clock_timestamp(), entry.updated_at + interval '1 microsecond');
    update public.roles_held set person_id = p_person_id, kind = p_kind, title = canonical_title,
      starts_on = p_starts_on, ends_on = p_ends_on, updated_at = edited_at
    where company_id = p_company_id and id = p_id returning * into strict entry;
  end if;

  if edited_at is not null then
    insert into public.events (company_id, kind, workspace_scope, privileged, payload, created_at, updated_at, created_by)
    values (p_company_id, case when p_id is null then 'record.role_held.created' else 'record.role_held.updated' end,
      'record', false, jsonb_build_object('record_type', 'role_held', 'record_id', entry.id,
        'source', source_reference, 'before', previous_state, 'after', opencharter_private.role_held_state(entry)),
      edited_at, edited_at, actor);
    if not found then raise exception 'Role appointment history unavailable'; end if;
  end if;

  return opencharter_private.role_held_state(entry) || jsonb_build_object('id', entry.id,
    'company_id', entry.company_id, 'created_at', entry.created_at, 'updated_at', entry.updated_at, 'created_by', entry.created_by);
end;
$$;

revoke all on function opencharter_private.role_held_state(public.roles_held),
  public.save_role_held(uuid, uuid, text, text, date, date, uuid, timestamptz, uuid)
from public, anon, authenticated, service_role;
grant execute on function public.save_role_held(uuid, uuid, text, text, date, date, uuid, timestamptz, uuid)
to authenticated;
