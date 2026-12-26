# The agent run race harness sources this file after installing the real migrations.
{
  cat scripts/db/agent_action_race_fixture.sql || exit 1
  cat <<'SQL'
select action_race.seed(name) from unnest(array['repeat', 'human', 'rejected', 'revoked']) as cases(name);
SQL
} 2>/dev/null | sql setup >/dev/null 2>&1 || fail 'Could not prepare the synthetic action race fixtures.'

start_action_race() {
  local name=$1 first=$2 second=$3
  start_writer "$name-writer" "$first" "The $name writer did not reach its pause before commit."
  sql "$name-contender" -c "$second" 3>&- > "$work/$name-contender.out" 2>/dev/null &
  contender_pid=$!
  wait_for_blocker "$name-contender" "$name-writer" "The $name worker did not wait behind the writer."
}

commit_action_writer() {
  local name=$1 final_sql=${2:-}
  printf '%s\n' "$final_sql" 'commit;' '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail "The $name writer could not commit."
  writer_pid=''
}

finish_action_race() {
  local name=$1 final_sql=${2:-}
  commit_action_writer "$name" "$final_sql"
  wait "$contender_pid" || fail "The $name worker did not return the expected result."
  contender_pid=''
}

execute_repeat="select action_race.execute_case('repeat');"
start_action_race repeat "$execute_repeat" "$execute_repeat"
finish_action_race repeat

mapfile -t first_receipt < "$work/repeat-writer.out"
mapfile -t second_receipt < "$work/repeat-contender.out"
[[ ${#first_receipt[@]} == 2 && ${#second_receipt[@]} == 1 &&
  -n "${first_receipt[0]}" && "${first_receipt[0]}" == "${second_receipt[0]}" ]] ||
  fail 'The two competing workers did not return the same single receipt.'

start_action_race human 'select action_race.human_close();' \
  "select action_race.expect_denial('human', 'P0002', 'Open obligation unavailable or changed');"
finish_action_race human

# Record a rejection in one transaction and try its exact decision ID before and after commit.
# Neither attempt can see an eligible approval, so a worker is denied without waiting.
start_writer rejected-writer \
  "select action_race.decide(action_id, review_id, 'reject') from action_race.cases where company_id = md5('tenant')::uuid and name = 'rejected';" \
  'The rejecting administrator did not reach the pause before commit.'
mapfile -t rejected_output < "$work/rejected-writer.out"
[[ ${#rejected_output[@]} == 2 && "${rejected_output[0]}" =~ ^[a-f0-9-]{36}$ ]] ||
  fail 'Did not receive a decision ID for the synthetic rejection.'
deny_rejected="select action_race.expect_denial('rejected', 'P0002', 'Exact closure approval unavailable', '${rejected_output[0]}');"
sql rejected-contender -c "$deny_rejected" 3>&- >/dev/null 2>&1 || fail 'A worker did not deny the uncommitted rejection.'
commit_action_writer rejected
sql rejected-contender -c "$deny_rejected" >/dev/null 2>&1 || fail 'A worker did not deny the committed rejection.'

sql setup -c "select action_race.seed('expiry');" >/dev/null 2>&1 || fail 'Could not prepare the expiring approval.'
start_action_race expiry \
  "select id from public.obligations where company_id = md5('tenant')::uuid and id = md5('expiry-obligation')::uuid for update;" \
  "select action_race.expect_denial('expiry', '42501', 'Closure approval or account unavailable');"

# The worker is already blocked. Require the approval to still be live at that point,
# then wait for its exact database timestamp before allowing the holder to commit.
sql observer 3>&- >/dev/null 2>&1 <<'SQL' || fail 'The expiry did not occur after the worker reached the lock.'
select a.expires_at from action_race.cases as c
join opencharter_private.agent_actions as a on a.company_id = c.company_id and a.id = c.action_id
where c.company_id = md5('tenant')::uuid and c.name = 'expiry' and clock_timestamp() < a.expires_at \gset
select pg_sleep_until(:'expires_at'::timestamptz);
SQL
finish_action_race expiry

# Upgrade the committed T16 history while both approval grants are still current.
# Roll back the migrations so the last T16 race still exercises the direct T15 call.
{
  printf '%s\n' 'begin;'
  cat supabase/migrations/20261201004600_agent_jobs.sql \
    supabase/migrations/20261201004650_agent_decision_jobs.sql \
    scripts/db/agent_decision_job_upgrade.sql || exit 1
  printf '%s\n' 'rollback;'
} 2>/dev/null | sql decision-upgrade -v "receipt=${first_receipt[0]}" >/dev/null 2>&1 ||
  fail 'The decision job upgrade did not preserve committed decisions and receipts.'
echo 'Decision job upgrade passed for committed decisions and receipt replay.'

# Take the revocation RPC's first lock. Revoke only after the worker reaches it.
start_action_race revoked "select id from public.companies where id = md5('tenant')::uuid for update;" \
  "select action_race.expect_denial('revoked', '42501', 'Closure authority unavailable');"
finish_action_race revoked 'select action_race.revoke_approver();'

state=$(sql observer -v "receipt=${first_receipt[0]}" -v "rejected=${rejected_output[0]}" 2>/dev/null <<'SQL'
select
  (select count(*) from opencharter_private.agent_action_executions where company_id = md5('tenant')::uuid) = 1
  and exists (
    select 1 from action_race.cases as c
    join opencharter_private.agent_action_executions as e
      on e.company_id = c.company_id and e.action_id = c.action_id and e.obligation_id = c.obligation_id
    join public.obligations as o on o.company_id = e.company_id and o.id = e.obligation_id
    where c.company_id = md5('tenant')::uuid and c.name = 'repeat' and e.id = (:'receipt'::jsonb ->> 'execution_id')::uuid
      and e.executed_at = (:'receipt'::jsonb ->> 'executed_at')::timestamptz
      and o.status = 'completed' and o.revision = 2 and o.completed_by = md5('admin')::uuid
      and o.completed_at = e.executed_at and o.evidence_document_version_id = md5('evidence-1')::uuid
  )
  and exists (
    select 1 from public.obligations where company_id = md5('tenant')::uuid and id = md5('human-obligation')::uuid
      and status = 'completed' and revision = 2 and completed_by = md5('closer')::uuid
      and evidence_document_version_id = md5('evidence-2')::uuid
  )
  and (select count(*) from public.obligations where company_id = md5('tenant')::uuid
    and id in (md5('revoked-obligation')::uuid, md5('expiry-obligation')::uuid, md5('rejected-obligation')::uuid)
    and status = 'open' and revision = 1) = 3
  and (
    select count(*) = 2
      and count(*) filter (where e.payload ->> 'record_id' = md5('repeat-obligation')::uuid::text
        and e.created_by = md5('admin')::uuid) = 1
      and count(*) filter (where e.payload ->> 'record_id' = md5('human-obligation')::uuid::text
        and e.created_by = md5('closer')::uuid) = 1
    from public.events as e where e.company_id = md5('tenant')::uuid and e.kind = 'compliance.obligation.completed'
  )
  and (select count(*) from public.audit_log where company_id = md5('tenant')::uuid and action = 'agent.action.execute') = 1
  and exists (
    select 1 from public.audit_log as a join action_race.cases as c on c.company_id = a.company_id and c.action_id = a.resource_id
    where a.company_id = md5('tenant')::uuid and a.action = 'agent.action.execute' and c.name = 'repeat'
      and a.details ->> 'execution_id' = (:'receipt'::jsonb ->> 'execution_id')
      and a.details ->> 'decision_id' = c.decision_id::text and a.created_by = md5('admin')::uuid
  )
  and exists (
    select 1 from opencharter_private.agent_action_decisions as d join action_race.cases as c on c.company_id = d.company_id and c.action_id = d.action_id
    where d.company_id = md5('tenant')::uuid and c.name = 'rejected' and d.decision = 'reject' and d.id = :'rejected'::uuid
  )
  and not exists (select 1 from public.memberships where id = md5('admin-grant')::uuid)
  and exists (
    select 1 from public.audit_log where company_id = md5('tenant')::uuid
      and action = 'membership.revoke.approved' and resource_id = md5('admin-grant')::uuid
      and created_by = md5('closer')::uuid
  );
SQL
) || fail 'Could not inspect the committed action race state.'
[[ "$state" == t ]] || fail 'The action races left unexpected obligation, decision, event, audit or receipt state.'

echo 'Action races passed for competing workers, human completion, rejection, expiry and approver revocation.'
