-- Use both committed publications and the independently attested denied case.
-- Roll back only temporary grants, JWT probes and load controls.
begin;
create function pg_temp.check_standard_completion_controls()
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
  from opencharter_private.signing_standard_completion_proofs;
  select array_agg(distinct user_id) into admins from public.memberships
  where company_id = any(tenants) and role = 'admin';
  if cardinality(tenants) is distinct from 3 or cardinality(admins) is distinct from 6
    or (select count(*) from opencharter_private.signing_standard_completion_sets) <> 2
    or (select count(*) from opencharter_private.signing_standard_completion_sets where approval_id is not null) <> 1
    or (select count(*) from opencharter_private.signing_standard_completion_certificates) <> 2
    or (select count(*) from opencharter_private.signing_standard_completion_certificates where signed_revision_id is not null) <> 1
  then
    raise check_violation;
  end if;

  if not exists (
    select from pg_trigger
    where tgrelid = 'opencharter_private.signing_standard_completion_certificates'::regclass
      and tgname = 'signing_standard_completion_check_commit'
      and tgfoid = 'opencharter_private.check_signing_standard_completion_commit()'::regprocedure
      and tgtype = 5 and tgenabled = 'A' and tgdeferrable and tginitdeferred
  ) then
    raise check_violation;
  end if;

  create role oc_standard_completion_worker nologin noinherit nobypassrls;
  grant usage on schema signing_standard_freeze_fixture to anon, authenticated, service_role, authenticator,
    oc_standard_completion_worker, oc_guest_commit_login, oc_guest_commit_executor;
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator,
    oc_standard_completion_worker, oc_standard_freeze_login, oc_standard_issuer_login, oc_guest_commit_login;

  foreach target in array array[
    'opencharter_private.signing_standard_completion_proofs',
    'opencharter_private.signing_standard_completion_sets',
    'opencharter_private.signing_standard_completion_certificates'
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
    if owner_rows = 0 or affected <> (
      case when table_name = 'signing_standard_completion_proofs' then 3 else 2 end
    ) then
      raise check_violation;
    end if;

    probe := 'effective-acl';
    foreach role_name in array array[
      'anon', 'authenticated', 'service_role', 'authenticator',
      'oc_standard_completion_worker', 'oc_standard_freeze_login', 'oc_standard_issuer_login',
      'oc_guest_commit_login', 'oc_guest_commit_executor'
    ]::name[] loop
      if has_table_privilege(role_name, target, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
        or has_any_column_privilege(role_name, target, 'SELECT, INSERT, UPDATE, REFERENCES')
        or has_function_privilege(role_name, 'opencharter_private.prepare_signing_standard_completion(bytea)', 'EXECUTE')
        or has_function_privilege(role_name, 'opencharter_private.finish_signing_standard_completion(bytea)', 'EXECUTE')
        or has_function_privilege(role_name, 'signing_standard_freeze_fixture.prepare_completion(bytea)', 'EXECUTE')
          is distinct from (role_name = 'oc_standard_freeze_login')
        or has_function_privilege(role_name, 'signing_standard_freeze_fixture.finish_completion(bytea)', 'EXECUTE')
          is distinct from (role_name = 'oc_standard_freeze_login')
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
      if role_name <> 'oc_standard_freeze_login' then
        begin
          perform signing_standard_freeze_fixture.prepare_completion(null::bytea);
          raise check_violation;
        exception when insufficient_privilege then
          if sqlerrm <> 'permission denied for function prepare_completion' then raise; end if;
        end;
        begin
          perform signing_standard_freeze_fixture.finish_completion(null::bytea);
          raise check_violation;
        exception when insufficient_privilege then
          if sqlerrm <> 'permission denied for function finish_completion' then raise; end if;
        end;
      end if;
      reset role;
    end loop;

    execute format('grant select, insert, update, delete on %s to anon, authenticated, authenticator, oc_standard_completion_worker', target);
    foreach browser in array admins loop
      perform set_config('request.jwt.claims', jsonb_build_object('sub', browser, 'role', 'authenticated')::text, true);
      foreach role_name in array array['anon', 'authenticated', 'authenticator', 'oc_standard_completion_worker']::name[] loop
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
select pg_temp.check_standard_completion_controls();
rollback;
