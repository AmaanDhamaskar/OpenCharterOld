-- T215's privilege fixture rolls itself back inside the outer database suite.
create function pg_temp.t215_assert(ok boolean, phase text)
returns void language plpgsql as $$
begin
  if ok is distinct from true then
    raise exception 'Pending logout fixture failed at %', phase;
  end if;
end;
$$;

create function pg_temp.t215_deny(command text, expected text, phase text, fixed_message text default null)
returns void language plpgsql as $$
declare
  message text;
  detail text;
  hint text;
begin
  execute command;
  raise exception 'Unexpected pending logout fixture success' using errcode = 'OC404';
exception when others then
  get stacked diagnostics message = message_text, detail = pg_exception_detail, hint = pg_exception_hint;
  perform pg_temp.t215_assert(sqlstate = expected and
    (fixed_message is null or (message, detail, hint) = (fixed_message, '', '')), phase);
end;
$$;

do $pending_logout_access$
declare
  target constant regclass := 'opencharter_private.signing_guest_start_logout_pending'::regclass;
  prepare_signature constant text :=
    'opencharter_private.prepare_signing_guest_start_logout(uuid,text,text,uuid,bigint,uuid,uuid,bigint,jsonb,uuid)';
  finish_signature constant text :=
    'opencharter_private.finish_signing_guest_start_logout(uuid,text,text,uuid,bigint,uuid,uuid,bigint,jsonb,uuid,jsonb)';
  blocked constant text := 'Invalid signing guest start logout';
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  home_actor uuid := gen_random_uuid();
  away_actor uuid := gen_random_uuid();
  flow uuid := gen_random_uuid();
  other_flow uuid := gen_random_uuid();
  principal uuid := gen_random_uuid();
  operation uuid := gen_random_uuid();
  origin constant text := 'https://pending.example.test';
  started bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  cutoff bigint := started + 900000;
  role_name name;
  routine regprocedure;
  tenant uuid;
  actor uuid;
  affected bigint;
  prepare_call text;
  finish_call text;
  insert_call text;
  hint jsonb;
  prepared jsonb;
begin
  perform pg_temp.t215_assert(exists (
    select 1 from pg_class as c where c.oid = target and c.relrowsecurity and c.relforcerowsecurity
      and not exists (
        select 1 from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) as a where a.grantee <> c.relowner
      )
  ), 'forced RLS and explicit ACL');
  perform pg_temp.t215_assert((
    select array_agg(p.polcmd order by p.polcmd) = array['a', 'd', 'r', 'w']::"char"[]
    from pg_policy as p where p.polrelid = target
      and pg_get_expr(p.polqual, p.polrelid) is not distinct from case when p.polcmd <> 'a' then 'false' end
      and pg_get_expr(p.polwithcheck, p.polrelid) is not distinct from case when p.polcmd in ('a', 'w') then 'false' end
  ), 'all four deny policies');
  perform pg_temp.t215_assert(exists (
    select 1 from pg_constraint as c
    where c.conrelid = target and c.confrelid = 'opencharter_private.signing_guest_starts'::regclass
      and c.contype = 'f' and c.confdeltype = 'c' and not c.condeferrable
      and c.conkey = array[1, 2]::smallint[] and c.confkey = array[1, 2]::smallint[]
  ), 'tenant-qualified pending parent');
  perform pg_temp.t215_assert(exists (
    select 1 from pg_trigger as t
    where t.tgrelid = target and t.tgname = 'signing_guest_start_logout_no_pending_commit'
      and t.tgenabled = 'A' and t.tgdeferrable and t.tginitdeferred
  ), 'unfinished preparation guard');
  perform pg_temp.t215_assert(exists (
    select 1 from pg_trigger as t
    where t.tgrelid = target and t.tgname = 'signing_guest_start_logout_require_verdict'
      and t.tgenabled = 'A' and t.tgtype = 1 + 2 + 8
      and t.tgfoid = 'opencharter_private.check_signing_guest_start_logout_pending()'::regprocedure
  ), 'guarded cascade requires a verdict');
  perform pg_temp.t215_assert((
    select count(*) = 4 from pg_trigger as t
    where t.tgrelid in ('opencharter_private.signing_guest_challenges'::regclass,
        'opencharter_private.signing_guest_starts'::regclass)
      and t.tgname in ('signing_guest_challenges_keep_history', 'signing_guest_challenges_keep_history_on_truncate',
        'signing_guest_starts_keep_binding', 'signing_guest_starts_keep_history_on_truncate')
      and t.tgenabled in ('A', 'O') and t.tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure
  ), 'immutable history trigger metadata');

  foreach routine in array array[
    prepare_signature::regprocedure,
    finish_signature::regprocedure,
    'opencharter_private.check_signing_guest_start_logout_pending()'::regprocedure,
    'opencharter_private.lock_signing_guest_start_logout(uuid,text,text,uuid,bigint,uuid,bigint,jsonb)'::regprocedure,
    'opencharter_private.signing_guest_start_logout_proof_check(jsonb,uuid,uuid,bigint)'::regprocedure,
    'opencharter_private.finish_signing_code_entry_transition(
      uuid,text,bigint,uuid,bigint,uuid,text,text,uuid,bigint,jsonb,uuid,bigint,jsonb,jsonb)'::regprocedure
  ] loop
    perform pg_temp.t215_assert(exists (
      select 1 from pg_proc as p where p.oid = routine and not p.prosecdef and p.provolatile = 'v'
        and p.proconfig = array['search_path=pg_catalog, pg_temp']
        and not exists (
          select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
          where a.grantee <> p.proowner and a.privilege_type = 'EXECUTE'
        )
    ), 'private invoker metadata');
    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator']::name[] loop
      perform pg_temp.t215_assert(not has_function_privilege(role_name, routine, 'EXECUTE'), 'effective command ACL');
    end loop;
  end loop;

  begin
    create role synthetic_pending_logout_worker nologin nobypassrls;
    -- A CREATEROLE runner's automatic PostgreSQL 17 membership lacks SET.
    grant synthetic_pending_logout_worker to current_user with set true;
    insert into public.companies (id, name) values (home, 'Fictional pending sign'), (away, 'Fictional pending view');
    insert into auth.users (id, email, email_confirmed_at, is_anonymous)
    select id, id::text || '@example.test', clock_timestamp(), false
    from unnest(array[home_actor, away_actor]) as users(id);
    insert into public.memberships (company_id, user_id, role)
    values (home, home_actor, 'admin'), (away, away_actor, 'admin');
    insert into opencharter_private.signing_guest_starts (
      company_id, flow_id, origin, family, key_generation, binding_generation, command_generation, started_at_ms,
      expires_at_ms, cookie_verifier, tab_verifier, redeem_verifier, continue_verifier, logout_verifier
    ) select company, selector, origin, family, 7, 1, 1, started, cutoff,
      repeat('a', 42) || 'A', repeat('b', 42) || 'A', repeat('c', 42) || 'A', repeat('d', 42) || 'A', repeat('e', 42) || 'A'
    from (values (home, flow, 'signer'), (away, other_flow, 'viewer')) as fixture(company, selector, family);

    hint := opencharter_private.read_signing_guest_start(home, origin, 7, flow);
    prepare_call := format('select opencharter_private.prepare_signing_guest_start_logout(
      %L,%L,%L,%L,7,%L,null,%L,%L,%L)', home, origin, 'signer', flow, principal, cutoff, hint, operation);
    perform pg_temp.t215_deny(format('select opencharter_private.prepare_signing_guest_start_logout(
      %L,%L,%L,%L,7,%L,%L,%L,%L,%L)', home, origin, 'signer', flow, principal, gen_random_uuid(), cutoff, hint, operation),
      '23514', 'assigned selector refused on start path', blocked);
    perform pg_temp.t215_deny(format('select opencharter_private.prepare_signing_guest_start_logout(
      %L,%L,%L,%L,8,%L,null,%L,%L,%L)', home, origin, 'signer', flow, principal, cutoff, hint, operation),
      '23514', 'stale proof key generation', blocked);
    perform pg_temp.t215_deny(format('select opencharter_private.prepare_signing_guest_start_logout(
      %L,%L,%L,%L,7,%L,null,%L,%L,%L)', home, 'https://other.example.test', 'signer', flow, principal, cutoff, hint, operation),
      '23514', 'crossed origin', blocked);
    execute prepare_call into strict prepared;
    finish_call := format('select opencharter_private.finish_signing_guest_start_logout(
      %L,%L,%L,%L,7,%L,null,%L,%L,%L,%L)', home, origin, 'signer', flow, principal, cutoff, hint, operation,
      prepared->'proofCheck' || '{"verified":true}'::jsonb);
    perform pg_temp.t215_assert(
      (prepared->'entry', prepared #>> '{proofCheck,stage}') = (hint, 'redeem'),
      'populated signer preparation');
    perform opencharter_private.prepare_signing_guest_start_logout(away, origin, 'viewer', other_flow, 7,
      principal, null, cutoff, opencharter_private.read_signing_guest_start(away, origin, 7, other_flow), gen_random_uuid());
    perform pg_temp.t215_assert(
      (select count(*) from opencharter_private.signing_guest_start_logout_pending where not verified) = 2,
      'both populated owner controls');
    perform pg_temp.t215_deny('set constraints opencharter_private.signing_guest_start_logout_no_pending_commit immediate',
      '23514', 'unfinished operation denied', blocked);
    perform pg_temp.t215_deny(format('delete from %s where company_id = %L', target, home),
      '23514', 'unfinished operation cannot be removed', blocked);
    perform pg_temp.t215_deny(format('select opencharter_private.finish_signing_guest_start_logout(
      %L,%L,%L,%L,7,%L,null,%L,%L,%L,%L)', home, origin, 'signer', flow, principal, cutoff, hint, operation,
      prepared->'proofCheck' || '{"verified":false}'::jsonb), '23514', 'negative worker verdict', blocked);
    perform pg_temp.t215_deny(format('delete from opencharter_private.signing_guest_starts where (company_id, flow_id) =
      (%L,%L)', home, flow), '23514', 'live start requires a completed checked operation', 'Invalid signing guest start');

    grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator,
      synthetic_pending_logout_worker;
    foreach role_name in array array['anon', 'authenticated', 'service_role', 'authenticator',
      'synthetic_pending_logout_worker']::name[] loop
      perform pg_temp.t215_assert(not exists (
        select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) as p(priv)
        where has_table_privilege(role_name, target, p.priv)
      ), 'effective table ACL including MAINTAIN');
      perform pg_temp.t215_assert(not exists (
        select 1 from pg_attribute as a cross join unnest(array['SELECT','INSERT','UPDATE','REFERENCES']) as p(priv)
        where a.attrelid = target and a.attnum > 0 and not a.attisdropped
          and has_column_privilege(role_name, target, a.attnum, p.priv)
      ), 'all effective column privileges');

      for tenant, actor in select * from (values (home, home_actor), (away, away_actor)) as users(tenant, actor) loop
        perform set_config('request.jwt.claims', jsonb_build_object('sub', actor, 'role', role_name)::text, true);
        execute format('set local role %I', role_name);
        perform pg_temp.t215_deny(format('select count(*) from %s where company_id = %L', target, tenant),
          '42501', 'populated row access denied');
        perform pg_temp.t215_deny(prepare_call, '42501', 'prepare ACL denial');
        perform pg_temp.t215_deny(finish_call, '42501', 'finish ACL denial');
        set local role none;
      end loop;
    end loop;

    grant select, insert, update, delete on opencharter_private.signing_guest_start_logout_pending
      to anon, authenticated, authenticator, synthetic_pending_logout_worker;
    foreach role_name in array array['anon', 'authenticated', 'authenticator', 'synthetic_pending_logout_worker']::name[] loop
      perform pg_temp.t215_assert(not exists (
        select 1 from pg_roles as r where r.rolname = role_name and (r.rolsuper or r.rolbypassrls)
      ), 'RLS probe role cannot bypass policies');
      foreach actor in array array[home_actor, away_actor] loop
        perform set_config('request.jwt.claims', jsonb_build_object('sub', actor, 'role', role_name)::text, true);
        execute format('set local role %I', role_name);
        perform pg_temp.t215_assert(row_security_active(target), 'RLS active');
        for tenant in select unnest(array[home, away]) loop
          execute format('select count(*) from %s where company_id = %L', target, tenant) into affected;
          perform pg_temp.t215_assert(affected = 0, 'RLS hides same and other tenant rows');
          insert_call := format('insert into %s (company_id, flow_id, proof_check) values (%L,%L,%L)',
            target, tenant, gen_random_uuid(), '{}'::jsonb);
          perform pg_temp.t215_deny(insert_call, '42501', 'RLS insert denied',
            'new row violates row-level security policy for table "signing_guest_start_logout_pending"');
        end loop;
        execute format('update %s set verified = true', target);
        get diagnostics affected = row_count;
        perform pg_temp.t215_assert(affected = 0, 'RLS constant update');
        execute format('delete from %s', target);
        get diagnostics affected = row_count;
        perform pg_temp.t215_assert(affected = 0, 'RLS unconditional delete');
        set local role none;
      end loop;
    end loop;

    execute finish_call into strict prepared;
    perform pg_temp.t215_assert(prepared = '{"status":"revoked"}'::jsonb and
      (select count(*) from opencharter_private.signing_guest_start_logout_pending where not verified) = 1,
      'owner retires only the exact signer start after the worker verdict');
    perform pg_temp.t215_deny(finish_call, '23514', 'same-operation replay', blocked);
    perform pg_temp.t215_deny(prepare_call, '23514', 'retirement prevents new prepare with stale hint', blocked);
    raise exception 'Roll back pending logout access fixture' using errcode = 'OC215';
  exception when sqlstate 'OC215' then null;
  end;

  perform pg_temp.t215_assert(not exists (select 1 from public.companies where id in (home, away))
    and not exists (select 1 from pg_roles where rolname = 'synthetic_pending_logout_worker')
    and not exists (select 1 from opencharter_private.signing_guest_start_logout_pending where company_id in (home, away)),
    'independent fixture rollback');
end;
$pending_logout_access$;
