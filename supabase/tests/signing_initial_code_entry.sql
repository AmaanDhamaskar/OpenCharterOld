-- Check the installed boundary without granting access or creating credentials.
do $code_entry_metadata$
declare
  routine regprocedure;
  role_name name;
begin
  foreach routine in array array[
    'opencharter_private.read_initial_signing_code_entry(uuid,text,bigint,uuid)',
    'opencharter_private.lock_initial_signing_code_entry(uuid,text,bigint,uuid,bigint,uuid,text,text,uuid,bigint,jsonb)'
  ]::regprocedure[] loop
    if not exists (
      select 1 from pg_proc as p where p.oid = routine and not p.prosecdef and p.provolatile = 'v'
        and p.prorettype = 'jsonb'::regtype and not p.proretset
        and p.proconfig = array['search_path=pg_catalog, pg_temp']
        and not exists (
          select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
          where a.grantee = 0 and a.privilege_type = 'EXECUTE'
        )
    ) then
      raise exception 'Unexpected signing initial code entry function metadata';
    end if;

    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
      if has_function_privilege(role_name, routine, 'EXECUTE') then
        raise exception 'Unexpected signing initial code entry function privilege';
      end if;
    end loop;
  end loop;
end;
$code_entry_metadata$;
