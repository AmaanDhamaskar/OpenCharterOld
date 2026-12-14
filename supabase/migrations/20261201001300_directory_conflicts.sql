-- Keep native name-key violations inside the RPC. The unique indexes still
-- arbitrate writes when directory entries are created or renamed concurrently.


create or replace function public.save_person(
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
  failure_schema text;
  failure_table text;
  failure_constraint text;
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
exception when unique_violation then
  get stacked diagnostics failure_schema = schema_name, failure_table = table_name,
    failure_constraint = constraint_name;
  if (failure_schema, failure_table, failure_constraint) = ('public', 'people', 'people_company_id_name_key') then
    raise exception 'Directory name already exists' using errcode = '23505';
  end if;
  raise;
end;
$$;

create or replace function public.save_organization(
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
  failure_schema text;
  failure_table text;
  failure_constraint text;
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
exception when unique_violation then
  get stacked diagnostics failure_schema = schema_name, failure_table = table_name,
    failure_constraint = constraint_name;
  if (failure_schema, failure_table, failure_constraint) = ('public', 'organizations', 'organizations_company_id_name_key') then
    raise exception 'Directory name already exists' using errcode = '23505';
  end if;
  raise;
end;
$$;
