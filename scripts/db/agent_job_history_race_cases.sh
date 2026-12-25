# The agent run race harness sources this file after installing migration 04900.
{
  cat scripts/db/agent_action_race_fixture.sql || exit 1
  cat <<'SQL'
select action_race.seed('repeat');
select action_race.seed('rejected');
SQL
} 2>/dev/null | sql setup >/dev/null 2>&1 || fail 'Could not prepare the synthetic journal runs.'

worker_request() {
  local session=$1 statement=$2
  sql "$session" 3>&- <<SQL
begin isolation level read committed;
set local role service_role;
$statement
commit;
SQL
}

assert_query() {
  local label=$1 statement=$2 result
  result=$(sql "$label" -c "$statement" 3>&- 2>/dev/null) || fail "The $label journal assertion could not run."
  [[ "$result" == t ]] || fail "The $label journal assertion failed."
}

begin_append_race() {
  local name=$1 writer=$2 contender=$3
  start_writer "$name-writer" "set local role service_role; select * from $writer;" \
    "The $name writer did not reach its barrier after appending."
  worker_request "$name-contender" "$contender" >"$work/$name-contender.out" 2>/dev/null &
  contender_pid=$!
  wait_for_blocker "$name-contender" "$name-writer" "The $name append did not wait on its writer."
}

end_journal_race() {
  local name=$1 outcome=$2
  printf '%s\n' "$outcome;" '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail "The $name writer could not end its transaction."
  writer_pid=''
  wait "$contender_pid" || fail "The $name contender did not return the expected result."
  contender_pid=''
}

denied_journal_request() {
  local call=$1 code=$2 message=$3
  cat <<SQL
do \$\$
begin
  perform * from $call;
  raise exception 'Unexpected journal request success';
exception when sqlstate '$code' then
  if sqlerrm <> '$message' then raise; end if;
end;
\$\$;
SQL
}

check_manifest() {
  local label=$1 call=$2 head=$3 through=$4 next=$5 entry=$6 result
  result=$(worker_request "$label" "
    select company_id = $tenant and run_id = '$run_id'::uuid and run_status = 'running'
      and committed_last_sequence = $head and through_sequence = $through
      and next_after_sequence is not distinct from $next::integer and entries = jsonb_build_array($entry)
    from $call;" 2>/dev/null) || fail "The $label manifest could not be read."
  [[ "$result" == t ]] || fail "The $label manifest did not match its expected committed prefix."
}

descriptor() {
  printf "jsonb_build_object('sequence', %s, 'payload_id', md5('%s')::uuid, 'purpose', '%s')" "$1" "$2" "$3"
}

tenant="md5('tenant')::uuid"
uuid='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
fixture=$(sql setup -c "select continuation.run_id, continuation.action_id, continuation.decision_id, other.run_id
  from action_race.cases as continuation cross join action_race.cases as other
  where continuation.name = 'repeat' and other.name = 'rejected';" 2>/dev/null) ||
  fail 'Could not find the synthetic continuation and distinct interactive run.'
IFS='|' read -r run_id action_id decision_id other_run <<< "$fixture"
[[ "$run_id" =~ $uuid && "$action_id" =~ $uuid && "$decision_id" =~ $uuid &&
  "$other_run" =~ $uuid && "$other_run" != "$run_id" ]] ||
  fail 'The journal fixtures did not identify the exact decision and two distinct runs.'

claim=$(worker_request claim "select receipt ->> 'run_id', receipt ->> 'job_id',
  receipt ->> 'lease_token', receipt ->> 'decision_id' from public.claim_agent_job($tenant) as receipt;" 2>/dev/null) ||
  fail 'Could not claim the synthetic continuation.'
IFS='|' read -r claimed_run job_id lease_token claimed_decision <<< "$claim"
[[ "$claimed_run" == "$run_id" && "$claimed_decision" == "$decision_id" &&
  "$job_id" =~ $uuid && "$lease_token" =~ $uuid ]] ||
  fail 'The continuation lease did not bind the exact run and decision.'
fence="md5('history-race-fence')::uuid"
owner=$(worker_request acquire "select receipt ->> 'invocation_id' from public.acquire_agent_invocation(
    $tenant, '$run_id', $fence, null, '$job_id', '$lease_token') as receipt;" 2>/dev/null) ||
  fail 'Could not acquire the synthetic continuation invocation.'
[[ "$owner" =~ $uuid ]] || fail 'The continuation did not acquire its invocation.'

grant_args="$tenant, md5('member')::uuid, md5('member-grant')::uuid,
  '2026-01-01T00:00:00Z', 'compliance', 'compliance_close'"
# Use the fixture member's live session and the exact grant independently of the job binding.
claims="jsonb_build_object('sub', md5('member')::uuid, 'role', 'authenticated',
  'is_anonymous', false, 'session_id', md5('member-session')::uuid)"
interactive="$grant_args, '$run_id', $claims"
other_interactive="$grant_args, '$other_run', $claims"
leased="$tenant, '$run_id', '$job_id', '$lease_token', '$owner', $fence, '$action_id', '$decision_id'"
envelope="jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'ciphertext', '', 'tag', repeat('A', 22))"

worker_request seed-history "select * from public.append_agent_run_event(
  $interactive, 1, md5('initial')::uuid, 'input', $envelope);" >/dev/null 2>&1 ||
  fail 'Could not commit the synthetic interactive prefix.'

# The original and exact retry use different RPCs. The interactive manifest can
# observe the committed prefix while the writer holds the continuation's run lock.
retry_event="2, md5('retry')::uuid, 'checkpoint', $envelope"
begin_append_race retry "public.append_agent_job_event($leased, $retry_event)" \
  "select * from public.append_agent_run_event($interactive, $retry_event);"
first_entry=$(descriptor 1 initial input)
check_manifest retry-in-flight "public.read_agent_run_manifest($interactive, 0, null, 1)" 1 1 null "$first_entry"
end_journal_race retry commit

mapfile -t winner_reply < "$work/retry-writer.out"
mapfile -t retry_reply < "$work/retry-contender.out"
[[ ${#winner_reply[@]} == 2 && "${winner_reply[1]}" == ready && ${#retry_reply[@]} == 1 &&
  -n "${winner_reply[0]}" && "${winner_reply[0]}" == "${retry_reply[0]}" ]] ||
  fail 'The cross-entry exact retry did not return the original receipt.'
stored_receipt=$(sql observer -c "select company_id, run_id, sequence, payload_id, purpose, md5('member')::uuid, created_at
  from opencharter_private.agent_run_events where company_id = $tenant and run_id = '$run_id' and sequence = 2;" 2>/dev/null) || fail 'Could not inspect the committed exact retry receipt.'
[[ "$stored_receipt" == "${winner_reply[0]}" ]] || fail 'The exact retry receipt did not match the committed event.'
check_manifest pin-prefix "public.read_agent_job_manifest($leased, 0, null, 1)" 2 2 1 "$first_entry"

# Reverse the writer order. A live interactive append wins the next sequence,
# so the continuation's different payload can no longer use that sequence.
conflicting_call="public.append_agent_job_event($leased, 3, md5('conflict')::uuid, 'output', $envelope)"
begin_append_race conflict \
  "public.append_agent_run_event($interactive, 3, md5('interactive')::uuid, 'output', $envelope)" \
  "$(denied_journal_request "$conflicting_call" 22023 'Unexpected agent history sequence')"
end_journal_race conflict commit

# When the first transaction rolls back, the waiting interactive request can
# commit its own payload at the sequence the failed writer had reserved.
begin_append_race rollback \
  "public.append_agent_job_event($leased, 4, md5('rolled-back')::uuid, 'checkpoint', $envelope)" \
  "select * from public.append_agent_run_event($interactive, 4, md5('replacement')::uuid, 'checkpoint', $envelope);"
end_journal_race rollback rollback

check_manifest pinned-page "public.read_agent_job_manifest($leased, 1, 2, 1)" 4 2 null "$(descriptor 2 retry checkpoint)"
check_manifest limited-page "public.read_agent_run_manifest($interactive, 2, 4, 1)" 4 4 3 "$(descriptor 3 interactive output)"
check_manifest final-page "public.read_agent_job_manifest($leased, 3, 4, 1)" 4 4 null "$(descriptor 4 replacement checkpoint)"

# Reserve one payload UUID on a different run with a live interactive request.
# The continuation passes authorization and waits on the company-wide unique
# key inside the shared writer. Rolling back the blocker removes the collision.
sql setup -c "update opencharter_private.agent_run_invocations set expires_at = clock_timestamp() + interval '15 seconds'
  where company_id = $tenant and run_id = '$run_id' and id = '$owner';" >/dev/null 2>&1 ||
  fail 'Could not shorten the synthetic invocation deadline.'
expiry_call="public.append_agent_job_event($leased, 5, md5('expired')::uuid, 'checkpoint', $envelope)"
begin_append_race expiry \
  "public.append_agent_run_event($other_interactive, 1, md5('expired')::uuid, 'checkpoint', $envelope)" \
  "$(denied_journal_request "$expiry_call" P0002 'Agent job history unavailable')"
sql observer -v "run_id=$run_id" -v "owner=$owner" 3>&- >/dev/null 2>&1 <<'SQL' ||
select i.expires_at
from opencharter_private.agent_run_invocations as i
join opencharter_private.agent_jobs as j on j.company_id = i.company_id and j.id = i.job_id
where i.company_id = md5('tenant')::uuid and i.run_id = :'run_id'::uuid and i.id = :'owner'::uuid
  and clock_timestamp() < i.expires_at and i.expires_at < j.lease_expires_at
  and exists (
    select 1 from pg_stat_activity as contender, pg_stat_activity as writer
    where contender.application_name = 'expiry-contender' and writer.application_name = 'expiry-writer'
      and contender.wait_event_type = 'Lock' and contender.wait_event = 'transactionid'
      and writer.pid = any (pg_blocking_pids(contender.pid))
  )
\gset
select pg_sleep_until(:'expires_at'::timestamptz);
SQL
  fail 'The continuation did not reach the payload lock while its invocation and lease were live.'
wait_for_blocker expiry-contender expiry-writer 'The payload wait ended before invocation expiry.'
end_journal_race expiry rollback

assert_query durable-events "select count(*) = 4
    and array_agg(sequence order by sequence) = array[1, 2, 3, 4]
    and array_agg(payload_id order by sequence) = array[md5('initial')::uuid, md5('retry')::uuid,
      md5('interactive')::uuid, md5('replacement')::uuid]
    and array_agg(purpose order by sequence) = array['input', 'checkpoint', 'output', 'checkpoint']
    and bool_and(envelope = $envelope)
    and not exists (select 1 from opencharter_private.agent_run_events where company_id = $tenant
      and (run_id = '$other_run' or payload_id in (md5('conflict')::uuid, md5('rolled-back')::uuid, md5('expired')::uuid)))
    and not exists (select 1 from opencharter_private.agent_action_executions where company_id = $tenant)
  from opencharter_private.agent_run_events where company_id = $tenant and run_id = '$run_id';"
check_manifest after-expiry "public.read_agent_run_manifest($interactive, 4, 4, 1)" 4 4 null ''
echo 'Leased and interactive journal writes serialized, preserved the bounded manifest and rejected an append after invocation expiry.'

# Keep the T103 checks on their original schema, then advance the same
# disposable database to the journal key resolver.
journal_key_migration=supabase/migrations/20261201005210_agent_journal_keys.sql
[[ -f "$journal_key_migration" ]] || fail 'The journal key migration is missing.'
{
  for migration_file in supabase/migrations/*.sql; do
    [[ "$migration_file" > "$migration" ]] || continue
    cat "$migration_file" || exit 1
    printf '\n'
    if [[ "$migration_file" == "$journal_key_migration" ]]; then break; fi
  done
} 2>/dev/null | sql key-migrations >/dev/null 2>&1 || fail 'Could not apply migrations through the journal key resolver.'

journal_key_race() {
  local name=$1 expire=$2 fixture key_run invocation journal_call request
  local company="md5('$name-company')::uuid"
  local session="md5('$name-session')::uuid"
  local membership="md5('$name-grant')::uuid"
  local key_fence="md5('$name-fence')::uuid"
  local grant_version='2026-01-01T00:00:00Z'
  local binding="$company, md5('admin')::uuid, $membership, '$grant_version', 'legal', 'vault_read'"
  local key_claims="jsonb_build_object('sub', md5('admin')::uuid, 'role', 'authenticated',
    'is_anonymous', false, 'session_id', $session)"
  # Distinct placeholder envelopes with no key material.
  local vault_candidate="jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
    'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22))"
  local journal_candidate="$vault_candidate || jsonb_build_object('nonce', repeat('B', 16))"

  fixture=$(sql "$name-setup" -v "company=$company" -v "session=$session" -v "membership=$membership" \
    -v "grant_version=$grant_version" -v "binding=$binding" -v "claims=$key_claims" \
    -v "request=md5('$name-request')::uuid" -v "fence=$key_fence" \
    < scripts/db/agent_journal_key_race_fixture.sql 2>/dev/null) ||
    fail "Could not register and acquire the $name journal invocation."
  IFS='|' read -r key_run invocation <<< "$fixture"
  [[ "$key_run" =~ $uuid && "$invocation" =~ $uuid ]] ||
    fail "The $name fixture did not return a run and invocation."

  start_writer "$name-writer" "
    set local role service_role;
    select public.ensure_vault_company_key($company, md5('admin')::uuid, 'legal', false, $vault_candidate)
      = $vault_candidate;" "The $name Vault initializer did not reach its barrier."

  journal_call="public.resolve_agent_run_journal_key(
    $binding, '$key_run', $key_claims, '$invocation', $key_fence, $journal_candidate)"
  if [[ "$expire" == true ]]; then
    request=$(denied_journal_request "$journal_call" 42501 'Agent run authority unavailable')
    sql "$name-deadline" -c "update auth.sessions set not_after = clock_timestamp() + interval '10 seconds'
      where id = $session;" 3>&- >/dev/null 2>&1 || fail 'Could not shorten the synthetic session deadline.'
  else
    request="select to_jsonb(k) = jsonb_build_object(
      'company_id', $company, 'run_id', '$key_run'::uuid, 'wrapped_key', $vault_candidate)
      from $journal_call as k;"
  fi

  worker_request "$name-contender" "$request" >"$work/$name-contender.out" 2>/dev/null &
  contender_pid=$!
  wait_for_blocker "$name-contender" "$name-writer" "The $name journal initializer did not wait on Vault."
  assert_query "$name-in-flight" "select not exists (
    select 1 from public.company_keys where company_id = $company);"

  if [[ "$expire" == true ]]; then
    # Observe the same lock wait while the original session and invocation
    # are live, then keep the Vault transaction open past session expiry.
    sql "$name-observer" 3>&- >/dev/null 2>&1 <<SQL ||
select s.not_after
from auth.sessions as s
join opencharter_private.agent_run_invocations as i on i.session_id = s.id
where s.id = $session and i.company_id = $company and i.run_id = '$key_run' and i.id = '$invocation'
  and clock_timestamp() < s.not_after and s.not_after < i.expires_at
  and exists (
    select 1 from pg_stat_activity as contender, pg_stat_activity as writer
    where contender.application_name = '$name-contender' and writer.application_name = '$name-writer'
      and contender.wait_event_type = 'Lock' and writer.pid = any (pg_blocking_pids(contender.pid))
  )
\gset
select pg_sleep_until(:'not_after'::timestamptz);
SQL
      fail 'The journal initializer did not wait while its session and invocation were live.'
    wait_for_blocker "$name-contender" "$name-writer" 'The journal lock wait ended before session expiry.'
  fi

  end_journal_race "$name" commit
  [[ $(<"$work/$name-writer.out") == $'t\nready' ]] ||
    fail "The $name Vault initializer did not return its candidate."
  if [[ "$expire" == true ]]; then
    [[ ! -s "$work/$name-contender.out" ]] || fail 'The expired initializer returned a receipt.'
  else
    [[ $(<"$work/$name-contender.out") == t ]] || fail 'The live journal initializer did not return the exact Vault receipt.'
  fi
  assert_query "$name-stored-key" "select count(*) = 1 and bool_and(wrapped_key = $vault_candidate)
    from public.company_keys where company_id = $company;"
}

journal_key_race journal-key-reuse false
journal_key_race journal-key-expiry true
echo 'A waiting journal initializer reused the committed Vault envelope while live and was denied after session expiry.'

# Keep the journal key races at 05210, then install the closure receipt reader.
sql history-receipt-migration >/dev/null 2>&1 < supabase/migrations/20261201005220_agent_history_action_receipts.sql ||
  fail 'Could not apply the closure history receipt migration.'
source scripts/db/agent_history_action_receipt_race_cases.sh

# Keep the closure receipt checks at 05220, then install the release snapshot RPC.
sql history-release-migration >/dev/null 2>&1 < supabase/migrations/20261201005230_agent_history_release.sql ||
  fail 'Could not apply the history release snapshot migration.'
source scripts/db/agent_history_release_race_cases.sh
