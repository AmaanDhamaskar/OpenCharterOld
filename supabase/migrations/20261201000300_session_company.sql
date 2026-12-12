create function public.get_default_company_id()
returns uuid
language sql
stable
security invoker
set search_path = ''
as $$
  select m.company_id
  from public.memberships as m
  where m.user_id = (select auth.uid())
  order by m.company_id
  limit 1;
$$;

revoke all on function public.get_default_company_id()
from public, anon, authenticated, service_role;
grant execute on function public.get_default_company_id() to authenticated;
