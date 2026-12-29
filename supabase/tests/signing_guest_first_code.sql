-- Shared metadata checks run without creating credentials.
do $first_code_metadata$
declare
  target constant regclass := 'opencharter_private.signing_guest_first_code_pending';
  role_name name;
  privilege text;
  routine regprocedure;
  trigger_name text;
begin
  if not exists (select 1 from pg_class where oid = target and relrowsecurity and relforcerowsecurity)
    or (select array_agg(polcmd::text order by polcmd::text) from pg_policy where polrelid = target)
      is distinct from array['a', 'd', 'r', 'w']
    or (select array_agg(cardinality(conkey) order by cardinality(conkey))
      from pg_constraint where conrelid = target and contype = 'f') is distinct from array[2, 4]
  then
    raise exception 'Unexpected signing first code table metadata';
  end if;
  foreach trigger_name in array array['keep_coordinates', 'keep_on_truncate', 'no_commit', 'close'] loop
    if not exists (select 1 from pg_trigger where tgrelid = target and not tgisinternal
      and tgname = 'signing_guest_first_code_pending_' || trigger_name and tgenabled = 'A'
      and (trigger_name <> 'no_commit' or tgdeferrable and tginitdeferred))
    then
      raise exception 'Unexpected signing first code trigger metadata';
    end if;
  end loop;
  foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
    foreach privilege in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE',
      'REFERENCES', 'TRIGGER', 'MAINTAIN'] loop
      if has_table_privilege(role_name, target, privilege) then
        raise exception 'Unexpected signing first code table privilege';
      end if;
    end loop;
    foreach privilege in array array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'] loop
      if has_any_column_privilege(role_name, target, privilege) then
        raise exception 'Unexpected signing first code column privilege';
      end if;
    end loop;
  end loop;
  foreach routine in array array[
    'opencharter_private.close_signing_guest_first_code()',
    'opencharter_private.prepare_signing_guest_first_code(uuid,uuid,uuid,uuid,uuid,text,uuid,bigint,text,bigint,text,text,uuid,bigint,integer,integer,uuid,uuid,uuid,bigint)',
    'opencharter_private.issue_signing_guest_first_code(uuid,uuid,uuid,boolean,text,uuid,uuid,uuid,timestamptz)',
    'opencharter_private.finish_signing_guest_first_code(uuid,uuid,uuid,uuid,uuid,uuid,jsonb)'
  ]::regprocedure[] loop
    if not exists (select 1 from pg_proc where oid = routine and not prosecdef
      and provolatile = 'v' and proconfig = array['search_path=pg_catalog, pg_temp']) then
      raise exception 'Unexpected signing first code function metadata';
    end if;
    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
      if has_function_privilege(role_name, routine, 'EXECUTE') then
        raise exception 'Unexpected signing first code function privilege';
      end if;
    end loop;
  end loop;
end;
$first_code_metadata$;
