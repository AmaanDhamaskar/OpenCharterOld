\set ON_ERROR_STOP on
begin;
set local search_path = pg_catalog;

do $fixture$
declare
  lane text;
begin
  foreach lane in array array['member', 'guest', 'effect', 'issuer', 'control'] loop
    execute format('create role %I login noinherit', 'oc_t122_' || lane);
  end loop;
  execute format('revoke temporary on database %I from public', current_database());
end;
$fixture$;

create role oc_t122_extra nologin noinherit;
revoke connect on database template1 from public;
revoke usage on schema public, information_schema from public;
-- Narrow the synthetic profile to known-compatible catalog privileges.
-- Remove default PUBLIC rights on information_schema views and routines,
-- the initdb PL/pgSQL extension's handlers and built-in large-object
-- creation routines. The disposable installer session retains its own rights.
revoke execute on all routines in schema pg_catalog from public;
revoke execute on all routines in schema information_schema from public;
revoke all on all tables in schema pg_catalog, information_schema from public;
revoke all on all sequences in schema pg_catalog, information_schema from public;
do $catalog_columns$
declare
  column_acl record;
begin
  for column_acl in
    select c.oid::regclass as relation_name, a.attname
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    where c.relnamespace in ('pg_catalog'::regnamespace, 'information_schema'::regnamespace)
      and a.attnum <> 0 and not a.attisdropped
      and exists (select 1 from aclexplode(a.attacl) acl where acl.grantee = 0)
  loop
    execute format('revoke all (%I) on table %s from public',
      column_acl.attname, column_acl.relation_name);
  end loop;
end;
$catalog_columns$;
grant execute on function pg_catalog.length(text) to public;
grant select on table pg_catalog.pg_class, pg_catalog.pg_namespace to public;

create schema oc_t122_commands;
create schema oc_t122_test;
grant usage on schema oc_t122_commands to
  oc_t122_member, oc_t122_guest, oc_t122_effect, oc_t122_issuer, oc_t122_control;

create table oc_t122_commands.private_rows (company_id uuid primary key, marker text);
alter table oc_t122_commands.private_rows enable row level security;
alter table oc_t122_commands.private_rows force row level security;
create sequence oc_t122_commands.private_sequence;

create function oc_t122_test.manifest(with_commands boolean) returns jsonb
language sql stable set search_path = pg_catalog
return jsonb_build_object(
  'database', current_database(),
  'lanes', (
    select jsonb_object_agg(lane, jsonb_build_object(
      'login', 'oc_t122_' || lane,
      'schema', 'oc_t122_commands',
      'commands', case when with_commands then jsonb_build_array(
        jsonb_build_object('name', lane, 'argumentTypes', jsonb_build_array('pg_catalog.bytea'))
      ) else '[]'::jsonb end))
    from unnest(array['member', 'guest', 'effect', 'issuer', 'control']) as names(lane)
  )
);

create function oc_t122_test.install_commands() returns void
language plpgsql set search_path = pg_catalog as $commands$
declare
  lane text;
begin
  foreach lane in array array['member', 'guest', 'effect', 'issuer', 'control'] loop
    execute format('create function oc_t122_commands.%I(bytea) returns integer language sql return 1', lane);
    execute format('revoke all on function oc_t122_commands.%I(bytea) from public', lane);
    execute format('grant execute on function oc_t122_commands.%I(bytea) to %I', lane, 'oc_t122_' || lane);
  end loop;
  create function oc_t122_commands.member(text) returns integer language sql return 1;
  revoke execute on function oc_t122_commands.member(text) from public;
end;
$commands$;

create function oc_t122_test.apply_drift(scenario integer) returns void
language plpgsql set search_path = pg_catalog as $drift$
declare
  toast_relation regclass;
begin
  if scenario between 41 and 43 then
    revoke usage on schema pg_catalog from public;
    if has_schema_privilege('oc_t122_member', 'pg_catalog', 'USAGE') then
      raise exception 'Signing login ACL catalog USAGE revocation failed';
    end if;
  end if;

  if (scenario between 37 and 40 or scenario between 44 and 52)
    and exists (
      select 1
      from unnest(array['member', 'guest', 'effect', 'issuer', 'control']) as lanes(lane)
      where has_schema_privilege('oc_t122_' || lane, 'oc_t122_test', 'USAGE')
    )
  then
    raise exception 'Signing login ACL fixture requires a schema without USAGE';
  end if;

  if scenario between 53 and 56 then
    -- Target only the empty synthetic table's TOAST relation. No rows are accessed.
    select toast.oid::regclass into toast_relation
    from pg_class fixture
    join pg_class toast on toast.oid = fixture.reltoastrelid
    where fixture.oid = 'oc_t122_commands.private_rows'::regclass
      and toast.relnamespace = 'pg_toast'::regnamespace and toast.relkind = 't';

    if toast_relation is null or exists (
      select 1
      from unnest(array['member', 'guest', 'effect', 'issuer', 'control']) as lanes(lane)
      where has_schema_privilege('oc_t122_' || lane, 'pg_toast', 'USAGE')
    ) then
      raise exception 'Signing login ACL fixture requires a synthetic TOAST relation without schema USAGE';
    end if;
  end if;

  case scenario
    when 1 then
      grant execute on function oc_t122_commands.member(bytea) to oc_t122_guest;
    when 2 then
      create function oc_t122_commands.extra() returns integer language sql return 1;
      revoke execute on function oc_t122_commands.extra() from public;
      grant execute on function oc_t122_commands.extra() to oc_t122_issuer;
    when 3 then
      create procedure oc_t122_commands.extra() language plpgsql as 'begin null; end;';
    when 4 then
      grant execute on function oc_t122_commands.member(text) to oc_t122_member;
    when 5 then
      revoke execute on function oc_t122_commands.issuer(bytea) from oc_t122_issuer;
    when 6 then
      grant select (marker) on oc_t122_commands.private_rows to oc_t122_effect;
    when 7 then
      grant usage on sequence oc_t122_commands.private_sequence to oc_t122_guest;
    when 8 then
      grant maintain on oc_t122_commands.private_rows to oc_t122_control;
    when 9 then
      grant select on oc_t122_commands.private_rows to oc_t122_extra;
      grant oc_t122_extra to oc_t122_member with inherit true, set false;
    when 10 then
      grant oc_t122_extra to oc_t122_member with inherit false, set true;
    when 11 then
      grant oc_t122_member to oc_t122_extra;
    when 12 then
      execute format('grant temporary on database %I to public', current_database());
    when 13 then
      execute format('grant create on database %I to oc_t122_issuer', current_database());
    when 14 then
      grant create on schema oc_t122_commands to oc_t122_guest;
    when 15 then
      grant usage on schema public to public;
    when 16 then
      -- Ownership is disallowed even outside the login's visible schema.
      alter schema oc_t122_test owner to oc_t122_issuer;
    when 17 then
      grant usage on schema oc_t122_commands to oc_t122_member with grant option;
    when 18 then
      grant execute on function oc_t122_commands.member(bytea) to oc_t122_member with grant option;
    when 19 then
      alter role oc_t122_control nologin;
    when 20 then
      create function pg_catalog.oc_t122_extra() returns integer language sql return 1;
    when 21 then
      grant execute on function pg_catalog.plpgsql_validator(oid) to oc_t122_issuer;
    when 22 then
      grant select (rolpassword) on pg_catalog.pg_authid to oc_t122_member;
    when 23 then
      grant execute on function pg_catalog.pg_reload_conf() to oc_t122_member;
    when 24 then
      perform set_config('opencharter.signing_login_acl_manifest',
        (oc_t122_test.manifest(true) #- '{lanes,control}')::text, true);
    when 25 then
      perform set_config('opencharter.signing_login_acl_manifest',
        jsonb_set(oc_t122_test.manifest(true), '{lanes,guest,login}', '"oc_t122_member"')::text, true);
    when 26 then
      -- Duplicate keys must fail before the JSONB conversion discards one.
      perform set_config('opencharter.signing_login_acl_manifest',
        '{"database":"wrong",' || substr(oc_t122_test.manifest(true)::text, 2), true);
    when 27 then
      perform set_config('opencharter.signing_login_acl_manifest',
        jsonb_set(oc_t122_test.manifest(true),
          '{lanes,issuer,commands,0,argumentTypes}', '["pg_catalog.text"]')::text, true);
    when 28 then
      grant execute on function oc_t122_commands.control(bytea) to public;
    when 29 then
      grant connect on database template1 to oc_t122_control;
    when 30 then
      grant execute on function pg_catalog.lo_create(oid) to oc_t122_guest;
    when 31 then
      alter role oc_t122_effect bypassrls;
    when 32 then
      perform set_config('opencharter.signing_login_acl_manifest',
        jsonb_set(oc_t122_test.manifest(true), '{lanes,member,login}', '"oc_t122_missing"')::text, true);
    when 33 then
      grant usage on schema oc_t122_commands to public;
    when 34 then
      grant set on parameter log_statement to oc_t122_effect;
    when 35 then
      create function oc_t122_commands.default_arg(bytea default null)
        returns integer language sql return 1;
      revoke execute on function oc_t122_commands.default_arg(bytea) from public;
      grant execute on function oc_t122_commands.default_arg(bytea) to oc_t122_control;
      revoke execute on function oc_t122_commands.control(bytea) from oc_t122_control;
      perform set_config('opencharter.signing_login_acl_manifest',
        jsonb_set(oc_t122_test.manifest(true), '{lanes,control,commands,0,name}', '"default_arg"')::text, true);
    when 36 then
      perform set_config('opencharter.signing_login_acl_manifest',
        jsonb_set(oc_t122_test.manifest(true), '{database}', '"wrong"')::text, true);
    when 37 then
      alter table oc_t122_commands.private_rows set schema oc_t122_test;
      grant select on oc_t122_test.private_rows to oc_t122_guest;
    when 38 then
      alter sequence oc_t122_commands.private_sequence set schema oc_t122_test;
      grant usage on sequence oc_t122_test.private_sequence to oc_t122_issuer;
    when 39 then
      alter table oc_t122_commands.private_rows set schema oc_t122_test;
      grant update (marker) on oc_t122_test.private_rows to oc_t122_effect;
    when 40 then
      alter table oc_t122_commands.private_rows set schema oc_t122_test;
      grant select (ctid) on oc_t122_test.private_rows to oc_t122_member;
    when 41 then
      create function pg_catalog.oc_t122_hidden() returns integer language sql return 1;
    when 42 then
      grant select on pg_catalog.pg_authid to public;
    when 43 then
      grant select (rolname) on pg_catalog.pg_authid to public;
    when 44 then
      create function oc_t122_test.hidden() returns integer language sql return 1;
      revoke execute on function oc_t122_test.hidden() from public;
      grant execute on function oc_t122_test.hidden() to oc_t122_member;
    when 45 then
      -- Keep the default PUBLIC EXECUTE ACL on this inert routine.
      create function oc_t122_test.hidden() returns integer language sql return 1;
    when 46 then
      alter sequence oc_t122_commands.private_sequence set schema oc_t122_test;
      grant usage on sequence oc_t122_test.private_sequence to public;
    when 47 then
      alter sequence oc_t122_commands.private_sequence set schema oc_t122_test;
      grant update on sequence oc_t122_test.private_sequence to oc_t122_issuer;
    when 48 then
      alter sequence oc_t122_commands.private_sequence set schema oc_t122_test;
      grant update on sequence oc_t122_test.private_sequence to public;
    when 49 then
      alter sequence oc_t122_commands.private_sequence set schema oc_t122_test;
      grant select on sequence oc_t122_test.private_sequence to oc_t122_issuer;
    when 50 then
      alter sequence oc_t122_commands.private_sequence set schema oc_t122_test;
      grant select on sequence oc_t122_test.private_sequence to public;
    when 51 then
      alter table oc_t122_commands.private_rows set schema oc_t122_test;
      grant select on oc_t122_test.private_rows to public;
    when 52 then
      alter table oc_t122_commands.private_rows set schema oc_t122_test;
      grant update (marker) on oc_t122_test.private_rows to public;
    when 53 then
      execute format('grant select on table %s to oc_t122_member', toast_relation);
    when 54 then
      execute format('grant select on table %s to public', toast_relation);
    when 55 then
      execute format('grant select (chunk_data) on table %s to oc_t122_member', toast_relation);
    when 56 then
      execute format('grant select (chunk_data) on table %s to public', toast_relation);
    else
      raise exception 'Invalid signing login ACL fixture case';
  end case;
end;
$drift$;

-- The installer owns these helpers. Remove their default PUBLIC EXECUTE
-- rights to keep the synthetic signing login profile valid.
revoke execute on all routines in schema oc_t122_test from public;

select set_config('opencharter.signing_login_acl_manifest',
  oc_t122_test.manifest(false)::text, true) is not null as manifest_loaded \gset
