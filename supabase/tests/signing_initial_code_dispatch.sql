-- Metadata also runs in the normal database suite without staged credentials.
do $dispatch_metadata$
declare
  target regclass;
  role_name name;
  routine regprocedure;
  trigger_name text;
begin
  foreach target in array array[
    'opencharter_private.signing_code_dispatch_attempts',
    'opencharter_private.signing_dispatch_identities'
  ]::regclass[] loop
    if not exists (select 1 from pg_class where oid = target and relrowsecurity and relforcerowsecurity)
      or (select array_agg(polcmd::text order by polcmd::text) from pg_policy where polrelid = target)
        is distinct from array['a', 'd', 'r', 'w']
      or (select count(*) from pg_constraint as c join pg_attribute as a
        on (a.attrelid, a.attname) = (c.conrelid, 'company_id')
        where c.conrelid = target and c.contype = 'f' and c.conkey[1] = a.attnum and cardinality(c.conkey) > 1) <> 2
    then
      raise exception 'Unexpected signing code dispatch table metadata';
    end if;
    if (select count(*) from pg_trigger where tgrelid = target and not tgisinternal
      and tgenabled = 'A' and tgqual is null and tgnargs = 0
      and ((tgname like '%keep_history' and tgtype = 27)
        or (tgname like '%keep_history_on_truncate' and tgtype = 34))
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure) <> 2
    then
      raise exception 'Unexpected signing code dispatch history guards';
    end if;
    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
      if has_table_privilege(role_name, target, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
        or has_any_column_privilege(role_name, target, 'SELECT, INSERT, UPDATE, REFERENCES')
      then
        raise exception 'Unexpected signing code dispatch table or column privilege';
      end if;
    end loop;
  end loop;

  foreach routine in array array[
    'opencharter_private.reserve_signing_dispatch_identity()',
    'opencharter_private.prepare_signing_code_dispatch()',
    'opencharter_private.record_initial_signing_code_dispatch(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,integer,timestamptz,uuid)',
    'opencharter_private.find_initial_signing_code_dispatch(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,integer,timestamptz,uuid)'
  ]::regprocedure[] loop
    if not exists (select 1 from pg_proc where oid = routine and not prosecdef
      and provolatile = 'v' and proconfig = array['search_path=pg_catalog, pg_temp'])
    then
      raise exception 'Unexpected signing code dispatch function metadata';
    end if;
    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
      if has_function_privilege(role_name, routine, 'EXECUTE') then
        raise exception 'Unexpected signing code dispatch function privilege';
      end if;
    end loop;
  end loop;

  foreach trigger_name in array array['signing_code_dispatch_reserve_identity',
    'signing_invitation_dispatch_reserve_identity', 'signing_code_dispatch_prepare'] loop
    if not exists (select 1 from pg_trigger where tgname = trigger_name and tgenabled = 'A' and not tgisinternal) then
      raise exception 'Unexpected signing code dispatch insert guard';
    end if;
  end loop;
end;
$dispatch_metadata$;
