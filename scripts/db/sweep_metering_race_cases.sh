# The agent run race harness sources this file after installing migration 05000.
seed_budget() {
  local scenario=$1 fixture uuid month
  fixture=$(sql setup -v "scenario=$scenario" -f - < scripts/db/sweep_metering_race_fixture.sql 2>/dev/null) ||
    fail "Could not prepare the $scenario metering fixture."
  IFS='|' read -r sweep_run job_id lease_token owner_id interactive_run budget_month <<< "$fixture"
  uuid='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  month='^[0-9]{4}-[0-9]{2}-01$'
  [[ "$sweep_run" =~ $uuid && "$job_id" =~ $uuid && "$lease_token" =~ $uuid &&
    "$owner_id" =~ $uuid && "$interactive_run" =~ $uuid && "$interactive_run" != "$sweep_run" &&
    "$budget_month" =~ $month && "$fixture" != *$'\n'* ]] ||
    fail "The $scenario fixture did not return two distinct runs and a claimed sweep."

  tenant="md5('metering:$scenario')::uuid"
  sweep_call="public.reserve_sweep_model_call($tenant, '$sweep_run', '$job_id', '$lease_token',
    '$owner_id', md5('metering:fence:$scenario')::uuid, md5('metering-sweep-call')::uuid,
    3, 4, 70, 10, 20, 100, 100)"
  interactive_call="public.reserve_agent_model_call($tenant, md5('member')::uuid,
    md5('metering:member:$scenario')::uuid, '2026-01-01T00:00:00Z',
    'compliance', 'compliance_obligations', '$interactive_run',
    jsonb_build_object('sub', md5('member')::uuid, 'role', 'authenticated',
      'is_anonymous', false, 'session_id', md5('member-session')::uuid),
    md5('metering-interactive-call')::uuid, 5, 6, 70, 10, 20, 100, 100)"
}

check_budget() {
  local label=$1 sweep_won=$2 interactive_won=$3 observed
  observed=$(sql observer -v "tenant=$tenant" -v "sweep_run=$sweep_run" \
    -v "interactive_run=$interactive_run" -v "owner_id=$owner_id" -v "month=$budget_month" \
    -v "sweep_won=$sweep_won" -v "interactive_won=$interactive_won" 3>&- 2>/dev/null <<'SQL'
with expected_calls (call_id, run_id, invocation_id, input_tokens, output_tokens, cost_usd_micros) as (
  select md5('metering-seed-call')::uuid, :'interactive_run'::uuid, null::uuid, 1, 2, 30
  union all
  select md5('metering-sweep-call')::uuid, :'sweep_run'::uuid, :'owner_id'::uuid, 3, 4, 70
  where :sweep_won = 1
  union all
  select md5('metering-interactive-call')::uuid, :'interactive_run'::uuid, null::uuid, 5, 6, 70
  where :interactive_won = 1
),
expected_runs (run_id, input_tokens, output_tokens, cost_usd_micros, limits_pinned) as (
  values
    (:'sweep_run'::uuid, 3 * :sweep_won, 4 * :sweep_won, 70 * :sweep_won, :sweep_won = 1),
    (:'interactive_run'::uuid, 1 + 5 * :interactive_won, 2 + 6 * :interactive_won, 30 + 70 * :interactive_won, true)
),
receipts as (
  select * from opencharter_private.agent_model_calls where company_id = :tenant
)
select
  (select count(*) = 1 and bool_and(month_start = :'month'::date
    and ceiling_usd_micros = 100 and accounted_usd_micros = 30 + 70 * (:sweep_won + :interactive_won)
    and not model_budget_halted)
    from opencharter_private.agent_model_months where company_id = :tenant)
  and (select count(*) = 1 + :sweep_won + :interactive_won from receipts)
  and not exists (
    select 1 from expected_calls as e left join receipts as c using (call_id)
    where (c.run_id, c.sweep_invocation_id, c.month_start, c.state,
      c.reserved_input_tokens, c.reserved_output_tokens, c.reserved_cost_usd_micros)
    is distinct from
      (e.run_id, e.invocation_id, :'month'::date, 'reserved', e.input_tokens, e.output_tokens, e.cost_usd_micros)
  )
  and (
    select count(*) = 2 and bool_and(
      (r.reserved_input_tokens, r.reserved_output_tokens, r.reserved_cost_usd_micros) =
        (e.input_tokens, e.output_tokens, e.cost_usd_micros)
      and (r.input_token_limit, r.output_token_limit, r.cost_limit_usd_micros) is not distinct from
        (case when e.limits_pinned then 10 end, case when e.limits_pinned then 20 end,
          case when e.limits_pinned then 100 end)
      and (r.input_tokens, r.output_tokens, r.cost_usd_micros) = (0, 0, 0)
      and not r.model_budget_halted
    )
    from opencharter_private.agent_runs as r join expected_runs as e on e.run_id = r.id
    where r.company_id = :tenant
  );
SQL
  ) || fail "The $label metering state could not be read."
  [[ "$observed" == t ]] || fail "The $label metering counters or receipts did not match."
}

expect_model_denial() {
  local call=$1 code=$2 message=$3
  cat <<SQL
do \$\$
begin
  perform * from $call;
  raise exception 'Unexpected metering reservation success';
exception when sqlstate '$code' then
  if sqlerrm <> '$message' then raise; end if;
end;
\$\$;
SQL
}

start_budget_contender() {
  local name=$1 statement=$2
  sql "$name-contender" 3>&- >"$work/$name-contender.out" 2>/dev/null <<SQL &
begin isolation level read committed;
set local role service_role;
$statement
commit;
SQL
  contender_pid=$!
  wait_for_blocker "$name-contender" "$name-writer" "The $name reservation did not wait on its writer."
}

finish_budget_race() {
  local name=$1 outcome=$2
  printf '%s\n' "$outcome;" '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail "The $name metering writer did not finish."
  writer_pid=''
  wait "$contender_pid" || fail "The $name metering contender did not return the expected result."
  contender_pid=''
}

race_budget() {
  local name=$1 first=$2 second=$3 outcome=$4
  start_writer "$name-writer" "set local role service_role; select created from $first;" \
    "The $name reservation did not reach its barrier."
  [[ $(<"$work/$name-writer.out") == $'t\nready' ]] || fail "The $name writer did not create a receipt."

  start_budget_contender "$name" "$second"
  check_budget "$name-in-flight" 0 0
  finish_budget_race "$name" "$outcome"
}

seed_budget sweep-first
race_budget sweep-first "$sweep_call" \
  "$(expect_model_denial "$interactive_call" 22023 'Agent model monthly budget exhausted')" commit
check_budget sweep-first-committed 1 0

seed_budget interactive-first
race_budget interactive-first "$interactive_call" \
  "$(expect_model_denial "$sweep_call" 22023 'Agent model monthly budget exhausted')" commit
check_budget interactive-first-committed 0 1
echo 'Sweep and interactive reservations competed for the last monthly allowance in both commit orders.'

seed_budget rollback
race_budget rollback "$sweep_call" "select created from $interactive_call;" rollback
[[ $(<"$work/rollback-contender.out") == t ]] || fail 'The waiting reservation did not create a receipt after rollback.'
check_budget rollback-committed 0 1
echo 'Rolling back a sweep reservation released the last allowance for the waiting interactive call.'

# Hold only the month row so the sweep first passes live authority and then waits
# inside accounting. Release the lock after the invocation expires while the lease is still live.
seed_budget expiry
start_writer expiry-writer \
  "select 1 from opencharter_private.agent_model_months
   where company_id = $tenant and month_start = '$budget_month' for no key update;" \
  'The expiry writer did not acquire the month lock.'
sql setup -c "update opencharter_private.agent_run_invocations
  set expires_at = clock_timestamp() + interval '15 seconds'
  where company_id = $tenant and run_id = '$sweep_run' and id = '$owner_id';" >/dev/null 2>&1 ||
  fail 'Could not shorten the synthetic sweep invocation deadline.'
start_budget_contender expiry \
  "$(expect_model_denial "$sweep_call" P0002 'Sweep model budget authority unavailable')"

sql observer -v "tenant=$tenant" -v "sweep_run=$sweep_run" -v "owner_id=$owner_id" 3>&- >/dev/null 2>&1 <<'SQL' ||
select i.expires_at
from opencharter_private.agent_run_invocations as i
join opencharter_private.agent_jobs as j on j.company_id = i.company_id and j.id = i.job_id
where i.company_id = :tenant and i.run_id = :'sweep_run'::uuid and i.id = :'owner_id'::uuid
  and clock_timestamp() < i.expires_at and i.expires_at < j.lease_expires_at
  and i.expires_at <= clock_timestamp() + interval '15 seconds'
  and exists (
    select 1 from pg_stat_activity as contender, pg_stat_activity as writer
    where contender.application_name = 'expiry-contender' and writer.application_name = 'expiry-writer'
      and contender.wait_event_type = 'Lock' and writer.pid = any (pg_blocking_pids(contender.pid))
  )
\gset
select pg_sleep_until(:'expires_at'::timestamptz);
SQL
  fail 'The sweep did not reach the accounting lock while both invocation and lease were live.'
wait_for_blocker expiry-contender expiry-writer 'The accounting wait ended before the invocation expired.'
finish_budget_race expiry rollback
check_budget expiry-committed 0 0
echo 'The sweep invocation expired during accounting and left no reservation or charge.'
