do $signing_code_verification_denial_metadata$
declare
  routine regprocedure;
  role_name name;
  entry_state constant regclass := 'opencharter_private.signing_code_entry_current';
begin
  foreach routine in array array[
    'opencharter_private.apply_signing_code_verification_denial(uuid,uuid,jsonb,jsonb,jsonb)',
    'opencharter_private.check_signing_code_denial_proofs(uuid,text[])'
  ]::regprocedure[] loop
    if not exists (
      select 1 from pg_proc as p where p.oid = routine and not p.prosecdef and p.provolatile = 'v'
        and p.proconfig = array['search_path=pg_catalog, pg_temp']
        and not exists (
          select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
          where a.grantee = 0 and a.privilege_type = 'EXECUTE'
        )
    ) then
      raise exception 'Unexpected signing code denial function metadata';
    end if;

    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
      if has_function_privilege(role_name, routine, 'EXECUTE')
        or has_column_privilege(role_name, entry_state, 'retry_expires_at_ms', 'SELECT, INSERT, UPDATE, REFERENCES')
      then
        raise exception 'Unexpected signing code denial privilege';
      end if;
    end loop;
  end loop;

  if not exists (
    select 1 from pg_trigger as t
    where t.tgrelid = 'opencharter_private.signing_code_verification_preparations'::regclass
      and t.tgname = 'signing_code_verification_requires_finish'
      and t.tgfoid = 'opencharter_private.require_signing_code_verification_finish()'::regprocedure
      and t.tgenabled = 'A' and t.tgdeferrable and t.tginitdeferred
  ) then
    raise exception 'Unexpected signing code verification deferred guard metadata';
  end if;
end;
$signing_code_verification_denial_metadata$;
