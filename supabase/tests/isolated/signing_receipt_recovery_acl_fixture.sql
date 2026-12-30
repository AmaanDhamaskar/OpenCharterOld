-- SPDX-License-Identifier: AGPL-3.0-or-later
-- No other suite uses this disposable database after the recovery cases.
-- Match the T122 catalog profile while retaining the initdb built-ins.
create role oc_receipt_test_member login noinherit;
create role oc_receipt_test_effect login noinherit;
create role oc_receipt_test_issuer login noinherit;
create role oc_receipt_test_control login noinherit;

grant usage on schema signing_receipt_recovery to oc_receipt_guest_sign, oc_receipt_guest_view,
  oc_receipt_test_member, oc_receipt_test_effect, oc_receipt_test_issuer, oc_receipt_test_control;
grant execute on function signing_receipt_recovery.recover_sign(bytea), signing_receipt_recovery.recover_view(bytea)
  to oc_receipt_guest_sign, oc_receipt_guest_view;

do $catalog_profile$
declare
  item record;
begin
  for item in select datname from pg_database where datallowconn loop
    execute format('revoke temporary on database %I from public', item.datname);
    if item.datname <> current_database() then
      execute format('revoke connect on database %I from public', item.datname);
    end if;
  end loop;

  for item in select nspname from pg_namespace where nspname <> 'pg_catalog' and left(nspname, 3) <> 'pg_' loop
    execute format('revoke usage on schema %I from public', item.nspname);
    execute format('revoke execute on all routines in schema %I from public', item.nspname);
    execute format('revoke all on all tables in schema %I from public', item.nspname);
    execute format('revoke all on all sequences in schema %I from public', item.nspname);
  end loop;

  -- This lane uses scalar catalog routines and needs no catalog relation
  -- grants. The initdb image can leave PUBLIC grants on catalog views that
  -- have no recorded initial ACL, even with information_schema removed.
  revoke all on all tables in schema pg_catalog from public;
  revoke all on all sequences in schema pg_catalog from public;

  for item in
    select c.oid::regclass as relation_name, a.attname
    from pg_attribute as a
    join pg_class as c on c.oid = a.attrelid
    where a.attnum > 0 and not a.attisdropped
      and exists (select 1 from aclexplode(a.attacl) as acl where acl.grantee = 0)
  loop
    execute format('revoke all (%I) on table %s from public', item.attname, item.relation_name);
  end loop;

  for item in
    select p.oid::regprocedure as signature
    from pg_proc as p
    where p.pronamespace = 'pg_catalog'::regnamespace
      and (p.oid >= 16384 or p.proname in ('lo_creat', 'lo_create', 'lo_from_bytea', 'lo_import')
        or exists (
          select 1 from pg_depend as d where (d.classid, d.objid, d.refclassid) =
            ('pg_proc'::regclass, p.oid, 'pg_extension'::regclass)
        ) or not exists (
          select 1 from aclexplode(coalesce(
            (select i.initprivs from pg_init_privs as i
              where (i.classoid, i.objoid, i.objsubid, i.privtype) = ('pg_proc'::regclass, p.oid, 0, 'i')),
            acldefault('f', p.proowner)
          )) as acl
          where acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
        ))
  loop
    execute format('revoke execute on routine %s from public', item.signature);
  end loop;

  revoke usage on language plpgsql from public;
end;
$catalog_profile$;

create function signing_receipt_fixture.manifest(p_login name)
returns jsonb language sql stable set search_path = pg_catalog, pg_temp
as $manifest$
  select jsonb_build_object('database', current_database(), 'lanes',
    jsonb_object_agg(lane, jsonb_build_object(
      'login', case lane when 'guest' then p_login::text else 'oc_receipt_test_' || lane end,
      'schema', 'signing_receipt_recovery',
      'commands', case lane when 'guest' then '[
        {"name":"recover_sign","argumentTypes":["pg_catalog.bytea"]},
        {"name":"recover_view","argumentTypes":["pg_catalog.bytea"]}
      ]'::jsonb else '[]'::jsonb end
    ))
  ) from unnest(array['guest', 'member', 'effect', 'issuer', 'control']) as lanes(lane);
$manifest$;
revoke all on function signing_receipt_fixture.manifest(name) from public, anon, authenticated, service_role, authenticator;
