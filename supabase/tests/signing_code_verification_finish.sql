do $signing_code_verification_finish_metadata$
declare
  relation constant regclass := 'opencharter_private.signing_code_verification_finishes';
  routine regprocedure;
  role_name name;
begin
  if not exists (
    select 1 from pg_class as c where c.oid = relation and c.relrowsecurity and c.relforcerowsecurity
  ) or (select array_agg(p.polcmd order by p.polcmd) from pg_policy as p where p.polrelid = relation)
    is distinct from array['a', 'd', 'r', 'w']::"char"[]
  then
    raise exception 'Unexpected verification finish RLS metadata';
  end if;

  if not exists (
    select 1 from pg_attribute as a
    where a.attrelid = relation and a.attname = 'company_id' and a.attnotnull
  ) or (select count(*) from pg_constraint as c
    join pg_attribute as a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    join pg_attribute as b on b.attrelid = c.confrelid and b.attnum = c.confkey[1]
    where c.conrelid = relation and c.contype = 'f' and a.attname = 'company_id' and b.attname = 'company_id'
  ) <> 4 then
    raise exception 'Unexpected verification finish scope metadata';
  end if;

  if (select count(*) from pg_trigger as t
    where t.tgrelid = relation and not t.tgisinternal and t.tgenabled = 'A' and t.tgtype in (27, 34)
      and t.tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
  ) <> 2 or not exists (
    select 1 from pg_trigger as t
    where t.tgrelid = 'opencharter_private.signing_code_verification_preparations'::regclass
      and t.tgname = 'signing_code_verification_requires_finish'
      and t.tgenabled = 'A' and t.tgdeferrable and t.tginitdeferred
      and t.tgfoid = 'opencharter_private.require_signing_code_verification_finish()'::regprocedure
  ) then
    raise exception 'Unexpected verification finish history metadata';
  end if;

  if exists (
    select 1 from pg_class as c
    cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) as a
    where c.oid = relation and a.grantee = 0
  ) then
    raise exception 'Unexpected public verification finish privilege';
  end if;

  foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
    if has_table_privilege(role_name, relation, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      or has_any_column_privilege(role_name, relation, 'SELECT, INSERT, UPDATE, REFERENCES')
    then
      raise exception 'Unexpected verification finish table or column privilege';
    end if;
  end loop;

  foreach routine in array array[
    'opencharter_private.finish_signing_code_verification(uuid,uuid,jsonb,jsonb,jsonb)',
    'opencharter_private.require_signing_code_verification_finish()'
  ]::regprocedure[] loop
    if not exists (
      select 1 from pg_proc as p where p.oid = routine and not p.prosecdef and p.provolatile = 'v'
        and p.proconfig = array['search_path=pg_catalog, pg_temp']
        and not exists (
          select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
          where a.grantee = 0 and a.privilege_type = 'EXECUTE'
        )
    ) then
      raise exception 'Unexpected verification finish routine metadata';
    end if;
    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
      if has_function_privilege(role_name, routine, 'EXECUTE') then
        raise exception 'Unexpected verification finish execute privilege';
      end if;
    end loop;
  end loop;
end;
$signing_code_verification_finish_metadata$;
