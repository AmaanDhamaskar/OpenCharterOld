-- Synthetic evidence, Auth rows and temporary ACLs roll back inside the suite transaction.
create function pg_temp.assert_signing_auth_generation(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing Auth generation assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_signing_auth_generation(
  p_sql text, p_case text, p_message text default null, p_code text default '42501'
)
returns void language plpgsql as $$
declare
  failure_message text;
  failure_detail text;
  failure_hint text;
begin
  execute p_sql;
  raise exception 'Unexpected Signing Auth generation result' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failure_message = message_text,
    failure_detail = pg_exception_detail, failure_hint = pg_exception_hint;
  if sqlstate <> p_code or (p_message is not null and (
    failure_message is distinct from p_message or failure_detail <> '' or failure_hint <> ''
  )) then
    raise exception 'Signing Auth generation assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

do $fixture$
declare
  home constant uuid := 'c1350000-0000-4000-8000-000000000001';
  away constant uuid := 'c1350000-0000-4000-8000-000000000002';
  unknown_company uuid := gen_random_uuid();
  browser_actor uuid := gen_random_uuid();
  browser_session uuid := gen_random_uuid();
  deployment constant bytea := decode(repeat('11', 32), 'hex');
  auth_version constant text := 'v2.200.0';
  auth_build constant bytea := decode(repeat('22', 32), 'hex');
  policy constant bytea := decode(repeat('33', 32), 'hex');
  issuer constant bytea := decode(repeat('44', 32), 'hex');
  database_id constant bytea := decode(repeat('55', 32), 'hex');
  replacement_build constant bytea := decode(repeat('66', 32), 'hex');
  replacement_policy constant bytea := decode(repeat('77', 32), 'hex');
  tbl constant regclass := 'opencharter_private.signing_auth_generations'::regclass;
  routines constant oid[] := array[
    'opencharter_private.record_signing_auth_generation(uuid,bigint,bytea,text,bytea,bytea,bytea,bytea,boolean,boolean,boolean,boolean)'::regprocedure,
    'opencharter_private.disable_signing_auth_generation(uuid,bigint)'::regprocedure,
    'opencharter_private.guard_signing_auth_generation()'::regprocedure,
    'opencharter_private.require_signing_auth_generation(uuid,bigint,bytea,text,bytea,bytea,bytea,bytea)'::regprocedure
  ];
  table_acl constant text := 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN';
  unavailable constant text := 'Signing Auth generation unavailable';
  policy_denial constant text := 'new row violates row-level security policy for table "signing_auth_generations"';
  record_fn constant text := 'opencharter_private.record_signing_auth_generation';
  disable_fn constant text := 'opencharter_private.disable_signing_auth_generation';
  check_fn constant text := 'opencharter_private.require_signing_auth_generation';
  check_first text;
  record_first text;
  record_replacement text;
  disable_first text;
  probe_insert text;
  probe_home_insert text;
  first_timestamp timestamptz;
  disable_timestamp timestamptz;
  replacement_timestamp timestamptz;
  lower_bound timestamptz;
  token_end timestamptz;
  observed record;
  invalid record;
  db_role text;
  app_role text;
  affected bigint;
begin
  perform pg_temp.assert_signing_auth_generation((select relrowsecurity and relforcerowsecurity
    from pg_catalog.pg_class where oid = tbl), 'RLS enabled and forced');
  perform pg_temp.assert_signing_auth_generation((
    select count(*) = 4 and array_agg(p.polcmd::text order by p.polcmd) filter (where
      p.polpermissive and p.polroles = array[0::oid]
      and pg_get_expr(p.polqual, p.polrelid) is not distinct from
        case when p.polcmd in ('d', 'r', 'w') then 'false' end
      and pg_get_expr(p.polwithcheck, p.polrelid) is not distinct from
        case when p.polcmd in ('a', 'w') then 'false' end
    ) = array['a', 'd', 'r', 'w']
    from pg_catalog.pg_policy as p where p.polrelid = tbl
  ), 'four unconditional deny policies');
  perform pg_temp.assert_signing_auth_generation(not exists (
    select 1 from pg_catalog.pg_class c cross join lateral
      aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) as a
    where c.oid = tbl and a.grantee = 0
  ) and not exists (
    select 1 from pg_catalog.pg_attribute c cross join lateral aclexplode(c.attacl) as a
    where c.attrelid = tbl and a.grantee = 0
  ) and not exists (
    select 1 from pg_catalog.pg_proc p cross join lateral
      aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
    where p.oid = any(routines) and a.grantee = 0
  ), 'no PUBLIC table, column or helper grants');
  perform pg_temp.assert_signing_auth_generation((select count(*) = 4 from pg_catalog.pg_proc
    where oid = any(routines) and not prosecdef and provolatile = 'v'
      and 'search_path=pg_catalog, pg_temp' = any(proconfig)), 'volatile invokers with pinned search path');
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_signing_auth_generation(not has_table_privilege(db_role, tbl, table_acl)
      and not has_any_column_privilege(db_role, tbl, 'SELECT, INSERT, UPDATE, REFERENCES')
      and not exists (select 1 from unnest(routines) as r(oid)
        where has_function_privilege(db_role, r.oid, 'EXECUTE')), db_role || ' effective ACLs');
  end loop;

  insert into public.companies (id, name)
    values (home, 'Fictional Signing Home'), (away, 'Fictional Signing Away');
  insert into auth.users (id, is_anonymous) values (browser_actor, false);
  insert into public.memberships (company_id, user_id, role) values (home, browser_actor, 'admin');
  insert into auth.sessions (id, user_id) values (browser_session, browser_actor);

  check_first := format('select %s(%L, 1, %L, %L, %L, %L, %L, %L)',
    check_fn, home, deployment, auth_version, auth_build, policy, issuer, database_id);
  record_first := format('select %s(%L, 1, %L, %L, %L, %L, %L, %L, false, false, false, false)',
    record_fn, home, deployment, auth_version, auth_build, policy, issuer, database_id);
  record_replacement := format('select %s(%L, 2, %L, %L, %L, %L, %L, %L, false, false, false, false)',
    record_fn, home, deployment, auth_version, replacement_build, replacement_policy, issuer, database_id);
  disable_first := format('select %s(%L, 1)', disable_fn, home);

  perform pg_temp.deny_signing_auth_generation(check_first, 'absent activation evidence', unavailable);
  perform pg_temp.deny_signing_auth_generation(disable_first, 'absent generation disable', unavailable);

  for invalid in select * from (values
    (unknown_company, 1, deployment, auth_version, auth_build, policy, issuer, database_id, false, false, false, false, 'unknown tenant'),
    (away, 2, deployment, auth_version, auth_build, policy, issuer, database_id, false, false, false, false, 'cannot start at generation two'),
    (home, 0, deployment, auth_version, auth_build, policy, issuer, database_id, false, false, false, false, 'zero generation'),
    (home, 1, null, auth_version, auth_build, policy, issuer, database_id, false, false, false, false, 'absent deployment evidence'),
    (home, 1, deployment, 'v2.200.1', auth_build, policy, issuer, database_id, false, false, false, false, 'unsupported release'),
    (home, 1, deployment, auth_version, decode(repeat('ab', 33), 'hex'), policy, issuer, database_id, false, false, false, false, 'overlong build commitment'),
    (home, 1, deployment, auth_version, auth_build, policy, decode('', 'hex'), database_id, false, false, false, false, 'empty issuer commitment'),
    (home, 1, deployment, auth_version, auth_build, policy, issuer, decode('aa', 'hex'), false, false, false, false, 'short database commitment'),
    (home, 1, deployment, auth_version, auth_build, null, issuer, database_id, false, false, false, false, 'absent policy evidence'),
    (home, 1, deployment, auth_version, auth_build, policy, issuer, database_id, true, false, false, false, 'global timebox'),
    (home, 1, deployment, auth_version, auth_build, policy, issuer, database_id, false, true, false, false, 'inactivity timeout'),
    (home, 1, deployment, auth_version, auth_build, policy, issuer, database_id, false, false, true, false, 'low-AAL timeout'),
    (home, 1, deployment, auth_version, auth_build, policy, issuer, database_id, false, false, false, true, 'single-session enforcement'),
    (home, 1, deployment, auth_version, auth_build, policy, issuer, database_id, false, false, null, false, 'unknown low-AAL setting')
  ) as x(company_id, generation, deployment, auth_version, auth_build, policy, issuer, database_id,
    timebox_configured, inactivity_timeout_configured, low_aal_timeout_configured, single_per_user, label)
  loop
    perform pg_temp.deny_signing_auth_generation(format('select %s(%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
      record_fn, invalid.company_id, invalid.generation, invalid.deployment, invalid.auth_version, invalid.auth_build,
      invalid.policy, invalid.issuer, invalid.database_id, invalid.timebox_configured,
      invalid.inactivity_timeout_configured, invalid.low_aal_timeout_configured, invalid.single_per_user),
      invalid.label, unavailable);
  end loop;

  lower_bound := clock_timestamp();
  execute record_first into strict first_timestamp;
  perform pg_temp.assert_signing_auth_generation(first_timestamp between lower_bound and clock_timestamp(),
    'trusted activation time');
  perform opencharter_private.record_signing_auth_generation(
    away, 1, deployment, auth_version, auth_build, policy, issuer, database_id, false, false, false, false);

  -- An uncontended first admission stamps a tuple lock on the chosen row.
  -- T137 checks lock strength and wait ordering on independent connections.
  perform pg_temp.assert_signing_auth_generation((select bool_and(xmax = '0'::xid) from
    opencharter_private.signing_auth_generations where company_id in (home, away)), 'untouched lock controls');
  execute check_first;
  perform pg_temp.assert_signing_auth_generation((select xmax <> '0'::xid from
    opencharter_private.signing_auth_generations where company_id = home and generation = 1)
    and (select xmax = '0'::xid from opencharter_private.signing_auth_generations where company_id = away and generation = 1)
    and exists (select 1 from pg_catalog.pg_locks where pid = pg_backend_pid() and relation = tbl
      and mode = 'RowShareLock' and granted), 'call leaves the exact tenant row locked');

  token_end := clock_timestamp() + interval '30 minutes';
  select * into strict observed from opencharter_private.require_signing_member_session(
    home, browser_actor, browser_session, token_end, null);
  perform pg_temp.assert_signing_auth_generation(observed.user_id = browser_actor and observed.valid_until = token_end,
    'qualified profile precedes exact T111 eligibility');
  perform opencharter_private.record_signing_member_session_revocation(
    home, browser_actor, browser_session, gen_random_uuid());
  execute check_first;
  perform pg_temp.deny_signing_auth_generation(format(
    'select * from opencharter_private.require_signing_member_session(%L, %L, %L, %L, null)',
    home, browser_actor, browser_session, token_end), 'generation admission still requires live T111 eligibility',
    'Signing member session unavailable');

  for invalid in select * from (values
    (unknown_company, 1, deployment, auth_version, auth_build, policy, issuer, database_id, 'tenant mismatch'),
    (home, 2, deployment, auth_version, auth_build, policy, issuer, database_id, 'generation mismatch'),
    (home, 1, auth_build, auth_version, auth_build, policy, issuer, database_id, 'deployment mismatch'),
    (home, 1, deployment, 'v2.200.1', auth_build, policy, issuer, database_id, 'release mismatch'),
    (home, 1, deployment, auth_version, replacement_build, policy, issuer, database_id, 'build mismatch'),
    (home, 1, deployment, auth_version, auth_build, replacement_policy, issuer, database_id, 'policy mismatch'),
    (home, 1, deployment, auth_version, auth_build, policy, database_id, database_id, 'mixed issuer evidence'),
    (home, 1, deployment, auth_version, auth_build, policy, issuer, issuer, 'mixed database evidence'),
    (home, 1, deployment, auth_version, auth_build, policy, issuer, null, 'null expected database commitment'),
    (home, 1, deployment, auth_version, auth_build, policy, decode('aa', 'hex'), database_id, 'short expected issuer commitment')
  ) as x(company_id, generation, deployment, auth_version, auth_build, policy, issuer, database_id, label)
  loop
    perform pg_temp.deny_signing_auth_generation(format('select %s(%L, %L, %L, %L, %L, %L, %L, %L)',
      check_fn, invalid.company_id, invalid.generation, invalid.deployment, invalid.auth_version, invalid.auth_build,
      invalid.policy, invalid.issuer, invalid.database_id), invalid.label, unavailable);
  end loop;

  perform pg_temp.deny_signing_auth_generation(record_first, 'duplicate active profile', unavailable);
  perform pg_temp.deny_signing_auth_generation(record_replacement, 'replacement while predecessor is active', unavailable);
  perform pg_temp.deny_signing_auth_generation(format('update %s set deployment_commitment = %L, disabled_at = %L',
    tbl, database_id, first_timestamp), 'no evidence substitution during disable', unavailable);
  perform pg_temp.deny_signing_auth_generation(format('update %s set company_id = %L, disabled_at = %L',
    tbl, away, first_timestamp), 'no tenant substitution during disable', unavailable);
  perform pg_temp.deny_signing_auth_generation(format('delete from %s', tbl),
    'privileged delete cannot remove evidence', null, '55000');

  begin
    execute disable_first;
    execute record_replacement;
    perform pg_temp.deny_signing_auth_generation(check_first, 'disabled profile is unavailable before rollback', unavailable);
    raise exception 'Roll back generation change' using errcode = 'OC136';
  exception when sqlstate 'OC136' then
    null;
  end;
  execute check_first;
  perform pg_temp.assert_signing_auth_generation((select count(*) = 1 from
    opencharter_private.signing_auth_generations where company_id = home), 'rollback restores first generation');

  lower_bound := clock_timestamp();
  execute disable_first into strict disable_timestamp;
  perform pg_temp.assert_signing_auth_generation(disable_timestamp between lower_bound and clock_timestamp(),
    'trusted disable time');
  perform pg_temp.deny_signing_auth_generation(disable_first, 'cannot disable twice', unavailable);
  perform pg_temp.deny_signing_auth_generation(check_first, 'closed between generations', unavailable);
  perform pg_temp.deny_signing_auth_generation(format(
    'select %s(%L, 3, %L, %L, %L, %L, %L, %L, false, false, false, false)',
    record_fn, home, deployment, auth_version, replacement_build, replacement_policy, issuer, database_id),
    'cannot skip a generation', unavailable);
  perform pg_temp.deny_signing_auth_generation(format('update %s set disabled_at = null where company_id = %L',
    tbl, home), 'cannot reenable a disabled generation', unavailable);
  execute record_replacement into strict replacement_timestamp;
  perform opencharter_private.require_signing_auth_generation(
    home, 2, deployment, auth_version, replacement_build, replacement_policy, issuer, database_id);
  perform opencharter_private.require_signing_auth_generation(
    away, 1, deployment, auth_version, auth_build, policy, issuer, database_id);
  perform pg_temp.deny_signing_auth_generation(check_first, 'stale profile after replacement', unavailable);
  perform pg_temp.deny_signing_auth_generation(record_first, 'cannot replace historical evidence', unavailable);
  perform pg_temp.deny_signing_auth_generation(format('select %s(%L, 2, %L, %L, %L, %L, %L, %L)',
    check_fn, away, deployment, auth_version, replacement_build, replacement_policy, issuer, database_id),
    'valid replacement belongs only to its company', unavailable);
  perform pg_temp.assert_signing_auth_generation((select count(*) = 3 and count(*) filter (
    where company_id = home and generation = 1 and activated_at = first_timestamp and disabled_at = disable_timestamp
      and auth_build_commitment = auth_build and policy_commitment = policy
  ) = 1 and count(*) filter (
    where company_id = home and generation = 2 and activated_at = replacement_timestamp and disabled_at is null
  ) = 1 from opencharter_private.signing_auth_generations where company_id in (home, away)),
    'both tenants and immutable historical evidence visible to owner');

  perform pg_temp.assert_signing_auth_generation((select count(*) = 3 from pg_catalog.pg_trigger
    where tgrelid = tbl
      and ((tgname = 'signing_auth_generations_guard' and tgtype = 1 + 2 + 4 + 16
          and tgfoid = 'opencharter_private.guard_signing_auth_generation()'::regprocedure)
        or (tgname = 'signing_auth_generations_keep_history' and tgtype = 1 + 2 + 8
          and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure)
        or (tgname = 'signing_auth_generations_keep_history_on_truncate' and tgtype = 2 + 32
          and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure))
      and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0), 'unconditional guards');

  probe_insert := format('insert into %s (company_id, generation, deployment_commitment, auth_version,
    auth_build_commitment, policy_commitment, issuer_commitment, database_commitment, timebox_configured,
    inactivity_timeout_configured, low_aal_timeout_configured, single_per_user)
    values (%L, 2, %L, %L, %L, %L, %L, %L, false, false, false, false)',
    tbl, away, deployment, auth_version, replacement_build, replacement_policy, issuer, database_id);
  probe_home_insert := replace(replace(probe_insert, away::text, home::text), ', 2,', ', 3,');

  -- Isolate object ACL denials from private schema access.
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', browser_actor)::text, true);
    execute format('set local role %I', db_role);
    perform pg_temp.deny_signing_auth_generation(format('select * from %s where company_id = %L', tbl, home),
      db_role || ' same-tenant ACL read');
    perform pg_temp.deny_signing_auth_generation(format('select * from %s where company_id = %L', tbl, away),
      db_role || ' other-tenant ACL read');
    perform pg_temp.deny_signing_auth_generation(probe_home_insert, db_role || ' same-tenant ACL insert');
    perform pg_temp.deny_signing_auth_generation(probe_insert, db_role || ' other-tenant ACL insert');
    perform pg_temp.deny_signing_auth_generation(format('update %s set disabled_at = %L', tbl, disable_timestamp),
      db_role || ' ACL update');
    perform pg_temp.deny_signing_auth_generation(format('delete from %s', tbl), db_role || ' ACL delete');
    perform pg_temp.deny_signing_auth_generation(check_first, db_role || ' admission helper ACL');
    perform pg_temp.deny_signing_auth_generation(record_first, db_role || ' recording helper ACL');
    perform pg_temp.deny_signing_auth_generation(disable_first, db_role || ' disable helper ACL');
    set local role none;
  end loop;

  grant select, insert, update, delete on opencharter_private.signing_auth_generations to anon, authenticated;
  foreach db_role in array array['anon', 'authenticated'] loop
    for app_role in select unnest(case when db_role = 'authenticated'
      then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array['anon'] end)
    loop
      if app_role = 'nonmember' then
        delete from public.memberships where company_id = home and user_id = browser_actor;
      elsif db_role = 'authenticated' then
        update public.memberships set role = app_role where company_id = home and user_id = browser_actor;
      end if;
      perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', browser_actor)::text, true);
      execute format('set local role %I', db_role);
      perform pg_temp.assert_signing_auth_generation(row_security_active(tbl)
        and has_table_privilege(tbl, 'SELECT') and has_table_privilege(tbl, 'INSERT')
        and has_table_privilege(tbl, 'UPDATE') and has_table_privilege(tbl, 'DELETE'), app_role || ' RLS control');
      if db_role = 'authenticated' then
        perform pg_temp.assert_signing_auth_generation(
          opencharter_private.has_role(home, array[app_role]) = (app_role <> 'nonmember')
          and not exists (select 1 from public.companies where id = away), app_role || ' company scope control');
      end if;
      execute format('select count(*) from %s where company_id in (%L, %L)', tbl, home, away) into affected;
      perform pg_temp.assert_signing_auth_generation(affected = 0, app_role || ' same- and other-tenant RLS read');
      perform pg_temp.deny_signing_auth_generation(probe_home_insert, app_role || ' same-tenant RLS insert', policy_denial);
      perform pg_temp.deny_signing_auth_generation(probe_insert, app_role || ' other-tenant RLS insert', policy_denial);
      -- A column reference or WHERE clause would also apply SELECT RLS.
      execute format('update %s set disabled_at = %L', tbl, disable_timestamp);
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_auth_generation(affected = 0, app_role || ' RLS update');
      execute format('delete from %s', tbl);
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_auth_generation(affected = 0, app_role || ' RLS delete');
      set local role none;
    end loop;
  end loop;

  perform opencharter_private.disable_signing_auth_generation(away, 1);
  execute probe_insert;
  perform opencharter_private.require_signing_auth_generation(
    away, 2, deployment, auth_version, replacement_build, replacement_policy, issuer, database_id);
  perform pg_temp.assert_signing_auth_generation((select count(*) = 4 and count(*) filter (
    where disabled_at is null) = 2 from opencharter_private.signing_auth_generations
    where company_id in (home, away)), 'privileged write and both tenants retain history after role probes');
  raise exception 'Roll back Signing Auth generation fixtures' using errcode = 'OC135';
exception when sqlstate 'OC135' then
  null;
end;
$fixture$;

select pg_temp.assert_signing_auth_generation(
  not exists (select 1 from public.companies where id in (
    'c1350000-0000-4000-8000-000000000001', 'c1350000-0000-4000-8000-000000000002'
  ))
  and not exists (select 1 from opencharter_private.signing_auth_generations where company_id in (
    'c1350000-0000-4000-8000-000000000001', 'c1350000-0000-4000-8000-000000000002'
  ))
  and not has_table_privilege('authenticated', 'opencharter_private.signing_auth_generations', 'SELECT, INSERT, UPDATE, DELETE')
  and not has_table_privilege('anon', 'opencharter_private.signing_auth_generations', 'SELECT, INSERT, UPDATE, DELETE'),
  'fixture history and temporary grants rolled back independently'
);
