# Sourced by the pinned race harness after migrations have been applied.

sql guest_setup < scripts/db/signing_guest_limit_race_fixture.sql >/dev/null 2>&1 ||
  fail 'Could not seed the disposable signing guest limit database.'

request_sql() {
  local tenant=$1 name=$2 side=$3
  printf "select signing_guest_race.request('%s', '%s', '%s');\n" "$tenant" "$name" "$side"
}

assert_state() {
  local tenant=$1 name=$2 winner=$3 charge_time=$4 message=$5 release_time=${6:-} matches
  matches=$(sql guest_observer 3>&- -v "tenant=$tenant" -v "race=$name" -v "winner=$winner" \
    -v "charge_time=$charge_time" -v "release_time=$release_time" 2>/dev/null <<'SQL'
select signing_guest_race.matches_state(:'tenant', :'race', nullif(:'winner', ''), nullif(:'charge_time', '')::numeric)
  and (:'release_time' = '' or nullif(:'charge_time', '')::numeric >= nullif(:'release_time', '')::numeric);
SQL
  ) || fail "$message"
  [[ "$matches" == t ]] || fail "$message"
}

run_guest_limit_race() {
  local name=$1 resolution=$2 independent=$3 observed away_result away_time
  local winner=writer winning_time release_time=''
  local charge_format='^allowed\|([0-9]+\.[0-9]+)$'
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

  assert_state home "$name" '' '' "An observer saw a staged signing guest limit change ($name)."
  if [[ "$independent" == yes ]]; then
    assert_state away "$name" '' '' "The separate tenant already had a signing guest limit charge ($name)."
    away_result=$(sql guest_away 3>&- 2>/dev/null <<SQL
begin;
set local lock_timeout = '4s';
$(request_sql away "$name" writer)
commit;
SQL
    ) || fail "The separate tenant did not commit while the home request was waiting ($name)."
    [[ "$away_result" =~ $charge_format ]] || fail "The separate tenant did not get an independent charge ($name)."
    away_time=${BASH_REMATCH[1]}
    wait_for_blocker guest_waiter guest_writer "The home request stopped waiting during the separate tenant operation ($name)."
    assert_state home "$name" '' '' "The separate tenant changed the home snapshot ($name)."
  fi

  printf '%s\n' 'select extract(epoch from clock_timestamp());' "$resolution;" '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail "The first signing guest limit writer did not finish ($name)."
  writer_pid=''
  wait "$contender_pid" || fail "The waiting signing guest limit writer did not finish ($name)."
  contender_pid=''

  mapfile -t writer_output < "$work/guest_writer.out"
  mapfile -t waiting_output < "$work/guest_waiter.out"
  [[ ${#writer_output[@]} == 3 && ${writer_output[1]} == ready && ${writer_output[2]} =~ ^[0-9]+\.[0-9]+$ &&
    ${#waiting_output[@]} == 1 ]] || fail "The signing guest limit transaction receipts were incomplete ($name)."

  [[ ${writer_output[0]} =~ $charge_format ]] || fail "The first signing guest request did not stage a charge ($name)."
  winning_time=${BASH_REMATCH[1]}
  if [[ "$resolution" == rollback ]]; then
    [[ ${waiting_output[0]} =~ $charge_format ]] ||
      fail "The waiting signing guest request did not charge after rollback ($name)."
    winner=waiter
    winning_time=${BASH_REMATCH[1]}
    release_time=${writer_output[2]}
  else
    [[ ${waiting_output[0]} == limited ]] ||
      fail "The waiting signing guest request did not see the committed limit ($name)."
  fi

  assert_state home "$name" "$winner" "$winning_time" \
    "The signing guest limit or credential state did not match the committed winner and release time ($name)." "$release_time"
  if [[ "$independent" == yes ]]; then
    assert_state away "$name" writer "$away_time" "The home writes changed the separate tenant result ($name)."
  fi
  rm -- "$work/guest_writer.in" "$work/guest_writer.out" "$work/guest_waiter.out"
}

run_guest_limit_race issuance-window commit yes
run_guest_limit_race issuance-cooldown commit no
run_guest_limit_race issuance-rollback rollback no
run_guest_limit_race verification-window commit yes
run_guest_limit_race verification-rollback rollback no
