do $signing_disclosed_command_metadata$
declare
  command_function constant regprocedure :=
    'opencharter_private.lock_disclosed_signing_guest_command(uuid,text,bigint,uuid,bigint,uuid,text,uuid,bigint,bigint,jsonb)';
  checked_role name;
begin
  if not exists (
    select 1 from pg_proc as p
    where p.oid = command_function and not p.prosecdef and p.provolatile = 'v'
      and p.proconfig = array['search_path=pg_catalog, pg_temp']
      and not exists (
        select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'
      )
  ) then
    raise exception 'Unexpected disclosed guest command function metadata';
  end if;

  foreach checked_role in array array['anon', 'authenticated', 'authenticator', 'service_role']::name[] loop
    if has_function_privilege(checked_role, command_function, 'EXECUTE') then
      raise exception 'Unexpected disclosed guest command function privilege';
    end if;
  end loop;
end;
$signing_disclosed_command_metadata$;
