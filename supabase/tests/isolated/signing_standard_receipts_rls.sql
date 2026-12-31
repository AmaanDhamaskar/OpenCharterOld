-- Durable synthetic fixtures remain committed. Roll back the separate
-- temporary-grant block independently of those fixtures.
begin;
create function pg_temp.check_standard_receipt_controls()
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
  probe text := 'owner-controls';
begin
  select array_agg(distinct company_id) into tenants from opencharter_private.signing_standard_signature_receipts;
  select array_agg(distinct user_id) into admins from public.memberships
  where company_id = any(tenants) and role = 'admin';
  -- Two parallel signers, one linked director, and the first serial signer.
  if cardinality(tenants) is distinct from 3 or cardinality(admins) is distinct from 3
    or (select count(*) from opencharter_private.signing_standard_signature_receipts) <> 4
    or (select count(*) from opencharter_private.signing_standard_entered_fields) <> 4
  then
    raise check_violation;
  end if;

  create role oc_standard_receipt_worker nologin noinherit nobypassrls;
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator,
    oc_standard_receipt_worker;

  foreach target in array array[
    'opencharter_private.signing_standard_signature_receipts',
    'opencharter_private.signing_standard_entered_fields'
  ]::regclass[] loop
    probe := 'metadata';
    select relname into strict table_name from pg_class where oid = target and relrowsecurity and relforcerowsecurity;
    if (select count(distinct polcmd) from pg_policy where polrelid = target and polcmd in ('r', 'a', 'w', 'd')) <> 4
      or (select count(*) from pg_trigger where tgrelid = target and tgenabled = 'A'
        and tgtype in (27, 34) and tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure) <> 2
    then
      raise check_violation;
    end if;

    probe := 'effective-acl';
    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator',
      'oc_standard_receipt_worker', 'oc_guest_commit_login']::name[] loop
      if has_table_privilege(role_name, target, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
        or has_any_column_privilege(role_name, target, 'SELECT, INSERT, UPDATE, REFERENCES')
        or has_function_privilege(role_name, 'opencharter_private.finish_signing_standard_signature'
          || '(uuid,text,bigint,uuid,bigint,uuid,uuid,bigint,bigint,jsonb,jsonb,jsonb,jsonb)', 'EXECUTE')
        or has_function_privilege(role_name, 'opencharter_private.recover_signing_standard_signature'
          || '(uuid,text,bigint,uuid,bigint,uuid,uuid,bigint,bigint,uuid)', 'EXECUTE')
        or has_function_privilege(role_name, 'opencharter_private.assert_signing_standard_serial_predecessors'
          || '(uuid,uuid,uuid,integer,integer,xid8)', 'EXECUTE')
      then
        raise check_violation;
      end if;
      execute format('set local role %I', role_name);
      begin
        execute format('select 1 from %s', target);
        raise check_violation;
      exception when insufficient_privilege then
        if role_name <> 'oc_guest_commit_login' and sqlerrm <> format('permission denied for table %s', table_name) then
          raise;
        end if;
      end;
      reset role;
    end loop;

    probe := 'temporary-rls-grants';
    execute format('grant select, insert, update, delete on %s to anon, authenticated, authenticator, oc_standard_receipt_worker', target);
    foreach browser in array admins loop
      perform set_config('request.jwt.claims', jsonb_build_object('sub', browser, 'role', 'authenticated')::text, true);
      foreach role_name in array array['anon', 'authenticated', 'authenticator', 'oc_standard_receipt_worker']::name[] loop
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
          execute format('update %s set evidence_id = $1', target) using tenant;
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
  end loop;
  probe := 'owner-recheck';
  if (select count(*) from opencharter_private.signing_standard_signature_receipts) <> 4
    or (select count(*) from opencharter_private.signing_standard_entered_fields) <> 4
  then
    raise check_violation;
  end if;
exception when others then
  raise exception 'Standard receipt RLS probe % SQLSTATE %', probe, sqlstate;
end;
$$;
select pg_temp.check_standard_receipt_controls();
rollback;
