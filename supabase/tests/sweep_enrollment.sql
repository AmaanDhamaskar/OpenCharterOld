-- All fixtures and schedule changes roll back in the database runner.
do $$ begin
  perform set_config('opencharter.sweep_test', gen_random_uuid()::text, true);
end; $$;

create function pg_temp.sweep_id(label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.sweep_test') || label)::uuid;
$$;

create function pg_temp.sweep_claims(actor uuid, session_id uuid)
returns text language sql as $$
  select jsonb_build_object('sub', actor, 'role', 'authenticated',
    'is_anonymous', false, 'session_id', session_id)::text;
$$;

create function pg_temp.sweep_assert(ok boolean, label text)
returns void language plpgsql as $$
begin
  if ok is distinct from true then
    raise exception 'Sweep enrollment test failed: %', label;
  end if;
end;
$$;

create function pg_temp.sweep_deny(statement text, expected text, label text)
returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Sweep enrollment test unexpectedly succeeded: %', label using errcode = 'OC071';
exception when others then
  if sqlstate <> expected then
    raise exception 'Sweep enrollment test failed: % (expected %, got %)', label, expected, sqlstate;
  end if;
end;
$$;

create function pg_temp.sweep_read(grant_row public.memberships, scope text, detector text)
returns jsonb language sql as $$
  select to_jsonb(s) from public.read_sweep_schedule(
    grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at, scope, detector
  ) as s;
$$;

create function pg_temp.sweep_change(
  grant_row public.memberships, scope text, detector text, operation text,
  expected_version bigint, cadence integer, approved boolean default true
)
returns jsonb language sql as $$
  select to_jsonb(s) from public.change_sweep_schedule(
    grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at, scope, detector,
    operation, expected_version, cadence, approved
  ) as s;
$$;

do $$
declare
  home uuid := pg_temp.sweep_id('home');
  other uuid := pg_temp.sweep_id('other');
  actor uuid := pg_temp.sweep_id('admin');
  session_id uuid := pg_temp.sweep_id('admin-session');
  claims text := pg_temp.sweep_claims(actor, session_id);
  admin_grant public.memberships;
  foreign_grant public.memberships;
  backup_grant public.memberships;
  replacement public.memberships;
  candidate public.memberships;
  result jsonb;
  schedule_id uuid;
  compliance_id uuid;
  foreign_id uuid;
  role_name text;
  access_role text;
  operation text;
  statement text;
  validator text;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select pg_temp.sweep_id(name), pg_temp.sweep_id(name)::text || '@example.test', now(), false
  from unnest(array['admin', 'backup', 'member', 'finance', 'counsel', 'advisor', 'guest', 'nonmember']) as users(name);
  insert into auth.sessions (id, user_id)
  select pg_temp.sweep_id(name || '-session'), pg_temp.sweep_id(name)
  from unnest(array['admin', 'backup', 'member', 'finance', 'counsel', 'advisor', 'guest', 'nonmember']) as users(name);
  insert into public.companies (id, name)
  values (home, 'Fictional Enrollment'), (other, 'Fictional Other Company');
  insert into public.invitations (company_id, email, role, token_hash)
  values (home, pg_temp.sweep_id('guest')::text || '@example.test', 'guest', repeat(md5(pg_temp.sweep_id('guest-invite')::text), 2));
  insert into public.memberships (company_id, user_id, role, workspace_scopes)
  select company, pg_temp.sweep_id(name), role, scopes from (values
    (home, 'admin', 'admin', '{}'::text[]), (home, 'backup', 'admin', '{}'::text[]),
    (home, 'member', 'member', array['equity', 'compliance']), (home, 'finance', 'finance', array['equity', 'compliance']),
    (home, 'counsel', 'counsel', array['equity']), (home, 'advisor', 'advisor', array['fundraising']),
    (other, 'admin', 'admin', '{}'::text[])
  ) as grants(company, name, role, scopes);
  select m.* into strict admin_grant from public.memberships as m where m.company_id = home and m.user_id = actor;
  select m.* into strict foreign_grant from public.memberships as m where m.company_id = other and m.user_id = actor;
  select m.* into strict backup_grant from public.memberships as m
  where m.company_id = home and m.user_id = pg_temp.sweep_id('backup');

  perform set_config('request.jwt.claims', claims, true);
  set local role authenticated;
  result := pg_temp.sweep_read(admin_grant, 'equity', 'record_integrity');
  perform pg_temp.sweep_assert(result = jsonb_build_object('schedule_id', null, 'enabled', false,
    'cadence_minutes', null, 'version', 0, 'updated_at', null), 'first read defaults to disabled');
  perform pg_temp.sweep_deny(format('select pg_temp.sweep_change(%L, %L, %L, %L, 0, 10, false)',
    admin_grant, 'equity', 'record_integrity', 'enroll'), '42501', 'explicit approval required');
  perform pg_temp.sweep_deny(format('select pg_temp.sweep_change(%L, %L, %L, %L, 0, null)',
    admin_grant, 'equity', 'record_integrity', 'pause'), '42501', 'cannot pause an absent enrollment');
  foreach operation in array array['0', '10081', 'null'] loop
    perform pg_temp.sweep_deny(format('select pg_temp.sweep_change(%L, %L, %L, %L, 0, %s)',
      admin_grant, 'equity', 'record_integrity', 'enroll', operation), '22023', 'cadence bounds');
  end loop;
  perform pg_temp.sweep_deny(format('select pg_temp.sweep_change(%L, %L, %L, %L, 0, 10)',
    admin_grant, 'compliance', 'record_integrity', 'enroll'), '22023', 'detector workspace mismatch');
  perform pg_temp.sweep_deny(format('select pg_temp.sweep_read(%L, %L, %L)',
    admin_grant, 'record', 'record_integrity'), '22023', 'Record is outside the integrity detector scope');
  result := pg_temp.sweep_change(admin_grant, 'equity', 'record_integrity', 'enroll', 0, 10);
  schedule_id := (result ->> 'schedule_id')::uuid;
  perform pg_temp.sweep_assert(result -> 'enabled' = 'true' and result -> 'version' = '1'
    and result -> 'cadence_minutes' = '10' and schedule_id is not null, 'first enrollment');
  perform pg_temp.sweep_assert(pg_temp.sweep_read(admin_grant, 'equity', 'record_integrity') = result
    and not (result ? 'actor_id') and not (result ? 'membership_id'), 'scoped operator read');
  result := pg_temp.sweep_change(admin_grant, 'compliance', 'compliance_deadlines', 'enroll', 0, 10080);
  compliance_id := (result ->> 'schedule_id')::uuid;
  result := pg_temp.sweep_change(foreign_grant, 'equity', 'record_integrity', 'enroll', 0, 1);
  foreign_id := (result ->> 'schedule_id')::uuid;
  perform pg_temp.sweep_deny(format('select pg_temp.sweep_change(%L, %L, %L, %L, 0, 10)',
    admin_grant, 'equity', 'record_integrity', 'enroll'), '42501', 'initial version is stale');
  candidate := admin_grant;
  candidate.company_id := other;
  perform pg_temp.sweep_deny(format('select pg_temp.sweep_read(%L, %L, %L)',
    candidate, 'equity', 'record_integrity'), '42501', 'same actor grant from another tenant');
  candidate := admin_grant;
  candidate.updated_at := candidate.updated_at - interval '1 microsecond';
  perform pg_temp.sweep_deny(format('select pg_temp.sweep_change(%L, %L, %L, %L, 1, 10)',
    candidate, 'equity', 'record_integrity', 'reschedule'), '42501', 'forged grant version');
  reset role;

  perform pg_temp.sweep_assert(opencharter_private.lock_sweep_enrollment(home, schedule_id, 1,
    actor, admin_grant.id, admin_grant.updated_at, 'equity', 'record_integrity'), 'valid Equity enrollment');
  perform pg_temp.sweep_assert(opencharter_private.lock_sweep_enrollment(home, compliance_id, 1,
    actor, admin_grant.id, admin_grant.updated_at, 'compliance', 'compliance_deadlines'), 'valid Compliance enrollment');
  perform pg_temp.sweep_assert(opencharter_private.lock_sweep_enrollment(other, foreign_id, 1,
    actor, foreign_grant.id, foreign_grant.updated_at, 'equity', 'record_integrity'), 'valid second tenant enrollment');
  perform pg_temp.sweep_assert(not opencharter_private.lock_sweep_enrollment(other, schedule_id, 1,
    actor, foreign_grant.id, foreign_grant.updated_at, 'equity', 'record_integrity'), 'foreign schedule identity');
  perform pg_temp.sweep_assert(not opencharter_private.lock_sweep_enrollment(home, schedule_id, 1,
    actor, foreign_grant.id, foreign_grant.updated_at, 'equity', 'record_integrity'), 'foreign membership identity');
  perform pg_temp.sweep_assert(not opencharter_private.lock_sweep_enrollment(home, schedule_id, 1,
    backup_grant.user_id, backup_grant.id, backup_grant.updated_at, 'equity', 'record_integrity'), 'substitute admin');
  perform pg_temp.sweep_assert(not opencharter_private.lock_sweep_enrollment(home, compliance_id, 1,
    actor, admin_grant.id, admin_grant.updated_at, 'equity', 'record_integrity'), 'substitute detector and workspace');
  perform pg_temp.sweep_assert(not opencharter_private.lock_sweep_enrollment(home, schedule_id, 1,
    actor, admin_grant.id, admin_grant.updated_at - interval '1 microsecond', 'equity', 'record_integrity'),
    'substitute membership version');

  -- Exercise table ACLs under each SQL role and RPC authorization for every product role.
  validator := format('select opencharter_private.lock_sweep_enrollment(%L, %L, 1, %L, %L, %L, %L, %L)',
    home, schedule_id, actor, admin_grant.id, admin_grant.updated_at, 'equity', 'record_integrity');
  foreach access_role in array array['anon', 'authenticated', 'service_role'] loop
    execute format('set local role %I', access_role);
    foreach statement in array array[
      'select * from opencharter_private.sweep_schedules',
      'insert into opencharter_private.sweep_schedules default values',
      'update opencharter_private.sweep_schedules set enabled = false',
      'delete from opencharter_private.sweep_schedules'
    ] loop
      perform pg_temp.sweep_deny(statement, '42501', access_role || ' direct table access');
    end loop;
    perform pg_temp.sweep_deny(validator, '42501', access_role || ' direct validator access');
    if access_role <> 'authenticated' then
      perform pg_temp.sweep_deny(format('select pg_temp.sweep_read(%L, %L, %L)',
        admin_grant, 'equity', 'record_integrity'), '42501', access_role || ' operator read');
      perform pg_temp.sweep_deny(format('select pg_temp.sweep_change(%L, %L, %L, %L, 1, null)',
        admin_grant, 'equity', 'record_integrity', 'pause'), '42501', access_role || ' operator write');
    end if;
    reset role;
  end loop;
  foreach role_name in array array['member', 'finance', 'counsel', 'advisor', 'guest', 'nonmember'] loop
    select m.* into candidate from public.memberships as m
    where m.company_id = home and m.user_id = pg_temp.sweep_id(role_name);
    if not found then
      candidate := admin_grant;
      candidate.user_id := pg_temp.sweep_id(role_name);
    end if;
    perform set_config('request.jwt.claims', pg_temp.sweep_claims(candidate.user_id,
      pg_temp.sweep_id(role_name || '-session')), true);
    set local role authenticated;
    perform pg_temp.sweep_deny(format('select pg_temp.sweep_read(%L, %L, %L)',
      candidate, 'equity', 'record_integrity'), '42501', role_name || ' read');
    foreach operation in array array['enroll', 'pause', 'reschedule'] loop
      perform pg_temp.sweep_deny(format('select pg_temp.sweep_change(%L, %L, %L, %L, 1, %s)',
        candidate, 'equity', 'record_integrity', operation, case operation when 'pause' then 'null' else '10' end),
        '42501', role_name || ' change');
    end loop;
    perform pg_temp.sweep_deny(format('select pg_temp.sweep_read(%L, %L, %L)',
      admin_grant, 'equity', 'record_integrity'), '42501', role_name || ' impersonated admin');
    reset role;
  end loop;

  -- Verify the policies separately from the ACL in this rollback transaction.
  grant usage on schema opencharter_private to anon;
  grant select, insert, update, delete on opencharter_private.sweep_schedules to anon, authenticated;
  foreach role_name in array array['admin', 'member', 'finance', 'counsel', 'advisor', 'guest', 'nonmember', 'anon'] loop
    if role_name = 'anon' then
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      set local role anon;
    else
      perform set_config('request.jwt.claims', pg_temp.sweep_claims(pg_temp.sweep_id(role_name),
        pg_temp.sweep_id(role_name || '-session')), true);
      set local role authenticated;
    end if;
    perform pg_temp.sweep_assert(row_security_active('opencharter_private.sweep_schedules'),
      role_name || ' RLS active');
    perform pg_temp.sweep_assert((select count(*) = 0 from opencharter_private.sweep_schedules),
      role_name || ' RLS hides both tenants');
    perform pg_temp.sweep_deny(format(
      'insert into opencharter_private.sweep_schedules
        (company_id, workspace_scope, task, actor_id, membership_id, membership_updated_at, cadence_minutes, updated_at)
       values (%L, %L, %L, %L, %L, %L, 10, clock_timestamp())',
      other, 'compliance', 'compliance_deadlines', actor, foreign_grant.id, foreign_grant.updated_at),
      '42501', role_name || ' RLS denies insert');
    update opencharter_private.sweep_schedules as s set enabled = false
    where s.company_id = home and s.id = schedule_id;
    perform pg_temp.sweep_assert(not found, role_name || ' RLS hides update');
    delete from opencharter_private.sweep_schedules as s where s.company_id = home and s.id = schedule_id;
    perform pg_temp.sweep_assert(not found, role_name || ' RLS hides delete');
    reset role;
  end loop;
  revoke select, insert, update, delete on opencharter_private.sweep_schedules from anon, authenticated;
  revoke usage on schema opencharter_private from anon;

  perform set_config('request.jwt.claims', pg_temp.sweep_claims(actor, pg_temp.sweep_id('backup-session')), true);
  set local role authenticated;
  perform pg_temp.sweep_deny(format('select pg_temp.sweep_change(%L, %L, %L, %L, 1, null)',
    admin_grant, 'equity', 'record_integrity', 'pause'), '42501', 'another account session');
  reset role;
  perform set_config('request.jwt.claims', claims, true);
  update auth.sessions set not_after = clock_timestamp() - interval '1 second' where id = session_id;
  set local role authenticated;
  perform pg_temp.sweep_deny(format('select pg_temp.sweep_read(%L, %L, %L)',
    admin_grant, 'equity', 'record_integrity'), '42501', 'expired operator session');
  reset role;
  perform pg_temp.sweep_assert(opencharter_private.lock_sweep_enrollment(home, schedule_id, 1,
    actor, admin_grant.id, admin_grant.updated_at, 'equity', 'record_integrity'), 'enrollment survives session expiry');
  update auth.users set banned_until = clock_timestamp() + interval '1 day' where id = actor;
  perform pg_temp.sweep_assert(not opencharter_private.lock_sweep_enrollment(home, schedule_id, 1,
    actor, admin_grant.id, admin_grant.updated_at, 'equity', 'record_integrity'), 'suspended account');
  update auth.sessions set not_after = null where id = session_id;
  set local role authenticated;
  perform pg_temp.sweep_deny(format('select pg_temp.sweep_change(%L, %L, %L, %L, 1, null)',
    admin_grant, 'equity', 'record_integrity', 'pause'), '42501', 'suspended operator');
  reset role;
  update auth.users set banned_until = null where id = actor;

  perform set_config('request.jwt.claims', pg_temp.sweep_claims(backup_grant.user_id,
    pg_temp.sweep_id('backup-session')), true);
  set local role authenticated;
  perform pg_temp.sweep_deny(format('select pg_temp.sweep_read(%L, %L, %L)',
    admin_grant, 'record', 'record_integrity'), '42501', 'invalid scope cannot expose another admin grant');
  result := pg_temp.sweep_change(backup_grant, 'equity', 'record_integrity', 'reschedule', 1, 30);
  perform pg_temp.sweep_assert(result -> 'enabled' = 'true' and result -> 'version' = '2'
    and result -> 'cadence_minutes' = '30', 'reschedule from another admin');
  reset role;
  perform pg_temp.sweep_assert(not opencharter_private.lock_sweep_enrollment(home, schedule_id, 1,
    actor, admin_grant.id, admin_grant.updated_at, 'equity', 'record_integrity'), 'reschedule fences v1');
  perform pg_temp.sweep_assert(opencharter_private.lock_sweep_enrollment(home, schedule_id, 2,
    actor, admin_grant.id, admin_grant.updated_at, 'equity', 'record_integrity'), 'reschedule keeps exact grant');
  set local role authenticated;
  begin
    perform pg_temp.sweep_change(backup_grant, 'equity', 'record_integrity', 'pause', 2, null);
    raise exception 'Roll back speculative schedule change' using errcode = 'OC072';
  exception when sqlstate 'OC072' then
    null;
  end;
  perform pg_temp.sweep_assert(pg_temp.sweep_read(backup_grant, 'equity', 'record_integrity') = result,
    'rollback preserves enabled state, cadence and version');
  result := pg_temp.sweep_change(backup_grant, 'equity', 'record_integrity', 'pause', 2, null);
  perform pg_temp.sweep_assert(result -> 'enabled' = 'false' and result -> 'version' = '3'
    and result -> 'cadence_minutes' = '30', 'pause keeps cadence');
  reset role;
  perform pg_temp.sweep_assert(not opencharter_private.lock_sweep_enrollment(home, schedule_id, 3,
    actor, admin_grant.id, admin_grant.updated_at, 'equity', 'record_integrity'), 'paused current version');
  set local role authenticated;
  result := pg_temp.sweep_change(backup_grant, 'equity', 'record_integrity', 'reschedule', 3, 60);
  perform pg_temp.sweep_assert(result -> 'enabled' = 'false' and result -> 'version' = '4', 'rescheduling stays paused');
  result := pg_temp.sweep_change(backup_grant, 'equity', 'record_integrity', 'enroll', 4, 60);
  perform pg_temp.sweep_assert(result -> 'enabled' = 'true' and result -> 'version' = '5'
    and (result ->> 'schedule_id')::uuid = schedule_id, 'explicit re-enrollment keeps schedule identity');
  reset role;
  perform pg_temp.sweep_assert(opencharter_private.lock_sweep_enrollment(home, schedule_id, 5,
    backup_grant.user_id, backup_grant.id, backup_grant.updated_at, 'equity', 'record_integrity'), 'new enrollment grant');
  perform pg_temp.sweep_assert(not opencharter_private.lock_sweep_enrollment(home, schedule_id, 5,
    actor, admin_grant.id, admin_grant.updated_at, 'equity', 'record_integrity'), 'old authority cannot be revived');

  update public.memberships set workspace_scopes = array['equity'] where id = backup_grant.id
  returning * into replacement;
  perform pg_temp.sweep_assert(not opencharter_private.lock_sweep_enrollment(home, schedule_id, 5,
    backup_grant.user_id, backup_grant.id, backup_grant.updated_at, 'equity', 'record_integrity'), 'grant version changed');
  perform pg_temp.sweep_assert(not opencharter_private.lock_sweep_enrollment(home, schedule_id, 5,
    replacement.user_id, replacement.id, replacement.updated_at, 'equity', 'record_integrity'),
    'a current version cannot replace the stored version');
  delete from public.memberships where id = admin_grant.id;
  perform pg_temp.sweep_assert(not opencharter_private.lock_sweep_enrollment(home, compliance_id, 1,
    actor, admin_grant.id, admin_grant.updated_at, 'compliance', 'compliance_deadlines'), 'revoked enrollment grant');
  insert into public.memberships (company_id, user_id, role) values (home, actor, 'admin') returning * into replacement;
  perform pg_temp.sweep_assert(not opencharter_private.lock_sweep_enrollment(home, compliance_id, 1,
    actor, replacement.id, replacement.updated_at, 'compliance', 'compliance_deadlines'), 'reinvitation cannot revive grant');

  perform pg_temp.sweep_assert((select count(*) = 5 from public.audit_log as a
    where a.company_id = home and a.resource_type = 'sweep_schedules' and a.resource_id = schedule_id),
    'exact audit count for accepted Equity changes');
  perform pg_temp.sweep_assert(exists (
    select 1 from public.audit_log as a where a.company_id = home and a.resource_id = schedule_id
      and a.action = 'sweep_schedule.reschedule' and a.details -> 'current' -> 'version' = '2'
      and a.created_by = backup_grant.user_id
      and a.details ->> 'operator_membership_id' = backup_grant.id::text
      and a.details -> 'previous' -> 'version' = '1'
      and a.details -> 'current' ->> 'membership_id' = admin_grant.id::text
      and not (a.details -> 'current' ? 'session_id')
  ), 'audit ties operator, enrollment and version without session data');
end;
$$;
