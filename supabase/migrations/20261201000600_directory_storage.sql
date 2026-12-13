create function opencharter_private.directory_name(p_name text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  canonical text;
begin
  -- Match the T03 input limit in UTF-16 code units and its ECMAScript whitespace set.
  if p_name is null or char_length(p_name) > 1024 then
    raise exception 'Invalid directory name' using errcode = '22023';
  end if;
  if char_length(p_name) + char_length(regexp_replace(p_name collate "C", U&'[^\+010000-\+10FFFF]', '', 'g')) > 1024 then
    raise exception 'Invalid directory name' using errcode = '22023';
  end if;
  -- NFC is stable for code points assigned in PostgreSQL 17's Unicode 15.1 data.
  if not pg_catalog.unicode_assigned(p_name) then
    raise exception 'Directory name contains unsupported Unicode characters' using errcode = '22023';
  end if;
  canonical := btrim(regexp_replace(normalize(p_name, NFC) collate "C",
    U&'[\0009-\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+', ' ', 'g'));
  -- UTF-8 text already excludes NUL and surrogate code points.
  if char_length(canonical) not between 1 and 200 or canonical collate "C" ~ U&'[\0001-\001F\007F-\009F]' then
    raise exception 'Invalid directory name' using errcode = '22023';
  end if;
  return canonical;
end;
$$;

create table public.people (
  id uuid not null default gen_random_uuid(),
  company_id uuid not null references public.companies (id),
  name text collate "C" not null check (name = opencharter_private.directory_name(name)),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  created_by uuid not null,
  primary key (company_id, id),
  unique (company_id, name),
  check (updated_at >= created_at)
);

create table public.organizations (
  id uuid not null default gen_random_uuid(),
  company_id uuid not null references public.companies (id),
  name text collate "C" not null check (name = opencharter_private.directory_name(name)),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  created_by uuid not null,
  primary key (company_id, id),
  unique (company_id, name),
  check (updated_at >= created_at)
);

alter table public.people enable row level security;
alter table public.organizations enable row level security;

revoke all on public.people, public.organizations from public, anon, authenticated, service_role;
grant select on public.people, public.organizations to authenticated;

-- The service role bypasses RLS, so directory history must use scoped reads and audited writes.
revoke select, insert on public.events from service_role;

create policy people_read on public.people for select to authenticated
  using (opencharter_private.has_scope(company_id, 'record'));
create policy people_create on public.people for insert to authenticated with check (false);
create policy people_change on public.people for update to authenticated using (false) with check (false);
create policy people_remove on public.people for delete to authenticated using (false);

create policy organizations_read on public.organizations for select to authenticated
  using (opencharter_private.has_scope(company_id, 'record'));
create policy organizations_create on public.organizations for insert to authenticated with check (false);
create policy organizations_change on public.organizations for update to authenticated using (false) with check (false);
create policy organizations_remove on public.organizations for delete to authenticated using (false);

create function opencharter_private.lock_directory_actor(p_company_id uuid)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null or not opencharter_private.has_scope(p_company_id, 'record') then
    raise exception 'Record workspace access required' using errcode = '42501';
  end if;

  -- M0 access mutations take FOR UPDATE on the company first. Hold a conflicting lock
  -- until commit, then lock the membership so a stale repeatable-read snapshot cannot
  -- authorize against a membership that changed while waiting.
  perform 1 from public.companies where company_id = p_company_id for key share;
  perform 1 from public.memberships where company_id = p_company_id and user_id = actor for share;
  if not found or not opencharter_private.has_scope(p_company_id, 'record') then
    raise exception 'Record workspace access required' using errcode = '42501';
  end if;
  return actor;
end;
$$;

create function opencharter_private.append_directory_event()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  insert into public.events (company_id, kind, workspace_scope, privileged, payload, created_at, updated_at, created_by)
  values (new.company_id, 'record.' || tg_argv[0] || case tg_op when 'INSERT' then '.created' else '.updated' end,
    'record', false, jsonb_build_object(
      'record_type', tg_argv[0], 'record_id', new.id, 'source', null,
      'before', case tg_op when 'INSERT' then null else jsonb_build_object('name', old.name) end,
      'after', jsonb_build_object('name', new.name)
    ), new.updated_at, new.updated_at, auth.uid());
  return null;
end;
$$;

create trigger people_append_event after insert or update on public.people
  for each row execute function opencharter_private.append_directory_event('person');
create trigger organizations_append_event after insert or update on public.organizations
  for each row execute function opencharter_private.append_directory_event('organization');

create function public.save_person(
  p_company_id uuid, p_name text, p_id uuid default null, p_expected_updated_at timestamptz default null
)
returns public.people
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := opencharter_private.lock_directory_actor(p_company_id);
  next_name text := opencharter_private.directory_name(p_name);
  entry public.people;
  edited_at timestamptz;
begin
  if p_id is null then
    if p_expected_updated_at is not null then
      raise exception 'Creation does not take a version' using errcode = '22023';
    end if;
    edited_at := clock_timestamp();
    insert into public.people (company_id, name, created_at, updated_at, created_by)
      values (p_company_id, next_name, edited_at, edited_at, actor) returning * into entry;
  else
    select * into entry from public.people where company_id = p_company_id and id = p_id for update;
    if not found or entry.updated_at is distinct from p_expected_updated_at then
      raise exception 'Directory entry unavailable or changed' using errcode = 'P0002';
    end if;
    if entry.name collate "C" <> next_name then
      update public.people set name = next_name,
        updated_at = greatest(clock_timestamp(), entry.updated_at + interval '1 microsecond')
        where company_id = p_company_id and id = p_id returning * into entry;
    end if;
  end if;
  return entry;
end;
$$;

create function public.save_organization(
  p_company_id uuid, p_name text, p_id uuid default null, p_expected_updated_at timestamptz default null
)
returns public.organizations
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := opencharter_private.lock_directory_actor(p_company_id);
  next_name text := opencharter_private.directory_name(p_name);
  entry public.organizations;
  edited_at timestamptz;
begin
  if p_id is null then
    if p_expected_updated_at is not null then
      raise exception 'Creation does not take a version' using errcode = '22023';
    end if;
    edited_at := clock_timestamp();
    insert into public.organizations (company_id, name, created_at, updated_at, created_by)
      values (p_company_id, next_name, edited_at, edited_at, actor) returning * into entry;
  else
    select * into entry from public.organizations where company_id = p_company_id and id = p_id for update;
    if not found or entry.updated_at is distinct from p_expected_updated_at then
      raise exception 'Directory entry unavailable or changed' using errcode = 'P0002';
    end if;
    if entry.name collate "C" <> next_name then
      update public.organizations set name = next_name,
        updated_at = greatest(clock_timestamp(), entry.updated_at + interval '1 microsecond')
        where company_id = p_company_id and id = p_id returning * into entry;
    end if;
  end if;
  return entry;
end;
$$;

revoke all on function
  opencharter_private.directory_name(text), opencharter_private.lock_directory_actor(uuid),
  opencharter_private.append_directory_event(),
  public.save_person(uuid, text, uuid, timestamptz), public.save_organization(uuid, text, uuid, timestamptz)
from public, anon, authenticated, service_role;
grant execute on function
  public.save_person(uuid, text, uuid, timestamptz), public.save_organization(uuid, text, uuid, timestamptz)
to authenticated;
