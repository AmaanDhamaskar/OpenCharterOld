-- Verify the migration metadata without executing destructive commands.
do $verified_guest_flow_metadata$
declare
  relation constant regclass := 'opencharter_private.signing_verified_guest_flows';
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
  or (select count(*) from pg_constraint as c where c.conrelid = relation and c.contype = 'f'
    and c.convalidated and not c.condeferrable
    and (select a.attname from pg_attribute as a where (a.attrelid, a.attnum) = (relation, c.conkey[1])) = 'company_id'
    and (select a.attname from pg_attribute as a where (a.attrelid, a.attnum) = (c.confrelid, c.confkey[1])) = 'company_id'
  ) <> 5
  or (select count(*) from pg_trigger as t where t.tgrelid = relation and not t.tgisinternal
    and t.tgenabled = 'A' and t.tgqual is null and t.tgnargs = 0
    and ((t.tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
      and ((t.tgname = 'signing_verified_guest_flows_keep_history' and t.tgtype = 1 + 2 + 8 + 16)
        or (t.tgname = 'signing_verified_guest_flows_keep_history_on_truncate' and t.tgtype = 2 + 32)))
      or (t.tgfoid = 'opencharter_private.check_signing_verified_guest_flow()'::regprocedure
        and t.tgname = 'signing_verified_guest_flows_check' and t.tgtype = 1 + 4
        and not t.tgdeferrable and t.tgconstraint = 0))) <> 3
  then
    raise exception 'Unexpected signing verified guest flow metadata';
  end if;

  foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
    if has_table_privilege(role_name, relation,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      or has_any_column_privilege(role_name, relation, 'SELECT, INSERT, UPDATE, REFERENCES')
    then
      raise exception 'Unexpected signing verified guest flow table privilege';
    end if;
  end loop;

  foreach routine in array array[
    'opencharter_private.check_signing_verified_guest_flow()'
  ]::regprocedure[] loop
    if not exists (
      select 1 from pg_proc as p where p.oid = routine and not p.prosecdef and p.provolatile = 'v'
        and p.proconfig = array['search_path=pg_catalog, pg_temp']
        and not exists (
          select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
          where a.grantee = 0 and a.privilege_type = 'EXECUTE'
        )
    ) then
      raise exception 'Unexpected signing verified guest flow function metadata';
    end if;

    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
      if has_function_privilege(role_name, routine, 'EXECUTE') then
        raise exception 'Unexpected signing verified guest flow function privilege';
      end if;
    end loop;
  end loop;
end;
$verified_guest_flow_metadata$;
