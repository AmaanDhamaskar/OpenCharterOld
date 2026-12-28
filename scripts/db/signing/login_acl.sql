-- Run with a pinned pg_catalog search path. The installer supplies the trusted
-- manifest as local session data. No command is executed during this check.
do $signing_login_acl$
declare
  manifest_text text := current_setting('opencharter.signing_login_acl_manifest', true);
  manifest jsonb;
  lanes constant text[] := array['member', 'guest', 'effect', 'issuer', 'control'];
  lane_name text;
  lane jsonb;
  command jsonb;
  login_role oid;
  private_schema oid;
  command_oid oid;
  checked_roles oid[] := '{}';
  checked_commands oid[] := '{}';
  lane_commands oid[];
  -- PostgreSQL 17 reserves the OIDs below this range for bootstrap and initdb.
  first_normal_oid constant oid := 16384;
  phase text := 'manifest';
begin
  if current_setting('server_version_num')::integer / 10000 <> 17
    or pg_is_in_recovery()
    or octet_length(manifest_text) not between 1 and 65536
    or (manifest_text is json object with unique keys) is not true
  then
    raise exception 'Signing login ACL check rejected' using errcode = 'OC122';
  end if;

  manifest := manifest_text::jsonb;
  if manifest - array['database', 'lanes'] <> '{}'::jsonb
    or jsonb_typeof(manifest->'database') is distinct from 'string'
    or (manifest->>'database') <> current_database()::text
    or jsonb_typeof(manifest->'lanes') is distinct from 'object'
  then
    raise exception 'Signing login ACL check rejected' using errcode = 'OC122';
  end if;
  if not ((manifest->'lanes') ?& lanes) or (manifest->'lanes') - lanes <> '{}'::jsonb then
    raise exception 'Signing login ACL check rejected' using errcode = 'OC122';
  end if;

  foreach lane_name in array lanes loop
    phase := 'lane-shape';
    lane := manifest->'lanes'->lane_name;
    if jsonb_typeof(lane) is distinct from 'object'
      or lane - array['login', 'schema', 'commands'] <> '{}'::jsonb
      or jsonb_typeof(lane->'login') is distinct from 'string'
      or jsonb_typeof(lane->'schema') is distinct from 'string'
      or jsonb_typeof(lane->'commands') is distinct from 'array'
    then
      raise exception 'Signing login ACL check rejected' using errcode = 'OC122';
    end if;

    phase := 'identity';
    -- Compare catalog names as text so a long name cannot silently truncate.
    select r.oid into login_role
    from pg_roles r
    where r.rolname::text = lane->>'login'
      and r.oid >= first_normal_oid and r.rolcanlogin
      and not (r.rolsuper or r.rolcreatedb or r.rolcreaterole
        or r.rolreplication or r.rolbypassrls or r.rolinherit);
    if login_role is null or login_role = any(checked_roles)
      or exists (
        select 1 from pg_auth_members m
        where login_role in (m.roleid, m.member)
      )
      or exists (
        select 1 from pg_shdepend d
        where d.refclassid = 'pg_authid'::regclass and d.refobjid = login_role
          and d.deptype = 'o'
      )
    then
      raise exception 'Signing login ACL check rejected' using errcode = 'OC122';
    end if;
    checked_roles := array_append(checked_roles, login_role);

    phase := 'database';
    if exists (
      select 1 from pg_database d
      where d.datdba = login_role
        or has_database_privilege(login_role, d.oid, 'CREATE, TEMP, CONNECT WITH GRANT OPTION')
        or (d.datname = current_database()
          and not has_database_privilege(login_role, d.oid, 'CONNECT'))
        or (d.datname <> current_database() and d.datallowconn
          and has_database_privilege(login_role, d.oid, 'CONNECT'))
    ) then
      raise exception 'Signing login ACL check rejected' using errcode = 'OC122';
    end if;

    phase := 'schema';
    select n.oid into private_schema
    from pg_namespace n
    where n.nspname::text = lane->>'schema'
      and n.oid >= first_normal_oid
      and n.nspname not in ('public', 'information_schema')
      and left(n.nspname, 3) <> 'pg_'
      and not exists (select 1 from pg_extension e where e.extnamespace = n.oid);
    if private_schema is null
      or not has_schema_privilege(login_role, private_schema, 'USAGE')
      or has_schema_privilege('public', private_schema, 'USAGE')
      or exists (
        select 1 from pg_namespace n
        where has_schema_privilege(login_role, n.oid, 'CREATE, USAGE WITH GRANT OPTION')
          or (n.oid <> private_schema and n.nspname <> 'pg_catalog'
            and has_schema_privilege(login_role, n.oid, 'USAGE'))
      )
    then
      raise exception 'Signing login ACL check rejected' using errcode = 'OC122';
    end if;

    phase := 'command';
    lane_commands := '{}';
    for command in select value from jsonb_array_elements(lane->'commands') loop
      if jsonb_typeof(command) is distinct from 'object'
        or command - array['name', 'argumentTypes'] <> '{}'::jsonb
        or jsonb_typeof(command->'name') is distinct from 'string'
        or jsonb_typeof(command->'argumentTypes') is distinct from 'array'
      then
        raise exception 'Signing login ACL check rejected' using errcode = 'OC122';
      end if;

      select p.oid into command_oid
      from pg_proc p
      where p.pronamespace = private_schema and p.proname::text = command->>'name'
        and p.prokind = 'f' and p.provariadic = 0 and p.pronargdefaults = 0
        and not exists (
          select 1 from pg_depend d
          where d.classid = 'pg_proc'::regclass and d.objid = p.oid
            and d.refclassid = 'pg_extension'::regclass
        )
        and command->'argumentTypes' = (
          select coalesce(
            jsonb_agg(format('%I.%I', n.nspname, t.typname) order by arg.position),
            '[]'::jsonb
          )
          from unnest(p.proargtypes) with ordinality as arg(type_oid, position)
          join pg_type t on t.oid = arg.type_oid
          join pg_namespace n on n.oid = t.typnamespace
        );
      if command_oid is null or command_oid = any(checked_commands)
        or not has_function_privilege(login_role, command_oid, 'EXECUTE')
        or has_function_privilege('public', command_oid, 'EXECUTE')
      then
        raise exception 'Signing login ACL check rejected' using errcode = 'OC122';
      end if;
      checked_commands := array_append(checked_commands, command_oid);
      lane_commands := array_append(lane_commands, command_oid);
    end loop;

    phase := 'object-access';
    -- With ownership and memberships excluded, the only effective routine,
    -- relation or column ACL entries are the login's own entries and PUBLIC.
    -- Check routines in every schema. Indirect routine references can bypass
    -- schema name lookup. Also check direct relation and column grants even
    -- without schema USAGE. Compare all pg_catalog grants against the initdb
    -- PUBLIC baseline because PostgreSQL searches pg_catalog implicitly.
    if exists (
      with object_acls as (
        select 'pg_proc'::regclass as class_id, p.oid as object_id,
          0 as sub_id, p.pronamespace as schema_id,
          coalesce(p.proacl, acldefault('f', p.proowner)) as acl,
          acldefault('f', p.proowner) as fallback_initial_acl,
          p.proname in ('lo_creat', 'lo_create', 'lo_from_bytea', 'lo_import') as creates_large_object
        from pg_proc p
        union all
        select 'pg_class'::regclass, c.oid, 0, c.relnamespace,
          c.relacl, null::aclitem[], false
        from pg_class c
        where c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
        union all
        select 'pg_class'::regclass, c.oid, a.attnum, c.relnamespace,
          a.attacl, null::aclitem[], false
        from pg_attribute a
        join pg_class c on c.oid = a.attrelid
        where c.relkind in ('r', 'p', 'v', 'm', 'f')
          and a.attnum <> 0 and not a.attisdropped and a.attacl is not null
      )
      select 1
      from object_acls o
      join pg_namespace n on n.oid = o.schema_id
      cross join lateral aclexplode(o.acl) acl
      where acl.grantee in (0, login_role)
        and (
          acl.is_grantable
          or (
            (
              o.class_id = 'pg_proc'::regclass
              or n.nspname = 'pg_catalog'
              or has_schema_privilege(login_role, n.oid, 'USAGE')
              or acl.grantee = login_role
            )
            and not (o.class_id = 'pg_proc'::regclass and o.object_id = any(lane_commands))
            and not (
              n.nspname = 'pg_catalog' and n.oid < first_normal_oid
              and o.object_id < first_normal_oid
              and not o.creates_large_object
              and acl.privilege_type in ('EXECUTE', 'SELECT')
              and not exists (
                select 1 from pg_depend d
                where d.classid = o.class_id and d.objid = o.object_id
                  and d.refclassid = 'pg_extension'::regclass
              )
              and exists (
                select 1
                from aclexplode(coalesce(
                  (select i.initprivs from pg_init_privs i
                    where i.classoid = o.class_id and i.objoid = o.object_id
                      and i.objsubid = o.sub_id and i.privtype = 'i'),
                  o.fallback_initial_acl
                )) initial
                where initial.grantee = 0 and initial.privilege_type = acl.privilege_type
              )
            )
          )
        )
    ) then
      raise exception 'Signing login ACL check rejected' using errcode = 'OC122';
    end if;

    phase := 'independent-access';
    -- These ACL-bearing objects can confer access or server powers without
    -- resolving a relation or function name through its schema.
    if exists (
      with independent_acls as (
        select spcacl as acl, true as deny_usage from pg_tablespace
        union all select paracl, true from pg_parameter_acl
        union all select fdwacl, true from pg_foreign_data_wrapper
        union all select srvacl, true from pg_foreign_server
        union all select lomacl, true from pg_largeobject_metadata
        union all select coalesce(lanacl, acldefault('l', lanowner)), oid >= first_normal_oid
          from pg_language
        union all select typacl, false from pg_type
      )
      select 1
      from independent_acls i
      cross join lateral aclexplode(i.acl) acl
      where acl.grantee in (0, login_role)
        and (acl.is_grantable or i.deny_usage)
    ) then
      raise exception 'Signing login ACL check rejected' using errcode = 'OC122';
    end if;
  end loop;
exception
  when sqlstate 'OC122' then
    raise exception 'Signing login ACL check rejected'
      using errcode = 'OC122', detail = 'Signing login ACL phase ' || phase;
  when others then
    raise exception 'Signing login ACL check could not complete'
      using errcode = 'OC123', detail = 'Signing login ACL phase ' || phase || ' SQLSTATE ' || SQLSTATE;
end;
$signing_login_acl$;
\echo Signing login ACL checks complete.
