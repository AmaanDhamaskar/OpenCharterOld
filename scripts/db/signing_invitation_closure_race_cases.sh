# Sourced by the invitation claim races on the same disposable database.
race_company() {
  printf "md5('t142-%s')::uuid" "$1"
}

race_claim_args() {
  local scenario=$1 fence=$2 company
  company=$(race_company "$scenario")
  printf "%s, (select operation_id from opencharter_private.signing_invitation_intents where company_id = %s),
    md5('t142-%s-claim-%s')::uuid, md5('t142-%s-worker-%s')::uuid, %s" \
    "$company" "$company" "$scenario" "$fence" "$scenario" "$fence" "$fence"
}

append_claim() {
  printf 'select opencharter_private.append_signing_invitation_claim(%s);' "$(race_claim_args "$1" "$2")"
}

close_terminal() {
  printf "select opencharter_private.close_initial_signing_invitation_claim(%s, %s, 'cancelled');" \
    "$(race_claim_args "$1" 1)" "$2"
}

rejection_check=$(cat <<'SQL'
create function pg_temp.expect_invitation_denial(command text, expected_message text)
returns void language plpgsql as $$
declare
  failure_message text;
  failure_detail text;
  failure_hint text;
begin
  execute command;
  raise exception 'Expected invitation operation to be rejected.';
exception when check_violation then
  get stacked diagnostics failure_message = message_text,
    failure_detail = pg_exception_detail, failure_hint = pg_exception_hint;
  if failure_message <> expected_message or failure_detail <> '' or failure_hint <> '' then
    raise exception 'Invitation rejection returned unexpected diagnostics.';
  end if;
end;
$$;
SQL
)

expect_denial() {
  printf '%s\nselect pg_temp.expect_invitation_denial($call$ %s $call$, '\''%s'\'');' \
    "$rejection_check" "$1" "$2"
}

start_closure_contender() {
  local session=$1 command=$2
  sql "$session" 3>&- >"$work/$session.out" 2>/dev/null <<SQL &
begin;
set local lock_timeout = '15s';
$command
commit;
\echo verified
SQL
  contender_pid=$!
}

wait_through_lease() {
  printf 'select pg_sleep_until(lease_expires_at) from opencharter_private.signing_invitation_claims
    where company_id = %s and fence = 1;\n' "$(race_company "$1")" >&3
}

finish_closure_race() {
  local session=$1 release=$2
  printf '%s\n' "$release;" '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail 'The invitation race blocker did not finish its transaction.'
  writer_pid=''
  wait "$contender_pid" || fail "The $session contender did not get the expected result."
  contender_pid=''
  grep -Fxq verified "$work/$session.out" || fail "The $session contender did not finish its transaction."
}

assert_terminal_receipt() {
  local scenario=$1 command=$2 company result
  company=$(race_company "$scenario")
  result=$(sql closure_observer 2>/dev/null <<SQL
select exists (
  select 1 from opencharter_private.signing_invitation_closures as c
  join opencharter_private.signing_invitation_claims as a
    using (company_id, intent_operation_id, claim_command_id, worker_instance_id, fence)
  where (c.company_id, c.intent_operation_id, c.claim_command_id, c.worker_instance_id, c.fence) =
    ($(race_claim_args "$scenario" 1))
    and c.closure_command_id = $command and c.outcome = 'cancelled'
    and c.issuance_id is null and c.dispatch_deadline is null
    and c.closed_at >= a.claimed_at and c.closed_at < a.lease_expires_at
) and (select count(*) from opencharter_private.signing_invitation_claims where company_id = $company) = 1
  and not exists (select 1 from opencharter_private.signing_guest_invitations where company_id = $company);
SQL
  ) || fail 'Could not read the committed terminal receipt.'
  [[ "$result" == t ]] || fail 'The race did not retain the exact terminal receipt and a single claim.'
}

closure_first_command="md5('t142-closure-first-result')::uuid"
claim_first_command="md5('t142-claim-first-result')::uuid"
relation_command="md5('t142-relation-result')::uuid"
shared_command="md5('t142-shared-result')::uuid"
invalid_closure='Invalid signing invitation closure'

# Commit fixture metadata before starting the contenders. Each race stages its
# five-second lease immediately before use.
sql closure_setup >/dev/null 2>&1 <<SQL || fail 'Could not create the invitation closure fixtures.'
begin;
$fixture
select pg_temp.signing_claim_race_intent(company_id)
from (values ($(race_company closure-first)), ($(race_company claim-first)),
  ($(race_company relation-wait)), ($(race_company command-owner)), ($(race_company command-waiter))) as fixtures(company_id);
commit;
SQL

# The waiting takeover is eligible by lease and fence when it wakes up.
sql closure_setup -c "$(append_claim closure-first 1)" >/dev/null 2>&1 ||
  fail 'Could not create the claim for the closure-first race.'
start_writer closure_first "$(close_terminal closure-first "$closure_first_command")" \
  'Could not stage the terminal closure before takeover.'
start_closure_contender claim_after_closure "$(expect_denial "$(append_claim closure-first 2)" 'Invalid signing invitation claim')"
wait_for_blocker claim_after_closure closure_first 'PostgreSQL did not report the takeover waiting behind the closure.'
wait_through_lease closure-first
finish_closure_race claim_after_closure commit
assert_terminal_receipt closure-first "$closure_first_command"
echo 'Invitation takeover waited for the terminal closure and rejected the newly eligible fence.'

# The closer's first statement starts before fence one commits. Its fresh
# reads under the company lock must find and close the newly committed claim.
start_writer claim_first "$(append_claim claim-first 1)" 'Could not stage the first claim before closure.'
start_closure_contender closure_after_claim "$(close_terminal claim-first "$claim_first_command")"
wait_for_blocker closure_after_claim claim_first 'PostgreSQL did not report closure waiting behind the claim.'
finish_closure_race closure_after_claim commit
assert_terminal_receipt claim-first "$claim_first_command"
echo 'Invitation closure waited for the claimant and recorded the exact newly committed fence.'

# A terminal close reaches the review-terms read only after the closure INSERT
# begins. Hold the relation lock until the exact lease expires.
sql closure_setup -c "$(append_claim relation-wait 1)" >/dev/null 2>&1 ||
  fail 'Could not create the claim for the review terms lock race.'
start_writer terms_locker 'lock table opencharter_private.signing_review_terms in access exclusive mode;' \
  'Could not lock the review terms relation.'
start_closure_contender terminal_lease "$(expect_denial "$(close_terminal relation-wait "$relation_command")" "$invalid_closure")"
wait_for_blocker terminal_lease terms_locker 'PostgreSQL did not report terminal closure waiting on review terms.'
terms_wait=$(sql closure_observer 3>&- 2>/dev/null <<SQL
select exists (
  select 1 from pg_locks as l join pg_stat_activity as a using (pid)
  where a.application_name = 'terminal_lease' and not l.granted and l.locktype = 'relation'
    and l.relation = 'opencharter_private.signing_review_terms'::regclass and l.mode = 'AccessShareLock'
) and exists (
  select 1 from opencharter_private.signing_invitation_claims
  where company_id = $(race_company relation-wait) and fence = 1 and lease_expires_at > clock_timestamp()
);
SQL
) || fail 'Could not identify the waiting review terms lock.'
[[ "$terms_wait" == t ]] || fail 'Terminal closure did not wait for review terms during a live lease.'
wait_through_lease relation-wait
finish_closure_race terminal_lease rollback

relation_state=$(sql closure_observer 2>/dev/null <<SQL
select exists (
  select 1 from opencharter_private.signing_invitation_claims
  where company_id = $(race_company relation-wait) and fence = 1 and lease_expires_at <= clock_timestamp()
) and not exists (
  select 1 from opencharter_private.signing_invitation_closures
  where company_id = $(race_company relation-wait) or closure_command_id = $relation_command
);
SQL
) || fail 'Could not inspect terminal closure after the review terms wait.'
[[ "$relation_state" == t ]] || fail 'The expired terminal close changed the committed claim history.'
echo 'Terminal invitation closure rejected the expired lease after the observed review terms relation wait.'

# Different company locks allow both transactions to reach the global
# closure-command index. Use an issued result to check atomic rollback of
# the fresh credential as well as the closure.
sql closure_setup -c "$(append_claim command-owner 1)" >/dev/null 2>&1 ||
  fail 'Could not create the first claim for the closure command race.'
start_writer command_locker "$(close_terminal command-owner "$shared_command")" \
  'Could not stage the first closure command.'
sql closure_setup 3>&- -c "$(append_claim command-waiter 1)" >/dev/null 2>&1 ||
  fail 'Could not create the competing claim for the closure command race.'
issue_call="select opencharter_private.close_initial_signing_invitation_claim(
  $(race_claim_args command-waiter 1), $shared_command, 'issued',
  i.envelope_id, i.review_revision_id, i.assignment_id, i.credential_purpose, i.mode, i.recipient_role,
  repeat('Q', 43), 1, date_trunc('milliseconds', clock_timestamp() + interval '10 minutes'))
from opencharter_private.signing_invitation_intents as i where i.company_id = $(race_company command-waiter);"
start_closure_contender command_lease "$(expect_denial "$issue_call" "$invalid_closure")"
wait_for_blocker command_lease command_locker 'PostgreSQL did not report the cross-company closure command wait.'
command_wait=$(sql closure_observer 3>&- 2>/dev/null <<SQL
select exists (
  select 1 from pg_stat_activity
  where application_name = 'command_lease' and wait_event_type = 'Lock' and wait_event = 'transactionid'
) and exists (
  select 1 from opencharter_private.signing_invitation_claims
  where company_id = $(race_company command-waiter) and fence = 1 and lease_expires_at > clock_timestamp()
);
SQL
) || fail 'Could not identify the waiting closure command lock.'
[[ "$command_wait" == t ]] || fail 'The closure command contender did not wait during a live lease.'
wait_through_lease command-waiter
finish_closure_race command_lease rollback

command_state=$(sql closure_observer 2>/dev/null <<SQL
select exists (
  select 1 from opencharter_private.signing_invitation_claims
  where company_id = $(race_company command-waiter) and fence = 1 and lease_expires_at <= clock_timestamp()
) and not exists (
  select 1 from opencharter_private.signing_invitation_closures
  where company_id in ($(race_company command-owner), $(race_company command-waiter))
    or closure_command_id = $shared_command
) and not exists (
  select 1 from opencharter_private.signing_guest_invitations
  where company_id in ($(race_company command-owner), $(race_company command-waiter))
);
SQL
) || fail 'Could not inspect the expired closure command and fresh credential.'
[[ "$command_state" == t ]] || fail 'The expired issuance left a command reservation or credential.'
echo 'Issued invitation closure rolled back both writes after an observed cross-company command wait outlasted the lease.'
