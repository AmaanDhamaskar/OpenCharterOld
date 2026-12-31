-- Roll back temporary table grants, role and simulated JWT independently.
begin;
create function pg_temp.assert_document_preparation_rls()
returns void language plpgsql volatile as $$
declare
  browser record;
  role_name name;
  target uuid;
  affected bigint;
  relation constant regclass := 'opencharter_private.signing_document_preparations';
begin
  if (select count(*) from opencharter_private.signing_document_preparations) <> 2
    or (select count(distinct company_id) from opencharter_private.signing_document_preparations) <> 2
    or (select array_agg(purpose order by purpose) from opencharter_private.signing_document_preparations)
      is distinct from array['secure-send', 'signing']::text[]
  then
    raise exception 'Owner controls require populated preparations in both tenants';
  end if;
  create role oc_document_preparation_worker nologin noinherit;
  grant usage on schema opencharter_private to anon, authenticated, authenticator, service_role, oc_document_preparation_worker;

  foreach role_name in array array['anon', 'authenticated', 'authenticator', 'service_role', 'oc_document_preparation_worker']::name[] loop
    execute format('set local role %I', role_name);
    begin
      perform 1 from opencharter_private.signing_document_preparations;
      raise exception 'An API or unqualified worker role read a preparation without a grant';
    exception when insufficient_privilege then
      null;
    end;
    begin
      perform opencharter_private.prepare_signing_document(null, null, null, null, null, null, null,
        null, null, null, null, null);
      raise exception 'An API or unqualified worker role could call preparation prepare';
    exception when insufficient_privilege then
      if sqlerrm <> 'permission denied for function prepare_signing_document' then
        raise;
      end if;
    end;
    reset role;
  end loop;

  grant select, insert, update, delete on opencharter_private.signing_document_preparations
    to anon, authenticated, authenticator, oc_document_preparation_worker;

  -- Exercise RLS independently of missing ACLs, including an authenticated
  -- administrator of each populated tenant and an unqualified workload.
  for browser in
    select distinct m.user_id
    from public.memberships as m join opencharter_private.signing_document_preparations as a using (company_id)
    where m.role = 'admin'
  loop
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', browser.user_id, 'role', 'authenticated')::text, true);
    foreach role_name in array array['anon', 'authenticated', 'authenticator', 'oc_document_preparation_worker']::name[] loop
      if (select rolbypassrls or rolsuper from pg_roles where rolname = role_name)
        or not has_table_privilege(role_name, relation, 'SELECT')
        or not has_table_privilege(role_name, relation, 'INSERT')
        or not has_table_privilege(role_name, relation, 'UPDATE')
        or not has_table_privilege(role_name, relation, 'DELETE')
      then
        raise exception 'Unexpected role profile in the isolated preparation RLS probe';
      end if;
      for target in select distinct company_id from opencharter_private.signing_document_preparations loop
        execute format('set local role %I', role_name);
        if exists (select 1 from opencharter_private.signing_document_preparations where company_id = target) then
          raise exception 'A non-bypass role read a protected preparation';
        end if;
        begin
          insert into opencharter_private.signing_document_preparations (company_id) values (target);
          raise exception 'A non-bypass role inserted a protected preparation';
        exception when insufficient_privilege then
          if sqlerrm <> 'new row violates row-level security policy for table "signing_document_preparations"' then
            raise;
          end if;
        end;
        update opencharter_private.signing_document_preparations set command = 'download';
        get diagnostics affected = row_count;
        if affected <> 0 then
          raise exception 'A non-bypass role changed a protected preparation';
        end if;
        delete from opencharter_private.signing_document_preparations;
        get diagnostics affected = row_count;
        if affected <> 0 then
          raise exception 'A non-bypass role removed a protected preparation';
        end if;
        reset role;
      end loop;
    end loop;
  end loop;

  if (select count(*) from opencharter_private.signing_document_preparations) <> 2 then
    raise exception 'Owner controls changed after the isolated RLS probe';
  end if;
end;
$$;

select pg_temp.assert_document_preparation_rls();
rollback;
