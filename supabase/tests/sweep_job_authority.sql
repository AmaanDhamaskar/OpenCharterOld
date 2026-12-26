-- The database runner rolls back the fictional enrollments, runs and queue history.
create function pg_temp.sweep_job_assert(ok boolean, label text)
returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Sweep job test failed: %', label; end if;
end;
$$;

create function pg_temp.sweep_job_denied(statement text, expected_code text, label text)
returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Sweep job operation unexpectedly succeeded' using errcode = 'OC083';
exception when others then
  if sqlstate <> expected_code then
    raise exception 'Sweep job test failed: % (expected %, got %)', label, expected_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.sweep_job_change(
  grant_row public.memberships, scope text, detector text, operation text, version bigint, cadence integer
)
returns uuid language sql as $$
  select s.schedule_id from public.change_sweep_schedule(
    grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at,
    scope, detector, operation, version, cadence, true
  ) as s;
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  admin_actor uuid := gen_random_uuid();
  backup_actor uuid := gen_random_uuid();
  admin_session uuid := gen_random_uuid();
  backup_session uuid := gen_random_uuid();
  admin_claims text := jsonb_build_object(
    'role', 'authenticated', 'sub', admin_actor, 'is_anonymous', false, 'session_id', admin_session)::text;
  backup_claims text := jsonb_build_object(
    'role', 'authenticated', 'sub', backup_actor, 'is_anonymous', false, 'session_id', backup_session)::text;
  admin_grant public.memberships;
  backup_grant public.memberships;
  away_grant public.memberships;
  equity_schedule uuid;
  compliance_schedule uuid;
  away_schedule uuid;
  legacy_run uuid := gen_random_uuid();
  legacy_job uuid;
  equity record;
  compliance record;
  substitute record;
  replacement record;
  recovered record;
  claim jsonb;
  recovered_claim jsonb;
  equity_token uuid;
  compliance_token uuid;
  invocation_id uuid;
  fence uuid := gen_random_uuid();
  ready_at timestamptz := clock_timestamp() - interval '1 minute';
  role_name text;
  outcome text;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (admin_actor, admin_actor::text || '@example.test', now(), false),
    (backup_actor, backup_actor::text || '@example.test', now(), false);
  insert into auth.sessions (id, user_id) values (admin_session, admin_actor), (backup_session, backup_actor);
  insert into public.companies (id, name) values (home, 'Fictional Sweep Company'), (away, 'Fictional Away Company');
  insert into public.memberships (company_id, user_id, role)
  values (home, admin_actor, 'admin'), (home, backup_actor, 'admin'), (away, admin_actor, 'admin');
  select m.* into strict admin_grant from public.memberships as m where m.company_id = home and m.user_id = admin_actor;
  select m.* into strict backup_grant from public.memberships as m where m.company_id = home and m.user_id = backup_actor;
  select m.* into strict away_grant from public.memberships as m where m.company_id = away and m.user_id = admin_actor;

  perform set_config('request.jwt.claims', admin_claims, true);
  set local role authenticated;
  equity_schedule := pg_temp.sweep_job_change(admin_grant, 'equity', 'record_integrity', 'enroll', 0, 10);
  compliance_schedule := pg_temp.sweep_job_change(admin_grant, 'compliance', 'compliance_deadlines', 'enroll', 0, 10);
  away_schedule := pg_temp.sweep_job_change(away_grant, 'equity', 'record_integrity', 'enroll', 0, 10);
  reset role;

  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    perform pg_temp.sweep_job_assert(not has_function_privilege(role_name,
      'opencharter_private.create_sweep_run_and_job(uuid,uuid,bigint)', 'EXECUTE')
      and not has_function_privilege(role_name,
        'opencharter_private.lock_sweep_run_enrollment(uuid,uuid)', 'EXECUTE'),
      'sweep helpers are private for ' || role_name);
  end loop;

  -- Seed the unbound shape that predates migration 04660, including a historical job.
  insert into opencharter_private.agent_runs (
    company_id, id, actor_id, membership_id, membership_updated_at, workspace_scope, task, run_kind
  ) values (
    home, legacy_run, admin_actor, admin_grant.id, admin_grant.updated_at, 'equity',
    'record_integrity', 'record_integrity_sweep'
  );
  insert into opencharter_private.agent_jobs (company_id, run_id, kind, available_at)
  values (home, legacy_run, 'record_integrity_sweep', ready_at) returning id into legacy_job;
  perform pg_temp.sweep_job_assert(not opencharter_private.lock_sweep_run_enrollment(home, legacy_run),
    'legacy run cannot borrow the current enrollment');
  perform pg_temp.sweep_job_denied(format('select opencharter_private.enqueue_agent_job(%L, %L, %L)',
    home, legacy_run, 'record_integrity_sweep'), '42501', 'legacy run cannot deduplicate through enqueue');
  perform pg_temp.sweep_job_denied(format(
    'update opencharter_private.agent_runs set sweep_schedule_id = %L, sweep_schedule_version = 1 where company_id = %L and id = %L',
    equity_schedule, home, legacy_run), '23514', 'legacy run cannot be bound retroactively');
  perform pg_temp.sweep_job_denied(format('select * from opencharter_private.create_sweep_run_and_job(%L, %L, 2)',
    home, equity_schedule), '42501', 'wrong version cannot produce a run');
  perform pg_temp.sweep_job_denied(format('select * from opencharter_private.create_sweep_run_and_job(%L, %L, 1)',
    home, away_schedule), '42501', 'foreign schedule cannot produce a run');
  perform pg_temp.sweep_job_denied(format('select * from opencharter_private.create_sweep_run_and_job(%L, %L, 1)',
    home, gen_random_uuid()), '42501', 'missing schedule cannot produce a run');
  perform pg_temp.sweep_job_assert((select count(*) = 1 from opencharter_private.agent_runs as r
    where r.company_id = home) and (select count(*) = 1 from opencharter_private.agent_jobs as j
    where j.company_id = home), 'denied producers leave no partial run or job');

  select * into strict equity from opencharter_private.create_sweep_run_and_job(home, equity_schedule, 1);
  select * into strict compliance from opencharter_private.create_sweep_run_and_job(home, compliance_schedule, 1);
  select * into strict substitute from opencharter_private.create_sweep_run_and_job(home, equity_schedule, 1);
  perform pg_temp.sweep_job_assert((select count(*) = 2 from opencharter_private.agent_runs as r
    join opencharter_private.agent_jobs as j on j.company_id = r.company_id and j.run_id = r.id
    where r.company_id = home and r.actor_id = admin_actor and r.membership_id = admin_grant.id
      and r.membership_updated_at = admin_grant.updated_at and r.sweep_schedule_version = 1
      and ((r.id, j.id, r.sweep_schedule_id, r.workspace_scope, r.task, r.run_kind, j.kind) in (
        (equity.run_id, equity.job_id, equity_schedule, 'equity', 'record_integrity',
          'record_integrity_sweep', 'record_integrity_sweep'),
        (compliance.run_id, compliance.job_id, compliance_schedule, 'compliance', 'compliance_deadlines',
          'compliance_sweep', 'compliance_sweep')
      ))), 'both producers bind the exact tenant, grant, pair and job');
  perform pg_temp.sweep_job_assert(opencharter_private.lock_sweep_run_enrollment(home, equity.run_id)
    and not opencharter_private.lock_sweep_run_enrollment(away, equity.run_id)
    and opencharter_private.enqueue_agent_job(home, equity.run_id, 'record_integrity_sweep') = equity.job_id,
    'valid exact run can deduplicate its job only in its tenant');
  perform pg_temp.sweep_job_denied(format(
    'update opencharter_private.agent_runs set sweep_schedule_version = 2 where company_id = %L and id = %L',
    home, equity.run_id), '23514', 'run enrollment version is immutable');
  perform pg_temp.sweep_job_denied(format(
    'update opencharter_private.agent_runs set sweep_schedule_id = %L where company_id = %L and id = %L',
    compliance_schedule, home, equity.run_id), '23514', 'run enrollment ID is immutable');
  perform pg_temp.sweep_job_denied(format(
    'insert into opencharter_private.agent_runs
      (company_id, actor_id, membership_id, membership_updated_at, workspace_scope, task, run_kind,
        sweep_schedule_id, sweep_schedule_version)
     values (%L, %L, %L, %L, ''equity'', ''record_integrity'', ''record_integrity_sweep'', %L, 1)',
    home, admin_actor, admin_grant.id, admin_grant.updated_at, away_schedule), '23503',
    'a stored binding cannot reference a foreign schedule');
  update opencharter_private.agent_jobs as j
  set available_at = case j.id when equity.job_id then ready_at + interval '1 second'
    when substitute.job_id then ready_at + interval '2 seconds' else ready_at + interval '3 seconds' end
  where j.company_id = home and j.id in (equity.job_id, substitute.job_id, compliance.job_id);

  set local role service_role;
  claim := public.claim_agent_job(home);
  equity_token := (claim ->> 'lease_token')::uuid;
  perform pg_temp.sweep_job_assert(claim @> jsonb_build_object('job_id', equity.job_id, 'run_id', equity.run_id,
    'kind', 'record_integrity_sweep'), 'unbound oldest work does not hide Equity');
  perform pg_temp.sweep_job_denied(format('select public.acquire_agent_invocation(%L, %L, %L, null, %L, %L)',
    home, substitute.run_id, fence, equity.job_id, equity_token), 'P0002', 'same enrollment cannot substitute a run');
  perform pg_temp.sweep_job_denied(format('select public.acquire_agent_invocation(%L, %L, %L, null, %L, %L)',
    away, equity.run_id, fence, equity.job_id, equity_token), 'P0002', 'foreign tenant cannot reuse the lease');
  claim := public.acquire_agent_invocation(home, equity.run_id, fence, null, equity.job_id, equity_token);
  invocation_id := (claim ->> 'invocation_id')::uuid;
  perform pg_temp.sweep_job_assert(invocation_id is not null and claim = public.verify_agent_invocation(
    home, equity.run_id, invocation_id, fence, null, equity.job_id, equity_token
  ), 'live Equity lease can acquire and verify an invocation');
  reset role;

  set local role authenticated;
  perform pg_temp.sweep_job_change(admin_grant, 'equity', 'record_integrity', 'pause', 1, null);
  reset role;
  perform pg_temp.sweep_job_denied(format('select * from opencharter_private.create_sweep_run_and_job(%L, %L, 2)',
    home, equity_schedule), '42501', 'paused current version cannot produce a run');
  perform pg_temp.sweep_job_denied(format('select opencharter_private.enqueue_agent_job(%L, %L, %L)',
    home, substitute.run_id, 'record_integrity_sweep'), '42501', 'pending run cannot enqueue after pause');

  set local role service_role;
  perform pg_temp.sweep_job_denied(format('select public.acquire_agent_invocation(%L, %L, %L, null, %L, %L)',
    home, equity.run_id, fence, equity.job_id, equity_token), 'P0002', 'pause denies acquisition under a live lease');
  perform pg_temp.sweep_job_denied(format('select public.verify_agent_invocation(%L, %L, %L, %L, null, %L, %L)',
    home, equity.run_id, invocation_id, fence, equity.job_id, equity_token), 'P0002', 'pause denies verification');
  perform pg_temp.sweep_job_denied(
    format('select public.verify_agent_invocation_timed(%L, %L, %L, %L, null, %L, %L)',
      home, equity.run_id, invocation_id, fence, equity.job_id, equity_token), 'P0002',
    'pause denies timed verification under a live lease');
  perform pg_temp.sweep_job_denied(format('select public.release_agent_invocation(%L, %L, %L, %L, null, %L, %L)',
    home, equity.run_id, invocation_id, fence, equity.job_id, equity_token), 'P0002', 'pause denies release');
  perform pg_temp.sweep_job_denied(format(
    'select public.finish_agent_invocation(%L, %L, %L, %L, ''succeeded'', null, %L, %L)',
    home, equity.run_id, invocation_id, fence, equity.job_id, equity_token), 'P0002', 'pause denies invocation finish');
  foreach outcome in array array['complete', 'retry', 'fail'] loop
    perform pg_temp.sweep_job_denied(format('select public.finish_agent_job(%L, %L, %L, %L, %L)',
      home, equity.run_id, equity.job_id, equity_token, outcome), 'P0002', 'pause denies settlement ' || outcome);
  end loop;
  reset role;

  update opencharter_private.agent_jobs as j set lease_expires_at = ready_at + interval '1 second'
  where j.company_id = home and j.id = equity.job_id;
  set local role service_role;
  claim := public.claim_agent_job(home);
  perform pg_temp.sweep_job_assert(claim @> jsonb_build_object('job_id', compliance.job_id, 'kind', 'compliance_sweep'),
    'queued and expired stale Equity work does not hide Compliance');
  compliance_token := (claim ->> 'lease_token')::uuid;
  claim := public.acquire_agent_invocation(home, compliance.run_id, fence, null, compliance.job_id, compliance_token);
  invocation_id := (claim ->> 'invocation_id')::uuid;
  perform pg_temp.sweep_job_assert(invocation_id is not null, 'live Compliance lease acquires an invocation');
  perform public.finish_agent_invocation(home, compliance.run_id, invocation_id, fence, 'succeeded',
    null, compliance.job_id, compliance_token);
  for poll in 1..3 loop
    perform pg_temp.sweep_job_assert(public.claim_agent_job(home) is null, 'stale work never receives a lease');
  end loop;
  reset role;
  perform pg_temp.sweep_job_assert((select count(*) = 3 from opencharter_private.agent_jobs as j
    where j.company_id = home and j.id in (legacy_job, equity.job_id, substitute.job_id)
      and j.status = 'cancelled' and j.terminal_code = 'authority_revoked' and j.lease_digest is null),
    'stale jobs settle to retained cancellation records after runnable work');
  perform pg_temp.sweep_job_assert((select r.status = 'succeeded' and j.status = 'succeeded'
    from opencharter_private.agent_runs as r
    join opencharter_private.agent_jobs as j on j.company_id = r.company_id and j.run_id = r.id
    where r.company_id = home and r.id = compliance.run_id and j.id = compliance.job_id),
    'valid Compliance invocation commits run status and job settlement');

  perform set_config('request.jwt.claims', backup_claims, true);
  set local role authenticated;
  perform pg_temp.sweep_job_change(backup_grant, 'equity', 'record_integrity', 'enroll', 2, 10);
  reset role;
  select * into strict replacement from opencharter_private.create_sweep_run_and_job(home, equity_schedule, 3);
  perform pg_temp.sweep_job_assert(not opencharter_private.lock_sweep_run_enrollment(home, equity.run_id),
    're-enrollment under a different admin never revives an old run');
  set local role authenticated;
  perform pg_temp.sweep_job_change(backup_grant, 'equity', 'record_integrity', 'reschedule', 3, 20);
  reset role;
  perform pg_temp.sweep_job_assert(not opencharter_private.lock_sweep_run_enrollment(home, replacement.run_id),
    'rescheduling invalidates an outstanding run with an otherwise unchanged grant');
  set local role service_role;
  perform pg_temp.sweep_job_assert(public.claim_agent_job(home) is null, 'rescheduled pending work cancels');
  reset role;

  update auth.users set banned_until = clock_timestamp() + interval '1 hour' where id = backup_actor;
  perform pg_temp.sweep_job_denied(format('select * from opencharter_private.create_sweep_run_and_job(%L, %L, 4)',
    home, equity_schedule), '42501', 'suspended admin cannot authorize production');
  update auth.users set banned_until = null where id = backup_actor;

  select * into strict recovered from opencharter_private.create_sweep_run_and_job(home, equity_schedule, 4);
  set local role service_role;
  claim := public.claim_agent_job(home);
  perform pg_temp.sweep_job_assert(claim @> jsonb_build_object('job_id', recovered.job_id, 'attempt', 1),
    'new version can run after re-enrollment and reschedule');
  reset role;
  update opencharter_private.agent_jobs as j set lease_expires_at = ready_at
  where j.company_id = home and j.id = recovered.job_id;
  set local role service_role;
  recovered_claim := public.claim_agent_job(home);
  perform pg_temp.sweep_job_assert(recovered_claim @> jsonb_build_object('job_id', recovered.job_id, 'attempt', 2)
    and recovered_claim ->> 'lease_token' <> claim ->> 'lease_token', 'valid expired sweep lease can recover');
  perform pg_temp.sweep_job_denied(format('select public.finish_agent_job(%L, %L, %L, %L, ''complete'')',
    home, recovered.run_id, recovered.job_id, claim ->> 'lease_token'), 'P0002', 'old token cannot settle recovered work');
  reset role;

  delete from public.memberships where company_id = home and id = backup_grant.id;
  perform pg_temp.sweep_job_assert(not opencharter_private.lock_sweep_run_enrollment(home, recovered.run_id),
    'revoking the exact enrollment grant invalidates the run');
  set local role service_role;
  perform pg_temp.sweep_job_denied(format('select public.finish_agent_job(%L, %L, %L, %L, ''complete'')',
    home, recovered.run_id, recovered.job_id, recovered_claim ->> 'lease_token'),
    'P0002', 'grant revocation fences the recovered lease');
  reset role;
end;
$$;
