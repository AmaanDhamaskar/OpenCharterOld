do $signing_verified_guest_logout_metadata$
declare
  routine regprocedure;
  role_name name;
begin
  foreach routine in array array[
    'opencharter_private.prepare_verified_signing_guest_session_logout(
      uuid, text, bigint, uuid, bigint, uuid, text, uuid, bigint, uuid)'::regprocedure,
    'opencharter_private.finish_verified_signing_guest_session_logout(
      uuid, text, bigint, uuid, bigint, uuid, text, uuid, bigint, uuid, jsonb)'::regprocedure
  ] loop
    if not exists (
      select 1 from pg_proc as p where p.oid = routine and not p.prosecdef and p.provolatile = 'v'
        and p.proconfig = array['search_path=pg_catalog, pg_temp']
        and not exists (
          select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
          where a.grantee <> p.proowner and a.privilege_type = 'EXECUTE'
        )
    ) then
      raise exception 'Unexpected verified guest logout routine metadata';
    end if;
    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
      if has_function_privilege(role_name, routine, 'EXECUTE') then
        raise exception 'Unexpected verified guest logout execute privilege';
      end if;
    end loop;
  end loop;
end;
$signing_verified_guest_logout_metadata$;
