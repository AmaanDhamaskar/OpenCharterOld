do $code_flow_metadata$
declare
  flows constant regclass := 'opencharter_private.signing_guest_code_flows';
  admissions constant regclass := 'opencharter_private.signing_guest_code_admissions';
  relation regclass;
  helper constant regprocedure := 'opencharter_private.assign_initial_signing_guest_code_flow(
    uuid, text, text, uuid, bigint, uuid, uuid, uuid, uuid, uuid, uuid, jsonb)';
  routines regprocedure[] := array[
    helper, 'opencharter_private.lock_signing_guest_code_flow_inputs(uuid, uuid, uuid)'::regprocedure,
    'opencharter_private.admit_initial_signing_guest_code_flow(
      uuid, uuid, uuid, uuid, uuid, text, uuid, bigint, text, bigint, text, text, uuid, bigint, integer, integer,
      uuid, uuid, uuid)'::regprocedure,
    'opencharter_private.check_signing_guest_code_admission()'::regprocedure,
    'opencharter_private.close_signing_guest_code_admission()'::regprocedure,
    'opencharter_private.install_signing_guest_code_flow()'::regprocedure,
    'opencharter_private.guard_signing_guest_start()'::regprocedure
  ];
  db_role text;
  routine regprocedure;
begin
  foreach relation in array array[flows, admissions] loop
    if not (select c.relrowsecurity and c.relforcerowsecurity
        and not exists (
          select 1 from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) as a
          where a.grantee <> c.relowner
        )
      from pg_catalog.pg_class as c where c.oid = relation)
      or not (select count(*) = 4
        and array_agg(p.polcmd::text order by p.polcmd) filter (
          where p.polpermissive and p.polroles = array[0::oid]
            and pg_get_expr(p.polqual, p.polrelid) is not distinct from
              case when p.polcmd in ('d', 'r', 'w') then 'false' end
            and pg_get_expr(p.polwithcheck, p.polrelid) is not distinct from
              case when p.polcmd in ('a', 'w') then 'false' end
        ) = array['a', 'd', 'r', 'w']
        from pg_catalog.pg_policy as p where p.polrelid = relation)
    then
      raise exception 'Guest code flow requires forced RLS and four explicit deny policies';
    end if;

    foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
      if has_table_privilege(db_role, relation, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
        or has_any_column_privilege(db_role, relation, 'SELECT, INSERT, UPDATE, REFERENCES')
      then
        raise exception 'Guest code flow has unexpected effective table privileges';
      end if;
    end loop;
  end loop;

  if not (select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = flows and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
      and tgtype in (1 + 2 + 8 + 16, 2 + 32))
    or not (select count(*) = 1 from pg_catalog.pg_trigger
      where tgrelid = flows and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
        and tgfoid = 'opencharter_private.install_signing_guest_code_flow()'::regprocedure and tgtype = 1 + 4)
  then
    raise exception 'Guest code flow must always enforce assignment and history guards';
  end if;

  if not (select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = admissions and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
      and tgtype in (1 + 2 + 16, 2 + 32))
    or not (select count(*) = 2 from pg_catalog.pg_trigger
      where tgrelid = admissions and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
        and tgfoid = 'opencharter_private.close_signing_guest_code_admission()'::regprocedure
        and ((tgtype = 1 + 4 and tgdeferrable and tginitdeferred and tgconstraint <> 0)
          or (tgtype = 1 + 2 + 8 and not tgdeferrable)))
    or not (select count(*) = 2 from pg_catalog.pg_constraint as c
      where c.conrelid = admissions and c.contype = 'f' and c.convalidated and not c.condeferrable
        and c.confrelid in ('opencharter_private.signing_guest_invitations'::regclass,
          'opencharter_private.signing_guest_starts'::regclass)
        and cardinality(c.conkey) = 2
        and (select attname from pg_catalog.pg_attribute
          where attrelid = c.conrelid and attnum = c.conkey[1]) = 'company_id'
        and (select attname from pg_catalog.pg_attribute
          where attrelid = c.confrelid and attnum = c.confkey[1]) = 'company_id')
    or not (select count(*) = 2 from pg_catalog.pg_trigger
      where tgenabled = 'A' and not tgisinternal and tgnargs = 0
        and tgfoid = 'opencharter_private.check_signing_guest_code_admission()'::regprocedure
        and ((tgrelid = 'opencharter_private.signing_initial_code_work'::regclass and tgtype = 1 + 4)
          or (tgrelid = 'opencharter_private.signing_guest_invitations'::regclass and tgtype = 1 + 16)))
  then
    raise exception 'Guest code admission requires tenant keys and always-on transition and history guards';
  end if;

  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    foreach routine in array routines loop
      if has_function_privilege(db_role, routine, 'EXECUTE') then
        raise exception 'Guest code flow has an unexpected effective routine grant';
      end if;
    end loop;
  end loop;

  if (select count(*) from pg_catalog.pg_proc as p
    where p.oid = any(routines) and not p.prosecdef and p.provolatile = 'v'
      and p.proconfig = array['search_path=pg_catalog, pg_temp']
      and not exists (
        select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
        where a.grantee <> p.proowner and a.privilege_type = 'EXECUTE'
      )) <> cardinality(routines)
  then
    raise exception 'Guest code flow routines must be invoker-only with fixed resolution and no execution grants';
  end if;
end;
$code_flow_metadata$;
