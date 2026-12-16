# The agent run race harness sources this file after installing the real migrations.
sql setup < scripts/db/agent_job_race_fixture.sql >/dev/null 2>&1 ||
  fail 'Could not prepare the synthetic job race fixtures.'

start_job_race() {
  local name=$1 first=$2 second=$3
  start_writer "$name-writer" "$first" "The $name writer did not reach its pause before commit."
  sql "$name-contender" -c "begin; $second commit;" 3>&- >/dev/null 2>&1 &
  contender_pid=$!
  wait_for_blocker "$name-contender" "$name-writer" "The $name contender did not wait behind the writer."
}

commit_job_race() {
  local name=$1 final_sql=$2
  printf '%s\n' "$final_sql" 'commit;' '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail "The $name writer could not commit."
  writer_pid=''
  wait "$contender_pid" || fail "The $name contender did not return its expected result."
  contender_pid=''
}

home="md5('tenant')::uuid"
away="md5('away')::uuid"
race_run="md5('job-race')::uuid"
revoked_run="md5('revocation-race')::uuid"
as_actor() {
  local actor=$1
  printf '%s\n' "do \$\$ begin
    perform set_config('request.jwt.claims', jsonb_build_object(
      'sub', md5('$actor')::uuid, 'role', 'authenticated', 'is_anonymous', false,
      'session_id', md5('$actor-session')::uuid)::text, true);
  end; \$\$;
  set local role authenticated;"
}

as_member=$(as_actor member)
as_worker='set local role service_role;'

enqueue() {
  local label=$1 run=$2
  printf "%s\n" "$as_member insert into job_race.enqueues (company_id, label, job_id)
    values ($home, '$label', public.enqueue_interactive_agent_job($home, $run));"
}

sql fixture-policy -c "begin; $as_member
  select job_race.assert_true(row_security_active('job_race.enqueues')
    and row_security_active('job_race.leases') and row_security_active('job_race.completions'));
  select job_race.expect_foreign_fixture_denial(); commit;" >/dev/null 2>&1 ||
  fail 'The fixture tables did not enforce company scope and role isolation.'

start_job_race enqueue "$(enqueue original "$race_run")" "$(enqueue competing "$race_run")"
sql foreign-enqueue -c "begin; $as_member select job_race.expect_foreign_enqueue_denial(); commit;" 3>&- >/dev/null 2>&1 ||
  fail 'A member of both companies could enqueue the home run in the other company.'
commit_job_race enqueue ''
sql observer >/dev/null 2>&1 <<'SQL' || fail 'The simultaneous enqueues did not commit a single queued job.'
select job_race.assert_true(
  (select count(*) = 2 and count(distinct job_id) = 1 from job_race.enqueues where company_id = md5('tenant')::uuid)
  and (select count(*) = 1 and count(*) filter (
    where j.status = 'queued' and j.attempt = 0
      and j.id = (select job_id from job_race.enqueues where company_id = j.company_id and label = 'original')
  ) = 1 from opencharter_private.agent_jobs as j
  where j.company_id = md5('tenant')::uuid and j.run_id = md5('job-race')::uuid)
);
SQL

empty_poll="$as_worker select job_race.assert_true(public.claim_agent_job($home) is null);"
start_job_race claim "$as_worker select job_race.claim('first', 'original', $race_run, 1);" "$empty_poll"
sql foreign-poll -c "begin; $as_worker select job_race.assert_true(public.claim_agent_job($away) is null); commit;" \
  3>&- >/dev/null 2>&1 || fail 'The other company acquired a job while the home workers contended.'
commit_job_race claim ''

sql observer -c "select job_race.verify_lease('first', $race_run, 1);" >/dev/null 2>&1 ||
  fail 'The two claimants did not leave the first lease as the current lease.'
echo 'Competing enqueues and claims respected company scope and issued one current lease.'

# The original worker has disconnected without settling. Expire only its synthetic lease.
sql observer -c "select job_race.expire('first', $race_run);" >/dev/null 2>&1 ||
  fail 'Could not simulate expiry of the first committed lease.'
start_job_race recovery "$as_worker select job_race.claim('recovered', 'original', $race_run, 2);" "$empty_poll"
commit_job_race recovery ''
sql observer -c "select job_race.verify_lease('recovered', $race_run, 2);
  select job_race.assert_true(first.token <> recovered.token)
  from job_race.leases as first join job_race.leases as recovered using (company_id)
  where first.company_id = $home and first.label = 'first' and recovered.label = 'recovered';" >/dev/null 2>&1 ||
  fail 'Recovery did not retain the same job with a fresh current fence.'

complete="$as_worker insert into job_race.completions (company_id, finished_at)
  select $home, (receipt ->> 'finished_at')::timestamptz
  from job_race.finish('recovered', $home, $race_run, 'complete') as receipt
  where receipt ->> 'status' = 'succeeded';"
start_job_race settle "$complete" \
  "$as_worker select job_race.expect_finish_denial('recovered', $home, $race_run, 'fail');"
sql fenced-settlements -c "begin; $as_worker
  select job_race.expect_finish_denial('first', $home, $race_run);
  select job_race.expect_finish_denial('recovered', $away, $race_run); commit;" 3>&- >/dev/null 2>&1 ||
  fail 'A stale lease or a lease for the wrong company could settle the job.'
commit_job_race settle ''

sql terminal-enqueue -c "begin; $(enqueue terminal "$race_run") commit;" >/dev/null 2>&1 &&
  sql terminal-poll -c "begin; $empty_poll commit;" >/dev/null 2>&1 ||
  fail 'The terminal job could not be re-enqueued idempotently and remain unclaimable.'
sql observer >/dev/null 2>&1 <<'SQL' || fail 'The queue did not retain one job and one durable terminal result.'
select job_race.assert_true(
  (select count(*) = 1 and count(*) filter (
    where j.status = 'succeeded' and j.attempt = 2 and j.available_at is null
      and j.lease_digest is null and j.lease_expires_at is null and j.terminal_code is null
      and j.finished_at = (select finished_at from job_race.completions where company_id = j.company_id)
      and j.id = (select job_id from job_race.enqueues where company_id = j.company_id and label = 'original')
  ) = 1 from opencharter_private.agent_jobs as j
  where j.company_id = md5('tenant')::uuid and j.run_id = md5('job-race')::uuid)
  and (select count(*) = 3 and count(distinct job_id) = 1 from job_race.enqueues where company_id = md5('tenant')::uuid)
  and not exists (select 1 from opencharter_private.agent_jobs where company_id = md5('away')::uuid)
);
SQL
echo 'Crash recovery issued a new fence and retained one terminal result despite competing settlements and a later enqueue.'

sql revocation-enqueue -c "begin; $(enqueue revoked "$revoked_run") commit;" >/dev/null 2>&1 &&
  sql revocation-claim -c "begin; $as_worker select job_race.claim('revoked', 'revoked', $revoked_run, 1); commit;" >/dev/null 2>&1 ||
  fail 'Could not lease the job for the revocation race.'

# Take the revocation RPC's first lock before it changes the member's grant.
start_job_race revoke "select id from public.companies where id = $home for update;" \
  "$as_worker select job_race.expect_finish_denial('revoked', $home, $revoked_run);"
commit_job_race revoke "$(as_actor admin) do \$\$ begin
  perform public.revoke_membership_access($home, md5('member-grant')::uuid, '2026-01-01T00:00:00Z', true);
end; \$\$;"

sql observer -c "select job_race.verify_lease('revoked', $revoked_run, 1);
  select job_race.expire('revoked', $revoked_run);" >/dev/null 2>&1 &&
  sql revoked-poll -c "begin; $empty_poll commit;" >/dev/null 2>&1 ||
  fail 'Revocation did not reject settlement and prevent recovery after expiry.'
sql observer >/dev/null 2>&1 <<'SQL' || fail 'Revocation did not leave a cancelled job without a fence.'
select job_race.assert_true(
  (select count(*) = 1 and count(*) filter (
    where j.status = 'cancelled' and j.terminal_code = 'authority_revoked' and j.attempt = 1
      and j.finished_at is not null and j.lease_digest is null and j.lease_expires_at is null
      and j.id = (select job_id from job_race.enqueues where company_id = j.company_id and label = 'revoked')
  ) = 1 from opencharter_private.agent_jobs as j
  where j.company_id = md5('tenant')::uuid and j.run_id = md5('revocation-race')::uuid)
  and not exists (select 1 from public.memberships
    where company_id = md5('tenant')::uuid and id = md5('member-grant')::uuid)
  and exists (select 1 from public.memberships
    where company_id = md5('away')::uuid and id = md5('away-member-grant')::uuid)
  and exists (select 1 from public.audit_log where company_id = md5('tenant')::uuid
    and action = 'membership.revoke.approved' and resource_id = md5('member-grant')::uuid
    and created_by = md5('admin')::uuid)
);
SQL
echo 'An approved revocation won the settlement race and the expired job stayed cancelled.'
