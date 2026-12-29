-- Check the installed verification admission boundary without mutating history.
do $code_verification_admission_metadata$
declare
  relation constant regclass := 'opencharter_private.signing_code_verification_admissions';
  routine regprocedure;
  role_name name;
begin
  if not exists (
    select 1 from pg_class as t
    where t.oid = relation and t.relrowsecurity and t.relforcerowsecurity
      and not exists (
        select 1 from aclexplode(coalesce(t.relacl, acldefault('r', t.relowner))) as a where a.grantee = 0
      )
  ) or (select array_agg(p.polcmd::text order by p.polcmd::text) from pg_policy as p where p.polrelid = relation)
    is distinct from array['a', 'd', 'r', 'w']
  or (select count(*) from pg_trigger as t where t.tgrelid = relation and not t.tgisinternal
    and t.tgenabled = 'A' and t.tgqual is null and t.tgnargs = 0
    and ((t.tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
      and ((t.tgname = 'signing_code_verification_admissions_keep_history' and t.tgtype = 1 + 2 + 8)
        or (t.tgname = 'signing_code_verification_admissions_keep_history_on_truncate' and t.tgtype = 2 + 32)))
      or (t.tgfoid = 'opencharter_private.guard_signing_code_verification_admission()'::regprocedure
        and t.tgname = 'signing_code_verification_admissions_invalidate' and t.tgtype = 1 + 2 + 16))) <> 3
  or to_regprocedure('opencharter_private.read_initial_signing_code_entry_projection(uuid,text,bigint,uuid,uuid)')
    is not null
  then
    raise exception 'Unexpected signing verification admission table or retention metadata';
  end if;

  foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
    if has_table_privilege(role_name, relation,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      or has_any_column_privilege(role_name, relation, 'SELECT, INSERT, UPDATE, REFERENCES')
    then
      raise exception 'Unexpected signing code entry table privilege';
    end if;
  end loop;

  foreach routine in array array[
    'opencharter_private.guard_signing_code_verification_admission()',
    'opencharter_private.read_initial_signing_code_entry(uuid,text,bigint,uuid)',
    'opencharter_private.resolve_initial_signing_code_entry_slot(uuid,text,bigint,uuid,bigint,uuid,text,text,uuid,bigint,jsonb,uuid,bigint,bigint,boolean)',
    'opencharter_private.retire_invalidated_signing_code_source(uuid,uuid,uuid,uuid,uuid,uuid)',
    'opencharter_private.lock_admitted_signing_code_verification(uuid,text,bigint,uuid,bigint,uuid,text,uuid,bigint,jsonb,uuid,bigint,bigint)',
    'opencharter_private.confirm_signing_code_verification_admission(uuid,text,bigint,uuid,bigint,uuid,text,uuid,bigint,jsonb,uuid,bigint,bigint)'
  ]::regprocedure[] loop
    if not exists (
      select 1 from pg_proc as p where p.oid = routine and not p.prosecdef and p.provolatile = 'v'
        and p.proconfig = array['search_path=pg_catalog, pg_temp']
        and not exists (
          select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
          where a.grantee = 0 and a.privilege_type = 'EXECUTE'
        )
    ) then
      raise exception 'Unexpected signing verification admission function metadata';
    end if;

    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
      if has_function_privilege(role_name, routine, 'EXECUTE') then
        raise exception 'Unexpected signing code entry transition function privilege';
      end if;
    end loop;
  end loop;
end;
$code_verification_admission_metadata$;
