# The agent run race harness sources this file after installing migration 04651.
{
  cat scripts/db/agent_action_race_fixture.sql || exit 1
  cat <<'SQL'
select action_race.seed('repeat');
select action_race.seed('human', run_id) from action_race.cases
where company_id = md5('tenant')::uuid and name = 'repeat';
SQL
} 2>/dev/null | sql setup >/dev/null 2>&1 || fail 'Could not prepare two synthetic decisions on the same run.'

worker_request() {
  local session=$1 statement=$2
  sql "$session" 3>&- <<SQL
begin;
set local role service_role;
$statement
commit;
SQL
}

commit_invocation_race() {
  local label=$1
  printf '%s\n' 'commit;' '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail "The $label writer could not commit."
  writer_pid=''
  wait "$contender_pid" || fail "The $label contender did not return the expected result."
  contender_pid=''
}

home="md5('tenant')::uuid"
uuid='^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
claim="select receipt ->> 'run_id', receipt ->> 'job_id', receipt ->> 'lease_token', receipt ->> 'decision_id'
  from public.claim_agent_job($home) as receipt;"
first_claim=$(worker_request first-claim "$claim" 2>/dev/null) &&
  second_claim=$(worker_request second-claim "$claim" 2>/dev/null) ||
  fail 'Could not claim the two synthetic decision jobs.'
IFS='|' read -r run_id first_job first_token first_decision <<< "$first_claim"
IFS='|' read -r second_run second_job second_token second_decision <<< "$second_claim"
[[ "$run_id" =~ $uuid && "$run_id" == "$second_run" &&
  "$first_job" =~ $uuid && "$second_job" =~ $uuid && "$first_job" != "$second_job" &&
  "$first_token" =~ $uuid && "$second_token" =~ $uuid &&
  "$first_decision" =~ $uuid && "$second_decision" =~ $uuid && "$first_decision" != "$second_decision" ]] ||
  fail 'The two claims did not return distinct decision jobs on the same run.'

first_fence="md5('first-invocation')::uuid"
second_fence="md5('second-invocation')::uuid"
acquire_first="public.acquire_agent_invocation($home, '$run_id', $first_fence, null, '$first_job', '$first_token')"
acquire_second="public.acquire_agent_invocation($home, '$run_id', $second_fence, null, '$second_job', '$second_token')"

# The competing job must wait for the first acquisition to commit before it can check the slot.
start_writer acquire-writer "set local role service_role; select $acquire_first;" \
  'The first invocation did not reach its pause before commit.'
worker_request acquire-contender "
  do \$\$ begin
    perform $acquire_second;
    raise exception 'A different job acquired the held run';
  exception when no_data_found then
    if sqlerrm <> 'Agent invocation already held' then raise; end if;
  end; \$\$;" >/dev/null 2>&1 &
contender_pid=$!
wait_for_blocker acquire-contender acquire-writer 'The competing decision job did not wait on the run lock.'
commit_invocation_race acquisition

mapfile -t owner_reply < "$work/acquire-writer.out"
[[ ${#owner_reply[@]} == 2 && "${owner_reply[1]}" == ready ]] || fail 'The owner did not return one acquisition reply.'
owner_id=$(sql observer -v "receipt=${owner_reply[0]}" 2>/dev/null <<'SQL'
select (:'receipt'::jsonb ->> 'invocation_id')::uuid;
SQL
) || fail 'Could not read the invocation ID from the acquisition.'
[[ "$owner_id" =~ $uuid ]] || fail 'The first acquisition did not return an invocation ID.'
verify_first="public.verify_agent_invocation($home, '$run_id', '$owner_id', $first_fence, null, '$first_job', '$first_token')"

verified=$(worker_request verify-committed "select $verify_first;" 2>/dev/null) ||
  fail 'A separate worker request could not verify the committed fence.'
[[ "$verified" == "${owner_reply[0]}" ]] || fail 'The verification did not match the committed acquisition.'
echo 'A separate request verified the committed invocation after the other decision job was denied.'

# Execute through T68 and leave the first job unsettled, simulating a lost reply.
execute_first() {
  local session=$1 token=$2
  worker_request "$session" "select public.execute_agent_action_job($home, '$run_id', '$first_job', '$token',
    (receipt ->> 'action_id')::uuid, '$first_decision')
    from public.resolve_agent_action_job($home, '$run_id', '$first_job', '$token') as receipt;"
}
receipt=$(execute_first execute-and-disconnect "$first_token" 2>/dev/null) ||
  fail 'The first decision job could not commit its effect.'

# Shorten the slot's deadline independently of the T30 lease. Verification must
# reach the run lock while the slot is live and inspect the expiry after waiting.
sql setup -c "update opencharter_private.agent_run_invocations set expires_at = clock_timestamp() + interval '15 seconds'
  where company_id = $home and run_id = '$run_id' and id = '$owner_id';" >/dev/null 2>&1 ||
  fail 'Could not prepare the expiring invocation slot.'
start_writer expiry-writer "select id from opencharter_private.agent_runs
  where company_id = $home and id = '$run_id' for no key update;" \
  'The expiry writer could not acquire the run lock.'
worker_request expiry-contender "
  do \$\$ begin
    perform $verify_first;
    raise exception 'The expired invocation verified after the wait';
  exception when no_data_found then
    if sqlerrm <> 'Agent invocation unavailable' then raise; end if;
  end; \$\$;" >/dev/null 2>&1 &
contender_pid=$!
wait_for_blocker expiry-contender expiry-writer 'Verification did not wait on the run lock.'
sql observer -v "run_id=$run_id" -v "owner_id=$owner_id" 3>&- >/dev/null 2>&1 <<'SQL' ||
select i.expires_at from opencharter_private.agent_run_invocations as i
join opencharter_private.agent_jobs as j on j.company_id = i.company_id and j.id = i.job_id
where i.company_id = md5('tenant')::uuid and i.run_id = :'run_id'::uuid and i.id = :'owner_id'::uuid
  and clock_timestamp() < i.expires_at and j.lease_expires_at > i.expires_at \gset
select pg_sleep_until(:'expires_at'::timestamptz);
SQL
  fail 'The slot did not expire during the lock wait while the job lease was live.'
commit_invocation_race expiry

replacement_id=$(worker_request replacement "select receipt ->> 'invocation_id' from $acquire_second as receipt;" 2>/dev/null) ||
  fail 'The competing decision job could not acquire the expired slot.'
[[ "$replacement_id" =~ $uuid && "$replacement_id" != "$owner_id" ]] ||
  fail 'The replacement did not receive a fresh invocation ID.'
echo 'Verification rejected a slot that expired during the run lock wait and the competing job replaced it.'

finish_second="public.finish_agent_invocation($home, '$run_id', '$replacement_id', $second_fence,
  'failed', null, '$second_job', '$second_token')"
worker_request protect-receipt "
  do \$\$ begin
    perform $finish_second;
    raise exception 'A failed run stranded a committed sibling receipt';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <> 'Agent invocation has unsettled continuations' then raise; end if;
  end; \$\$;" >/dev/null 2>&1 || fail 'Failure did not protect the other job with a committed receipt.'

sql setup -c "update opencharter_private.agent_jobs set lease_expires_at = clock_timestamp()
  where company_id = $home and run_id = '$run_id' and id = '$first_job';" >/dev/null 2>&1 ||
  fail 'Could not expire the unsettled synthetic lease.'
reclaim=$(worker_request reclaim-receipt "$claim" 2>/dev/null) || fail 'Could not reclaim the job with a committed effect.'
IFS='|' read -r recovered_run recovered_job recovered_token recovered_decision <<< "$reclaim"
[[ "$recovered_run" == "$run_id" && "$recovered_job" == "$first_job" && "$recovered_decision" == "$first_decision" &&
  "$recovered_token" =~ $uuid && "$recovered_token" != "$first_token" ]] || fail 'The other job could not reclaim its lease.'
replayed=$(execute_first replay-receipt "$recovered_token" 2>/dev/null) ||
  fail 'The reclaimed job could not replay the committed receipt.'
[[ -n "$receipt" && "$receipt" == "$replayed" ]] || fail 'The reclaimed job returned a different receipt.'

worker_request settle-receipt "select public.finish_agent_job($home, '$run_id', '$first_job', '$recovered_token', 'complete');" \
  >/dev/null 2>&1 && worker_request finish-run "select $finish_second;" >/dev/null 2>&1 ||
  fail 'The invocation could not finish after the sibling job settled.'
echo 'The sibling recovered the same committed receipt and settled before the run could fail.'

# Keep the owner and two reviewed actions on one new run, with no other due jobs.
sql setup >/dev/null 2>&1 <<'SQL' || fail 'Could not prepare the pending decisions on the same run.'
select action_race.seed('finish-owner');
select action_race.seed('decision-first', run_id) from action_race.cases
where company_id = md5('tenant')::uuid and name = 'finish-owner';
select action_race.seed('finish-first', run_id) from action_race.cases
where company_id = md5('tenant')::uuid and name = 'finish-owner';
SQL

race_claim=$(worker_request finish-owner "$claim" 2>/dev/null) || fail 'Could not claim the finish owner job.'
IFS='|' read -r race_run race_job race_token race_decision <<< "$race_claim"
[[ "$race_run" =~ $uuid && "$race_job" =~ $uuid && "$race_token" =~ $uuid && "$race_decision" =~ $uuid ]] ||
  fail 'The finish owner claim did not bind a decision job.'
race_fence="md5('finish-invocation')::uuid"
race_invocation=$(worker_request acquire-finish-owner "select receipt ->> 'invocation_id'
  from public.acquire_agent_invocation($home, '$race_run', $race_fence, null, '$race_job', '$race_token') as receipt;" \
  2>/dev/null) || fail 'The finish owner could not acquire the invocation.'
[[ "$race_invocation" =~ $uuid ]] || fail 'The finish owner did not receive an invocation ID.'

# The decision commits before finish checks for siblings. Its job must remain claimable.
start_writer decision-writer "select action_race.decide(action_id, review_id, 'reject') from action_race.cases
  where company_id = $home and run_id = '$race_run' and name = 'decision-first';" \
  'The first decision did not reach its pause before commit.'
worker_request finish-contender "
  do \$\$ begin
    perform public.finish_agent_invocation($home, '$race_run', '$race_invocation', $race_fence,
      'failed', null, '$race_job', '$race_token');
    raise exception 'Finish stranded a newly committed continuation';
  exception when object_not_in_prerequisite_state then
    if sqlerrm <> 'Agent invocation has unsettled continuations' then raise; end if;
  end; \$\$;" >/dev/null 2>&1 &
contender_pid=$!
wait_for_blocker finish-contender decision-writer 'Finish did not wait for the decision transaction.'
commit_invocation_race decision-first

committed_decision=$(sql observer -c "select decision_id from action_race.cases
  where company_id = $home and run_id = '$race_run' and name = 'decision-first';" 2>/dev/null) ||
  fail 'Could not inspect the committed decision.'
continuation=$(worker_request claim-committed-decision "$claim" 2>/dev/null) ||
  fail 'Could not claim the continuation from the committed decision.'
IFS='|' read -r continued_run continued_job continued_token continued_decision <<< "$continuation"
[[ "$committed_decision" =~ $uuid && "$continued_decision" == "$committed_decision" &&
  "$continued_run" == "$race_run" && "$continued_job" =~ $uuid && "$continued_job" != "$race_job" &&
  "$continued_token" =~ $uuid ]] || fail 'The continuation did not bind the committed decision.'
resolved=$(worker_request resolve-committed-decision "select receipt ->> 'status' from public.resolve_agent_action_job(
  $home, '$race_run', '$continued_job', '$continued_token') as receipt;" 2>/dev/null) ||
  fail 'Could not resolve the continuation from the committed decision.'
[[ "$resolved" == rejected ]] || fail 'The continuation did not return the recorded rejection.'
worker_request settle-committed-decision "select public.finish_agent_job(
  $home, '$race_run', '$continued_job', '$continued_token', 'complete');" >/dev/null 2>&1 ||
  fail 'Could not settle the committed continuation.'
echo 'Decision-first race passed. Finish waited and the committed continuation could be claimed, resolved and settled.'

# Finish commits before the next decision reaches the run. The decision must fail as a unit.
start_writer finish-writer "set local role service_role;
  select public.finish_agent_invocation($home, '$race_run', '$race_invocation', $race_fence,
    'cancelled', null, '$race_job', '$race_token');" \
  'The terminal finish did not reach its pause before commit.'
sql decision-contender 3>&- >/dev/null 2>&1 <<'SQL' &
begin;
do $$
begin
  perform action_race.decide(action_id, review_id, 'approve') from action_race.cases
  where company_id = md5('tenant')::uuid and name = 'finish-first';
  raise exception 'A decision committed on a cancelled run';
exception when no_data_found then
  if sqlerrm <> 'Agent action run unavailable' then raise; end if;
end;
$$;
commit;
SQL
contender_pid=$!
wait_for_blocker decision-contender finish-writer 'The next decision did not wait for terminal finish.'
commit_invocation_race finish-first

terminal_state=$(sql observer -v "run_id=$race_run" -v "job_id=$race_job" 2>/dev/null <<'SQL'
select exists (
  select 1 from action_race.cases as fixture
  join opencharter_private.agent_runs as r on r.company_id = fixture.company_id and r.id = fixture.run_id
  where fixture.company_id = md5('tenant')::uuid and fixture.run_id = :'run_id'::uuid
    and fixture.name = 'finish-first' and fixture.decision_id is null and r.status = 'cancelled'
    and not exists (
      select 1 from public.audit_log as a
      where a.company_id = fixture.company_id and a.resource_id = fixture.action_id
        and a.action = 'agent.action.approve'
    )
    and (select count(*) from opencharter_private.agent_jobs as j
      where j.company_id = fixture.company_id and j.run_id = fixture.run_id and j.kind = 'action_resume') = 2
    and exists (
      select 1 from opencharter_private.agent_jobs as j
      where j.company_id = fixture.company_id and j.run_id = fixture.run_id and j.id = :'job_id'::uuid
        and j.status = 'failed' and j.terminal_code = 'worker_failed'
    )
);
SQL
) || fail 'Could not inspect the terminal run and blocked decision.'
[[ "$terminal_state" == t ]] || fail 'Terminal finish did not settle the owner or the unavailable decision left records.'
echo 'Finish-first race passed. The decision waited and the cancelled run gained no decision, job or decision audit entry.'
