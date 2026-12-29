-- Populated checks run only on the network-free T160 fixture.
do $initial_code_metadata$
declare
  table_name constant text := 'opencharter_private.signing_initial_code_work';
  db_role text;
begin
  perform pg_temp.assert_signing_claim((select relrowsecurity and relforcerowsecurity
    from pg_catalog.pg_class where oid = table_name::regclass), 'code work RLS is enabled and forced');
  perform pg_temp.assert_signing_claim((select count(*) = 4
    and array_agg(p.polcmd::text order by p.polcmd) filter (
      where p.polpermissive and p.polroles = array[0::oid]
        and pg_get_expr(p.polqual, p.polrelid) is not distinct from
          case when p.polcmd in ('d', 'r', 'w') then 'false' end
        and pg_get_expr(p.polwithcheck, p.polrelid) is not distinct from
          case when p.polcmd in ('a', 'w') then 'false' end
    ) = array['a', 'd', 'r', 'w']
    from pg_catalog.pg_policy as p where p.polrelid = table_name::regclass),
    'code work policies explicitly deny all four operations');
  perform pg_temp.assert_signing_claim((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = table_name::regclass and tgenabled = 'A' and not tgisinternal
      and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
      and tgtype in (1 + 2 + 8 + 16, 2 + 32)), 'code work history guards are unconditional');
  perform pg_temp.assert_signing_claim((select count(*) = 2 from pg_catalog.pg_constraint
    where contype = 'f' and convalidated and not condeferrable and (
      (conrelid = table_name::regclass and confrelid = 'opencharter_private.signing_guest_challenges'::regclass)
      or (confrelid = table_name::regclass and conrelid = 'opencharter_private.signing_guest_challenges'::regclass)
    )), 'code work and challenge have immediate reciprocal foreign keys');
  perform pg_temp.assert_signing_claim((select count(*) = 1 from pg_catalog.pg_trigger
    where tgrelid = 'opencharter_private.signing_guest_challenges'::regclass and tgenabled = 'A'
      and tgqual is null and tgnargs = 0 and not tgisinternal and tgtype = 1 + 2 + 16
      and tgfoid = 'opencharter_private.guard_signing_guest_challenge_initial_code()'::regprocedure),
    'the challenge code operation marker cannot change');
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_signing_claim(not has_table_privilege(db_role, table_name,
      'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
      and not has_any_column_privilege(db_role, table_name, 'SELECT, INSERT, UPDATE, REFERENCES')
      and not has_function_privilege(db_role, 'opencharter_private.guard_signing_guest_challenge_initial_code()', 'EXECUTE')
      and not has_function_privilege(db_role, 'opencharter_private.stamp_signing_initial_code_work()', 'EXECUTE')
      and not has_function_privilege(db_role, 'opencharter_private.check_inserted_signing_initial_code_work()', 'EXECUTE'),
      db_role || ' has no effective code work or guard privileges');
  end loop;
end;
$initial_code_metadata$;
