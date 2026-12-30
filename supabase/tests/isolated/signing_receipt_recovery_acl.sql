-- SPDX-License-Identifier: AGPL-3.0-or-later
\set VERBOSITY verbose
begin;
create role oc_receipt_unrelated_worker nologin noinherit;
grant usage on schema signing_receipt_recovery, opencharter_private, signing_receipt_fixture
  to anon, authenticated, service_role, authenticator, oc_receipt_unrelated_worker,
    oc_receipt_guest_sign, oc_receipt_guest_view;

create function pg_temp.assert_recovery(p_ok boolean, p_message text)
returns void language plpgsql as $assert$
begin
  if p_ok is distinct from true then
    raise exception 'Receipt recovery fixture assertion failed: %', p_message;
  end if;
end;
$assert$;

create function pg_temp.reject_recovery_acl(p_sql text)
returns void language plpgsql as $reject$
begin
  execute p_sql;
  raise exception 'Receipt recovery fixture accepted forbidden SQL';
exception when insufficient_privilege then
  null;
end;
$reject$;

do $acl$
declare
  relations constant text[] := array['signing_receipt_recovery.workload', 'signing_receipt_recovery.read_context',
    'opencharter_private.signing_guest_code_receipts', 'signing_receipt_fixture.cases'];
  routine_denied_roles constant text[] := array['anon', 'authenticated', 'service_role', 'authenticator',
    'oc_receipt_unrelated_worker'];
  denied_roles constant text[] := routine_denied_roles || array['oc_receipt_guest_sign', 'oc_receipt_guest_view'];
  table_rights constant text := 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN';
  column_rights constant text := 'SELECT, INSERT, UPDATE, REFERENCES';
  relation_name text;
  role_name text;
  own_company uuid;
  other_company uuid;
  test_row jsonb;
  affected bigint;
  phase text := 'setup';
begin
  select company_id into strict own_company from signing_receipt_fixture.cases where label = 'recovery-signing';
  select company_id into strict other_company from signing_receipt_fixture.cases where label = 'recovery-viewer';
  perform pg_temp.assert_recovery(own_company <> other_company, 'two different tenants supply owner controls');

  -- Populate a protected context with an exact physical identity. The test
  -- transaction independently rolls back this row and all temporary grants.
  insert into signing_receipt_recovery.read_context
  select f.company_id, f.guest_login, pg_backend_pid(), pg_current_xact_id(), f.envelope_id,
    f.review_revision_id, f.assignment_id, f.purpose, f.challenge_id, f.operation_id
  from signing_receipt_fixture.cases as f where f.label in ('recovery-signing', 'recovery-viewer');

  phase := 'routine ACL';
  foreach role_name in array routine_denied_roles loop
    -- The routine itself can return 42501 for the null frame. Check its ACL directly.
    perform pg_temp.assert_recovery(
      not has_function_privilege(role_name, 'signing_receipt_recovery.recover_sign(bytea)', 'EXECUTE'),
      format('effective recover sign execute denial for %s', role_name));
    perform pg_temp.assert_recovery(
      not has_function_privilege(role_name, 'signing_receipt_recovery.recover_view(bytea)', 'EXECUTE'),
      format('effective recover view execute denial for %s', role_name));
    execute format('set local role %I', role_name);
    perform pg_temp.reject_recovery_acl('select signing_receipt_recovery.recover_sign(null::bytea)');
    perform pg_temp.reject_recovery_acl('select signing_receipt_recovery.recover_view(null::bytea)');
    execute 'reset role';
  end loop;

  foreach relation_name in array relations loop
    phase := 'owner';
    perform pg_temp.assert_recovery((select relrowsecurity and relforcerowsecurity
      from pg_class where oid = relation_name::regclass), 'forced RLS');
    perform pg_temp.assert_recovery((select count(distinct polcmd) = 4 from pg_policy
      where polrelid = relation_name::regclass and polcmd in ('r', 'a', 'w', 'd')), 'four policy operations');
    execute format('select to_jsonb(t) from %s t where company_id = $1 limit 1', relation_name)
      into test_row using own_company;
    perform pg_temp.assert_recovery(test_row is not null, 'owner sees a populated in-tenant row');
    execute format('select to_jsonb(t) from %s t where company_id = $1 limit 1', relation_name)
      into test_row using other_company;
    perform pg_temp.assert_recovery(test_row is not null, 'owner sees a populated other-tenant row');

    phase := 'direct ACL';
    foreach role_name in array denied_roles loop
      perform pg_temp.assert_recovery(not has_table_privilege(role_name, relation_name, table_rights)
        and not has_any_column_privilege(role_name, relation_name, column_rights), 'effective table and column denials');
      execute format('set local role %I', role_name);
      perform pg_temp.reject_recovery_acl(format('select company_id from %s', relation_name));
      perform pg_temp.reject_recovery_acl(format('insert into %s default values', relation_name));
      perform pg_temp.reject_recovery_acl(format('update %s set company_id = null', relation_name));
      perform pg_temp.reject_recovery_acl(format('delete from %s', relation_name));
      execute 'reset role';
    end loop;

    -- service_role bypasses RLS, so it is exercised against effective ACLs
    -- only. These temporary grants separate all four policies from ACLs.
    phase := 'policy isolation';
    execute format('grant select, insert, update, delete on %s to anon, authenticated, authenticator,
      oc_receipt_unrelated_worker, oc_receipt_guest_sign, oc_receipt_guest_view', relation_name);
    foreach role_name in array denied_roles loop
      if role_name = 'service_role' then continue; end if;
      execute format('set local role %I', role_name);
      execute format('select count(*) from %s where company_id in ($1,$2)', relation_name)
        into affected using own_company, other_company;
      perform pg_temp.assert_recovery(affected = 0, 'RLS hides both tenants');
      perform pg_temp.reject_recovery_acl(format(
        'insert into %s select (jsonb_populate_record(null::%s, %L)).*',
        relation_name, relation_name, test_row
      ));
      execute format('update %s set company_id = $1', relation_name) using other_company;
      get diagnostics affected = row_count;
      perform pg_temp.assert_recovery(affected = 0, 'RLS rejects a constant update');
      execute format('delete from %s', relation_name);
      get diagnostics affected = row_count;
      perform pg_temp.assert_recovery(affected = 0, 'RLS rejects an unconditional delete');
      execute 'reset role';
    end loop;
  end loop;

  phase := 'non-bypass owner';
  set local role oc_receipt_tables;
  perform pg_temp.assert_recovery(
    not exists (select 1 from signing_receipt_recovery.workload)
    and not exists (select 1 from signing_receipt_recovery.read_context),
    'forced RLS applies to the non-bypass table owner');
  reset role;

  phase := 'reader and history metadata';
  perform pg_temp.assert_recovery(not has_table_privilege('oc_receipt_reader', relations[3], table_rights)
    and not has_any_column_privilege('oc_receipt_reader', relations[3], 'INSERT, UPDATE, REFERENCES')
    and (select count(*) = 11 from pg_attribute as a where a.attrelid = relations[3]::regclass
      and a.attnum > 0 and not a.attisdropped and has_column_privilege('oc_receipt_reader', a.attrelid, a.attnum, 'SELECT')),
    'receipt reader has only the required column selects');
  perform pg_temp.assert_recovery(not has_table_privilege('oc_receipt_reader', relations[1], table_rights)
    and not has_table_privilege('oc_receipt_reader', relations[2], table_rights)
    and not has_any_column_privilege('oc_receipt_reader', relations[1], column_rights)
    and not has_any_column_privilege('oc_receipt_reader', relations[2], column_rights)
    and not has_any_column_privilege('oc_receipt_reader', 'opencharter_private.signing_guest_challenges', column_rights)
    and not has_any_column_privilege('oc_receipt_reader', 'opencharter_private.signing_guest_sessions', column_rights)
    and not has_any_column_privilege('oc_receipt_reader', 'opencharter_private.signing_guest_limits', column_rights),
    'reader cannot access private context, credentials or metering directly');

  perform pg_temp.assert_recovery((select count(*) = 3 from pg_trigger where tgrelid = relations[3]::regclass
    and tgenabled = 'A' and (
      (tgname = 'signing_guest_code_receipts_check' and tgtype = 1 + 4)
      or (tgname = 'signing_guest_code_receipts_keep_history' and tgtype = 1 + 2 + 8 + 16)
      or (tgname = 'signing_guest_code_receipts_keep_history_on_truncate' and tgtype = 2 + 32))),
    'receipt evidence and append-only triggers remain enabled');
  perform pg_temp.assert_recovery(not exists (
    select 1 from pg_roles as r join pg_auth_members as m on r.oid in (m.roleid, m.member)
    where r.rolname in ('oc_receipt_tables', 'oc_receipt_context', 'oc_receipt_lock', 'oc_receipt_reader')
  ) and (select count(*) = 4 from pg_roles as r
    where r.rolname in ('oc_receipt_tables', 'oc_receipt_context', 'oc_receipt_lock', 'oc_receipt_reader')
      and not (r.rolcanlogin or r.rolsuper or r.rolbypassrls or r.rolinherit)),
    'internal roles have no bypass, login or membership');
exception when insufficient_privilege then
  raise exception 'Receipt fixture access failed at %', phase using errcode = '42501';
end;
$acl$;
rollback;

do $rollback_check$
begin
  if exists (select 1 from signing_receipt_recovery.read_context)
    or exists (select 1 from pg_roles where rolname = 'oc_receipt_unrelated_worker')
    or has_table_privilege('authenticated', 'signing_receipt_recovery.read_context', 'SELECT')
  then
    raise exception 'Receipt recovery fixture rollback failed';
  end if;
end;
$rollback_check$;
