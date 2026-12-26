# The agent run race harness sources this file in its disposable database.
{
  cat scripts/db/agent_action_race_fixture.sql || exit 1
  cat <<'SQL'
select action_race.seed('repeat');
select action_race.seed('human', run_id) from action_race.cases where name = 'repeat';

select action_race.seed('decision-first');
select action_race.seed('finish-first', run_id) from action_race.cases where name = 'decision-first';
select action_race.decide(action_id, review_id, 'reject') from action_race.cases
where name in ('decision-first', 'finish-first');

-- Choose a fixed claim order even when insertion clocks coincide.
update opencharter_private.agent_jobs as j
set available_at = clock_timestamp() - interval '1 minute'
  + case fixture.name when 'repeat' then interval '0 seconds' when 'human' then interval '1 second'
      when 'finish-first' then interval '2 seconds' else interval '3 seconds' end
from action_race.cases as fixture where j.company_id = fixture.company_id and j.decision_id = fixture.decision_id;
SQL
} 2>/dev/null | sql setup >/dev/null 2>&1 || fail 'Could not prepare synthetic decision settlement fixtures.'

worker_request() {
  local session=$1 statement=$2
  sql "$session" 3>&- <<SQL
begin;
set local role service_role;
$statement
commit;
SQL
}

commit_settlement_race() {
  local label=$1
  printf '%s\n' 'commit;' '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail "The $label writer did not commit."
  writer_pid=''
  wait "$contender_pid" || fail "The $label contender did not return the expected result."
  contender_pid=''
}

home="md5('tenant')::uuid"
uuid='^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
claim="select receipt ->> 'run_id', receipt ->> 'job_id', receipt ->> 'lease_token', receipt ->> 'decision_id'
  from public.claim_agent_job($home) as receipt;"
envelope="jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'ciphertext', '', 'tag', repeat('A', 22))"

claim_and_acquire() {
  local label=$1 claim_reply
  claim_reply=$(worker_request "$label-claim" "$claim" 2>/dev/null) || fail "Could not claim the $label job."
  IFS='|' read -r run_id job_id token decision_id <<< "$claim_reply"
  [[ "$run_id" =~ $uuid && "$job_id" =~ $uuid && "$token" =~ $uuid && "$decision_id" =~ $uuid ]] ||
    fail "The $label claim did not return a complete decision binding."
  action_id=$(worker_request "$label-action" "select receipt ->> 'action_id'
    from public.resolve_agent_action_job($home, '$run_id', '$job_id', '$token') as receipt;" 2>/dev/null) ||
    fail "Could not resolve the $label decision."
  fence="md5('$label-fence')::uuid"
  owner=$(worker_request "$label-owner" "select receipt ->> 'invocation_id'
    from public.acquire_agent_invocation($home, '$run_id', $fence, null, '$job_id', '$token') as receipt;" 2>/dev/null) ||
    fail "Could not acquire the $label invocation."
  [[ "$action_id" =~ $uuid && "$owner" =~ $uuid ]] || fail "The $label invocation did not bind the exact action."
  binding="$home, '$run_id', '$job_id', '$token', '$owner', $fence, '$action_id', '$decision_id'"
}

claim_and_acquire first
first_run=$run_id
first_job=$job_id
first_binding=$binding
worker_request first-outcome "
  select public.execute_agent_action_job($home, '$run_id', '$job_id', '$token', '$action_id', '$decision_id');
  select * from public.append_agent_job_event($binding, 1, md5('first-output')::uuid, 'output', $envelope);
" >/dev/null 2>&1 || fail 'Could not commit the first synthetic outcome and journal entry.'

start_writer first-settlement "set local role service_role;
  select public.settle_agent_decision_job($first_binding, 'intermediate');" \
  'The first worker did not reach its pause after both writes.'
visible=$(sql observer -c "select exists (
  select 1 from opencharter_private.agent_run_invocations as i
  join opencharter_private.agent_jobs as j on j.company_id = i.company_id and j.id = i.job_id
  where i.company_id = $home and i.run_id = '$first_run' and j.id = '$first_job' and j.status = 'leased'
);" 3>&- 2>/dev/null) || fail 'Could not observe precommit settlement state.'
[[ "$visible" == t ]] || fail 'Uncommitted release or completion became visible.'

# Claim the sibling and acquire its invocation in the same competing transaction.
worker_request sibling-claim "
do \$race\$ declare
  claim jsonb;
  owned uuid;
  sibling_job uuid;
  sibling_token uuid;
  sibling_action uuid;
  sibling_decision uuid;
  sibling_fence uuid := md5('sibling-fence')::uuid;
begin
  claim := public.claim_agent_job($home);
  sibling_job := (claim ->> 'job_id')::uuid;
  sibling_token := (claim ->> 'lease_token')::uuid;
  sibling_decision := (claim ->> 'decision_id')::uuid;
  if sibling_job is null or sibling_job = '$first_job' or
     (claim ->> 'run_id')::uuid is distinct from '$first_run'::uuid then
    raise exception 'The competing claim did not return the sibling';
  end if;

  owned := (public.acquire_agent_invocation($home, '$first_run', sibling_fence,
    null, sibling_job, sibling_token) ->> 'invocation_id')::uuid;
  sibling_action := (public.resolve_agent_action_job($home, '$first_run', sibling_job,
    sibling_token) ->> 'action_id')::uuid;
  perform public.execute_agent_action_job($home, '$first_run', sibling_job,
    sibling_token, sibling_action, sibling_decision);
  perform public.append_agent_job_event($home, '$first_run', sibling_job, sibling_token,
    owned, sibling_fence, sibling_action, sibling_decision, 2, md5('sibling-output')::uuid, 'output', $envelope);
  perform public.settle_agent_decision_job($home, '$first_run', sibling_job, sibling_token,
    owned, sibling_fence, sibling_action, sibling_decision, 'succeeded');
end; \$race\$;" >/dev/null 2>&1 &
contender_pid=$!
wait_for_blocker sibling-claim first-settlement 'The sibling claimant did not wait for atomic settlement.'
commit_settlement_race competing-claim
completed=$(sql observer -c "select r.status = 'succeeded'
  and (select count(*) = 2 and bool_and(j.status = 'succeeded')
    from opencharter_private.agent_jobs as j where j.company_id = r.company_id and j.run_id = r.id)
  and (select count(*) = 2 from opencharter_private.agent_run_events as e
    where e.company_id = r.company_id and e.run_id = r.id and e.purpose = 'output')
  from opencharter_private.agent_runs as r where r.company_id = $home and r.id = '$first_run';" 2>/dev/null) ||
  fail 'Could not inspect the two committed outcomes.'
[[ "$completed" == t ]] || fail 'Atomic settlement did not leave two completed jobs and a terminal run.'
echo 'Competing claim waited for both writes, journaled the sibling and finished the run.'

# Exercise the other ordering on independently rejected actions. This sibling
# released ownership separately, so an earlier remaining-work read can go stale.
claim_and_acquire prior
worker_request prior-output "
  select * from public.append_agent_job_event($binding, 1, md5('prior-output')::uuid, 'output', $envelope);
  select public.release_agent_invocation($home, '$run_id', '$owner', $fence, null, '$job_id', '$token');
" >/dev/null 2>&1 || fail 'Could not journal and release the prior decision.'
finish_prior="select public.finish_agent_job($home, '$run_id', '$job_id', '$token', 'complete');"

claim_and_acquire current
remaining=$(worker_request current-lineage "select public.read_agent_decision_lineage($binding)
  ->> 'has_remaining_decision_work';" 2>/dev/null) || fail 'Could not read remaining work.'
[[ "$remaining" == true ]] || fail 'The prior job should still count as remaining work.'
worker_request current-output "select * from public.append_agent_job_event(
  $binding, 2, md5('current-output')::uuid, 'output', $envelope);" >/dev/null 2>&1 ||
  fail 'Could not journal the current decision.'

start_writer sibling-completion "set local role service_role; $finish_prior" \
  'The sibling completion did not reach its pause before commit.'
worker_request stale-settlement "
do \$race\$ begin
  perform public.settle_agent_decision_job($binding, 'intermediate');
  raise exception 'A stale intermediate request settled the current job';
exception when object_not_in_prerequisite_state then
  if sqlerrm <> 'Agent decision remaining work changed' then raise; end if;
end; \$race\$;" >/dev/null 2>&1 &
contender_pid=$!
wait_for_blocker stale-settlement sibling-completion 'Settlement did not wait on the changing sibling state.'
commit_settlement_race stale-expectation

worker_request verify-stale-owner "select public.verify_agent_invocation(
  $home, '$run_id', '$owner', $fence, null, '$job_id', '$token');" >/dev/null 2>&1 ||
  fail 'The stale expectation consumed the current binding.'

start_writer expiry-writer "select id from opencharter_private.agent_runs
  where company_id = $home and id = '$run_id' for no key update;" \
  'The expiry writer did not acquire the run lock.'
worker_request expired-settlement "
do \$race\$ begin
  perform public.settle_agent_decision_job($binding, 'succeeded');
  raise exception 'Settlement accepted an invocation that expired while waiting';
exception when no_data_found then
  if sqlerrm <> 'Agent invocation unavailable' then raise; end if;
end; \$race\$;" >/dev/null 2>&1 &
contender_pid=$!
wait_for_blocker expired-settlement expiry-writer 'Settlement did not wait on the run before checking expiry.'
printf '%s\n' "update opencharter_private.agent_run_invocations set expires_at = clock_timestamp()
  where company_id = $home and run_id = '$run_id' and id = '$owner';" >&3
commit_settlement_race expiry

fence="md5('refreshed-fence')::uuid"
refreshed_owner=$(worker_request refreshed-owner "select receipt ->> 'invocation_id'
  from public.acquire_agent_invocation($home, '$run_id', $fence, null, '$job_id', '$token') as receipt;" 2>/dev/null) ||
  fail 'The expired invocation did not leave the current job recoverable.'
[[ "$refreshed_owner" =~ $uuid && "$refreshed_owner" != "$owner" ]] || fail 'Recovery did not issue a new invocation.'
worker_request fresh-settlement "select public.settle_agent_decision_job(
  $home, '$run_id', '$job_id', '$token', '$refreshed_owner', $fence, '$action_id', '$decision_id', 'succeeded');" \
  >/dev/null 2>&1 || fail 'The new owner could not settle after rereading remaining work.'
echo 'Settlement rejected the stale expectation and expired owner after waits, and recovery finished the run.'

# A revoked reviewer denies claim authority before the run lock. Commit the
# revocation separately so it cannot itself block the other reviewer's settlement.
sql setup >/dev/null 2>&1 <<'SQL' || fail 'Could not prepare the distinct-reviewer cancellation race.'
select action_race.seed('inbox');
select action_race.seed('rejected', run_id) from action_race.cases where name = 'inbox';
select action_race.decide(action_id, review_id, 'reject') from action_race.cases where name = 'rejected';

do $race$
declare
  company constant uuid := md5('tenant')::uuid;
  reviewer constant uuid := md5('closer')::uuid;
  reviewer_grant constant uuid := md5('closer-grant')::uuid;
  grant_version constant timestamptz := '2026-01-01T00:00:00Z';
  current_action uuid;
  current_review uuid;
begin
  select action_id into strict current_action from action_race.cases where name = 'inbox';
  perform set_config('request.jwt.claims', action_race.claims('closer')::text, true);
  set local role authenticated;
  current_review := (public.review_agent_action(company, reviewer, reviewer_grant, grant_version,
    current_action) ->> 'review_id')::uuid;
  perform public.decide_agent_action(company, reviewer, reviewer_grant, grant_version,
    current_action, current_review, 'reject', null, null);
  reset role;
end;
$race$;

update opencharter_private.agent_jobs as j
set available_at = clock_timestamp() - interval '1 minute'
  + case fixture.name when 'inbox' then interval '0 seconds' else interval '1 second' end
from action_race.cases as fixture
where j.company_id = fixture.company_id and j.decision_id = fixture.decision_id
  and fixture.name in ('inbox', 'rejected');
SQL

claim_and_acquire cancellation-survivor
worker_request survivor-output "select * from public.append_agent_job_event(
  $binding, 1, md5('survivor-output')::uuid, 'output', $envelope);" >/dev/null 2>&1 ||
  fail 'Could not journal the surviving decision.'
sql revoker -c 'select action_race.revoke_approver();' >/dev/null 2>&1 ||
  fail 'Could not revoke the sibling reviewer grant.'
remaining=$(worker_request survivor-lineage "select public.read_agent_decision_lineage($binding)
  ->> 'has_remaining_decision_work';" 2>/dev/null) || fail 'Could not read remaining work after revocation.'
[[ "$remaining" == true ]] || fail 'The sibling must count as remaining work until it is cancelled.'

start_writer sibling-cancellation "set local role service_role; select public.claim_agent_job($home) is null;" \
  'The denied claimant did not reach its pause after cancellation.'
worker_request survivor-settlement "
do \$race\$ begin
  perform public.settle_agent_decision_job($binding, 'intermediate');
  raise exception 'A stale intermediate request ignored the sibling cancellation';
exception when object_not_in_prerequisite_state then
  if sqlerrm <> 'Agent decision remaining work changed' then raise; end if;
end; \$race\$;" >/dev/null 2>&1 &
contender_pid=$!
wait_for_blocker survivor-settlement sibling-cancellation 'Settlement did not wait on the revoked sibling cancellation.'
commit_settlement_race sibling-cancellation

remaining=$(worker_request after-cancellation "select public.read_agent_decision_lineage($binding)
  ->> 'has_remaining_decision_work';" 2>/dev/null) || fail 'The stale request consumed the surviving binding.'
[[ "$remaining" == false ]] || fail 'The committed cancellation still counted as remaining work.'
worker_request survivor-finish "select public.settle_agent_decision_job($binding, 'succeeded');" >/dev/null 2>&1 ||
  fail 'The surviving owner could not finish the run after cancellation.'

completed=$(sql observer -c "select r.status = 'succeeded'
  and exists (select 1 from opencharter_private.agent_jobs as j
    where j.company_id = r.company_id and j.run_id = r.id and j.id = '$job_id' and j.status = 'succeeded')
  and exists (select 1 from opencharter_private.agent_jobs as j
    join opencharter_private.agent_action_decisions as d on d.company_id = j.company_id and d.id = j.decision_id
    where j.company_id = r.company_id and j.run_id = r.id and j.status = 'cancelled'
      and j.terminal_code = 'authority_revoked' and d.decided_by = md5('admin')::uuid)
  and not exists (select 1 from opencharter_private.agent_run_invocations as i
    where i.company_id = r.company_id and i.run_id = r.id)
  from opencharter_private.agent_runs as r where r.company_id = $home and r.id = '$run_id';" 2>/dev/null) ||
  fail 'Could not inspect the cancellation and settlement result.'
[[ "$completed" == t ]] || fail 'The race did not leave the sibling cancelled and the surviving run finished.'
echo 'Settlement waited for the revoked sibling cancellation, rejected the stale outcome and finished with the live owner.'
