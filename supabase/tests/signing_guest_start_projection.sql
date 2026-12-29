do $start_projection_metadata$
declare
  routine constant regprocedure := 'opencharter_private.read_signing_guest_start(uuid,text,bigint,uuid)';
  starts constant regclass := 'opencharter_private.signing_guest_starts';
  role_name name;
begin
  if not exists (
    select 1 from pg_proc as p
    where p.oid = routine and not p.prosecdef and p.provolatile = 'v' and not p.proretset
      and p.prorettype = 'jsonb'::regtype
      and p.proconfig = array['search_path=pg_catalog, pg_temp']
  ) then
    raise exception 'Unexpected signing guest start projection function metadata';
  end if;

  if exists (
    select 1 from pg_proc as p
    cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
    where p.oid = routine and a.grantee = 0 and a.privilege_type = 'EXECUTE'
  ) then
    raise exception 'Unexpected public signing guest start projection privilege';
  end if;

  foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
    if has_function_privilege(role_name, routine, 'EXECUTE')
      or has_table_privilege(role_name, starts, 'SELECT')
      or has_any_column_privilege(role_name, starts, 'SELECT')
    then
      raise exception 'Unexpected application signing guest start projection privilege';
    end if;
  end loop;
end;
$start_projection_metadata$;
