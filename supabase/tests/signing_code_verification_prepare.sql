-- Verify the migration metadata without executing destructive commands.
do $verification_prepare_metadata$
declare
  relation constant regclass := 'opencharter_private.signing_code_verification_preparations';
  routine regprocedure;
  role_name name;
begin
  if not exists (
    select 1 from pg_class as t where t.oid = relation and t.relrowsecurity and t.relforcerowsecurity
      and not exists (
        select 1 from aclexplode(coalesce(t.relacl, acldefault('r', t.relowner))) as a where a.grantee = 0
      )
  ) or (select array_agg(p.polcmd::text order by p.polcmd::text) from pg_policy as p where p.polrelid = relation)
    is distinct from array['a', 'd', 'r', 'w']
  or (select count(*) from pg_trigger as t where t.tgrelid = relation and not t.tgisinternal
    and t.tgenabled = 'A' and t.tgqual is null and t.tgnargs = 0
    and ((t.tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
      and ((t.tgname = 'signing_code_verification_preparations_keep' and t.tgtype = 1 + 2 + 8 + 16)
        or (t.tgname = 'signing_code_verification_preparations_keep_on_truncate' and t.tgtype = 2 + 32)))
      or (t.tgfoid = 'opencharter_private.require_signing_code_verification_finish()'::regprocedure
        and t.tgname = 'signing_code_verification_requires_finish' and t.tgtype = 1 + 4
        and t.tgdeferrable and t.tginitdeferred and t.tgconstraint <> 0))) <> 3
  then
    raise exception 'Unexpected signing verification preparation metadata';
  end if;

  foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
    if has_table_privilege(role_name, relation,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      or has_any_column_privilege(role_name, relation, 'SELECT, INSERT, UPDATE, REFERENCES')
    then
      raise exception 'Unexpected signing verification preparation table privilege';
    end if;
  end loop;

  foreach routine in array array[
    'opencharter_private.require_signing_code_verification_finish()',
    'opencharter_private.prepare_signing_code_verification(uuid,text,bigint,uuid,bigint,uuid,text,uuid,bigint,jsonb,uuid,bigint,bigint)'
  ]::regprocedure[] loop
    if not exists (
      select 1 from pg_proc as p where p.oid = routine and not p.prosecdef and p.provolatile = 'v'
        and p.proconfig = array['search_path=pg_catalog, pg_temp']
        and not exists (
          select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
          where a.grantee = 0 and a.privilege_type = 'EXECUTE'
        )
    ) then
      raise exception 'Unexpected signing verification preparation function metadata';
    end if;

    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
      if has_function_privilege(role_name, routine, 'EXECUTE') then
        raise exception 'Unexpected signing verification preparation function privilege';
      end if;
    end loop;
  end loop;
end;
$verification_prepare_metadata$;
