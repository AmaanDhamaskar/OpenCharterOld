-- Check consent storage even in a Supabase suite without committed guest fixtures.
do $signing_electronic_consent_metadata$
declare
  relation constant regclass := 'opencharter_private.signing_electronic_consents';
  api_roles constant name[] := array['anon', 'authenticated', 'service_role', 'authenticator'];
  role_name name;
  routine regprocedure;
begin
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
  ) <> 8
  or (select count(*) from pg_trigger as t where t.tgrelid = relation and not t.tgisinternal
    and t.tgenabled = 'A' and t.tgqual is null and t.tgnargs = 0 and not t.tgdeferrable and t.tgconstraint = 0
    and ((t.tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
      and ((t.tgname = 'signing_electronic_consents_keep_history' and t.tgtype = 1 + 2 + 8 + 16)
        or (t.tgname = 'signing_electronic_consents_keep_history_on_truncate' and t.tgtype = 2 + 32)))
      or (t.tgfoid = 'opencharter_private.check_signing_electronic_consent_insert()'::regprocedure
        and t.tgname = 'signing_electronic_consents_check_insert' and t.tgtype = 1 + 4))
  ) <> 3
  or not exists (
    select 1 from pg_trigger as t where t.tgrelid = relation and not t.tgisinternal
      and t.tgenabled = 'A' and t.tgqual is null and t.tgnargs = 0
      and t.tgdeferrable and t.tginitdeferred and t.tgconstraint <> 0 and t.tgtype = 1 + 4
      and t.tgfoid = 'opencharter_private.check_signing_electronic_consent_commit()'::regprocedure
      and t.tgname = 'signing_electronic_consents_check_commit'
  ) then
    raise exception 'Unexpected signing electronic consent metadata';
  end if;

  foreach role_name in array api_roles loop
    if has_table_privilege(role_name, relation, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      or has_any_column_privilege(role_name, relation, 'SELECT, INSERT, UPDATE, REFERENCES')
    then
      raise exception 'Unexpected signing electronic consent table privilege';
    end if;
  end loop;

  foreach routine in array array[
    'opencharter_private.lock_signing_electronic_consent(uuid,text,bigint,uuid,bigint,uuid,uuid,bigint,bigint,uuid,jsonb)',
    'opencharter_private.prepare_signing_electronic_consent(uuid,text,bigint,uuid,bigint,uuid,uuid,bigint,bigint,uuid,jsonb)',
    'opencharter_private.finish_signing_electronic_consent(uuid,text,bigint,uuid,bigint,uuid,uuid,bigint,bigint,uuid,jsonb,jsonb)',
    'opencharter_private.check_signing_electronic_consent_insert()',
    'opencharter_private.check_signing_electronic_consent_commit()'
  ]::regprocedure[] loop
    if not exists (
      select 1 from pg_proc as p where p.oid = routine and not p.prosecdef and p.provolatile in ('i', 'v')
        and p.proconfig = array['search_path=pg_catalog, pg_temp']
        and not exists (
          select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a where a.grantee = 0
        )
    ) then
      raise exception 'Unexpected signing electronic consent function metadata';
    end if;
    foreach role_name in array api_roles loop
      if has_function_privilege(role_name, routine, 'EXECUTE') then
        raise exception 'Unexpected signing electronic consent function privilege';
      end if;
    end loop;
  end loop;
end;
$signing_electronic_consent_metadata$;
