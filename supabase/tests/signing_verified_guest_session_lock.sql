do $signing_verified_guest_session_lock_metadata$
declare
  routine constant regprocedure := 'opencharter_private.lock_verified_signing_guest_session(
    uuid, text, bigint, uuid, bigint, uuid, text, text, uuid, bigint)';
  role_name name;
begin
  if not exists (
    select 1 from pg_proc as p where p.oid = routine and not p.prosecdef and p.provolatile = 'v'
      and p.proconfig = array['search_path=pg_catalog, pg_temp']
      and not exists (
        select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
        where a.grantee <> p.proowner and a.privilege_type = 'EXECUTE'
      )
  ) then
    raise exception 'Unexpected verified guest session routine metadata';
  end if;

  foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
    if has_function_privilege(role_name, routine, 'EXECUTE') then
      raise exception 'Unexpected verified guest session execute privilege';
    end if;
  end loop;
end;
$signing_verified_guest_session_lock_metadata$;
