# The agent run race harness sources this file after installing the real migrations.
check_sql() {
  local scenario=$1
  shift
  sql "$scenario" "$@" 3>&- >/dev/null 2>&1 || fail "The $scenario sweep race check failed."
}

start_contender() {
  local name=$1 statement=$2
  sql "$name" -c "begin isolation level read committed; $statement commit;" \
    3>&- </dev/null >/dev/null 2>&1 &
  contender_pid=$!
}

release_writer() {
  printf '%s\n' "$1" 'commit;' '\q' >&3
  exec 3>&-
}

await_writer() {
  wait "$writer_pid" || fail "The $1 sweep writer did not reach its barrier and commit."
  writer_pid=''
}

await_contender() {
  wait "$contender_pid" || fail "The $1 sweep contender did not return the expected result."
  contender_pid=''
}

race_tick() {
  local name=$1 operation=$2
  start_writer "$name-writer" "$operation" "The $name writer did not reach its pause before commit."
  release_writer "select sweep_race.wait_for_contender('$name-tick');"
  # A contender that merely hits dispatch_due_sweeps' lock timeout must fail this check.
  start_contender "$name-tick" "set local statement_timeout = '200ms'; select sweep_race.expect_tick(0);"
  await_writer "$name"
  await_contender "$name"
}

check_sql fixture < scripts/db/sweep_race_fixture.sql
check_sql seed-events <<'SQL'
-- Advance only the fixture cadence, using the database clock.
update opencharter_private.sweep_schedules set updated_at = clock_timestamp() - interval '61 minutes'
where company_id = md5('tenant')::uuid and workspace_scope = 'compliance';
select sweep_race.save('tenant', 'member', 'original');
select sweep_race.save('away', 'second-admin', 'foreign');
SQL

start_writer source-writer "select sweep_race.save('tenant', 'member', 'original', '2027-01-16');
  select sweep_race.save('tenant', 'member', 'first distinct');" \
  'The event writer did not reach its pause before commit.'
start_contender source-contender "select sweep_race.save('tenant', 'member', 'second distinct');"
wait_for_blocker source-contender source-writer 'The second source did not wait on the first outbox writer.'
check_sql tick-during-events <<'SQL'
select sweep_race.expect_tick(1);
select sweep_race.expect_jobs('tenant', 0);
select sweep_race.expect_pending('tenant', 1, array['original']);
select sweep_race.expect_jobs('away', 1);
select sweep_race.ok(opencharter_private.read_sweep_event_targets(md5('away')::uuid, sweep_race.run_at('away', 1))
  = sweep_race.targets_for('away', array['foreign']));
select sweep_race.ok(not exists (select 1 from opencharter_private.sweep_tick_state
  where company_id in (md5('tenant')::uuid, md5('away')::uuid)));
select sweep_race.claim('tenant');
select sweep_race.claim('away', 1, 1);
select sweep_race.finish('away', 'complete', 'succeeded');
SQL
release_writer ''
await_writer source
await_contender source
check_sql committed-events <<'SQL'
select sweep_race.expect_pending('tenant', 1, array['original', 'first distinct', 'second distinct']);
select sweep_race.ok((select revision = 2 from public.obligations
  where company_id = md5('tenant')::uuid and title = 'original'));
SQL

race_tick duplicate-tick 'select sweep_race.expect_tick(1);'
check_sql committed-tick <<'SQL'
select sweep_race.expect_tick(0);
select sweep_race.expect_jobs('tenant', 1);
select sweep_race.expect_jobs('away', 1);
select sweep_race.ok(not exists (select 1 from opencharter_private.sweep_event_state
  where company_id in (md5('tenant')::uuid, md5('away')::uuid)));
select sweep_race.ok(opencharter_private.read_sweep_event_targets(md5('tenant')::uuid, sweep_race.run_at('tenant', 1)) is null);
select sweep_race.ok((select t.schedule_version = 1 and t.next_attempt_at = s.updated_at + interval '2 hours'
  from opencharter_private.sweep_tick_state as t
  join opencharter_private.sweep_schedules as s on s.company_id = t.company_id and s.id = t.schedule_id
  where s.company_id = md5('tenant')::uuid and s.version = 1));
do $$
begin
  perform opencharter_private.read_sweep_event_targets(md5('away')::uuid, sweep_race.run_at('tenant', 1));
  raise exception 'Cross-company sweep read succeeded';
exception when insufficient_privilege then null;
end;
$$;
select sweep_race.claim('tenant', 1, 1);
select sweep_race.finish('tenant', 'complete', 'succeeded');
select sweep_race.save('tenant', 'member', 'initial batch');
select sweep_race.expect_tick(1);
select sweep_race.ok(opencharter_private.read_sweep_event_targets(md5('tenant')::uuid, sweep_race.run_at('tenant', 2))
  = sweep_race.targets_for('tenant', array['initial batch']));
SQL
echo 'Competing changes and ticks retained one cadence run and scoped each company independently.'

start_writer first-claim-writer "select sweep_race.ok(opencharter_private.lock_sweep_run_enrollment(
  md5('tenant')::uuid, sweep_race.run_at('tenant', 2)));
  select sweep_race.save('tenant', 'member', 'before first lease');" \
  'The first-claim writer did not reach its pause before commit.'
start_contender first-claim-contender "select sweep_race.claim('tenant', 2, 1);"
wait_for_blocker first-claim-contender first-claim-writer 'The worker did not wait for the enrollment lock.'
release_writer ''
await_writer first-claim
await_contender first-claim
check_sql first-claim <<'SQL'
select sweep_race.expect_jobs('tenant', 2);
select sweep_race.ok(opencharter_private.read_sweep_event_targets(md5('tenant')::uuid, sweep_race.run_at('tenant', 2))
  = sweep_race.targets_for('tenant', array['initial batch', 'before first lease']));
select sweep_race.ok(not exists (select 1 from opencharter_private.sweep_event_state where company_id = md5('tenant')::uuid));
select sweep_race.claim('tenant');
select sweep_race.save('tenant', 'member', 'during lease');
select sweep_race.expect_tick(0);
select sweep_race.expect_pending('tenant', 1, array['during lease']);
select sweep_race.finish('tenant', 'retry', 'queued');
select sweep_race.expect_tick(0);
select sweep_race.expect_pending('tenant', 1, array['during lease']);
update opencharter_private.agent_jobs set available_at = clock_timestamp() - interval '1 second'
where company_id = md5('tenant')::uuid and run_id = sweep_race.run_at('tenant', 2)
  and status = 'queued' and attempt = 1;
select sweep_race.claim('tenant', 2, 2);
select sweep_race.ok(opencharter_private.read_sweep_event_targets(md5('tenant')::uuid, sweep_race.run_at('tenant', 2))
  = sweep_race.targets_for('tenant', array['initial batch', 'before first lease']));
select sweep_race.expect_pending('tenant', 1, array['during lease']);
select sweep_race.finish('tenant', 'complete', 'succeeded');
select sweep_race.expect_tick(1);
select sweep_race.expect_tick(0);
select sweep_race.expect_jobs('tenant', 3);
-- Leave a visible outbox row for the next writer to lock.
select sweep_race.save('tenant', 'member', 'pending before busy claim');
SQL

start_writer busy-claim-writer "select sweep_race.save('tenant', 'member', 'busy at first claim');" \
  'The writer did not hold an uncommitted event at first claim.'
check_sql claim-during-event <<'SQL'
select sweep_race.claim('tenant', 3, 1);
select sweep_race.ok(opencharter_private.read_sweep_event_targets(md5('tenant')::uuid, sweep_race.run_at('tenant', 3))
  = sweep_race.targets_for('tenant', array['during lease']));
SQL
release_writer ''
await_writer busy-claim
check_sql follow-up <<'SQL'
select sweep_race.expect_tick(0);
select sweep_race.expect_pending('tenant', 1, array['pending before busy claim', 'busy at first claim']);
select sweep_race.finish('tenant', 'complete', 'succeeded');
select sweep_race.expect_tick(1);
select sweep_race.expect_tick(0);
select sweep_race.expect_jobs('tenant', 4);
select sweep_race.ok(opencharter_private.read_sweep_event_targets(md5('tenant')::uuid, sweep_race.run_at('tenant', 4))
  = sweep_race.targets_for('tenant', array['pending before busy claim', 'busy at first claim']));
SQL
echo 'First claims merged committed events and preserved busy and retry-time changes for one follow-up.'

check_sql seed-pause <<'SQL'
select sweep_race.save('tenant', 'member', 'before pause');
update opencharter_private.sweep_tick_state set next_attempt_at = clock_timestamp() - interval '1 minute'
where company_id = md5('tenant')::uuid and schedule_version = 1;
SQL
race_tick pause "select sweep_race.change_enrollment('tenant', 'admin', 'pause', 1);"
check_sql paused <<'SQL'
select sweep_race.ok((select not enabled and version = 2 from opencharter_private.sweep_schedules
  where company_id = md5('tenant')::uuid and workspace_scope = 'compliance'));
select sweep_race.save('tenant', 'member', 'after pause');
select sweep_race.expect_tick(0);
select sweep_race.expect_pending('tenant', 1, array['before pause']);
select sweep_race.ok((select schedule_version = 1 and next_attempt_at < clock_timestamp()
  from opencharter_private.sweep_tick_state where company_id = md5('tenant')::uuid));
select sweep_race.expect_jobs('tenant', 4);
select sweep_race.claim('tenant');
select sweep_race.ok((select status = 'cancelled' and attempt = 0 and terminal_code = 'authority_revoked'
  from opencharter_private.agent_jobs where company_id = md5('tenant')::uuid and run_id = sweep_race.run_at('tenant', 4)));

select sweep_race.change_enrollment('tenant', 'admin', 'enroll', 2);
select sweep_race.expect_tick(0);
select sweep_race.save('tenant', 'member', 'new enrollment');
select sweep_race.expect_pending('tenant', 3, array['new enrollment']);
select sweep_race.expect_tick(1);
select sweep_race.save('tenant', 'member', 'before revocation');
update opencharter_private.sweep_schedules set updated_at = clock_timestamp() - interval '61 minutes'
where company_id = md5('tenant')::uuid and workspace_scope = 'compliance' and version = 3;
SQL
race_tick revocation "select 1 from public.companies where id = md5('tenant')::uuid for update;
  select sweep_race.actor('second-admin');
  set local role authenticated;
  select public.revoke_membership_access(md5('tenant')::uuid, md5('admin-grant')::uuid, '2026-01-01T00:00:00Z', true);
  reset role;"
check_sql revoked <<'SQL'
select sweep_race.save('tenant', 'member', 'after revocation');
select sweep_race.expect_tick(0);
select sweep_race.expect_pending('tenant', 3, array['before revocation']);
select sweep_race.expect_jobs('tenant', 5);
select sweep_race.claim('tenant');
select sweep_race.ok((select j.status = 'cancelled' and j.attempt = 0 and j.terminal_code = 'authority_revoked'
    and r.sweep_schedule_version = 3
  from opencharter_private.agent_jobs as j
  join opencharter_private.agent_runs as r on r.company_id = j.company_id and r.id = j.run_id
  where j.company_id = md5('tenant')::uuid and j.run_id = sweep_race.run_at('tenant', 5)));
select sweep_race.ok(not exists (select 1 from public.memberships
    where company_id = md5('tenant')::uuid and id = md5('admin-grant')::uuid)
  and exists (select 1 from public.audit_log where company_id = md5('tenant')::uuid
    and action = 'membership.revoke.approved' and resource_id = md5('admin-grant')::uuid
    and created_by = md5('second-admin')::uuid));
select sweep_race.ok((select targets = sweep_race.targets_for('tenant', array['new enrollment'])
  from opencharter_private.sweep_run_targets where company_id = md5('tenant')::uuid and run_id = sweep_race.run_at('tenant', 5)));
select sweep_race.ok((select schedule_version = 1 and next_attempt_at < clock_timestamp()
  from opencharter_private.sweep_tick_state where company_id = md5('tenant')::uuid));
select sweep_race.expect_jobs('away', 1);
SQL
echo 'Pause and approved revocation won their tick races and prevented new dispatch and leases.'
