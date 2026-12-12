-- The DB runner wraps these fixtures and checks in a rollback-only transaction.
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  first_company uuid := least(a, b);
  second_company uuid := greatest(a, b);
  outsider uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  other_admin uuid := gen_random_uuid();
  operator_id uuid;
  operator_role text;
  invitee_email text := gen_random_uuid() || '@example.test';
begin
  insert into auth.users (id, email, email_confirmed_at)
  select id, id || '@example.test', now()
  from unnest(array[outsider, actor, other_admin]) as fixture(id);

  insert into public.companies (id, name)
  values (second_company, 'Fictional second discovery company'),
         (first_company, 'Fictional first discovery company');
  insert into public.memberships (company_id, user_id, role)
  values (second_company, actor, 'admin'), (first_company, actor, 'member'),
         (first_company, other_admin, 'admin');

  if has_function_privilege('service_role', 'public.get_default_company_id()', 'execute')
    or (select prosecdef from pg_proc where oid = 'public.get_default_company_id()'::regprocedure)
  then
    raise exception 'Default company discovery requires authenticated caller privileges';
  end if;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
  set local role anon;
  begin
    perform public.get_default_company_id();
    raise exception 'Anonymous company discovery succeeded';
  exception when insufficient_privilege then
    null;
  end;

  set local role authenticated;
  if public.get_default_company_id() is not null then
    raise exception 'A session without an auth subject discovered a company';
  end if;
  perform set_config('request.jwt.claim.sub', outsider::text, true);
  if public.get_default_company_id() is not null then
    raise exception 'An authenticated user without membership discovered a company';
  end if;

  perform set_config('request.jwt.claim.sub', actor::text, true);
  if public.get_default_company_id() is distinct from first_company then
    raise exception 'Discovery did not select the first company for the dual member';
  end if;
  if exists (select 1 from public.list_company_membership_access(first_company))
    or not exists (select 1 from public.list_company_membership_access(second_company))
  then
    raise exception 'Member identity listing did not respect the role in the target company';
  end if;
  begin
    perform public.issue_membership_invitation(
      first_company, invitee_email, 'member', '{}', repeat('0', 64), true
    );
    raise exception 'An admin in another company issued an invitation as a member here';
  exception when insufficient_privilege then
    null;
  end;
  reset role;

  if exists (select 1 from public.invitations where company_id = first_company)
    or exists (select 1 from public.audit_log where company_id = first_company and resource_type = 'invitations')
  then
    raise exception 'The denied invitation persisted an invitation or its audit record';
  end if;

  foreach operator_role in array array['admin', 'counsel', 'finance', 'advisor'] loop
    operator_id := gen_random_uuid();
    insert into auth.users (id, email, email_confirmed_at)
    values (operator_id, operator_id || '@example.test', now());
    insert into public.memberships (company_id, user_id, role)
    values (second_company, operator_id, operator_role);

    perform set_config('request.jwt.claim.sub', operator_id::text, true);
    set local role authenticated;
    if public.get_default_company_id() is distinct from second_company then
      raise exception 'Discovery was not scoped to the company of the % actor', operator_role;
    end if;
    reset role;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;
