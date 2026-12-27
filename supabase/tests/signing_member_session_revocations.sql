-- All fixture rows, claims and temporary grants roll back inside the suite transaction.
create function pg_temp.assert_signing_member_revocation(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Signing member revocation assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_signing_member_revocation(
  p_sql text, p_code text, p_case text, p_message text default null
)
returns void language plpgsql as $$
declare
  failure_message text;
  failure_detail text;
  failure_hint text;
begin
  execute p_sql;
  raise exception 'Unexpected signing member revocation result' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failure_message = message_text,
    failure_detail = pg_exception_detail, failure_hint = pg_exception_hint;
  if sqlstate <> p_code or (p_message is not null and (
    failure_message is distinct from p_message or failure_detail <> '' or failure_hint <> ''
  )) then
    raise exception 'Signing member revocation assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

do $fixture$
declare
  home constant uuid := 'c1110000-0000-4000-8000-000000000001';
  away constant uuid := 'c1110000-0000-4000-8000-000000000002';
  actor constant uuid := 'c1110000-0000-4000-8000-000000000003';
  outsider uuid := gen_random_uuid();
  browser_actor uuid := gen_random_uuid();
  exact_session uuid := gen_random_uuid();
  other_session uuid := gen_random_uuid();
  expired_session uuid := gen_random_uuid();
  infinite_session uuid := gen_random_uuid();
  outsider_session uuid := gen_random_uuid();
  probe_session uuid := gen_random_uuid();
  missing uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  away_op uuid := gen_random_uuid();
  rolled_back_op uuid := gen_random_uuid();
  probe_op uuid := gen_random_uuid();
  home_membership_id uuid;
  home_membership_version timestamptz;
  token_end timestamptz := clock_timestamp() + interval '30 minutes';
  session_end timestamptz := clock_timestamp() + interval '15 minutes';
  boundary timestamptz;
  before_revocation timestamptz;
  recorded_at timestamptz;
  observed record;
  denial record;
  db_role text;
  app_role text;
  affected bigint;
  probe_insert text;
  probe_check text;
  probe_record text;
  tbl constant text := 'opencharter_private.signing_member_session_revocations';
  check_fn constant text := 'opencharter_private.require_signing_member_session';
  record_fn constant text := 'opencharter_private.record_signing_member_session_revocation';
  routines constant oid[] := array[
    'opencharter_private.record_signing_member_session_revocation(uuid, uuid, uuid, uuid)'::regprocedure,
    'opencharter_private.prepare_signing_member_session_revocation()'::regprocedure,
    'opencharter_private.require_signing_member_session(uuid, uuid, uuid, timestamptz, timestamptz)'::regprocedure
  ];
  table_acl constant text := 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN';
  session_failure constant text := 'Signing member session unavailable';
  revocation_failure constant text := 'Signing member revocation unavailable';
begin
  perform pg_temp.assert_signing_member_revocation((select relrowsecurity and relforcerowsecurity
    from pg_catalog.pg_class where oid = tbl::regclass), 'RLS is enabled and forced');
  perform pg_temp.assert_signing_member_revocation(not exists (
    select 1 from pg_catalog.pg_class c cross join lateral
      aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) as a
    where c.oid = tbl::regclass and a.grantee = 0
  ) and not exists (
    select 1 from pg_catalog.pg_proc p cross join lateral
      aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
    where p.oid = any(routines) and a.grantee = 0
  ), 'no PUBLIC table or function grants');
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform pg_temp.assert_signing_member_revocation(not has_table_privilege(db_role, tbl, table_acl)
      and not has_any_column_privilege(db_role, tbl, 'SELECT, INSERT, UPDATE, REFERENCES')
      and not exists (select 1 from unnest(routines) as r(oid)
        where has_function_privilege(db_role, r.oid, 'EXECUTE')), db_role || ' effective ACLs');
  end loop;

  insert into public.companies (id, name) values (home, 'Fictional Signing Home'), (away, 'Fictional Signing Away');
  insert into auth.users (id, is_anonymous) values (actor, false), (outsider, false), (browser_actor, false);
  insert into public.memberships (company_id, user_id, role) values (home, actor, 'admin')
    returning id, updated_at into home_membership_id, home_membership_version;
  insert into public.memberships (company_id, user_id, role)
    values (away, actor, 'member'), (away, outsider, 'member'), (home, browser_actor, 'admin');
  insert into auth.sessions (id, user_id, not_after) values
    (exact_session, actor, session_end),
    (other_session, actor, null),
    (expired_session, actor, clock_timestamp() - interval '1 second'),
    (infinite_session, actor, 'infinity'),
    (outsider_session, outsider, null),
    (probe_session, browser_actor, null);

  select * into strict observed from opencharter_private.require_signing_member_session(
    home, actor, exact_session, token_end, clock_timestamp() - interval '1 second');
  perform pg_temp.assert_signing_member_revocation(
    (observed.user_id, observed.membership_id, observed.membership_updated_at, observed.valid_until)
      = (actor, home_membership_id, home_membership_version, session_end),
    'actor and exact membership with earlier session deadline');
  select * into strict observed from opencharter_private.require_signing_member_session(
    home, actor, other_session, token_end, null);
  perform pg_temp.assert_signing_member_revocation(observed.valid_until = token_end, 'null session deadline uses token expiry');

  for denial in select * from (values
    (home, outsider, outsider_session, token_end, null, 'cross-company membership'),
    (home, actor, outsider_session, token_end, null, 'wrong session owner'),
    (home, missing, exact_session, token_end, null, 'missing user'),
    (home, actor, missing, token_end, null, 'missing session'),
    (missing, actor, exact_session, token_end, null, 'missing tenant'),
    (home, actor, expired_session, token_end, null, 'live token with expired session'),
    (home, actor, other_session, clock_timestamp() - interval '1 second', null, 'expired token with retained session'),
    (home, actor, infinite_session, token_end, null, 'nonfinite session deadline'),
    (home, actor, other_session, 'infinity', null, 'nonfinite token expiry'),
    (home, actor, other_session, '-infinity', null, 'negative infinite token expiry'),
    (home, actor, other_session, token_end, 'infinity', 'nonfinite token not-before'),
    (home, actor, other_session, token_end, '-infinity', 'negative infinite token not-before'),
    (home, actor, other_session, token_end, clock_timestamp() + interval '1 minute', 'future token not-before'),
    (home, actor, other_session, null, null, 'missing token expiry')
  ) as cases(company_id, user_id, session_id, expires, not_before, label)
  loop
    perform pg_temp.deny_signing_member_revocation(format('select * from %s(%L, %L, %L, %L, %L)',
      check_fn, denial.company_id, denial.user_id, denial.session_id, denial.expires, denial.not_before),
      '42501', denial.label, session_failure);
  end loop;

  -- These calls share the surrounding statement timestamp. Waiting inside
  -- the fixture makes stale statement or transaction clocks observably wrong.
  boundary := clock_timestamp() + interval '25 milliseconds';
  perform pg_sleep_until(boundary);
  perform pg_temp.assert_signing_member_revocation(statement_timestamp() < boundary, 'fresh-time fixture control');
  perform pg_temp.deny_signing_member_revocation(format('select * from %s(%L, %L, %L, %L, null)',
    check_fn, home, actor, other_session, boundary), '42501', 'fresh exclusive token deadline', session_failure);
  update auth.sessions set not_after = boundary where id = other_session;
  perform pg_temp.deny_signing_member_revocation(format('select * from %s(%L, %L, %L, %L, null)',
    check_fn, home, actor, other_session, token_end), '42501', 'fresh exclusive session deadline', session_failure);
  update auth.sessions set not_after = null where id = other_session;

  probe_check := format('select * from %s(%L, %L, %L, %L, null)', check_fn, home, actor, exact_session, token_end);
  update auth.users set is_anonymous = true where id = actor;
  perform pg_temp.deny_signing_member_revocation(probe_check, '42501', 'anonymous account', session_failure);
  update auth.users set is_anonymous = false, banned_until = clock_timestamp() + interval '1 hour' where id = actor;
  perform pg_temp.deny_signing_member_revocation(probe_check, '42501', 'banned account', session_failure);
  update auth.users set banned_until = 'infinity' where id = actor;
  perform pg_temp.deny_signing_member_revocation(probe_check, '42501', 'nonfinite ban deadline', session_failure);
  update auth.users set banned_until = clock_timestamp() - interval '1 second', deleted_at = clock_timestamp()
    where id = actor;
  perform pg_temp.deny_signing_member_revocation(probe_check, '42501', 'soft-deleted account', session_failure);
  update auth.users set deleted_at = null where id = actor;
  execute probe_check into strict observed;
  perform pg_temp.assert_signing_member_revocation(observed.user_id = actor, 'elapsed ban allows eligible account');

  for denial in select * from (values
    (home, outsider, outsider_session, 'sign-out from wrong tenant'),
    (home, actor, outsider_session, 'sign-out for another owner'),
    (home, missing, exact_session, 'sign-out for missing user'),
    (home, actor, missing, 'sign-out for missing session')
  ) as cases(company_id, user_id, session_id, label)
  loop
    perform pg_temp.deny_signing_member_revocation(format('select %s(%L, %L, %L, %L)',
      record_fn, denial.company_id, denial.user_id, denial.session_id, op),
      '42501', denial.label, revocation_failure);
  end loop;
  perform pg_temp.deny_signing_member_revocation(format(
    'insert into %s (company_id, user_id, session_id, operation_id, revoked_at) values (%L, %L, %L, %L, %L)',
    tbl, home, actor, exact_session, op, clock_timestamp() - interval '1 day'),
    '42501', 'caller cannot supply history time', revocation_failure);

  update public.memberships set role = 'member' where id = home_membership_id;
  select * into strict observed from opencharter_private.require_signing_member_session(
    home, actor, exact_session, token_end, null);
  perform pg_temp.assert_signing_member_revocation(
    observed.membership_id = home_membership_id and observed.membership_updated_at > home_membership_version,
    'eligibility resolves the current grant without requiring approval authority');
  before_revocation := clock_timestamp();
  recorded_at := opencharter_private.record_signing_member_session_revocation(home, actor, exact_session, op);
  perform pg_temp.assert_signing_member_revocation(
    recorded_at between before_revocation and clock_timestamp(), 'sign-out stamps current primary time after demotion');
  perform pg_temp.assert_signing_member_revocation(
    opencharter_private.record_signing_member_session_revocation(home, actor, exact_session, op) = recorded_at,
    'exact retry returns original history time');
  perform pg_temp.deny_signing_member_revocation(probe_check, '42501', 'revoked session still present in Auth', session_failure);
  perform pg_temp.assert_signing_member_revocation(exists (
    select 1 from opencharter_private.require_signing_member_session(home, actor, other_session, token_end, null)
  ) and exists (
    select 1 from opencharter_private.require_signing_member_session(away, actor, exact_session, token_end, null)
  ), 'another session and a separate workspace are eligible');

  for denial in select * from (values
    (away, actor, exact_session, op, 'operation reuse in another tenant'),
    (home, actor, other_session, op, 'operation reuse for another session'),
    (away, outsider, outsider_session, op, 'operation reuse for another user'),
    (home, actor, exact_session, gen_random_uuid(), 'replacement operation for already revoked session')
  ) as cases(company_id, user_id, session_id, operation_id, label)
  loop
    perform pg_temp.deny_signing_member_revocation(format('select %s(%L, %L, %L, %L)',
      record_fn, denial.company_id, denial.user_id, denial.session_id, denial.operation_id),
      '42501', denial.label, revocation_failure);
  end loop;

  begin
    perform opencharter_private.record_signing_member_session_revocation(home, actor, other_session, rolled_back_op);
    perform pg_temp.deny_signing_member_revocation(format('select * from %s(%L, %L, %L, %L, null)',
      check_fn, home, actor, other_session, token_end), '42501', 'revocation visible before rollback', session_failure);
    raise exception 'Roll back synthetic revocation' using errcode = 'OC112';
  exception when sqlstate 'OC112' then
    null;
  end;
  perform pg_temp.assert_signing_member_revocation(not exists (
    select 1 from opencharter_private.signing_member_session_revocations where operation_id = rolled_back_op
  ) and exists (
    select 1 from opencharter_private.require_signing_member_session(home, actor, other_session, token_end, null)
  ), 'rolled-back revocation leaves no record or denial');
  perform opencharter_private.record_signing_member_session_revocation(away, actor, other_session, away_op);

  delete from public.memberships where company_id = home and user_id = actor;
  insert into public.memberships (company_id, user_id, role) values (home, actor, 'admin');
  perform pg_temp.deny_signing_member_revocation(probe_check, '42501', 'revocation survives grant replacement', session_failure);
  delete from auth.sessions where id = exact_session;
  perform pg_temp.assert_signing_member_revocation(
    opencharter_private.record_signing_member_session_revocation(home, actor, exact_session, op) = recorded_at,
    'same operation replays after Auth session row deletion');
  delete from public.memberships where user_id = actor;
  delete from auth.users where id = actor;
  perform pg_temp.deny_signing_member_revocation(probe_check, '42501', 'hard-deleted account', session_failure);
  perform pg_temp.assert_signing_member_revocation(
    opencharter_private.record_signing_member_session_revocation(home, actor, exact_session, op) = recorded_at
    and (select count(*) = 2 and count(*) filter (where company_id = away) = 1
      from opencharter_private.signing_member_session_revocations where company_id in (home, away)),
    'owner sees both tenants and original evidence survives Auth user and grant removal');

  perform pg_temp.deny_signing_member_revocation(format('update %s set revoked_at = %L', tbl, before_revocation),
    '55000', 'owner cannot alter populated history');
  perform pg_temp.deny_signing_member_revocation(format('delete from %s', tbl),
    '55000', 'owner cannot delete populated history');
  perform pg_temp.assert_signing_member_revocation((select count(*) = 2 from pg_catalog.pg_trigger
    where tgrelid = tbl::regclass
      and ((tgname = 'signing_member_session_revocations_keep_history' and tgtype = 1 + 2 + 8 + 16)
        or (tgname = 'signing_member_session_revocations_keep_history_on_truncate' and tgtype = 2 + 32))
      and tgenabled = 'A' and not tgisinternal and tgqual is null and tgnargs = 0
      and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure), 'unconditional history guards');

  probe_insert := format('insert into %s (company_id, user_id, session_id, operation_id) values (%L, %L, %L, %L)',
    tbl, home, browser_actor, probe_session, probe_op);
  probe_check := format('select * from %s(%L, %L, %L, %L, null)',
    check_fn, home, browser_actor, probe_session, token_end);
  probe_record := format('select %s(%L, %L, %L, %L)', record_fn, home, browser_actor, probe_session, probe_op);

  -- Schema usage is fixture-local so permission failures exercise the object ACLs.
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach db_role in array array['anon', 'authenticated', 'service_role', 'authenticator'] loop
    perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', browser_actor)::text, true);
    execute format('set local role %I', db_role);
    perform pg_temp.deny_signing_member_revocation(format('select * from %s where company_id = %L', tbl, home),
      '42501', db_role || ' same-tenant ACL read');
    perform pg_temp.deny_signing_member_revocation(format('select * from %s where company_id = %L', tbl, away),
      '42501', db_role || ' cross-tenant ACL read');
    perform pg_temp.deny_signing_member_revocation(probe_insert, '42501', db_role || ' ACL insert');
    perform pg_temp.deny_signing_member_revocation(format('update %s set revoked_at = %L', tbl, before_revocation),
      '42501', db_role || ' ACL update');
    perform pg_temp.deny_signing_member_revocation(format('delete from %s', tbl), '42501', db_role || ' ACL delete');
    perform pg_temp.deny_signing_member_revocation(probe_check, '42501', db_role || ' eligibility routine execution');
    perform pg_temp.deny_signing_member_revocation(probe_record, '42501', db_role || ' revocation routine execution');
    set local role none;
  end loop;

  -- Give non-bypass roles temporary table privileges to exercise RLS itself.
  grant select, insert, update, delete on opencharter_private.signing_member_session_revocations to anon, authenticated;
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
      perform pg_temp.assert_signing_member_revocation(row_security_active(tbl::regclass)
        and has_table_privilege(tbl, 'SELECT') and has_table_privilege(tbl, 'INSERT')
        and has_table_privilege(tbl, 'UPDATE') and has_table_privilege(tbl, 'DELETE'), app_role || ' RLS control');
      if db_role = 'authenticated' then
        perform pg_temp.assert_signing_member_revocation(
          opencharter_private.has_role(home, array[app_role]) = (app_role <> 'nonmember')
          and not exists (select 1 from public.companies where id = away), app_role || ' membership control');
      end if;
      execute format('select count(*) from %s where company_id in (%L, %L)', tbl, home, away) into affected;
      perform pg_temp.assert_signing_member_revocation(affected = 0, app_role || ' same- and other-tenant RLS read');
      perform pg_temp.deny_signing_member_revocation(probe_insert, '42501', app_role || ' RLS insert',
        'new row violates row-level security policy for table "signing_member_session_revocations"');
      -- A column reference or WHERE clause would also apply SELECT RLS.
      execute format('update %s set revoked_at = %L', tbl, before_revocation);
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_member_revocation(affected = 0, app_role || ' RLS update');
      execute format('delete from %s', tbl);
      get diagnostics affected = row_count;
      perform pg_temp.assert_signing_member_revocation(affected = 0, app_role || ' RLS delete');
      perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', browser_actor)::text, true);
      execute format('select count(*) from %s', tbl) into affected;
      perform pg_temp.assert_signing_member_revocation(affected = 0, app_role || ' RLS with forged worker claim');
      set local role none;
    end loop;
  end loop;

  insert into public.memberships (company_id, user_id, role) values (home, browser_actor, 'admin');
  execute probe_check into strict observed;
  perform pg_temp.assert_signing_member_revocation(observed.user_id = browser_actor, 'owner eligibility control');
  execute probe_insert;
  perform pg_temp.assert_signing_member_revocation((select count(*) = 3 and count(*) filter (
    where company_id = home and session_id = probe_session and operation_id = probe_op) = 1
    from opencharter_private.signing_member_session_revocations where company_id in (home, away)),
    'valid owner insert and intact populated history');
  raise exception 'Roll back signing member revocation fixtures' using errcode = 'OC111';
exception when sqlstate 'OC111' then
  null;
end;
$fixture$;

select pg_temp.assert_signing_member_revocation(
  not exists (select 1 from public.companies where id in (
    'c1110000-0000-4000-8000-000000000001', 'c1110000-0000-4000-8000-000000000002'
  ))
  and not exists (select 1 from opencharter_private.signing_member_session_revocations where company_id in (
    'c1110000-0000-4000-8000-000000000001', 'c1110000-0000-4000-8000-000000000002'
  ))
  and not has_table_privilege('authenticated', 'opencharter_private.signing_member_session_revocations', 'SELECT, INSERT, UPDATE, DELETE')
  and not has_table_privilege('anon', 'opencharter_private.signing_member_session_revocations', 'SELECT, INSERT, UPDATE, DELETE'),
  'fixture history and temporary grants rolled back independently'
);
