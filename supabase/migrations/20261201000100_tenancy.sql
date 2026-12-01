-- This schema is outside the Data API's exposed schemas. Policies can call its helpers.
create schema opencharter_private;
revoke all on schema opencharter_private from public, anon, authenticated, service_role;
grant usage on schema opencharter_private to authenticated, service_role;

create function opencharter_private.allowed_workspace_scopes(p_role text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_role
    when 'admin' then array['record', 'equity', 'legal', 'compliance', 'governance', 'fundraising']
    when 'member' then array['record', 'equity', 'legal', 'compliance', 'governance', 'fundraising']
    when 'counsel' then array['legal', 'governance', 'equity', 'fundraising']
    when 'finance' then array['compliance', 'equity']
    when 'advisor' then array['fundraising']
    else array[]::text[]
  end;
$$;
revoke all on function opencharter_private.allowed_workspace_scopes(text)
  from public, anon, authenticated, service_role;
grant execute on function opencharter_private.allowed_workspace_scopes(text) to service_role;

create function opencharter_private.valid_workspace_scopes(p_role text, p_scopes text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_ndims(p_scopes), 1) = 1
    and p_scopes <@ opencharter_private.allowed_workspace_scopes(p_role)
    and cardinality(p_scopes) = (select count(distinct scope) from unnest(p_scopes) as scope);
$$;
revoke all on function opencharter_private.valid_workspace_scopes(text, text[])
  from public, anon, authenticated, service_role;
grant execute on function opencharter_private.valid_workspace_scopes(text, text[]) to service_role;

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  company_id uuid generated always as (id) stored not null unique,
  name text not null check (btrim(name) <> ''),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);

create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id),
  user_id uuid not null references auth.users (id),
  role text not null check (role in ('admin', 'member', 'counsel', 'finance', 'advisor')),
  workspace_scopes text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (company_id, user_id),
  check (opencharter_private.valid_workspace_scopes(role, workspace_scopes))
);
create index memberships_user_id_idx on public.memberships (user_id);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id),
  email text not null
    check (email = lower(btrim(email)) and email ~ '^[^[:space:]@]+@[^[:space:]@]+$'),
  role text not null check (role in ('admin', 'member', 'counsel', 'finance', 'advisor', 'guest')),
  workspace_scopes text[] not null default '{}',
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null default (now() + interval '7 days'),
  revoked_at timestamptz,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (opencharter_private.valid_workspace_scopes(role, workspace_scopes)),
  check (expires_at > created_at),
  check (revoked_at is null or revoked_at >= created_at),
  check (accepted_at is null or (accepted_at >= created_at and accepted_at < expires_at)),
  check (revoked_at is null or accepted_at is null)
);
create index invitations_company_id_idx on public.invitations (company_id);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id),
  kind text not null check (btrim(kind) <> ''),
  workspace_scope text not null
    check (workspace_scope = any (opencharter_private.allowed_workspace_scopes('admin'))),
  privileged boolean not null default false,
  payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index events_company_scope_created_at_idx
  on public.events (company_id, workspace_scope, created_at desc);

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id),
  action text not null check (btrim(action) <> ''),
  resource_type text not null check (btrim(resource_type) <> ''),
  resource_id uuid not null,
  details jsonb not null default '{}' check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index audit_log_company_created_at_idx on public.audit_log (company_id, created_at desc);

alter table public.companies enable row level security;
alter table public.memberships enable row level security;
alter table public.invitations enable row level security;
alter table public.events enable row level security;
alter table public.audit_log enable row level security;

create function opencharter_private.is_member(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships as m
    where m.company_id = p_company_id and m.user_id = (select auth.uid())
  );
$$;

create function opencharter_private.has_role(p_company_id uuid, p_roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships as m
    where m.company_id = p_company_id and m.user_id = (select auth.uid())
      and m.role = any (p_roles)
  );
$$;

create function opencharter_private.has_scope(p_company_id uuid, p_scope text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships as m
    where m.company_id = p_company_id and m.user_id = (select auth.uid())
      and (
        (m.role = 'admin' and p_scope = any (opencharter_private.allowed_workspace_scopes(m.role)))
        or p_scope = any (m.workspace_scopes)
      )
  );
$$;

create function opencharter_private.can_see_privileged(p_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select opencharter_private.has_role(p_company_id, array['admin', 'counsel']);
$$;

create function opencharter_private.can_read_membership(p_company_id uuid, p_user_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select opencharter_private.has_role(p_company_id, array['admin'])
    or (p_user_id = (select auth.uid()) and opencharter_private.is_member(p_company_id));
$$;

revoke all on function
  opencharter_private.is_member(uuid),
  opencharter_private.has_role(uuid, text[]),
  opencharter_private.has_scope(uuid, text),
  opencharter_private.can_see_privileged(uuid),
  opencharter_private.can_read_membership(uuid, uuid)
from public, anon, authenticated, service_role;
grant execute on function
  opencharter_private.is_member(uuid),
  opencharter_private.has_role(uuid, text[]),
  opencharter_private.has_scope(uuid, text),
  opencharter_private.can_see_privileged(uuid),
  opencharter_private.can_read_membership(uuid, uuid)
to authenticated;

-- Supabase installs default table grants in public. Replace those with the grants used here.
revoke all on public.companies, public.memberships, public.invitations, public.events, public.audit_log
from public, anon, authenticated, service_role;
grant select, update (name) on public.companies to authenticated;
grant select on public.memberships, public.events, public.audit_log to authenticated;
grant select (
  id, company_id, email, role, workspace_scopes, expires_at, revoked_at, accepted_at,
  created_at, updated_at, created_by
) on public.invitations to authenticated;

grant select, insert, update (name) on public.companies to service_role;
grant select, insert, update (role, workspace_scopes), delete on public.memberships to service_role;
grant select, delete, update (revoked_at, accepted_at),
  insert (id, company_id, email, role, workspace_scopes, token_hash, expires_at, created_at, created_by)
on public.invitations to service_role;
grant select, insert on public.events, public.audit_log to service_role;

create policy companies_read on public.companies
  for select to authenticated using (opencharter_private.is_member(company_id));
create policy companies_create on public.companies for insert to authenticated with check (false);
create policy companies_rename on public.companies
  for update to authenticated
  using (opencharter_private.has_role(company_id, array['admin']))
  with check (opencharter_private.has_role(company_id, array['admin']));
create policy companies_remove on public.companies for delete to authenticated using (false);

create policy memberships_read on public.memberships
  for select to authenticated using (opencharter_private.can_read_membership(company_id, user_id));
create policy memberships_create on public.memberships for insert to authenticated with check (false);
create policy memberships_change on public.memberships for update to authenticated using (false) with check (false);
create policy memberships_remove on public.memberships for delete to authenticated using (false);

create policy invitations_read on public.invitations
  for select to authenticated using (opencharter_private.has_role(company_id, array['admin']));
create policy invitations_create on public.invitations for insert to authenticated with check (false);
create policy invitations_change on public.invitations for update to authenticated using (false) with check (false);
create policy invitations_remove on public.invitations for delete to authenticated using (false);

create policy events_read on public.events
  for select to authenticated
  using (
    opencharter_private.has_scope(company_id, workspace_scope)
    and (not privileged or opencharter_private.can_see_privileged(company_id))
  );
create policy events_create on public.events for insert to authenticated with check (false);
create policy events_change on public.events for update to authenticated using (false) with check (false);
create policy events_remove on public.events for delete to authenticated using (false);

create policy audit_log_read on public.audit_log
  for select to authenticated using (opencharter_private.has_role(company_id, array['admin']));
create policy audit_log_create on public.audit_log for insert to authenticated with check (false);
create policy audit_log_change on public.audit_log for update to authenticated using (false) with check (false);
create policy audit_log_remove on public.audit_log for delete to authenticated using (false);

create function opencharter_private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := statement_timestamp();
  return new;
end;
$$;

create trigger companies_touch_updated_at before update on public.companies
  for each row execute function opencharter_private.touch_updated_at();
create trigger memberships_touch_updated_at before update on public.memberships
  for each row execute function opencharter_private.touch_updated_at();
create trigger invitations_touch_updated_at before update on public.invitations
  for each row execute function opencharter_private.touch_updated_at();

create function opencharter_private.enforce_invitation_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (
    (new.revoked_at, new.accepted_at) is distinct from (old.revoked_at, old.accepted_at)
    and (old.revoked_at is not null or old.accepted_at is not null)
  ) then
    raise exception 'Accepted or revoked invitations cannot change state' using errcode = '23514';
  end if;

  if new.accepted_at is distinct from old.accepted_at and new.expires_at <= statement_timestamp() then
    raise exception 'Expired invitations cannot be accepted' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger invitations_validate_transition before update on public.invitations
  for each row execute function opencharter_private.enforce_invitation_transition();

create function opencharter_private.reject_history_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '55000';
end;
$$;

create trigger events_append_only before update or delete or truncate on public.events
  for each statement execute function opencharter_private.reject_history_mutation();
create trigger audit_log_append_only before update or delete or truncate on public.audit_log
  for each statement execute function opencharter_private.reject_history_mutation();

create function opencharter_private.permission_audit_state(p_row jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'user_id', p_row -> 'user_id',
    'role', p_row -> 'role',
    'workspace_scopes', p_row -> 'workspace_scopes',
    'expires_at', p_row -> 'expires_at',
    'accepted_at', p_row -> 'accepted_at',
    'revoked_at', p_row -> 'revoked_at'
  ));
$$;

create function opencharter_private.audit_permission_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_state jsonb;
  new_state jsonb;
begin
  if tg_op <> 'INSERT' then
    old_state := opencharter_private.permission_audit_state(to_jsonb(old));
  end if;
  if tg_op <> 'DELETE' then
    new_state := opencharter_private.permission_audit_state(to_jsonb(new));
  end if;
  if old_state is not distinct from new_state then
    return null;
  end if;

  insert into public.audit_log (company_id, action, resource_type, resource_id, details, created_by)
  values (
    coalesce(new.company_id, old.company_id), lower(tg_op), tg_table_name, coalesce(new.id, old.id),
    jsonb_build_object('before', old_state, 'after', new_state), auth.uid()
  );
  return null;
end;
$$;

create trigger memberships_audit after insert or update or delete on public.memberships
  for each row execute function opencharter_private.audit_permission_change();
create trigger invitations_audit after insert or update or delete on public.invitations
  for each row execute function opencharter_private.audit_permission_change();

revoke all on function
  opencharter_private.touch_updated_at(),
  opencharter_private.enforce_invitation_transition(),
  opencharter_private.reject_history_mutation(),
  opencharter_private.permission_audit_state(jsonb),
  opencharter_private.audit_permission_change()
from public, anon, authenticated, service_role;
