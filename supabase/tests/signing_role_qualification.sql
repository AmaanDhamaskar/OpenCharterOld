-- Run inside the isolated database suite. The fixture has its own subtransaction.
do $qualification$
declare
  runner constant name := session_user;
  runner_role constant name := current_user;
  original_path constant text := current_setting('search_path');
  original_row_security constant text := current_setting('row_security');
  original_claims constant text := current_setting('request.jwt.claims', true);
  original_company constant text := current_setting('opencharter.signing_company', true);
  home constant uuid := 'c1020000-0000-4000-8000-000000000001';
  away constant uuid := 'c1020000-0000-4000-8000-000000000002';
  shared_selector constant uuid := 'c1020000-0000-4000-8000-000000000011';
  away_selector constant uuid := 'c1020000-0000-4000-8000-000000000012';
  failure_selector constant uuid := 'c1020000-0000-4000-8000-000000000013';
  good_call constant bytea := convert_to(shared_selector::text || '1', 'UTF8');
  failed_call constant bytea := convert_to(failure_selector::text || '0', 'UTF8');
  fixture_roles constant text[] := array[
    'oc_t102_owner', 'oc_t102_call', 'oc_t102_other', 'oc_t102_execute', 'oc_t102_scope', 'oc_t102_lock'
  ];
  dml_templates constant text[] := array[
    'select company_id from oc_t102.%I',
    'insert into oc_t102.%I (company_id) values ($1)',
    'update oc_t102.%I set company_id = $1 where company_id = $1',
    'delete from oc_t102.%I where company_id = $1'
  ];
  table_privileges constant text := 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN';
  column_privileges constant text := 'SELECT, INSERT, UPDATE, REFERENCES';
  sequence_privileges constant text := 'USAGE, SELECT, UPDATE';
  stage text := 'fixture preflight';
  principal text;
  relation_name text;
  statement_template text;
  public_temp boolean;
  public_connect boolean;
  public_schema_create boolean;
  default_execute boolean;
  callable_routines integer;
  writable_namespaces integer;
  reachable_relations integer;
  reachable_sequences integer;
  result_count integer;
  fixture_ran boolean := false;
begin
  if to_regnamespace('oc_t102') is not null
    or exists (select 1 from pg_roles where rolname::text = any (fixture_roles))
  then
    raise exception 'Signing role qualification fixture name is occupied';
  end if;

  begin
    if current_setting('server_version_num')::integer not between 170000 and 179999 then
      raise exception 'Signing role qualification requires PostgreSQL 17';
    end if;

    set local row_security = on;
    stage := 'ACL inventory';
    create role oc_t102_call nologin nosuperuser nocreatedb nocreaterole noreplication noinherit nobypassrls;
    create schema oc_t102;
    create function oc_t102.default_execute_probe() returns boolean
      language sql set search_path = pg_catalog, pg_temp as 'select true';

    -- A fresh unprivileged, membership-free role sees PUBLIC plus any explicit grants.
    select
      coalesce(bool_or(acl.privilege_type = 'TEMPORARY'), false),
      coalesce(bool_or(acl.privilege_type = 'CONNECT'), false)
    into public_temp, public_connect
    from pg_database d
    cross join lateral aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) acl
    where d.datname = current_database() and acl.grantee = 0;
    public_schema_create := has_schema_privilege('oc_t102_call', 'public', 'CREATE');
    default_execute := has_function_privilege('oc_t102_call', 'oc_t102.default_execute_probe()', 'EXECUTE');

    select count(*) into writable_namespaces
    from pg_namespace n
    where n.nspname !~ '^pg_(toast|temp)' and has_schema_privilege('oc_t102_call', n.oid, 'CREATE');
    select count(*) into callable_routines
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname <> 'oc_t102' and n.nspname <> 'pg_catalog'
      and has_schema_privilege('oc_t102_call', n.oid, 'USAGE')
      and has_function_privilege('oc_t102_call', p.oid, 'EXECUTE');
    select count(*) filter (where c.relkind <> 'S'), count(*) filter (where c.relkind = 'S')
    into reachable_relations, reachable_sequences
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
      and n.nspname not in ('pg_catalog', 'information_schema', 'oc_t102')
      and has_schema_privilege('oc_t102_call', n.oid, 'USAGE')
      and case when c.relkind = 'S' then has_sequence_privilege('oc_t102_call', c.oid, sequence_privileges)
        else has_table_privilege('oc_t102_call', c.oid, table_privileges)
          or has_any_column_privilege('oc_t102_call', c.oid, column_privileges)
      end;

    if has_database_privilege('oc_t102_call', current_database(), 'TEMP') is distinct from public_temp
      or has_database_privilege('oc_t102_call', current_database(), 'CONNECT') is distinct from public_connect
      or exists (select 1 from pg_auth_members where member = 'oc_t102_call'::regrole)
    then
      raise exception 'Signing role qualification unexpected effective database ACL';
    end if;
    raise notice 'Signing role inventory: PostgreSQL %, PUBLIC CONNECT %, PUBLIC TEMP %, database CREATE %, public schema CREATE %, default routine EXECUTE %, creatable schemas %, callable non-catalog routines %, reachable application relations %, reachable application sequences %',
      current_setting('server_version'), public_connect, public_temp,
      has_database_privilege('oc_t102_call', current_database(), 'CREATE'), public_schema_create,
      default_execute, writable_namespaces, callable_routines, reachable_relations, reachable_sequences;
    revoke execute on function oc_t102.default_execute_probe() from public;
    if has_function_privilege('oc_t102_call', 'oc_t102.default_execute_probe()', 'EXECUTE') then
      raise exception 'Signing role qualification routine EXECUTE remains effective';
    end if;

    -- PostgreSQL requires a superuser-authenticated session to emulate a different session_user.
    -- A SET ROLE-only run would leave session_user pointing at the test runner.
    if not exists (select 1 from pg_roles where rolname = runner and rolsuper) then
      raise notice 'Signing role qualification blocked: the isolated runner lacks superuser-authenticated SET SESSION AUTHORIZATION';
      raise exception 'Roll back signing role qualification fixtures' using errcode = 'OC102';
    end if;

    stage := 'fixture grants and policies';
    create role oc_t102_owner nologin nosuperuser nocreatedb nocreaterole noreplication noinherit nobypassrls;
    create role oc_t102_other nologin nosuperuser nocreatedb nocreaterole noreplication noinherit nobypassrls;
    create role oc_t102_execute nologin nosuperuser nocreatedb nocreaterole noreplication noinherit nobypassrls;
    create role oc_t102_scope nologin nosuperuser nocreatedb nocreaterole noreplication noinherit nobypassrls;
    create role oc_t102_lock nologin nosuperuser nocreatedb nocreaterole noreplication noinherit nobypassrls;
    alter schema oc_t102 owner to oc_t102_owner;
    revoke all on schema oc_t102 from public;
    grant usage on schema oc_t102 to oc_t102_call, oc_t102_other, oc_t102_execute, oc_t102_scope, oc_t102_lock;

    create table oc_t102.binding (
      company_id uuid not null,
      call_login name primary key
    );
    create table oc_t102.context (
      company_id uuid not null,
      resource_id uuid not null,
      call_login name not null,
      backend_pid integer not null,
      transaction_id xid8 not null,
      operation text not null check (operation = 'accept'),
      verified boolean not null default false,
      primary key (backend_pid, transaction_id)
    );
    create table oc_t102.parent (
      company_id uuid not null,
      resource_id uuid not null,
      lock_column boolean not null default true,
      primary key (company_id, resource_id)
    );
    create table oc_t102.effect (
      company_id uuid not null,
      resource_id uuid not null,
      accepted boolean not null default true check (accepted),
      primary key (company_id, resource_id)
    );
    foreach relation_name in array array['binding', 'context', 'parent', 'effect'] loop
      execute format('alter table oc_t102.%I owner to oc_t102_owner', relation_name);
      execute format('alter table oc_t102.%I enable row level security', relation_name);
      execute format('alter table oc_t102.%I force row level security', relation_name);
      execute format('revoke all on oc_t102.%I from public', relation_name);
    end loop;

    insert into oc_t102.binding values (home, 'oc_t102_call');
    insert into oc_t102.parent (company_id, resource_id)
      values (home, shared_selector), (away, shared_selector), (away, away_selector), (home, failure_selector);
    insert into oc_t102.effect (company_id, resource_id) values (away, shared_selector);
    -- Negative controls deliberately stored by the fixture provisioner only.
    insert into oc_t102.context (company_id, resource_id, call_login, backend_pid, transaction_id, operation) values
      (home, shared_selector, 'oc_t102_call', -1, pg_current_xact_id(), 'accept'),
      (home, shared_selector, 'oc_t102_call', pg_backend_pid(), '1'::xid8, 'accept');

    grant select (company_id, call_login) on oc_t102.binding to oc_t102_scope;
    create policy binding_read on oc_t102.binding for select to oc_t102_scope using (call_login = session_user);
    create policy binding_insert on oc_t102.binding for insert with check (false);
    create policy binding_update on oc_t102.binding for update using (false) with check (false);
    create policy binding_delete on oc_t102.binding for delete using (false);

    grant select, insert, delete, update (verified) on oc_t102.context to oc_t102_scope;
    create policy context_read on oc_t102.context for select to oc_t102_scope using (
      call_login = session_user and backend_pid = pg_backend_pid() and transaction_id = pg_current_xact_id_if_assigned()
    );
    create policy context_insert on oc_t102.context for insert to oc_t102_scope with check (
      call_login = session_user and backend_pid = pg_backend_pid() and transaction_id = pg_current_xact_id()
      and not verified and company_id = (select b.company_id from oc_t102.binding b where b.call_login = session_user)
    );
    create policy context_update on oc_t102.context for update to oc_t102_scope using (
      call_login = session_user and backend_pid = pg_backend_pid() and transaction_id = pg_current_xact_id_if_assigned()
      and not verified
    ) with check (
      call_login = session_user and backend_pid = pg_backend_pid() and transaction_id = pg_current_xact_id_if_assigned()
      and verified
    );
    create policy context_delete on oc_t102.context for delete to oc_t102_scope using (
      call_login = session_user and backend_pid = pg_backend_pid() and transaction_id = pg_current_xact_id_if_assigned()
    );

    create function oc_t102.in_scope(p_company_id uuid, p_resource_id uuid, p_verified boolean)
      returns boolean
      language sql stable security definer set search_path = pg_catalog, pg_temp as $fn$
      select exists (
        select 1 from oc_t102.context c
        where c.company_id = p_company_id and c.resource_id = p_resource_id and c.operation = 'accept'
          and c.verified = p_verified
          and c.call_login = session_user and c.backend_pid = pg_backend_pid()
          and c.transaction_id = pg_current_xact_id_if_assigned()
      );
    $fn$;
    alter function oc_t102.in_scope(uuid, uuid, boolean) owner to oc_t102_scope;
    revoke all on function oc_t102.in_scope(uuid, uuid, boolean) from public;
    grant execute on function oc_t102.in_scope(uuid, uuid, boolean) to oc_t102_execute, oc_t102_lock;

    create function oc_t102.open_scope(p_resource_id uuid) returns uuid
      language sql security definer set search_path = pg_catalog, pg_temp as $fn$
      insert into oc_t102.context (company_id, resource_id, call_login, backend_pid, transaction_id, operation)
      select b.company_id, p_resource_id, session_user, pg_backend_pid(), pg_current_xact_id(), 'accept'
      from oc_t102.binding b
      where b.call_login = session_user
      returning company_id;
    $fn$;
    alter function oc_t102.open_scope(uuid) owner to oc_t102_scope;
    revoke all on function oc_t102.open_scope(uuid) from public;
    grant execute on function oc_t102.open_scope(uuid) to oc_t102_execute;

    create function oc_t102.verify_scope(p_company_id uuid, p_resource_id uuid) returns boolean
      language sql security definer set search_path = pg_catalog, pg_temp as $fn$
      with verified_scope as (
        update oc_t102.context c set verified = true
        where c.company_id = p_company_id and c.resource_id = p_resource_id and c.operation = 'accept'
          and c.call_login = session_user and c.backend_pid = pg_backend_pid()
          and c.transaction_id = pg_current_xact_id_if_assigned() and not c.verified
        returning 1
      )
      select count(*) = 1 from verified_scope;
    $fn$;
    alter function oc_t102.verify_scope(uuid, uuid) owner to oc_t102_scope;
    revoke all on function oc_t102.verify_scope(uuid, uuid) from public;
    grant execute on function oc_t102.verify_scope(uuid, uuid) to oc_t102_execute;

    create function oc_t102.close_scope(p_company_id uuid, p_resource_id uuid) returns boolean
      language sql security definer set search_path = pg_catalog, pg_temp as $fn$
      with cleared as (
        delete from oc_t102.context c
        where c.company_id = p_company_id and c.resource_id = p_resource_id and c.operation = 'accept'
          and c.call_login = session_user and c.backend_pid = pg_backend_pid()
          and c.transaction_id = pg_current_xact_id_if_assigned()
        returning 1
      )
      select count(*) = 1 from cleared;
    $fn$;
    alter function oc_t102.close_scope(uuid, uuid) owner to oc_t102_scope;
    revoke all on function oc_t102.close_scope(uuid, uuid) from public;
    grant execute on function oc_t102.close_scope(uuid, uuid) to oc_t102_execute;

    grant select (company_id, resource_id) on oc_t102.parent to oc_t102_lock;
    create policy parent_read on oc_t102.parent for select to oc_t102_lock
      using (oc_t102.in_scope(company_id, resource_id, false));
    create policy parent_insert on oc_t102.parent for insert with check (false);
    create policy parent_update on oc_t102.parent for update to oc_t102_lock
      using (oc_t102.in_scope(company_id, resource_id, false)) with check (false);
    create policy parent_delete on oc_t102.parent for delete using (false);

    stage := 'shared parent lock privilege';
    set local role oc_t102_lock;
    begin
      perform 1 from oc_t102.parent where company_id = home and resource_id = shared_selector for share;
      raise exception 'Expected locking without UPDATE privilege to fail';
    exception when insufficient_privilege then
      null;
    end;
    set local role none;
    grant update (lock_column) on oc_t102.parent to oc_t102_lock;

    create function oc_t102.lock_parent(p_company_id uuid, p_resource_id uuid) returns boolean
      language plpgsql security definer set search_path = pg_catalog, pg_temp as $fn$
    begin
      perform 1 from oc_t102.parent p
      where p.company_id = p_company_id and p.resource_id = p_resource_id
      for share;
      if not found then
        return false;
      end if;
      -- Test the policy behind the lock-only column grant while the row is visible.
      begin
        update oc_t102.parent p set lock_column = false
        where p.company_id = p_company_id and p.resource_id = p_resource_id;
        return false;
      exception when insufficient_privilege then
        return true;
      end;
    end;
    $fn$;
    alter function oc_t102.lock_parent(uuid, uuid) owner to oc_t102_lock;
    revoke all on function oc_t102.lock_parent(uuid, uuid) from public;
    grant execute on function oc_t102.lock_parent(uuid, uuid) to oc_t102_execute;

    grant select (company_id, resource_id, accepted), insert (company_id, resource_id),
      update (accepted) on oc_t102.effect to oc_t102_execute;
    create policy effect_read on oc_t102.effect for select to oc_t102_execute
      using (oc_t102.in_scope(company_id, resource_id, true));
    create policy effect_insert on oc_t102.effect for insert to oc_t102_execute
      with check (oc_t102.in_scope(company_id, resource_id, true));
    create policy effect_update on oc_t102.effect for update to oc_t102_execute
      using (oc_t102.in_scope(company_id, resource_id, true)) with check (oc_t102.in_scope(company_id, resource_id, true));
    create policy effect_delete on oc_t102.effect for delete using (false);

    create function oc_t102.accept(p_request bytea) returns text
      language plpgsql security definer set search_path = pg_catalog, pg_temp as $fn$
    declare
      target_company uuid;
      target_resource uuid;
      checking_write boolean := false;
    begin
      if octet_length(p_request) is distinct from 37 or get_byte(p_request, 36) not in (48, 49) then
        return 'denied';
      end if;
      target_resource := convert_from(substring(p_request from 1 for 36), 'UTF8')::uuid;
      target_company := oc_t102.open_scope(target_resource);
      if target_company is null or oc_t102.in_scope(target_company, target_resource, true) then
        raise exception 'Signing qualification denied' using errcode = 'OC104';
      end if;
      if not oc_t102.lock_parent(target_company, target_resource) then
        raise exception 'Signing qualification denied' using errcode = 'OC104';
      end if;
      if not oc_t102.verify_scope(target_company, target_resource) then
        raise exception 'Signing qualification denied' using errcode = 'OC104';
      end if;

      insert into oc_t102.effect (company_id, resource_id) values (target_company, target_resource);
      -- The negative input trips a native CHECK after the first write.
      checking_write := true;
      update oc_t102.effect set accepted = get_byte(p_request, 36) = 49
      where company_id = target_company and resource_id = target_resource;
      if not found then
        raise exception 'Signing qualification denied' using errcode = 'OC104';
      end if;
      if not oc_t102.close_scope(target_company, target_resource) then
        raise exception 'Signing qualification denied' using errcode = 'OC104';
      end if;
      if oc_t102.in_scope(target_company, target_resource, true)
        or oc_t102.in_scope(target_company, target_resource, false)
      then
        raise exception 'Signing qualification denied' using errcode = 'OC104';
      end if;
      return 'accepted';
    exception
      when check_violation then
        -- A closed synthetic outcome proves the rejection happened after the insert.
        if checking_write then
          return 'write_rejected';
        end if;
        return 'denied';
      when others then
        return 'denied';
    end;
    $fn$;
    alter function oc_t102.accept(bytea) owner to oc_t102_execute;
    revoke all on function oc_t102.accept(bytea) from public;
    grant execute on function oc_t102.accept(bytea) to oc_t102_call;

    stage := 'role and RLS inventory';
    if exists (
      select 1 from pg_roles r
      where r.rolname::text = any (fixture_roles)
        and (r.rolcanlogin or r.rolsuper or r.rolbypassrls or r.rolcreaterole
          or r.rolcreatedb or r.rolreplication or r.rolinherit
          or exists (select 1 from pg_auth_members m where m.member = r.oid))
    ) or exists (
      select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'oc_t102' and c.relkind = 'r'
        and (not c.relrowsecurity or not c.relforcerowsecurity or c.relowner <> 'oc_t102_owner'::regrole
          or (select count(distinct polcmd) from pg_policy where polrelid = c.oid and polcmd <> '*') <> 4)
    ) then
      raise exception 'Signing role qualification fixture permissions are inconsistent';
    end if;
    foreach principal in array array['anon', 'authenticated', 'authenticator', 'service_role'] loop
      if has_schema_privilege(principal, 'oc_t102', 'USAGE')
        or has_function_privilege(principal, 'oc_t102.accept(bytea)', 'EXECUTE')
      then
        raise exception 'Signing role qualification existing caller has command access';
      end if;
    end loop;

    stage := 'effective fixture call ACLs';
    -- Check ACLs before the behavioral probes, where RLS can return the same SQLSTATE.
    if exists (
      select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'oc_t102' and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
        and case when c.relkind = 'S' then has_sequence_privilege('oc_t102_call', c.oid, sequence_privileges)
          else has_table_privilege('oc_t102_call', c.oid, table_privileges)
            or has_any_column_privilege('oc_t102_call', c.oid, column_privileges)
        end
    ) then
      raise exception 'Signing role qualification caller has a direct relation privilege';
    end if;
    if not has_schema_privilege('oc_t102_call', 'oc_t102', 'USAGE')
      or has_schema_privilege('oc_t102_call', 'oc_t102', 'CREATE')
      or exists (
        select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'oc_t102'
          and (
            has_function_privilege('oc_t102_call', p.oid, 'EXECUTE')
              is distinct from (p.oid = 'oc_t102.accept(bytea)'::regprocedure)
            or has_function_privilege('oc_t102_call', p.oid, 'EXECUTE WITH GRANT OPTION')
          )
      )
    then
      raise exception 'Signing role qualification caller is outside the fixture command allowlist';
    end if;

    stage := 'owner force RLS';
    -- With no referenced columns, SELECT policies cannot hide UPDATE or DELETE failures.
    set local role oc_t102_owner;
    foreach relation_name in array array['binding', 'context', 'parent', 'effect'] loop
      execute format('select count(*) from oc_t102.%I', relation_name) into result_count;
      if result_count <> 0 then
        raise exception 'Signing role qualification owner can read an RLS row';
      end if;
      execute format('update oc_t102.%I set company_id = $1', relation_name) using home;
      get diagnostics result_count = row_count;
      if result_count <> 0 then
        raise exception 'Signing role qualification owner can update an RLS row';
      end if;
      execute format('delete from oc_t102.%I', relation_name);
      get diagnostics result_count = row_count;
      if result_count <> 0 then
        raise exception 'Signing role qualification owner can delete an RLS row';
      end if;
      begin
        execute format('insert into oc_t102.%I (company_id) values ($1)', relation_name) using home;
        raise exception 'Expected an RLS insert rejection';
      exception when insufficient_privilege then
        null;
      end;
    end loop;
    set local role none;

    stage := 'absent context';
    set local role oc_t102_execute;
    if oc_t102.in_scope(home, shared_selector, true)
      or oc_t102.in_scope(home, shared_selector, false)
      or exists (select 1 from oc_t102.effect where company_id = away and resource_id = shared_selector)
      or oc_t102.lock_parent(home, shared_selector)
    then
      raise exception 'Signing role qualification allowed access without a context';
    end if;
    begin
      insert into oc_t102.effect (company_id, resource_id) values (home, shared_selector);
      raise exception 'Expected an out-of-context insert rejection';
    exception when insufficient_privilege then
      null;
    end;
    update oc_t102.effect set accepted = true where company_id = away and resource_id = shared_selector;
    if found then
      raise exception 'Signing role qualification allowed an out-of-context update';
    end if;
    set local role none;

    stage := 'context identity';
    begin
      insert into oc_t102.context values
        (home, shared_selector, 'oc_t102_other', pg_backend_pid(), pg_current_xact_id(), 'accept', true);
      grant execute on function oc_t102.in_scope(uuid, uuid, boolean) to oc_t102_call;
      set local session authorization oc_t102_call;
      if oc_t102.in_scope(home, shared_selector, true) or oc_t102.in_scope(home, shared_selector, false) then
        raise exception 'Signing role qualification selected another role, backend or transaction';
      end if;
      raise exception 'Roll back context identity control' using errcode = 'OC103';
    exception when sqlstate 'OC103' then
      null;
    end;

    stage := 'call ACLs and untrusted claims';
    set local session authorization oc_t102_call;
    if session_user <> 'oc_t102_call' or current_user <> 'oc_t102_call' then
      raise exception 'Signing role qualification failed to establish synthetic identity';
    end if;
    perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'company_id', away)::text, true);
    perform set_config('opencharter.signing_company', away::text, true);
    set local search_path = public, pg_temp, pg_catalog;
    foreach relation_name in array array['binding', 'context', 'parent', 'effect'] loop
      foreach statement_template in array dml_templates loop
        begin
          execute pg_catalog.format(statement_template, relation_name) using home;
          raise exception 'Expected a direct relation ACL rejection';
        exception when insufficient_privilege then
          null;
        end;
      end loop;
    end loop;
    begin
      set local role oc_t102_execute;
      raise exception 'Expected caller role assumption to fail';
    exception when insufficient_privilege then
      null;
    end;
    begin
      perform oc_t102.close_scope(home, shared_selector);
      raise exception 'Expected internal cleanup EXECUTE to be denied';
    exception when insufficient_privilege then
      null;
    end;
    stage := 'foreign parent';
    if oc_t102.accept(pg_catalog.convert_to(away_selector::text || '1', 'UTF8')) is distinct from 'denied' then
      raise exception 'Signing role qualification allowed a foreign parent';
    end if;
    stage := 'rollback after native check';
    if oc_t102.accept(failed_call) is distinct from 'write_rejected' then
      raise exception 'Signing role qualification allowed a rejected write';
    end if;
    stage := 'valid scoped command';
    if oc_t102.accept(good_call) is distinct from 'accepted' then
      raise exception 'Signing role qualification denied the scoped command';
    end if;
    set local session authorization default;
    perform set_config('search_path', original_path, true);

    stage := 'other role';
    set local session authorization oc_t102_other;
    begin
      perform oc_t102.accept(good_call);
      raise exception 'Expected another role to lack command EXECUTE';
    exception when insufficient_privilege then
      null;
    end;
    set local session authorization default;
    -- Use a fresh effect key so a duplicate cannot conceal a missing login check.
    grant execute on function oc_t102.accept(bytea) to oc_t102_other;
    set local session authorization oc_t102_other;
    if oc_t102.accept(convert_to(failure_selector::text || '1', 'UTF8')) is distinct from 'denied' then
      raise exception 'Signing role qualification accepted a caller with no binding';
    end if;
    set local session authorization default;
    revoke execute on function oc_t102.accept(bytea) from oc_t102_other;

    stage := 'cleanup and tenant isolation';
    if (select count(*) from oc_t102.effect where company_id = home and resource_id = shared_selector and accepted) <> 1
      or exists (select 1 from oc_t102.effect where company_id = home and resource_id = failure_selector)
      or (select count(*) from oc_t102.effect where company_id = away and resource_id = shared_selector and accepted) <> 1
      or (select count(*) from oc_t102.effect) <> 2
      or exists (select 1 from oc_t102.parent where company_id in (home, away) and not lock_column)
      or exists (
        select 1 from oc_t102.context where backend_pid = pg_backend_pid() and transaction_id = pg_current_xact_id()
      )
      or (select count(*) from oc_t102.context) <> 2
    then
      raise exception 'Signing role qualification leaked context or changed an unrelated effect';
    end if;

    fixture_ran := true;
    raise exception 'Roll back signing role qualification fixtures' using errcode = 'OC102';
  exception
    when sqlstate 'OC102' then null;
    when others then
      raise exception 'Signing role qualification failed at % (SQLSTATE %)', stage, sqlstate;
  end;

  if to_regnamespace('oc_t102') is not null
    or exists (select 1 from pg_roles where rolname::text = any (fixture_roles))
    or current_user <> runner_role or session_user <> runner
    or current_setting('search_path') is distinct from original_path
    or current_setting('row_security') is distinct from original_row_security
    -- A custom GUC first introduced by set_config can remain registered as an empty placeholder.
    or nullif(current_setting('request.jwt.claims', true), '') is distinct from nullif(original_claims, '')
    or nullif(current_setting('opencharter.signing_company', true), '') is distinct from nullif(original_company, '')
  then
    raise exception 'Signing role qualification rollback did not restore the surrounding suite';
  end if;
  if fixture_ran then
    raise notice 'Signing role qualification passed and rolled back: scoped command, shared lock, four RLS operations and denied callers';
  end if;
end;
$qualification$;
