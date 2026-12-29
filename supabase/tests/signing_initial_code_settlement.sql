create function pg_temp.assert_code_settlement(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing code settlement assertion failed: %', p_case;
  end if;
end;
$$;

-- Transaction control belongs only to the disposable invitation race suite.
do $observation_metadata$
declare
  observation constant text := 'opencharter_private.signing_code_observations';
  bindings constant text := 'opencharter_private.signing_observation_bindings';
  binding_guard constant text := 'opencharter_private.require_signing_observation_binding()';
  table_name text;
  prepare constant text := 'opencharter_private.prepare_signing_code_observation()';
  signature constant text := '(uuid, uuid, uuid, uuid, uuid, bigint, integer, uuid, uuid, text, uuid, uuid)';
  db_role text;
  routine regprocedure;
begin
  foreach table_name in array array[observation, bindings] loop
    perform pg_temp.assert_code_settlement((select relrowsecurity and relforcerowsecurity
      from pg_catalog.pg_class where oid = table_name::regclass), 'observation RLS is enabled and forced');
    perform pg_temp.assert_code_settlement((select count(*) = 4
      and array_agg(p.polcmd::text order by p.polcmd) filter (
        where p.polpermissive and p.polroles = array[0::oid]
          and pg_get_expr(p.polqual, p.polrelid) is not distinct from
            case when p.polcmd in ('d', 'r', 'w') then 'false' end
          and pg_get_expr(p.polwithcheck, p.polrelid) is not distinct from
            case when p.polcmd in ('a', 'w') then 'false' end
      ) = array['a', 'd', 'r', 'w']
      from pg_catalog.pg_policy as p where p.polrelid = table_name::regclass),
      'observation policies explicitly deny all four operations');
    foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
      perform pg_temp.assert_code_settlement(not has_table_privilege(db_role, table_name,
        'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
        and not has_any_column_privilege(db_role, table_name, 'SELECT, INSERT, UPDATE, REFERENCES'),
        db_role || ' has no effective settlement table or column rights');
    end loop;
  end loop;
  perform pg_temp.assert_code_settlement((select count(*) = 3 from pg_catalog.pg_trigger
    where tgrelid = observation::regclass and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and (
        (tgfoid = prepare::regprocedure and tgtype = 1 + 2 + 4)
        or (tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure and tgtype in (1 + 2 + 8 + 16, 2 + 32))
      )), 'observation trigger guards cover insertion, row changes and whole-table removal');
  perform pg_temp.assert_code_settlement((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = bindings::regclass and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
      and tgtype in (1 + 2 + 8 + 16, 2 + 32)), 'binding history rejects row changes and whole-table removal');
  perform pg_temp.assert_code_settlement((select count(distinct tgrelid) = 2 from pg_catalog.pg_trigger
    where tgrelid in (observation::regclass, 'opencharter_private.signing_invitation_observations'::regclass)
      and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = binding_guard::regprocedure and tgtype = 1 + 2 + 4), 'both observation kinds enforce the event binding');
  foreach table_name in array array[observation, bindings] loop
    perform pg_temp.assert_code_settlement((select count(*) = case when table_name = bindings then 3 else 2 end
      from pg_constraint as c
      join pg_attribute as a on (a.attrelid, a.attname) = (c.conrelid, 'company_id')
      join pg_attribute as referenced on (referenced.attrelid, referenced.attname) = (c.confrelid, 'company_id')
      where c.conrelid = table_name::regclass and c.contype = 'f'
        and c.conkey[1] = a.attnum and c.confkey[1] = referenced.attnum and cardinality(c.conkey) > 1
    ), 'settlement foreign keys qualify both sides by tenant');
  end loop;

  foreach routine in array array[
    prepare::regprocedure,
    binding_guard::regprocedure,
    'opencharter_private.append_signing_observation_event(uuid,uuid,uuid,text,uuid,bytea,uuid,uuid,uuid,uuid,uuid,uuid)'::regprocedure,
    'opencharter_private.lock_signing_code_observation_origin(uuid,uuid,uuid,uuid,uuid,bigint,integer)'::regprocedure,
    ('opencharter_private.record_initial_signing_code_observation' || signature)::regprocedure,
    ('opencharter_private.find_initial_signing_code_observation' || signature)::regprocedure
  ] loop
    perform pg_temp.assert_code_settlement((select not prosecdef and provolatile = 'v'
      and proconfig = array['search_path=pg_catalog, pg_temp'] from pg_proc where oid = routine),
      'code observation commands use invoker rights and a fixed search path');
    foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
      perform pg_temp.assert_code_settlement(not has_function_privilege(db_role, routine, 'EXECUTE'),
        db_role || ' has no effective code observation function rights');
    end loop;
  end loop;
end;
$observation_metadata$;
