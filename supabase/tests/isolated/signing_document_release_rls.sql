-- Roll back temporary table grants, role and simulated JWT independently.
begin;
create function pg_temp.assert_document_release_rls()
returns void language plpgsql volatile as $$
declare
  browser record;
  role_name name;
  target uuid;
  affected bigint;
  relation constant regclass := 'opencharter_private.signing_document_releases';
begin
  if (select count(*) from opencharter_private.signing_document_releases) <> 3
    or (select count(distinct company_id) from opencharter_private.signing_document_releases) <> 3
    or (select array_agg(output_kind order by output_kind) from opencharter_private.signing_document_releases)
      is distinct from array['normalized-pdf', 'rendered-preview', 'sealed-ciphertext']::text[]
  then
    raise exception 'Owner controls require populated releases in all three tenants';
  end if;
  create role oc_document_release_worker nologin noinherit;
  grant usage on schema opencharter_private to anon, authenticated, authenticator, service_role, oc_document_release_worker;

  foreach role_name in array array['anon', 'authenticated', 'authenticator', 'service_role', 'oc_document_release_worker']::name[] loop
    execute format('set local role %I', role_name);
    begin
      perform 1 from opencharter_private.signing_document_releases;
      raise exception 'An API or unqualified worker role read a release without a grant';
    exception when insufficient_privilege then
      null;
    end;
    begin
      perform opencharter_private.accept_signing_document_release(null, null, null, null, null, null, null,
        null, null, null, null, null, null, null, null);
      raise exception 'An API or unqualified worker role could accept a release';
    exception when insufficient_privilege then
      if sqlerrm <> 'permission denied for function accept_signing_document_release' then
        raise;
      end if;
    end;
    reset role;
  end loop;

  grant select, insert, update, delete on opencharter_private.signing_document_releases
    to anon, authenticated, authenticator, oc_document_release_worker;

  -- Exercise RLS independently of missing ACLs, including an authenticated
  -- administrator of each populated tenant and an unqualified workload.
  for browser in
    select distinct m.user_id
    from public.memberships as m join opencharter_private.signing_document_releases as a using (company_id)
    where m.role = 'admin'
  loop
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', browser.user_id, 'role', 'authenticated')::text, true);
    foreach role_name in array array['anon', 'authenticated', 'authenticator', 'oc_document_release_worker']::name[] loop
      if (select rolbypassrls or rolsuper from pg_roles where rolname = role_name)
        or not has_table_privilege(role_name, relation, 'SELECT')
        or not has_table_privilege(role_name, relation, 'INSERT')
        or not has_table_privilege(role_name, relation, 'UPDATE')
        or not has_table_privilege(role_name, relation, 'DELETE')
      then
        raise exception 'Unexpected role profile in the isolated release RLS probe';
      end if;
      for target in select distinct company_id from opencharter_private.signing_document_releases loop
        execute format('set local role %I', role_name);
        if exists (select 1 from opencharter_private.signing_document_releases where company_id = target) then
          raise exception 'A non-bypass role read a protected release';
        end if;
        begin
          insert into opencharter_private.signing_document_releases (company_id) values (target);
          raise exception 'A non-bypass role inserted a protected release';
        exception when insufficient_privilege then
          if sqlerrm <> 'new row violates row-level security policy for table "signing_document_releases"' then
            raise;
          end if;
        end;
        update opencharter_private.signing_document_releases set output_kind = 'normalized-pdf';
        get diagnostics affected = row_count;
        if affected <> 0 then
          raise exception 'A non-bypass role changed a protected release';
        end if;
        delete from opencharter_private.signing_document_releases;
        get diagnostics affected = row_count;
        if affected <> 0 then
          raise exception 'A non-bypass role removed a protected release';
        end if;
        reset role;
      end loop;
    end loop;
  end loop;

  if (select count(*) from opencharter_private.signing_document_releases) <> 3 then
    raise exception 'Owner controls changed after the isolated RLS probe';
  end if;
end;
$$;

select pg_temp.assert_document_release_rls();
rollback;
