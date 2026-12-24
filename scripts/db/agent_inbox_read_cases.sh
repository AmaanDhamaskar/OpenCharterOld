# The agent run race harness sources this file after installing migration 04820.
review_snapshot=$(
  {
    cat scripts/db/agent_action_race_fixture.sql || exit 1
    printf '%s\n' "select action_race.seed('inbox');"
  } 2>/dev/null | sql setup 2>/dev/null
) || fail 'Could not prepare the synthetic inbox review.'

uuid='^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
case_ids=$(sql observer -c "select action_id, review_id from action_race.cases
  where company_id = md5('tenant')::uuid and name = 'inbox';" 2>/dev/null) ||
  fail 'Could not read the synthetic inbox review IDs.'
IFS='|' read -r action_id review_id <<< "$case_ids"
[[ "$action_id" =~ $uuid && "$review_id" =~ $uuid ]] || fail 'The inbox case did not identify one exact review.'

read_receipt() {
  local session=$1 full_receipt=$2
  sql "$session" -v "action_id=$action_id" -v "review_id=$review_id" \
    -v "review_snapshot=$review_snapshot" -v "full_receipt=$full_receipt" 3>&- <<'SQL'
begin;
select set_config('request.jwt.claims', action_race.claims('admin')::text, true) as claims \gset
set local role authenticated;
\if :full_receipt
select receipt -> 'outcome' as outcome
from public.read_agent_action_receipt(md5('tenant')::uuid, md5('admin')::uuid,
  md5('admin-grant')::uuid, '2026-01-01T00:00:00Z', :'action_id'::uuid, :'review_id'::uuid) as receipt
where receipt -> 'proposal' = :'review_snapshot'::jsonb
  and receipt -> 'replacement' = 'null'::jsonb
\gset
\else
select public.read_agent_action_outcome(md5('tenant')::uuid, md5('admin')::uuid,
  md5('admin-grant')::uuid, '2026-01-01T00:00:00Z', :'action_id'::uuid, :'review_id'::uuid) as outcome
\gset
\endif
select receipt ->> 'status', receipt ->> 'decision', receipt ->> 'decision_id', receipt ->> 'execution_id', receipt
from (values (:'outcome'::jsonb)) as outcome(receipt)
where receipt ->> 'company_id' = md5('tenant')::uuid::text
  and receipt ->> 'action_id' = :'action_id' and receipt ->> 'review_id' = :'review_id'
  and receipt ->> 'reviewer_id' = md5('admin')::uuid::text
  and (receipt ->> 'decided_by') is not distinct from
    case when receipt ->> 'decision_id' is not null then md5('admin')::uuid::text end;
commit;
SQL
}

expect_receipt() {
  local session=$1 expected=$2 message=$3 outcome receipt
  outcome=$(read_receipt "$session-outcome" false 2>/dev/null) || fail "$message"
  receipt=$(read_receipt "$session-receipt" true 2>/dev/null) || fail "$message"
  [[ "$outcome" == "$expected|"* && "$receipt" == "$outcome" ]] || fail "$message"
}

finish_writer() {
  local transaction_end=$1 message=$2
  printf '%s\n' "$transaction_end;" '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail "$message"
  writer_pid=''
}

decide="select action_race.decide(action_id, review_id, 'approve') from action_race.cases
  where company_id = md5('tenant')::uuid and name = 'inbox';"
start_writer uncommitted-decision "$decide" 'The administrator did not record the uncommitted approval.'
expect_receipt before-decision 'pending|||' 'The reader did not see the exact review without the uncommitted approval.'
finish_writer rollback 'The administrator could not roll back the first approval.'
expect_receipt rolled-back-decision 'pending|||' 'The reader did not see the exact review after approval rollback.'

# Both readers pause after authorization while preparing their first receipt
# query. Commit the approval before either can take its statement snapshot.
start_writer overlapping-decision 'lock table only opencharter_private.agent_action_executions in access exclusive mode;' \
  'The decision writer did not acquire the receipt query barrier.'
(
  read_receipt overlapping-outcome false > "$work/overlapping-outcome.out" 2>/dev/null &
  outcome_pid=$!
  read_receipt overlapping-receipt true > "$work/overlapping-receipt.out" 2>/dev/null &
  receipt_pid=$!
  wait "$outcome_pid"
  wait "$receipt_pid"
) &
contender_pid=$!
wait_for_blocker overlapping-outcome overlapping-decision 'The outcome reader did not reach the query barrier.'
wait_for_blocker overlapping-receipt overlapping-decision 'The snapshot reader did not reach the query barrier.'
printf '%s\n' "$decide" >&3
finish_writer commit 'The administrator could not commit the overlapping approval.'
wait "$contender_pid" || fail 'The overlapping lookup did not see the committed approval.'
contender_pid=''

mapfile -t written_decision < "$work/overlapping-decision.out"
[[ ${#written_decision[@]} == 2 && "${written_decision[0]}" == ready && "${written_decision[1]}" =~ $uuid ]] ||
  fail 'The decision writer did not record exactly one approval.'
decision_id=${written_decision[1]}
approval="approved|approve|$decision_id|"
overlapping_outcome=$(<"$work/overlapping-outcome.out")
overlapping_receipt=$(<"$work/overlapping-receipt.out")
[[ "$overlapping_outcome" == "$approval|"* && "$overlapping_receipt" == "$overlapping_outcome" ]] ||
  fail 'The overlapping lookups did not return the exact committed approval.'
expect_receipt committed-decision "$approval" 'A fresh lookup by review did not recover the exact committed approval.'

# Execute through the real leased closure RPC. Keep the lease in the writer's psql
# session and its effect uncommitted until an independent reader checks the receipt.
start_writer closure-writer "set local role service_role;
  select public.claim_agent_job(md5('tenant')::uuid) as job \\gset
  select public.execute_agent_action_job(md5('tenant')::uuid, (:'job'::jsonb ->> 'run_id')::uuid,
    (:'job'::jsonb ->> 'job_id')::uuid, (:'job'::jsonb ->> 'lease_token')::uuid,
    '$action_id', '$decision_id') ->> 'execution_id';" \
  'The worker did not record the uncommitted closure.'
expect_receipt before-closure "$approval" 'The reader did not retain the approval while the closure was uncommitted.'
finish_writer commit 'The worker could not commit the closure.'

mapfile -t written_execution < "$work/closure-writer.out"
[[ ${#written_execution[@]} == 2 && "${written_execution[0]}" =~ $uuid && "${written_execution[1]}" == ready ]] ||
  fail 'The worker did not return exactly one execution ID.'
expect_receipt committed-closure "executed|approve|$decision_id|${written_execution[0]}" \
  'The reader did not recover the exact execution after the closure committed.'

echo 'Inbox reads passed for rolled-back decisions, overlapping approval commit and committed execution.'
