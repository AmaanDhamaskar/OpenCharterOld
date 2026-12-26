# The agent run race harness sources this file after installing the real migrations.
check_sql() {
  local scenario=$1 diagnostic
  shift
  if [[ $# -eq 0 ]]; then set -- -f -; fi
  if ! sql "$scenario" -v VERBOSITY=sqlstate "$@" 3>&- >/dev/null 2>"$work/$scenario.err"; then
    diagnostic=$(sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:[[:space:]]+([0-9A-Z]{5})$/SQLSTATE \2 at input line \1/p;
      s/^ERROR:[[:space:]]+([0-9A-Z]{5})$/SQLSTATE \1/p' "$work/$scenario.err")
    fail "The $scenario finding assertion failed.${diagnostic:+ $diagnostic}"
  fi
}

race() {
  local name=$1 writer=$2 contender=$3 release="${4:-}"
  start_writer "$name-writer" "$writer" "The $name writer did not reach its barrier."
  check_sql "$name-contender" -c "begin isolation level read committed; $contender commit;" </dev/null &
  contender_pid=$!
  wait_for_blocker "$name-contender" "$name-writer" "The $name contender did not wait on its writer."
  printf '%s\n' "$release" 'commit;' '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail "The $name writer did not commit."
  writer_pid=''
  wait "$contender_pid" || fail "The $name contender did not return the expected result."
  contender_pid=''
}

check_sql fixture < scripts/db/finding_race_fixture.sql

race duplicate \
  "select finding_race.check_filing('duplicate', 'first-report', 1, '2027-04-03', 1);" \
  "select finding_race.check_filing('duplicate', 'second-report', 1, '2027-04-03', 1, 'second');"
check_sql committed-duplicate <<'SQL'
select finding_race.check_filing('duplicate', 'first-report', 1, '2027-04-03', 1, 'first', true);
select finding_race.check_filing('duplicate', 'second-report', 1, '2027-04-03', 1, 'second', true);
select finding_race.check_filing('duplicate', 'first-report', 1, '2027-04-03', 1);
select finding_race.check_head('duplicate', 1, 2, 0);
select finding_race.check_page('duplicate', 1);
SQL
echo 'Competing jobs filed one active finding with exact receipts and one material version.'

race dismiss-first \
  "select finding_race.check_dismissal('dismiss-first');" \
  "select finding_race.check_filing('dismiss-first', 'repeat', 1, '2027-04-03', 1);"
race rerun-first \
  "select finding_race.check_filing('rerun-first', 'repeat', 1, '2027-04-03', 1);" \
  "select finding_race.check_dismissal('rerun-first');"
check_sql unchanged-reruns <<'SQL'
select finding_race.check_dismissal('dismiss-first');
select finding_race.check_dismissal('rerun-first');
select finding_race.check_head('dismiss-first', 1, 2, 1);
select finding_race.check_head('rerun-first', 1, 2, 1);
select finding_race.check_page('dismiss-first', null);
select finding_race.check_page('rerun-first', null);
SQL
echo 'An unchanged rerun and an exact dismissal preserve the dismissal in both commit orders.'

race dismissal-replay \
  "select finding_race.check_dismissal('dismissal-replay', 'tracked');" \
  "select finding_race.check_dismissal('dismissal-replay', 'tracked');"
race dismissal-conflict \
  "select finding_race.check_dismissal('dismissal-conflict', 'tracked');" \
  "select finding_race.expect_denial(
    \$\$select finding_race.dismiss('dismissal-conflict', 1, 'reviewed')\$\$,
    'P0002', 'Finding unavailable');"
check_sql committed-dismissals <<'SQL'
select finding_race.check_dismissal('dismissal-replay', 'tracked');
select finding_race.check_dismissal('dismissal-conflict', 'tracked');
select finding_race.check_head('dismissal-replay', 1, 1, 1, 'tracked');
select finding_race.check_head('dismissal-conflict', 1, 1, 1, 'tracked');
select finding_race.check_page('dismissal-replay', null);
select finding_race.check_page('dismissal-conflict', null);
SQL
echo 'Concurrent dismissals commit one audited choice. Only an identical retry confirms that receipt.'

race dismiss-before-change \
  "select finding_race.check_dismissal('dismiss-before-change');" \
  "select finding_race.save_source('dismiss-before-change', '2027-04-10', 1);
   select finding_race.check_filing('dismiss-before-change', 'changed', 2, '2027-04-10', 2);"
race change-before-dismiss \
  "select finding_race.save_source('change-before-dismiss', '2027-04-10', 1);
   select finding_race.check_filing('change-before-dismiss', 'changed', 2, '2027-04-10', 2);" \
  "select finding_race.expect_denial(\$\$select finding_race.dismiss('change-before-dismiss', 1)\$\$,
    'P0002', 'Finding unavailable');"
check_sql changed-reruns <<'SQL'
select finding_race.check_head('dismiss-before-change', 2, 2, 1);
select finding_race.check_head('change-before-dismiss', 2, 2, 0);
select finding_race.check_page('dismiss-before-change', 2);
select finding_race.check_page('change-before-dismiss', 2);
select finding_race.check_filing('dismiss-before-change', 'changed', 2, '2027-04-10', 2, 'first', true);
select finding_race.check_filing('change-before-dismiss', 'changed', 2, '2027-04-10', 2, 'first', true);
SQL
echo 'Changed deadlines reopen exactly one finding and keep the earlier version and dismissal audit.'

race stale-backfill \
  "select finding_race.save_source('stale-backfill', '2027-04-10', 1);" \
  "select finding_race.expect_denial(
    \$\$select finding_race.worker_call('stale-backfill', 'backfill', 1, '2027-04-03')\$\$,
    'P0002', 'Sweep finding unavailable');"
check_sql stale-coordinates <<'SQL'
select finding_race.check_page('stale-backfill', null);
select finding_race.check_filing('stale-backfill', 'changed', 2, '2027-04-10', 2);
select finding_race.expect_denial(
  $$select finding_race.worker_call('stale-backfill', 'original', 1, '2027-04-03', 'first', true)$$,
  'P0002', 'Sweep finding unavailable');
select finding_race.ok(
  finding_race.worker_call('stale-backfill', 'original', 2, '2027-04-10', 'first', true) is null
);
select finding_race.check_head('stale-backfill', 2, 2, 0);
select finding_race.check_page('stale-backfill', 2);
SQL
echo 'A waiting stale backfill cannot file or supply a receipt for the refreshed source.'

race withdraw-before-dismiss \
  "select finding_race.close_source('withdraw-before-dismiss');" \
  "select finding_race.expect_denial(\$\$select finding_race.dismiss('withdraw-before-dismiss', 1)\$\$,
    'P0002', 'Finding unavailable');"
race withdraw-before-file \
  "select finding_race.close_source('withdraw-before-file');" \
  "select finding_race.expect_denial(
    \$\$select finding_race.worker_call('withdraw-before-file', 'withdrawn', 1, '2027-04-03')\$\$,
    'P0002', 'Sweep finding unavailable');"
check_sql withdrawn-sources <<'SQL'
select finding_race.check_head('withdraw-before-dismiss', 1, 1, 0);
select finding_race.check_head('withdraw-before-file', 1, 1, 0);
select finding_race.check_page('withdraw-before-dismiss', null);
select finding_race.check_page('withdraw-before-file', null);
select finding_race.ok((select count(*) = 2 from public.obligations
  where company_id = md5('tenant')::uuid and status = 'completed'
    and id in (finding_race.source_id('withdraw-before-dismiss'), finding_race.source_id('withdraw-before-file'))));
SQL
echo 'A committed source withdrawal hides the findings and denies both waiting operations.'

# Verify that the lease remains current after the worker blocks on the source,
# then keep the source writer in place through expiry.
check_sql shorten-test-lease <<'SQL'
update opencharter_private.agent_jobs as j set lease_expires_at = clock_timestamp() + interval '10 seconds'
from finding_race.leases as l
where j.company_id = l.company_id and j.id = l.job_id and l.company_id = md5('tenant')::uuid and l.worker = 'second';
SQL
race lease-expired \
  "select id from public.obligations where company_id = md5('tenant')::uuid
    and id = finding_race.source_id('lease-expired') for update;" \
  "select finding_race.expect_denial(
    \$\$select finding_race.worker_call('lease-expired', 'expired', 1, '2027-04-03', 'second')\$\$,
    'P0002', 'Agent job lease unavailable');" \
  "select finding_race.wait_for_expiry('second');"
check_sql expired-lease <<'SQL'
select finding_race.check_head('lease-expired', 1, 1, 0);
select finding_race.check_page('lease-expired', 1);
SQL

race reviewer-revoked \
  "select id from public.companies where id = md5('tenant')::uuid for update;" \
  "select finding_race.expect_denial(\$\$select finding_race.dismiss('reviewer-revoked', 1)\$\$,
    '42501', 'Agent run authority unavailable');" \
  "select finding_race.actor('admin');
   set local role authenticated;
   select public.revoke_membership_access(md5('tenant')::uuid, md5('member-grant')::uuid, '2026-01-01T00:00:00Z', true);"
check_sql revoked-reviewer <<'SQL'
select finding_race.ok(not exists (select 1 from public.memberships
  where company_id = md5('tenant')::uuid and id = md5('member-grant')::uuid));
select finding_race.check_head('reviewer-revoked', 1, 1, 0);
select finding_race.check_page('reviewer-revoked', 1);
select finding_race.expect_denial(
  $$select finding_race.dismiss('dismissal-replay', 1, 'tracked')$$,
  '42501', 'Agent run authority unavailable');
SQL

race enrollment-paused \
  "select finding_race.actor('admin');
   set local role authenticated;
   select schedule_id from public.change_sweep_schedule(md5('tenant')::uuid, md5('admin')::uuid,
     md5('admin-grant')::uuid, '2026-01-01T00:00:00Z', 'compliance', 'compliance_deadlines', 'pause', 1, null, true);" \
  "select finding_race.expect_denial(
    \$\$select finding_race.worker_call('enrollment-paused', 'paused', 1, '2027-04-03')\$\$,
    'P0002', 'Agent job lease unavailable');"
check_sql paused-enrollment <<'SQL'
select finding_race.ok((select not enabled and version = 2 from opencharter_private.sweep_schedules
  where company_id = md5('tenant')::uuid and workspace_scope = 'compliance'));
select finding_race.check_head('enrollment-paused', 1, 1, 0);
select finding_race.check_page('enrollment-paused', 1);
SQL
echo 'An expired lease, revoked reviewer and paused enrollment cannot change their findings after blocking.'
