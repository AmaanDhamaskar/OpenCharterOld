# Run after the journal key races in the disposable PostgreSQL harness.
history_fixture=$(sql history-receipt-setup 2>/dev/null <<'SQL'
begin;
insert into auth.sessions (id, user_id)
values (md5('history-receipt-viewer')::uuid, md5('member')::uuid);

select set_config('request.jwt.claims', action_race.claims('admin')::text, true) as claims \gset
insert into public.obligations (id, company_id, title, kind, due_on, owner_id, rule_reference,
  source_citation, last_reviewed_on, created_at, updated_at, created_by)
values (md5('history-receipt-obligation')::uuid, md5('tenant')::uuid, 'Fictional filing', 'deadline',
  '2028-06-01', md5('admin')::uuid, 'Example rule', 'Fictional handbook', '2026-01-01',
  now(), now(), md5('admin')::uuid);

select set_config('request.jwt.claims', action_race.claims('member')::text, true) as claims \gset
set local role authenticated;
select r.run_id from public.create_agent_run(md5('tenant')::uuid, md5('member')::uuid,
  md5('member-grant')::uuid, '2026-01-01T00:00:00Z', 'compliance', 'compliance_close',
  md5('history-receipt-request')::uuid) as r \gset
set local role service_role;
select :'run_id', a.action_id from public.propose_obligation_closure(
  md5('tenant')::uuid, md5('member')::uuid, md5('member-grant')::uuid, '2026-01-01T00:00:00Z',
  :'run_id'::uuid, :'claims'::jsonb, md5('history-receipt-request')::uuid, md5('history-receipt-obligation')::uuid,
  1, md5('evidence')::uuid, md5('evidence-1')::uuid) as a;
commit;
SQL
) || fail 'Could not register and propose the synthetic closure.'
IFS='|' read -r history_run history_action <<< "$history_fixture"
[[ "$history_run" =~ $uuid && "$history_action" =~ $uuid ]] ||
  fail 'The closure history fixture did not identify its registered run and root action.'

closure_receipt_race() {
  local name=$1 expire=$2 request
  local call="public.read_agent_history_action_receipts(
    $tenant, md5('member')::uuid, md5('member-grant')::uuid, '2026-01-01T00:00:00Z',
    '$history_run', md5('history-receipt-request')::uuid, '$history_action',
    md5('history-receipt-obligation')::uuid, 1, md5('evidence')::uuid, md5('evidence-1')::uuid,
    jsonb_build_object('sub', md5('member')::uuid, 'role', 'authenticated',
      'is_anonymous', false, 'session_id', md5('history-receipt-viewer')::uuid))"

  # This relation is first needed by the receipt query after the T105 binding checks.
  start_writer "$name-writer" 'lock table only public.document_versions in access exclusive mode;' \
    "The $name writer did not acquire the evidence lookup barrier."
  if [[ "$expire" == true ]]; then
    sql "$name-deadline" -c "update auth.sessions set not_after = clock_timestamp() + interval '10 seconds'
      where id = md5('history-receipt-viewer')::uuid;" 3>&- >/dev/null 2>&1 ||
      fail 'Could not shorten the synthetic closure viewer deadline.'
    request=$(denied_journal_request "$call" 42501 'Agent run authority unavailable')
  else
    request="select coalesce(receipt @> jsonb_build_object(
      'company_id', $tenant, 'run_id', '$history_run'::uuid, 'request_id', md5('history-receipt-request')::uuid,
      'actions', jsonb_build_array(jsonb_build_object('action_id', '$history_action'::uuid,
        'obligation_id', md5('history-receipt-obligation')::uuid, 'evidence_document_id', md5('evidence')::uuid,
        'evidence_document_version_id', md5('evidence-1')::uuid, 'status', 'pending')))
      and jsonb_array_length(receipt -> 'actions') = 1, false) from $call as result(receipt);"
  fi

  worker_request "$name-contender" "$request" >"$work/$name-contender.out" 2>/dev/null &
  contender_pid=$!
  wait_for_blocker "$name-contender" "$name-writer" "The $name reader did not reach the evidence lookup."

  # Observe a live viewer blocked on the exact evidence relation. Keep that
  # lock held until the recorded deadline when exercising expiry.
  sql "$name-observer" -v "reader=$name-contender" -v "writer=$name-writer" 3>&- >/dev/null 2>&1 <<'SQL' ||
select coalesce(s.not_after, clock_timestamp()) as release_at
from auth.sessions as s
where s.id = md5('history-receipt-viewer')::uuid
  and (s.not_after is null or clock_timestamp() < s.not_after)
  and exists (
    select 1 from pg_stat_activity as reader
    join pg_locks as waiting on waiting.pid = reader.pid
    join pg_stat_activity as writer on writer.pid = any (pg_blocking_pids(reader.pid))
    where reader.application_name = :'reader' and writer.application_name = :'writer'
      and reader.wait_event_type = 'Lock' and reader.wait_event = 'relation'
      and waiting.relation = 'public.document_versions'::regclass
      and waiting.mode = 'AccessShareLock' and not waiting.granted
  )
\gset
select pg_sleep_until(:'release_at'::timestamptz);
SQL
    fail "The $name viewer did not wait on the evidence relation while authorized."
  wait_for_blocker "$name-contender" "$name-writer" "The $name evidence wait ended before release."
  end_journal_race "$name" rollback
  if [[ "$expire" == true ]]; then
    [[ ! -s "$work/$name-contender.out" ]] || fail 'The expired closure viewer received a receipt.'
  else
    [[ $(<"$work/$name-contender.out") == t ]] || fail 'The live closure viewer did not receive the exact receipt.'
  fi
}

closure_receipt_race closure-receipt-live false
closure_receipt_race closure-receipt-expiry true
echo 'The closure receipt lookup succeeded after the evidence wait while live and denied the viewer after session expiry.'
