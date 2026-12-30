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

  for item in
    select p.oid::regprocedure as signature from pg_proc as p
    where p.pronamespace = 'pg_catalog'::regnamespace
      and (p.oid >= 16384 or p.proname in ('lo_creat', 'lo_create', 'lo_from_bytea', 'lo_import'))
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
