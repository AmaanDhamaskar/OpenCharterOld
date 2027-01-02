-- Use the two independently committed director cases. Only the temporary
-- grants, JWT probes and load controls in this block are rolled back.
begin;
create function pg_temp.check_standard_issuance_controls()
returns void language plpgsql volatile as $$
declare
  target regclass;
  table_name text;
  role_name name;
  tenant uuid;
  browser uuid;
  tenants uuid[];
  admins uuid[];
  affected bigint;
  visible boolean;
  owner_rows bigint;
  probe text := 'owner-controls';
begin
  select array_agg(distinct company_id) into tenants
  from opencharter_private.signing_standard_seal_decisions;
  select array_agg(distinct user_id) into admins from public.memberships
  where company_id = any(tenants) and role = 'admin';
  if cardinality(tenants) is distinct from 2 or cardinality(admins) is distinct from 4
    or (select count(*) from opencharter_private.signing_standard_issuance_receipts) <> 3
    or (select count(*) from opencharter_private.signing_standard_issuance_staged) <> 3
  then
    raise check_violation;
  end if;

  if exists (
    select from opencharter_private.signing_standard_issuance_steps as s
    join opencharter_private.signing_standard_issuance_proofs as p
      using (company_id, decision_id, backend_pid, transaction_id, login_role, execution_role)
    join opencharter_private.signing_standard_seal_decisions as d using (company_id, decision_id)
    join opencharter_private.signing_standard_freezes as f
      on (f.company_id, f.attempt_id) = (d.company_id, d.attempt_id)
    where (f.login_role, f.execution_role) is distinct from (d.login_role, d.execution_role)
      or (d.login_role, d.execution_role) is distinct from ('oc_standard_freeze_login'::name, 'oc_standard_freeze_executor'::name)
      or case when s.phase in ('authorize-assembly', 'open-assembly') then
        (p.workload, s.login_role, s.execution_role) is distinct from ('finalizer', d.login_role, d.execution_role)
      else (p.workload, s.login_role, s.execution_role) is distinct from
        ('issuer', 'oc_standard_issuer_login'::name, 'oc_standard_issuer_executor'::name) end
  ) then
    raise check_violation;
  end if;

  if not exists (
    select from pg_trigger
    where tgrelid = 'opencharter_private.signing_standard_issuance_steps'::regclass
      and tgname = 'signing_standard_issuance_check_commit'
      and tgfoid = 'opencharter_private.check_signing_standard_seal_commit()'::regprocedure
      and tgtype = 5 and tgenabled = 'A' and tgdeferrable and tginitdeferred
  ) then
    raise check_violation;
  end if;

  create role oc_standard_issuance_worker nologin noinherit nobypassrls;
  grant usage on schema signing_standard_freeze_fixture to anon, authenticated, service_role, authenticator,
    oc_standard_issuance_worker, oc_guest_commit_login, oc_guest_commit_executor;
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator,
    oc_standard_issuance_worker, oc_standard_freeze_login, oc_standard_issuer_login, oc_guest_commit_login;

  foreach target in array array[
    'opencharter_private.signing_standard_issuance_proofs',
    'opencharter_private.signing_standard_issuance_steps',
    'opencharter_private.signing_standard_issuance_receipts',
    'opencharter_private.signing_standard_issuance_staged'
  ]::regclass[] loop
    probe := 'metadata';
    select relname into strict table_name from pg_class where oid = target and relrowsecurity and relforcerowsecurity;
    if (select count(distinct polcmd) from pg_policy where polrelid = target and polcmd in ('r', 'a', 'w', 'd')) <> 4
      or (select count(*) from pg_trigger where tgrelid = target and tgenabled = 'A'
        and tgtype in (27, 34) and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure) <> 2
    then
      raise check_violation;
    end if;
    execute format('select count(*) from %s', target) into owner_rows;
    execute format('select count(distinct company_id) from %s', target) into affected;
    if owner_rows < 2 or affected <> 2 then
      raise check_violation;
    end if;

    probe := 'effective-acl';
    foreach role_name in array array[
      'anon', 'authenticated', 'service_role', 'authenticator',
      'oc_standard_issuance_worker', 'oc_standard_freeze_login', 'oc_standard_issuer_login',
      'oc_guest_commit_login', 'oc_guest_commit_executor'
    ]::name[] loop
      if has_table_privilege(role_name, target, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
        or has_any_column_privilege(role_name, target, 'SELECT, INSERT, UPDATE, REFERENCES')
        or has_function_privilege(role_name, 'opencharter_private.exchange_signing_standard_issuance(bytea)', 'EXECUTE')
        or has_function_privilege(role_name, 'opencharter_private.lock_signing_standard_issuance_authority'
          || '(opencharter_private.signing_standard_seal_decisions,jsonb,bigint,bigint,bigint)', 'EXECUTE')
        or has_function_privilege(role_name, 'signing_standard_freeze_fixture.issuance(bytea)', 'EXECUTE')
          is distinct from (role_name = 'oc_standard_issuer_login')
        or has_function_privilege(role_name, 'signing_standard_freeze_fixture.assembly(bytea)', 'EXECUTE')
          is distinct from (role_name = 'oc_standard_freeze_login')
        or (role_name = 'oc_standard_issuer_login' and has_function_privilege(
          role_name, 'signing_standard_freeze_fixture.seal_decision(bytea,boolean)', 'EXECUTE'))
      then
        raise check_violation;
      end if;

      execute format('set local role %I', role_name);
      begin
        execute format('select 1 from %s', target);
        raise check_violation;
      exception when insufficient_privilege then
        if sqlerrm <> format('permission denied for table %s', table_name) then raise; end if;
      end;
      if role_name <> 'oc_standard_issuer_login' then
        begin
          perform signing_standard_freeze_fixture.issuance(null::bytea);
          raise check_violation;
        exception when insufficient_privilege then
          if sqlerrm <> 'permission denied for function issuance' then raise; end if;
        end;
      end if;
      if role_name <> 'oc_standard_freeze_login' then
        begin
          perform signing_standard_freeze_fixture.assembly(null::bytea);
          raise check_violation;
        exception when insufficient_privilege then
          if sqlerrm <> 'permission denied for function assembly' then raise; end if;
        end;
      end if;
      reset role;
    end loop;

    execute format('grant select, insert, update, delete on %s to anon, authenticated, authenticator, oc_standard_issuance_worker', target);
    foreach browser in array admins loop
      perform set_config('request.jwt.claims', jsonb_build_object('sub', browser, 'role', 'authenticated')::text, true);
      foreach role_name in array array['anon', 'authenticated', 'authenticator', 'oc_standard_issuance_worker']::name[] loop
        if (select rolbypassrls or rolsuper from pg_roles where rolname = role_name) then
          raise check_violation;
        end if;
        execute format('set local role %I', role_name);
        foreach tenant in array tenants loop
          probe := 'rls-select';
          execute format('select exists (select from %s where company_id = $1)', target) into visible using tenant;
          if visible then
            raise check_violation;
          end if;

          probe := 'rls-insert';
          begin
            execute format('insert into %s (company_id) values ($1)', target) using tenant;
            raise check_violation;
          exception when insufficient_privilege then
            if sqlerrm <> format('new row violates row-level security policy for table "%s"', table_name) then
              raise;
            end if;
          end;

          probe := 'rls-update';
          execute format('update %s set company_id = $1', target) using tenant;
          get diagnostics affected = row_count;
          if affected <> 0 then
            raise check_violation;
          end if;

          probe := 'rls-delete';
          execute format('delete from %s', target);
          get diagnostics affected = row_count;
          if affected <> 0 then
            raise check_violation;
          end if;
        end loop;
        reset role;
      end loop;
    end loop;

    probe := 'owner-recheck';
    execute format('select count(*) from %s', target) into affected;
    if affected <> owner_rows then
      raise check_violation;
    end if;
  end loop;
end;
$$;
select pg_temp.check_standard_issuance_controls();
rollback;
