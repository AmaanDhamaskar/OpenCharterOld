# Sourced after the pinned PostgreSQL runner has applied migrations through T135.
sql member_setup < scripts/db/signing_member_lock_race_fixture.sql >/dev/null 2>&1 ||
  fail 'Could not seed the signing member lock fixtures.'

generation_denial="'Signing Auth generation unavailable'"
member_denial="'Signing member session unavailable'"
live_token="now() + interval '1 hour'"

member_sql() {
  local case_name=$1 generation=$2 denial=$3 token_end=${4:-$live_token} deadline=${5:-}
  printf "select signing_member_race.check_member('%s', %s, %s, %s, %s);\n" \
    "$case_name" "$generation" "$token_end" "${deadline:-$token_end}" "$denial"
}

expect_true() {
  local message=$1 command=$2 observed
  observed=$(sql member_observer 3>&- 2>/dev/null <<< "$command") || fail "$message"
  [[ "$observed" == t ]] || fail "$message"
}

start_member_race() {
  local case_name=$1 writer_command=$2 waiter_command=$3
  start_writer member_writer "set local lock_timeout = '20s'; $writer_command" \
    "Could not stage the signing member writer ($case_name)."
  sql member_waiter 3>&- >"$work/member_waiter.out" 2>/dev/null <<SQL &
begin isolation level read committed;
set local lock_timeout = '20s';
$waiter_command
commit;
SQL
  contender_pid=$!
  wait_for_blocker member_waiter member_writer "PostgreSQL did not report the signing member wait ($case_name)."
}

finish_member_race() {
  local case_name=$1 resolution=$2 expected_writer=${3:-t}
  printf '%s\n' "$resolution;" '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail "The signing member writer did not finish ($case_name)."
  writer_pid=''
  wait "$contender_pid" || fail "The signing member waiter did not finish ($case_name)."
  contender_pid=''
  [[ $(<"$work/member_writer.out") == "$expected_writer"$'\nready' ]] ||
    fail "The signing member writer did not return the expected result ($case_name)."
  [[ $(<"$work/member_waiter.out") == t ]] ||
    fail "The signing member waiter did not return the expected result ($case_name)."
  rm -- "$work/member_writer.in" "$work/member_writer.out" "$work/member_waiter.out"
}

profile_state() {
  local case_name=$1 expected_count=$2 generation_one_active=$3
  expect_true "Unexpected committed signing Auth profile history ($case_name)." "
    select count(*) = $expected_count
      and count(*) filter (where generation = 1 and (disabled_at is null) = $generation_one_active) = 1
      and count(*) filter (where generation = 2 and disabled_at is null) = $((expected_count - 1))
    from opencharter_private.signing_auth_generations
    where company_id = signing_member_race.fixture_id('$case_name', 'company');"
}

disable_sql() {
  printf "select isfinite(opencharter_private.disable_signing_auth_generation(
    signing_member_race.fixture_id('%s', 'company'), 1));\n" "$1"
}

start_member_race drain "$(member_sql drain 1 null)" "$(disable_sql drain)"
profile_state drain 1 true
if [[ "$suite" == --signing-member-locks-cleanup ]]; then
  fail 'Controlled signing member lock cleanup probe.'
fi
finish_member_race drain commit
profile_state drain 1 false
expect_true 'The drained generation still admitted a member.' "$(member_sql drain 1 "$generation_denial")"

profile_change_race() {
  local case_name=$1 resolution=$2 replace=$3 denial=$4
  local change expected=t
  change=$(disable_sql "$case_name")
  if [[ "$replace" == yes ]]; then
    change="$change
select isfinite(signing_member_race.record_profile('$case_name', 2));"
    expected=$'t\nt'
  fi
  start_member_race "$case_name" "$change" "$(member_sql "$case_name" 1 "$denial")"
  profile_state "$case_name" 1 true
  finish_member_race "$case_name" "$resolution" "$expected"
}

profile_change_race disable commit no "$generation_denial"
profile_state disable 1 false
profile_change_race replacement commit yes "$generation_denial"
profile_state replacement 2 false
expect_true 'The committed replacement did not admit the exact new profile.' "$(member_sql replacement 2 null)"
profile_change_race profile-rollback rollback yes null
profile_state profile-rollback 1 true
expect_true 'The rolled-back replacement admitted a member.' "$(member_sql profile-rollback 2 "$generation_denial")"
echo 'Member admission drained before disable. Concurrent profile changes honored commit and rollback.'

sign_out_sql() {
  printf "select isfinite(signing_member_race.sign_out('%s'));\n" "$1"
}

revocation_state() {
  local case_name=$1 exists=$2
  expect_true "Unexpected signing revocation history or missing retained Auth session ($case_name)." "
    select signing_member_race.has_revocation('$case_name') = $exists
      and exists (select 1 from auth.sessions
        where id = signing_member_race.fixture_id('$case_name', 'session')
          and user_id = signing_member_race.fixture_id('$case_name', 'user'));"
}

start_member_race member-first "$(member_sql member-first 1 null)" "$(sign_out_sql member-first)"
expect_true 'Admitted eligibility did not retain a compatible shared lock on the exact Auth session.' \
  "select signing_member_race.session_locked('member-first', true);"
revocation_state member-first false

expect_true 'The unrelated tenant did not finish admission while sign-out waited.' "
begin isolation level read committed;
set local lock_timeout = '3s';
$(member_sql unrelated 1 null)
commit;"
wait_for_blocker member_waiter member_writer 'Sign-out stopped waiting during the unrelated tenant admission.'
finish_member_race member-first commit
revocation_state member-first true
expect_true 'A committed sign-out allowed another check of the same member session.' \
  "$(member_sql member-first 1 "$member_denial")"

sign_out_first_race() {
  local case_name=$1 resolution=$2 denial=$3 committed=$4
  expect_true "The exact session was ineligible before sign-out ($case_name)." "$(member_sql "$case_name" 1 null)"
  start_member_race "$case_name" "$(sign_out_sql "$case_name")" "$(member_sql "$case_name" 1 "$denial")"
  expect_true "Sign-out did not conflict with a shared lock on the exact Auth session ($case_name)." \
    "select signing_member_race.session_locked('$case_name', false);"
  expect_true "Eligibility did not lock the generation before waiting on the company ($case_name)." \
    "select signing_member_race.generation_locked('$case_name');"
  revocation_state "$case_name" false
  finish_member_race "$case_name" "$resolution"
  revocation_state "$case_name" "$committed"
}

sign_out_first_race sign-out-first commit "$member_denial" true
sign_out_first_race sign-out-rollback rollback null false
echo 'Eligibility and sign-out serialized for the same session while an unrelated tenant admitted independently.'

deadline_race() {
  local case_name=$1 deadline_epoch deadline token_end=$live_token
  deadline_epoch=$(sql member_setup 2>/dev/null <<SQL
with boundary as materialized (
  select clock_timestamp() + interval '8 seconds' as deadline
)
update auth.sessions as s
set not_after = case when '$case_name' = 'session-deadline' then boundary.deadline end
from boundary
where s.id = signing_member_race.fixture_id('$case_name', 'session')
returning extract(epoch from boundary.deadline);
SQL
  ) || fail "Could not arm the signing member deadline ($case_name)."
  [[ "$deadline_epoch" =~ ^[0-9]+\.[0-9]{6}$ ]] || fail "Missing signing member deadline ($case_name)."
  deadline="to_timestamp($deadline_epoch)"
  if [[ "$case_name" == token-deadline ]]; then
    token_end=$deadline
  fi

  expect_true "The exact session was ineligible before the deadline wait ($case_name)." \
    "$(member_sql "$case_name" 1 null "$token_end" "$deadline")"
  start_member_race "$case_name" "
    select id is not null from auth.sessions
    where id = signing_member_race.fixture_id('$case_name', 'session') for no key update;" \
    "$(member_sql "$case_name" 1 "$member_denial" "$token_end" "$deadline")"
  expect_true "The session lock wait did not start before the deadline ($case_name)." \
    "select clock_timestamp() < $deadline;"

  # The blocker keeps its lock while an independent observer crosses the exact deadline.
  sql member_clock 3>&- >/dev/null 2>&1 <<< "select pg_sleep_until($deadline);" ||
    fail "Could not wait for the signing member deadline ($case_name)."
  expect_true "The deadline did not pass before release of the session lock ($case_name)." \
    "select clock_timestamp() >= $deadline;"
  wait_for_blocker member_waiter member_writer "The eligibility attempt left the session wait prematurely ($case_name)."
  finish_member_race "$case_name" commit
}

deadline_race session-deadline
deadline_race token-deadline
expect_true 'The exact session was ineligible before the account update.' "$(member_sql account-ban 1 null)"
start_member_race account-ban "
  update auth.users set banned_until = clock_timestamp() + interval '1 hour'
  where id = signing_member_race.fixture_id('account-ban', 'user')
  returning banned_until > clock_timestamp();" \
  "$(member_sql account-ban 1 "$member_denial")"
finish_member_race account-ban commit
expect_true 'The account ban was absent after the waiting check denied the member.' "
  select banned_until > clock_timestamp() from auth.users
  where id = signing_member_race.fixture_id('account-ban', 'user');"
echo 'The waiting member checks applied fresh session and JWT deadlines and the committed account ban.'
