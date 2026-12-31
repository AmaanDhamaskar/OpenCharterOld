-- Qualification without fixtures or elevated table access.
do $signing_draft_issuance_metadata$
declare
  relation regclass;
  audit constant regclass := 'opencharter_private.signing_draft_transitions';
  api_roles constant name[] := array['anon', 'authenticated', 'service_role', 'authenticator'];
  role_name name;
  routine regprocedure;
  expected_foreign_keys integer;
begin
  foreach relation in array array[audit, 'opencharter_private.signing_draft_issuances'::regclass] loop
    expected_foreign_keys := case when relation = audit then 3 else 1 end;
    if not exists (
      select 1 from pg_class as t where t.oid = relation and t.relkind = 'r' and t.relrowsecurity and t.relforcerowsecurity
        and not exists (
          select 1 from aclexplode(coalesce(t.relacl, acldefault('r', t.relowner))) as a where a.grantee = 0
        )
    ) or not exists (
      select 1 from pg_attribute
      where attrelid = relation and attname = 'company_id' and atttypid = 'uuid'::regtype and attnotnull
    ) or (select count(*) from pg_policy where polrelid = relation) <> 4
    or (select array_agg(p.polcmd::text order by p.polcmd) from pg_policy as p
        where p.polrelid = relation and p.polpermissive and p.polroles = array[0::oid]
          and pg_get_expr(p.polqual, p.polrelid) is not distinct from case when p.polcmd in ('d', 'r', 'w') then 'false' end
          and pg_get_expr(p.polwithcheck, p.polrelid) is not distinct from case when p.polcmd in ('a', 'w') then 'false' end
      ) is distinct from array['a', 'd', 'r', 'w']
    or (select count(*) from pg_constraint as c where c.conrelid = relation and c.contype = 'f'
      and c.convalidated and not c.condeferrable
      and (select a.attname from pg_attribute as a where (a.attrelid, a.attnum) = (relation, c.conkey[1])) = 'company_id'
      and (select a.attname from pg_attribute as a where (a.attrelid, a.attnum) = (c.confrelid, c.confkey[1])) = 'company_id'
    ) <> expected_foreign_keys
    then
      raise exception 'Unexpected signing draft issuance table metadata';
    end if;

    foreach role_name in array api_roles loop
      if has_table_privilege(role_name, relation, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
        or has_any_column_privilege(role_name, relation, 'SELECT, INSERT, UPDATE, REFERENCES')
      then
        raise exception 'Unexpected signing draft issuance table privilege';
      end if;
    end loop;
  end loop;

  if (select array_agg(t.tgtype order by t.tgtype)
      from pg_trigger as t where t.tgrelid = audit and not t.tgisinternal
      and t.tgenabled = 'A' and t.tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
      and t.tgqual is null and t.tgnargs = 0 and not t.tgdeferrable and t.tgconstraint = 0)
    is distinct from array[27, 34]::smallint[]
    or not exists (
      select 1 from pg_trigger as t where t.tgrelid = audit and not t.tgisinternal
      and t.tgenabled = 'A' and t.tgqual is null and t.tgnargs = 0
      and t.tgdeferrable and t.tginitdeferred and t.tgconstraint <> 0 and t.tgtype = 5
      and t.tgfoid = 'opencharter_private.check_signing_draft_commit()'::regprocedure
    )
  then
    raise exception 'Unexpected signing draft history trigger metadata';
  end if;

  foreach routine in array array[
    'opencharter_private.read_signing_draft_issuance(uuid,uuid)',
    'opencharter_private.lock_signing_draft_issuance(uuid,text,bigint,uuid,bigint,uuid,uuid,bigint,bigint)',
    'opencharter_private.apply_signing_draft_issuance(uuid,text,bigint,uuid,bigint,uuid,uuid,bigint,bigint,jsonb)',
    'opencharter_private.lock_signing_draft_confirmation(uuid,text,bigint,uuid,bigint,uuid,uuid,bigint,bigint,uuid,uuid)',
    'opencharter_private.retire_signing_draft_issuance(uuid,uuid,uuid,uuid,uuid,uuid,uuid,text,bigint)',
    'opencharter_private.check_signing_draft_commit()'
  ]::regprocedure[] loop
    if not exists (
      select 1 from pg_proc as p where p.oid = routine and not p.prosecdef and p.provolatile in ('s', 'v')
        and p.proconfig = array['search_path=pg_catalog, pg_temp']
        and not exists (
          select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a where a.grantee = 0
        )
    ) then
      raise exception 'Unexpected signing draft issuance function metadata';
    end if;
    foreach role_name in array api_roles loop
      if has_function_privilege(role_name, routine, 'EXECUTE') then
        raise exception 'Unexpected signing draft issuance function privilege';
      end if;
    end loop;
  end loop;
end;
$signing_draft_issuance_metadata$;
