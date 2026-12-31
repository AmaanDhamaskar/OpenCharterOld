-- The committed T241/T248 run supplies two populated synthetic tenants.
-- Roll back every temporary role, grant and probe independently.
begin;
create function pg_temp.assert_signing_draft_issuance_rls()
returns void language plpgsql volatile as $$
declare
  browser record;
  role_name name;
  relation regclass;
  target uuid;
  found_row boolean;
  affected bigint;
begin
  if (select count(*) from opencharter_private.signing_draft_issuances) <> 2
    or (select count(distinct company_id) from opencharter_private.signing_draft_issuances) <> 2
    or (select count(*) from opencharter_private.signing_draft_transitions) <> 8
    or (select count(*) from opencharter_private.signing_draft_transitions where action = 'edit') <> 1
  then
    raise exception 'Signing draft RLS needs both committed progression controls';
  end if;
  create role oc_draft_issuance_worker nologin noinherit;
  grant usage on schema opencharter_private to anon, authenticated, authenticator, service_role, oc_draft_issuance_worker;

  foreach relation in array array[
    'opencharter_private.signing_draft_issuances',
    'opencharter_private.signing_draft_transitions'
  ]::regclass[] loop
    foreach role_name in array array['anon', 'authenticated', 'authenticator', 'service_role', 'oc_draft_issuance_worker']::name[] loop
      execute format('set local role %I', role_name);
      begin
        execute format('select 1 from %s', relation);
        raise exception 'An API or unqualified worker role read a draft record';
      exception when insufficient_privilege then
        null;
      end;
      begin
        perform opencharter_private.lock_signing_draft_confirmation(
          null, null, null, null, null, null, null, null, null, null, null);
        raise exception 'An API or unqualified worker role could lock a confirmation';
      exception when insufficient_privilege then
        if sqlerrm <> 'permission denied for function lock_signing_draft_confirmation' then
          raise;
        end if;
      end;
      reset role;
    end loop;

    execute format('grant select, insert, update, delete on %s to anon, authenticated, authenticator, oc_draft_issuance_worker', relation);
    for browser in
      select distinct m.user_id
      from public.memberships as m join opencharter_private.signing_draft_issuances as a using (company_id)
      where m.role = 'admin'
    loop
      perform set_config('request.jwt.claims',
        jsonb_build_object('sub', browser.user_id, 'role', 'authenticated')::text, true);
      foreach role_name in array array['anon', 'authenticated', 'authenticator', 'oc_draft_issuance_worker']::name[] loop
        if (select rolbypassrls or rolsuper from pg_roles where rolname = role_name)
          or not has_table_privilege(role_name, relation, 'SELECT')
          or not has_table_privilege(role_name, relation, 'INSERT')
          or not has_table_privilege(role_name, relation, 'UPDATE')
          or not has_table_privilege(role_name, relation, 'DELETE')
        then
          raise exception 'Unexpected role profile in draft issuance RLS probe';
        end if;
        for target in select distinct company_id from opencharter_private.signing_draft_issuances loop
          execute format('set local role %I', role_name);
          execute format('select exists (select 1 from %s where company_id = $1)', relation) into found_row using target;
          if found_row then
            raise exception 'A non-bypass role read a protected draft record';
          end if;
          begin
            execute format('insert into %s (company_id) values ($1)', relation) using target;
            raise exception 'A non-bypass role inserted a protected draft record';
          exception when insufficient_privilege then
            if sqlerrm <> format('new row violates row-level security policy for table "%s"',
              (select relname from pg_class where oid = relation))
            then
              raise;
            end if;
          end;
          execute format('update %s set operation_id = $1', relation) using target;
          get diagnostics affected = row_count;
          if affected <> 0 then
            raise exception 'A non-bypass role changed a protected draft record';
          end if;
          execute format('delete from %s', relation);
          get diagnostics affected = row_count;
          if affected <> 0 then
            raise exception 'A non-bypass role removed a protected draft record';
          end if;
          reset role;
        end loop;
      end loop;
    end loop;
  end loop;

  if (select count(*) from opencharter_private.signing_draft_issuances) <> 2
    or (select count(*) from opencharter_private.signing_draft_transitions) <> 8
  then
    raise exception 'Owner controls changed after draft RLS probes';
  end if;
end;
$$;
select pg_temp.assert_signing_draft_issuance_rls();
rollback;
