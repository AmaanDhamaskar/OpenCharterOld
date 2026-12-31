-- Roll back temporary table grants, role and simulated JWT independently.
begin;
create function pg_temp.assert_electronic_consent_rls()
returns void language plpgsql volatile as $$
declare
  browser record;
  role_name name;
  target uuid;
  affected bigint;
  relation constant regclass := 'opencharter_private.signing_electronic_consents';
begin
  if (select count(*) from opencharter_private.signing_electronic_consents) <> 3
    or (select count(distinct company_id) from opencharter_private.signing_electronic_consents) <> 2
    or (select array_agg(a.routing order by a.routing)
      from opencharter_private.signing_electronic_consents as c
      join opencharter_private.signing_envelope_recipients as a
        on (a.company_id, a.envelope_id, a.review_revision_id, a.assignment_id) =
          (c.company_id, c.envelope_id, c.review_revision_id, c.assignment_id)
      where c.accepted) is distinct from array['parallel', 'parallel', 'serial']::text[]
  then
    raise exception 'Owner controls require populated consents in both tenants';
  end if;
  create role oc_electronic_consent_worker nologin noinherit;
  grant usage on schema opencharter_private to anon, authenticated, authenticator, service_role, oc_electronic_consent_worker;

  foreach role_name in array array['anon', 'authenticated', 'authenticator', 'service_role', 'oc_electronic_consent_worker']::name[] loop
    execute format('set local role %I', role_name);
    begin
      perform 1 from opencharter_private.signing_electronic_consents;
      raise exception 'An API or unqualified worker role read a consent receipt without a grant';
    exception when insufficient_privilege then
      null;
    end;
    begin
      perform opencharter_private.prepare_signing_electronic_consent(null, null, null, null, null, null, null,
        null, null, null, null);
      raise exception 'An API or unqualified worker role could call consent prepare';
    exception when insufficient_privilege then
      if sqlerrm <> 'permission denied for function prepare_signing_electronic_consent' then
        raise;
      end if;
    end;
    reset role;
  end loop;

  grant select, insert, update, delete on opencharter_private.signing_electronic_consents
    to anon, authenticated, authenticator, oc_electronic_consent_worker;

  -- Exercise RLS independently of missing ACLs, including an authenticated
  -- administrator of each populated tenant and an unqualified workload.
  for browser in
    select distinct m.user_id
    from public.memberships as m join opencharter_private.signing_electronic_consents as a using (company_id)
    where m.role = 'admin'
  loop
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', browser.user_id, 'role', 'authenticated')::text, true);
    foreach role_name in array array['anon', 'authenticated', 'authenticator', 'oc_electronic_consent_worker']::name[] loop
      if (select rolbypassrls or rolsuper from pg_roles where rolname = role_name)
        or not has_table_privilege(role_name, relation, 'SELECT')
        or not has_table_privilege(role_name, relation, 'INSERT')
        or not has_table_privilege(role_name, relation, 'UPDATE')
        or not has_table_privilege(role_name, relation, 'DELETE')
      then
        raise exception 'Unexpected role profile in the isolated consent RLS probe';
      end if;
      for target in select distinct company_id from opencharter_private.signing_electronic_consents loop
        execute format('set local role %I', role_name);
        if exists (select 1 from opencharter_private.signing_electronic_consents where company_id = target) then
          raise exception 'A non-bypass role read a protected consent';
        end if;
        begin
          insert into opencharter_private.signing_electronic_consents (company_id) values (target);
          raise exception 'A non-bypass role inserted a protected consent';
        exception when insufficient_privilege then
          if sqlerrm <> 'new row violates row-level security policy for table "signing_electronic_consents"' then
            raise;
          end if;
        end;
        update opencharter_private.signing_electronic_consents set accepted = false;
        get diagnostics affected = row_count;
        if affected <> 0 then
          raise exception 'A non-bypass role changed a protected consent';
        end if;
        delete from opencharter_private.signing_electronic_consents;
        get diagnostics affected = row_count;
        if affected <> 0 then
          raise exception 'A non-bypass role removed a protected consent';
        end if;
        reset role;
      end loop;
    end loop;
  end loop;

  if (select count(*) from opencharter_private.signing_electronic_consents) <> 3 then
    raise exception 'Owner controls changed after the isolated RLS probe';
  end if;
end;
$$;

select pg_temp.assert_electronic_consent_rls();
rollback;
