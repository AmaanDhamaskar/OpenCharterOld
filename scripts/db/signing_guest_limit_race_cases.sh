# Sourced by the pinned race harness after migrations have been applied.

sql guest_setup < scripts/db/signing_guest_limit_race_fixture.sql >/dev/null 2>&1 ||
  fail 'Could not seed the disposable signing guest limit database.'

request_sql() {
  local tenant=$1 name=$2 side=$3
  printf "select signing_guest_race.request('%s', '%s', '%s');\n" "$tenant" "$name" "$side"
}

assert_state() {
  local tenant=$1 name=$2 winner=$3 message=$4 matches
  matches=$(sql guest_observer 3>&- -v "tenant=$tenant" -v "race=$name" -v "winner=$winner" 2>/dev/null <<'SQL'
select signing_guest_race.matches_state(:'tenant', :'race', nullif(:'winner', ''));
SQL
  ) || fail "$message"
  [[ "$matches" == t ]] || fail "$message"
}

run_guest_limit_race() {
  local name=$1 resolution=$2 waiting_result=$3 independent=$4 observed away_result winner=writer
  local -a writer_output=() waiting_output=()

  start_writer guest_writer "set local lock_timeout = '15s'; $(request_sql home "$name" writer)" \
    "The signing guest limit writer did not stage its transaction ($name)."
  sql guest_waiter 3>&- > "$work/guest_waiter.out" 2>/dev/null <<SQL &
begin;
set local lock_timeout = '15s';
$(request_sql home "$name" waiter)
commit;
SQL
  contender_pid=$!
  wait_for_blocker guest_waiter guest_writer "PostgreSQL did not report the signing guest limit wait ($name)."
  observed=$(sql guest_observer 3>&- -v "race=$name" 2>/dev/null <<'SQL'
select signing_guest_race.assignment_held(:'race');
SQL
  ) || fail "Could not inspect the signing guest assignment lock ($name)."
  [[ "$observed" == t ]] || fail "The first writer did not hold the exact signing guest assignment lock ($name)."

  if [[ "$suite" == --signing-guest-limits-cleanup ]]; then
    fail 'Controlled signing guest limit cleanup probe.'
  fi

  assert_state home "$name" '' "An observer saw a staged signing guest limit change ($name)."
  if [[ "$independent" == yes ]]; then
    assert_state away "$name" '' "The separate tenant already had a signing guest limit charge ($name)."
    away_result=$(sql guest_away 3>&- 2>/dev/null <<SQL
begin;
set local lock_timeout = '4s';
$(request_sql away "$name" writer)
commit;
SQL
    ) || fail "The separate tenant did not commit while the home request was waiting ($name)."
    [[ "$away_result" == allowed ]] || fail "The separate tenant did not get an independent charge ($name)."
    wait_for_blocker guest_waiter guest_writer "The home request stopped waiting during the separate tenant operation ($name)."
    assert_state home "$name" '' "The separate tenant changed the home snapshot ($name)."
  fi

  printf '%s\n' 'select extract(epoch from clock_timestamp());' "$resolution;" '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail "The first signing guest limit writer did not finish ($name)."
  writer_pid=''
  wait "$contender_pid" || fail "The waiting signing guest limit writer did not finish ($name)."
  contender_pid=''

  mapfile -t writer_output < "$work/guest_writer.out"
  mapfile -t waiting_output < "$work/guest_waiter.out"
  [[ ${#writer_output[@]} == 3 && ${writer_output[0]} == allowed && ${writer_output[1]} == ready &&
    ${writer_output[2]} =~ ^[0-9]+\.[0-9]+$ &&
    ${#waiting_output[@]} == 1 && ${waiting_output[0]} == "$waiting_result" ]] ||
    fail "The signing guest limit outcomes did not match the expected decisions ($name)."

  if [[ "$resolution" == rollback ]]; then
    winner=waiter
    observed=$(sql guest_observer -v "race=$name" -v "released=${writer_output[2]}" 2>/dev/null <<'SQL'
select extract(epoch from receipt.event_time) >= :'released'::numeric
from signing_guest_race.receipts receipt
join signing_guest_race.baselines b using (company_id, assignment_id)
where (b.tenant, b.name) = ('home', :'race');
SQL
    ) || fail "Could not inspect the signing guest limit charge time ($name)."
    [[ "$observed" == t ]] || fail "The waiting charge used a clock reading before lock release ($name)."
  fi

  assert_state home "$name" "$winner" "The signing guest limit or credential state did not match the committed winner ($name)."
  if [[ "$independent" == yes ]]; then
    assert_state away "$name" writer "The home writes changed the separate tenant result ($name)."
  fi
  rm -- "$work/guest_writer.in" "$work/guest_writer.out" "$work/guest_waiter.out"
}

run_guest_limit_race issuance-window commit limited yes
run_guest_limit_race issuance-cooldown commit limited no
run_guest_limit_race issuance-rollback rollback allowed no
run_guest_limit_race verification-window commit limited yes
run_guest_limit_race verification-rollback rollback allowed no
