-- Transaction control belongs only to the disposable invitation race suite.
do $observation_metadata$
declare
  table_name constant text := 'opencharter_private.signing_invitation_observations';
  stamp constant text := 'opencharter_private.stamp_signing_invitation_dispatch_transaction()';
  prepare constant text := 'opencharter_private.prepare_signing_invitation_observation()';
  signature constant text := '(uuid, uuid, uuid, uuid, bigint, integer, uuid, uuid, text, uuid, uuid)';
  db_role text;
begin
  perform pg_temp.assert_signing_claim((select relrowsecurity and relforcerowsecurity
    from pg_catalog.pg_class where oid = table_name::regclass), 'observation RLS is enabled and forced');
  perform pg_temp.assert_signing_claim((select count(*) = 4
    and array_agg(p.polcmd::text order by p.polcmd) filter (
      where p.polpermissive and p.polroles = array[0::oid]
        and pg_get_expr(p.polqual, p.polrelid) is not distinct from
          case when p.polcmd in ('d', 'r', 'w') then 'false' end
        and pg_get_expr(p.polwithcheck, p.polrelid) is not distinct from
          case when p.polcmd in ('a', 'w') then 'false' end
    ) = array['a', 'd', 'r', 'w']
    from pg_catalog.pg_policy as p where p.polrelid = table_name::regclass),
    'observation policies explicitly deny all four operations');
  perform pg_temp.assert_signing_claim((select count(*) = 3 from pg_catalog.pg_trigger
    where tgrelid = table_name::regclass and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and (
        (tgfoid = prepare::regprocedure and tgtype = 1 + 2 + 4)
        or (tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure and tgtype in (1 + 2 + 8 + 16, 2 + 32))
      )), 'observation trigger guards cover insertion, row changes and whole-table removal');
  perform pg_temp.assert_signing_claim((select count(*) = 1 from pg_catalog.pg_trigger
    where tgrelid = 'opencharter_private.signing_invitation_dispatch_attempts'::regclass
      and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = stamp::regprocedure and tgtype = 1 + 2 + 4),
    'dispatches always record trusted top-level transaction evidence');

  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_signing_claim(not has_table_privilege(db_role, table_name,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      and not has_any_column_privilege(db_role, table_name, 'SELECT, INSERT, UPDATE, REFERENCES')
      and not has_function_privilege(db_role, stamp, 'EXECUTE')
      and not has_function_privilege(db_role, prepare, 'EXECUTE')
      and not has_function_privilege(db_role,
        'opencharter_private.lock_signing_invitation_observation_origin(uuid, uuid, uuid, uuid, bigint, integer)', 'EXECUTE')
      and not has_function_privilege(db_role,
        'opencharter_private.record_initial_signing_invitation_observation' || signature, 'EXECUTE')
      and not has_function_privilege(db_role,
        'opencharter_private.find_initial_signing_invitation_observation' || signature, 'EXECUTE'),
      db_role || ' has no effective observation or transaction stamp rights');
  end loop;
end;
$observation_metadata$;
