# Sourced by the T93 harness after applying the real migrations through T162.
sql guest_start_setup < scripts/db/signing_guest_start_race_fixture.sql >/dev/null 2>&1 ||
  fail 'Could not seed the signing guest start race fixtures.'

# The cleanup executor needs the company lock and pending rows for one
# company. It has no rights on admission, assigned flows or code work.
scoped_cleanup=$(sql guest_start_scoped_cleanup 2>/dev/null <<'SQL'
begin;
select signing_guest_start_race.company('away') as cleanup_company,
  signing_guest_start_race.company('retained-commit') as other_company \gset

create role oc_guest_start_cleanup nologin nobypassrls;
grant usage on schema public, opencharter_private to oc_guest_start_cleanup;
grant select (id), update (id) on public.companies to oc_guest_start_cleanup;
create policy guest_start_cleanup_company_read on public.companies
  for select to oc_guest_start_cleanup using (id = :'cleanup_company'::uuid);
create policy guest_start_cleanup_company_lock on public.companies
  for update to oc_guest_start_cleanup using (id = :'cleanup_company'::uuid) with check (false);
grant select (company_id, flow_id, expires_at_ms), delete on opencharter_private.signing_guest_starts
  to oc_guest_start_cleanup;
create policy guest_start_cleanup_pending_read on opencharter_private.signing_guest_starts
  for select to oc_guest_start_cleanup using (company_id = :'cleanup_company'::uuid);
create policy guest_start_cleanup_pending_delete on opencharter_private.signing_guest_starts
  for delete to oc_guest_start_cleanup using (company_id = :'cleanup_company'::uuid);
grant execute on function opencharter_private.retire_expired_signing_guest_starts(uuid) to oc_guest_start_cleanup;

set local role oc_guest_start_cleanup;
select row_security_active('opencharter_private.signing_guest_starts')
  and not has_any_column_privilege('opencharter_private.signing_guest_code_admissions', 'SELECT')
  and not has_any_column_privilege('opencharter_private.signing_guest_code_flows', 'SELECT')
  and not has_any_column_privilege('opencharter_private.signing_initial_code_work', 'SELECT')
  as pending_only \gset
select opencharter_private.retire_expired_signing_guest_starts(:'cleanup_company') = 1 as retired_exactly_one \gset
select count(*) = 1 and bool_and(expires_at_ms > floor(extract(epoch from clock_timestamp()) * 1000))
  as live_retained from opencharter_private.signing_guest_starts \gset
set local role none;
select :'pending_only'::boolean and :'retired_exactly_one'::boolean and :'live_retained'::boolean
  and (select count(*) = 32 from opencharter_private.signing_guest_starts where company_id = :'other_company');
rollback;
SQL
) || fail 'Scoped cleanup could not retire an expired start using only pending privileges.'
[[ "$scoped_cleanup" == t ]] || fail 'Scoped cleanup changed a live start or another company.'
echo 'Signing guest start cleanup passed under company-scoped pending privileges.'

assert_guest_start() {
  local message=$1 command=$2 actual
  actual=$(sql guest_start_observer 3>&- 2>/dev/null <<< "$command") || fail "$message"
  [[ "$actual" == t ]] || fail "$message"
}

assert_guest_start_state() {
  local scenario=$1 expected_slots=$2 expected_live=$3
  assert_guest_start "Unexpected committed signing guest start state ($scenario)." \
    "select signing_guest_start_race.matches_state('$scenario', $expected_slots, $expected_live);"
}

guest_start_sql() {
  printf "select 1 from signing_guest_start_race.create_start('%s', %s);\n" "$1" "$2"
}

guest_start_denial_sql() {
  local scenario=$1 slot=$2 state=$3 message=$4 expiry=${5:-null}
  printf "select signing_guest_start_race.denies_start('%s', %s, '%s', '%s', %s);\n" \
    "$scenario" "$slot" "$state" "$message" "$expiry"
}

guest_start_retirement_sql() {
  printf "select opencharter_private.retire_expired_signing_guest_starts(signing_guest_start_race.company('%s')) = 8;\n" "$1"
}

start_guest_start_writer() {
  local scenario=$1 command=$2
  start_writer guest_start_writer "set transaction isolation level read committed; set local lock_timeout = '20s'; $command" \
    "Could not stage the signing guest start writer ($scenario)."
}

observe_guest_start_blocker() {
  wait_for_blocker guest_start_waiter guest_start_writer \
    "PostgreSQL did not report the signing guest start blocker ($1)."
}

start_guest_start_waiter() {
  local scenario=$1 command=$2
  sql guest_start_waiter 3>&- > "$work/guest_start_waiter.out" 2>/dev/null <<SQL &
begin isolation level read committed;
set local lock_timeout = '20s';
$command
commit;
SQL
  contender_pid=$!
  observe_guest_start_blocker "$scenario"
}

finish_guest_start_race() {
  local scenario=$1 resolution=$2 expected_writer=$3 expected_waiter=$4
  observe_guest_start_blocker "$scenario"
  printf '%s\n' "$resolution;" '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail "The signing guest start writer did not finish ($scenario)."
  writer_pid=''
  wait "$contender_pid" || fail "The signing guest start waiter did not finish ($scenario)."
  contender_pid=''
  [[ $(<"$work/guest_start_writer.out") == "$expected_writer"$'\nready' &&
    $(<"$work/guest_start_waiter.out") == "$expected_waiter" ]] ||
    fail "Unexpected signing guest start race results ($scenario)."
  rm -- "$work/guest_start_writer.in" "$work/guest_start_writer.out" "$work/guest_start_waiter.out"
}

capacity_message='Signing guest start capacity reached'
live_base='array(select generate_series(1, 15))'
start_guest_start_writer live-commit "$(guest_start_sql live-commit 16)"
start_guest_start_waiter live-commit "$(guest_start_denial_sql live-commit 17 OC156 "$capacity_message")"
if [[ "$suite" == --signing-guest-starts-cleanup ]]; then
  fail 'Controlled signing guest start cleanup probe.'
fi
assert_guest_start_state live-commit "$live_base" 15
assert_guest_start_state away 'array[1,2]' 1

# Commit a distinct company while the two home transactions still contend.
# Reuse the same synthetic flow and verifier strings under the other company.
away_result=$(sql guest_start_away 3>&- 2>/dev/null <<SQL
begin isolation level read committed;
set local lock_timeout = '4s';
$(guest_start_sql away 16)
commit;
SQL
) || fail 'The other company could not create a start during contention.'
[[ "$away_result" == 1 ]] || fail 'The other company did not create exactly one start.'
assert_guest_start_state away 'array[1,2,16]' 2
finish_guest_start_race live-commit commit 1 t
assert_guest_start_state live-commit "$live_base || 16" 16
assert_guest_start_state away 'array[1,2,16]' 2

start_guest_start_writer live-rollback "$(guest_start_sql live-rollback 16)"
start_guest_start_waiter live-rollback "$(guest_start_sql live-rollback 17)"
assert_guest_start_state live-rollback "$live_base" 15
finish_guest_start_race live-rollback rollback 1 1
assert_guest_start_state live-rollback "$live_base || 17" 16
echo 'Signing guest starts honored commit, rollback and company isolation at the last live slot.'

start_guest_start_writer expiry "
select true from public.companies where id = signing_guest_start_race.company('expiry') for update;"
expiry=$(sql guest_start_observer 3>&- 2>/dev/null <<< 'select signing_guest_start_race.clock_ms() + 8000;') ||
  fail 'Could not set a database-clock deadline for the expiry race.'
[[ "$expiry" =~ ^[0-9]+$ ]] || fail 'Unexpected expiry race deadline.'
start_guest_start_waiter expiry "$(guest_start_denial_sql expiry 1 23514 'Invalid signing guest start' "$expiry")"
assert_guest_start 'The candidate was not live after PostgreSQL reported the blocker.' \
  "select signing_guest_start_race.clock_ms() < $expiry;"
# Advance only to the candidate's real expiry while the observed blocker stays open.
sql guest_start_observer 3>&- >/dev/null 2>&1 <<< "select pg_sleep_until(to_timestamp($expiry / 1000.0));" ||
  fail 'Could not wait for the candidate to expire on the database clock.'
assert_guest_start 'The candidate had not expired before release.' \
  "select signing_guest_start_race.clock_ms() >= $expiry;"
finish_guest_start_race expiry rollback t t
assert_guest_start_state expiry 'array[]::integer[]' 0
echo 'A start that expired during an observed lock wait received the fixed denial and left no row.'

retained_base='array(select generate_series(1, 32))'
assert_guest_start_state retained-commit "$retained_base" 8
start_guest_start_writer retained-commit "$(guest_start_retirement_sql retained-commit)"
start_guest_start_waiter retained-commit "$(guest_start_sql retained-commit 33)"
assert_guest_start_state retained-commit "$retained_base" 8
finish_guest_start_race retained-commit commit t 1
# Slots 13 through 16 expire first. Slots 1 through 4 win the remaining ties.
assert_guest_start_state retained-commit 'array(select generate_series(5, 12)) || array(select generate_series(17, 33))' 9

start_guest_start_writer retained-rollback "$(guest_start_retirement_sql retained-rollback)"
start_guest_start_waiter retained-rollback "$(guest_start_denial_sql retained-rollback 33 OC156 "$capacity_message")"
assert_guest_start_state retained-rollback "$retained_base" 8
finish_guest_start_race retained-rollback rollback t t
assert_guest_start_state retained-rollback "$retained_base" 8

# A waiting retirement must select the next batch after the first batch commits.
start_guest_start_writer retire-again "$(guest_start_retirement_sql retained-commit)"
start_guest_start_waiter retire-again "$(guest_start_retirement_sql retained-commit)"
finish_guest_start_race retire-again commit t t
assert_guest_start_state retained-commit 'array(select generate_series(25, 33))' 9
assert_guest_start_state away 'array[1,2,16]' 2
echo 'Signing guest start retirement observed committed state and preserved live starts and the separate company.'

source scripts/db/signing_guest_start_worker_cases.sh
