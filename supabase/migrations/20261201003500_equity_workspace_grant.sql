-- Membership reads stay under caller RLS. Only the Auth eligibility predicate
-- needs elevated access, and it can inspect only the caller's account.
create function opencharter_private.has_verified_equity_workspace_account()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users as u
    where u.id = (select auth.uid())
      and u.email_confirmed_at is not null and u.is_anonymous is false
      and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= statement_timestamp())
  );
$$;

create function public.read_equity_workspace_grant(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
set timezone = 'UTC'
as $$
declare
  claims jsonb := auth.jwt();
  exact_grant jsonb;
begin
  -- Match T43's strict claim handling, including its explicit false flag.
  if p_actor_id is null
    or claims -> 'sub' is distinct from to_jsonb(p_actor_id)
    or claims -> 'is_anonymous' is distinct from 'false'::jsonb then
    raise exception 'Equity workspace grant unavailable' using errcode = '42501';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Equity workspace grant requires read committed isolation' using errcode = '25000';
  end if;

  -- Stable nested reads share the calling statement's snapshot. A new lower
  -- company can invalidate this check even while the exact grant still exists.
  select jsonb_build_object(
    'company_id', m.company_id, 'user_id', m.user_id, 'id', m.id,
    'updated_at', m.updated_at, 'role', m.role, 'workspace_scopes', m.workspace_scopes
  ) into exact_grant
  from public.memberships as m
  where m.company_id = p_company_id and m.user_id = p_actor_id
    and m.id = p_membership_id and m.updated_at = p_membership_updated_at
    and m.user_id = (select auth.uid())
    and m.company_id = (select public.get_default_company_id())
    and (select opencharter_private.has_verified_equity_workspace_account());

  if not found then
    raise exception 'Equity workspace grant unavailable' using errcode = '42501';
  end if;
  return exact_grant;
end;
$$;

revoke all on function
  opencharter_private.has_verified_equity_workspace_account(),
  public.read_equity_workspace_grant(uuid, uuid, uuid, timestamptz)
from public, anon, authenticated, service_role;
grant execute on function
  opencharter_private.has_verified_equity_workspace_account(),
  public.read_equity_workspace_grant(uuid, uuid, uuid, timestamptz)
to authenticated;
