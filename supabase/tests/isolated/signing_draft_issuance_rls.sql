-- The committed T241/T248 run supplies two populated synthetic tenants.
-- Roll back every temporary role, grant and probe independently.
begin;
create function pg_temp.assert_signing_draft_issuance_rls()
returns void language plpgsql volatile as $$
declare
  browsers uuid[];
  targets uuid[];
  browser uuid;
  role_name name;
  current_slot boolean;
  relation regclass;
  table_name text;
  target uuid;
  affected bigint;
  probe text := 'owner-control';
begin
  select array_agg(distinct company_id) into targets
  from opencharter_private.signing_draft_issuances;
  select array_agg(distinct m.user_id) into browsers
  from public.memberships as m join opencharter_private.signing_draft_issuances as a using (company_id)
  where m.role = 'admin';
  if (select count(*) from opencharter_private.signing_draft_issuances) <> 2
    or cardinality(targets) is distinct from 2
    or cardinality(browsers) is distinct from 2
    or (select count(*) from opencharter_private.signing_draft_transitions) <> 19
    or (select array_agg(action order by action) from opencharter_private.signing_draft_transitions
      where action in ('cancel', 'consume', 'edit', 'replace', 'revoke'))
      is distinct from array['cancel', 'consume', 'edit', 'replace', 'revoke']
  then
    raise exception 'Signing draft RLS needs both committed progression controls';
  end if;

  probe := 'setup';
  create role oc_draft_issuance_worker nologin noinherit;
  grant usage on schema opencharter_private to anon, authenticated, authenticator, service_role, oc_draft_issuance_worker;

  foreach role_name in array array['anon', 'authenticated', 'authenticator', 'service_role', 'oc_draft_issuance_worker']::name[] loop
    probe := 'acl-role';
    execute format('set local role %I', role_name);
    probe := 'acl-slot';
    begin
      perform 1 from opencharter_private.signing_draft_issuances;
      raise exception 'An API or unqualified worker role read a draft slot';
    exception when insufficient_privilege then
      if sqlerrm <> 'permission denied for table signing_draft_issuances' then
        raise;
      end if;
    end;
    probe := 'acl-history';
    begin
      perform 1 from opencharter_private.signing_draft_transitions;
      raise exception 'An API or unqualified worker role read draft history';
    exception when insufficient_privilege then
      if sqlerrm <> 'permission denied for table signing_draft_transitions' then
        raise;
      end if;
    end;
    probe := 'acl-confirmation';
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

  probe := 'temporary-grants';
  grant select, insert, update, delete on opencharter_private.signing_draft_issuances, opencharter_private.signing_draft_transitions
    to anon, authenticated, authenticator, oc_draft_issuance_worker;

  -- These are the same compiled statements for every role and tenant.
  foreach current_slot in array array[true, false] loop
    table_name := case when current_slot then 'signing_draft_issuances' else 'signing_draft_transitions' end;
    relation := ('opencharter_private.' || table_name)::regclass;
    foreach browser in array browsers loop
      perform set_config('request.jwt.claims',
        jsonb_build_object('sub', browser, 'role', 'authenticated')::text, true);
      foreach role_name in array array['anon', 'authenticated', 'authenticator', 'oc_draft_issuance_worker']::name[] loop
        probe := 'rls-role';
        if (select rolbypassrls or rolsuper from pg_roles where rolname = role_name)
          or not has_table_privilege(role_name, relation, 'SELECT')
          or not has_table_privilege(role_name, relation, 'INSERT')
          or not has_table_privilege(role_name, relation, 'UPDATE')
          or not has_table_privilege(role_name, relation, 'DELETE')
        then
          raise exception 'Unexpected role profile in draft issuance RLS probe';
        end if;
        foreach target in array targets loop
          execute format('set local role %I', role_name);
          probe := 'rls-select';
          if current_slot then
            if exists (select 1 from opencharter_private.signing_draft_issuances where company_id = target) then
              raise exception 'A non-bypass role read a protected draft slot';
            end if;
          elsif exists (select 1 from opencharter_private.signing_draft_transitions where company_id = target) then
            raise exception 'A non-bypass role read protected draft history';
          end if;

          probe := 'rls-insert';
          begin
            if current_slot then
              insert into opencharter_private.signing_draft_issuances (company_id) values (target);
            else
              insert into opencharter_private.signing_draft_transitions (company_id) values (target);
            end if;
            raise exception 'A non-bypass role inserted a protected draft record';
          exception when insufficient_privilege then
            if sqlerrm <> format('new row violates row-level security policy for table "%s"', table_name) then
              raise;
            end if;
          end;

          probe := 'rls-update';
          if current_slot then
            update opencharter_private.signing_draft_issuances set operation_id = target;
          else
            update opencharter_private.signing_draft_transitions set operation_id = target;
          end if;
          get diagnostics affected = row_count;
          if affected <> 0 then
            raise exception 'A non-bypass role changed a protected draft record';
          end if;

          probe := 'rls-delete';
          if current_slot then
            delete from opencharter_private.signing_draft_issuances;
          else
            delete from opencharter_private.signing_draft_transitions;
          end if;
          get diagnostics affected = row_count;
          if affected <> 0 then
            raise exception 'A non-bypass role removed a protected draft record';
          end if;
          reset role;
        end loop;
      end loop;
    end loop;
  end loop;

  probe := 'owner-recheck';
  if (select count(*) from opencharter_private.signing_draft_issuances) <> 2
    or (select count(*) from opencharter_private.signing_draft_transitions) <> 19
  then
    raise exception 'Owner controls changed after draft RLS probes';
  end if;
exception when others then
  raise exception 'Draft issuance RLS probe % SQLSTATE %', probe, sqlstate;
end;
$$;
select pg_temp.assert_signing_draft_issuance_rls();
rollback;
