-- This suite checks the private function while the populated cases run in the disposable harness.
do $redemption_metadata$
declare
  routine constant regprocedure := 'opencharter_private.lock_initial_signing_guest_redemption(
    uuid, uuid, uuid, uuid, uuid, text, uuid, bigint, text, bigint, text, text, uuid, bigint, integer, integer)';
  db_role text;
begin
  if not exists (
    select 1 from pg_catalog.pg_proc as p
    where p.oid = routine and not p.prosecdef and p.provolatile = 'v' and p.proretset
      and p.proconfig = array['search_path=pg_catalog, pg_temp']
      and not exists (
        select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
        where a.grantee <> p.proowner and a.privilege_type = 'EXECUTE'
      )
  ) then
    raise exception 'Signing guest redemption has unexpected routine metadata or grants';
  end if;

  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    if has_function_privilege(db_role, routine, 'EXECUTE') then
      raise exception 'Signing guest redemption has an unexpected effective grant';
    end if;
  end loop;
end;
$redemption_metadata$;
