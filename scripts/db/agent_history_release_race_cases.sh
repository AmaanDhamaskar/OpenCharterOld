# Sourced only by the disposable journal race harness after migration 05230.
release_company="md5('history-release-company')::uuid"
release_actor="md5('admin')::uuid"
release_session="md5('history-release-session')::uuid"
release_grant="md5('history-release-grant')::uuid"
release_request="md5('history-release-request')::uuid"
release_audit="md5('history-release-audit')::uuid"
release_binding="$release_company, $release_actor, $release_grant, '2026-01-01T00:00:00Z',
  'compliance', 'compliance_obligations'"
release_claims="jsonb_build_object('sub', $release_actor, 'role', 'authenticated',
  'is_anonymous', false, 'session_id', $release_session)"
release_resources="'{\"kind\":\"assistant\",\"vault\":[],\"equity_revision\":null,
  \"obligations\":{\"kind\":\"list\",\"status\":\"open\"}}'::jsonb"

release_fixture=$(sql history-release-setup 2>/dev/null <<SQL
begin isolation level read committed;
insert into public.companies (id, name) values ($release_company, 'Fictional History Release Company');
insert into auth.sessions (id, user_id) values ($release_session, $release_actor);
insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
values ($release_grant, $release_company, $release_actor, 'admin', '{}', '2026-01-01T00:00:00Z');

select set_config('request.jwt.claims', ($release_claims)::text, true) as claims \gset
set local role authenticated;
select run_id, status from public.create_agent_run($release_binding, $release_request) \gset
set local role service_role;
select run_id, :'status', floor(extract(epoch from clock_timestamp()))::bigint + 3600
from public.append_agent_run_event($release_binding, :'run_id'::uuid, $release_claims,
  1, md5('history-release-input')::uuid, 'input', $envelope)
where sequence = 1;
commit;
SQL
) || fail 'Could not commit the synthetic history release run and journal event.'
IFS='|' read -r release_run release_status release_live_expiry <<< "$release_fixture"
[[ "$release_run" =~ $uuid && "$release_status" == queued && "$release_live_expiry" =~ ^[0-9]+$ ]] ||
  fail 'The history release fixture did not return the registered run and live bearer deadline.'

release_audit_args="$release_binding, '$release_run',
  $release_claims || jsonb_build_object('exp', $release_live_expiry), 1, $release_audit"
recorded=$(worker_request history-release-audit "select audit_id = $release_audit and last_sequence = 1
  from public.record_agent_history_read($release_audit_args);" 2>/dev/null) ||
  fail 'Could not commit the T105 history read audit.'
[[ "$recorded" == t ]] || fail 'T105 did not record the expected history read audit.'
confirmed=$(worker_request history-release-confirm "select audit_id = $release_audit and last_sequence = 1
  from public.confirm_agent_history_read($release_audit_args);" 2>/dev/null) ||
  fail 'Could not independently confirm the committed T105 audit.'
[[ "$confirmed" == t ]] || fail 'T105 did not confirm the audit for the committed journal head.'

history_release_call() {
  local expiry=$1 expected=$2
  printf '%s' "public.verify_agent_history_release($release_binding, '$release_run', $release_request,
    $release_claims || jsonb_build_object('exp', $expiry), 1, '$release_status',
    $release_audit, $release_resources, $expected)"
}

read_history_release_state() {
  local session=$1 call
  call=$(history_release_call "$release_live_expiry" null)
  worker_request "$session" "select receipt ->> 'resource_state' from $call as result(receipt)
    where receipt = jsonb_build_object('company_id', $release_company, 'run_id', '$release_run'::uuid,
      'request_id', $release_request, 'audit_id', $release_audit, 'last_sequence', 1, 'run_status', '$release_status',
      'resource_state', receipt ->> 'resource_state', 'closure_receipt', null);"
}

before_release_state=$(read_history_release_state history-release-before 2>/dev/null) ||
  fail 'The release RPC did not accept the audit from the separate writer transaction.'
[[ "$before_release_state" =~ ^[0-9a-f]{64}$ ]] ||
  fail 'The initial release did not return the expected binding and resource state.'

# Hold the company lock before T105 binds the viewer and before the resource snapshot.
start_writer release-change-writer "select id from public.companies where id = $release_company for update;" \
  'The resource writer did not acquire the company lock.'
release_call=$(history_release_call "$release_live_expiry" "'$before_release_state'")
denial=$(denied_journal_request "$release_call" 42501 'Agent history release unavailable')
worker_request release-change-reader "$denial" >"$work/release-change-reader.out" 2>/dev/null &
contender_pid=$!
wait_for_blocker release-change-reader release-change-writer 'The stale release did not wait on the resource writer.'

cat >&3 <<SQL
insert into public.obligations (id, company_id, title, kind, due_on, owner_id, rule_reference,
  source_citation, last_reviewed_on, created_at, updated_at, created_by)
values (md5('history-release-added-obligation')::uuid, $release_company, 'Fictional filing',
  'deadline', '2028-06-01', $release_actor, 'Example rule', 'Fictional handbook', '2026-01-01',
  now(), now(), $release_actor);
SQL
end_journal_race release-change commit
[[ ! -s "$work/release-change-reader.out" ]] || fail 'The stale release returned a receipt.'
after_release_state=$(read_history_release_state history-release-after 2>/dev/null) ||
  fail 'Could not verify the changed resource with the same audit and journal head.'
[[ "$after_release_state" =~ ^[0-9a-f]{64}$ && "$after_release_state" != "$before_release_state" ]] ||
  fail 'The new obligation did not change the resource state at the same journal head.'

# Block the resource statement after its initial bearer and audit checks.
start_writer release-expiry-writer 'lock table only public.obligations in access exclusive mode;' \
  'The expiry writer did not acquire the obligation lookup barrier.'
bearer_expiry=$(sql release-expiry-deadline -c \
  'select floor(extract(epoch from clock_timestamp()))::bigint + 10;' 3>&- 2>/dev/null) ||
  fail 'Could not set the synthetic bearer deadline.'
[[ "$bearer_expiry" =~ ^[0-9]+$ ]] || fail 'The synthetic bearer deadline was invalid.'
release_call=$(history_release_call "$bearer_expiry" "'$after_release_state'")
denial=$(denied_journal_request "$release_call" 42501 'Agent history release unavailable')
worker_request release-expiry-reader "$denial" >"$work/release-expiry-reader.out" 2>/dev/null &
contender_pid=$!
wait_for_blocker release-expiry-reader release-expiry-writer 'The release did not wait during the obligation lookup.'

sql release-expiry-observer -v "bearer_expiry=$bearer_expiry" 3>&- >/dev/null 2>&1 <<SQL ||
select to_timestamp(:'bearer_expiry'::bigint) as deadline
from auth.sessions as s
where s.id = $release_session and s.user_id = $release_actor
  and s.not_after is null and clock_timestamp() < to_timestamp(:'bearer_expiry'::bigint)
  and exists (
    select 1 from pg_stat_activity as reader
    join pg_locks as waiting on waiting.pid = reader.pid
    join pg_stat_activity as writer on writer.pid = any (pg_blocking_pids(reader.pid))
    where reader.application_name = 'release-expiry-reader' and writer.application_name = 'release-expiry-writer'
      and waiting.relation = 'public.obligations'::regclass
      and waiting.mode = 'AccessShareLock' and not waiting.granted
  )
\gset
select pg_sleep_until(:'deadline'::timestamptz);
SQL
  fail 'The release did not reach the obligation lock with a live bearer and database session.'
wait_for_blocker release-expiry-reader release-expiry-writer 'The obligation lock wait ended before bearer expiry.'
end_journal_race release-expiry rollback
[[ ! -s "$work/release-expiry-reader.out" ]] || fail 'The expired release returned a receipt.'
final_release_state=$(read_history_release_state history-release-live 2>/dev/null) ||
  fail 'The live bearer could not release with the same database session after the wait.'
[[ "$final_release_state" == "$after_release_state" ]] || fail 'The expiry race changed the release binding or state.'
echo 'History release verified a committed T105 audit and denied stale resources and bearer expiry after observed lock waits.'
