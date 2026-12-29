# Sourced after the SQL-only guest start races in the same disposable cluster.
sql guest_start_worker_setup >/dev/null 2>&1 <<'SQL' ||
insert into public.companies (id, name)
values (signing_guest_start_race.company('worker-home'), 'Fictional Worker Guest Start Race');
select signing_guest_start_race.create_start('worker-home', slot)
from generate_series(1, 14) as slots(slot);
SQL
  fail 'Could not seed the worker guest start race fixtures.'

# The helper creates the key and holds all bearer proofs in its own memory.
# This exchange carries only coordinates, durable projections and fixed results.
coproc GUEST_PROOFS {
  exec timeout --kill-after=2s 55s env -u APP_SIGNING_GUEST_PROOF_KEY -u NODE_OPTIONS \
    node packages/signing/src/guest-proofs/start-race-fixture.ts 2>/dev/null
}
guest_proof_pid=$!
guest_proof_read=${GUEST_PROOFS[0]:-}
guest_proof_write=${GUEST_PROOFS[1]:-}
[[ -n "$guest_proof_read" && -n "$guest_proof_write" ]] ||
  fail 'The worker guest start helper pipes were unavailable.'
declare -A guest_worker_company guest_worker_family guest_worker_flow guest_worker_projection

issue_worker_guest_start() {
  local name=$1 scenario=$2 family=$3 coordinates company now response flow projection
  coordinates=$(sql guest_start_worker_clock 2>/dev/null <<< "
select signing_guest_start_race.company('$scenario')::text || ' ' || signing_guest_start_race.clock_ms()::text;") ||
    fail "Could not read the worker guest start coordinates ($name)."
  read -r company now <<< "$coordinates"
  [[ "$company" =~ ^[a-f0-9-]{36}$ && "$now" =~ ^[0-9]+$ ]] ||
    fail "Unexpected worker guest start coordinates ($name)."

  printf 'issue %s %s %s %s\n' "$name" "$company" "$family" "$now" >&"$guest_proof_write" &&
    IFS= read -r -t 6 -n 2048 -u "$guest_proof_read" response ||
    fail "Could not issue the worker guest start ($name)."
  read -r flow projection <<< "$response"
  [[ ${#response} -lt 2048 && "$flow" =~ ^[a-f0-9-]{36}$ && "$projection" =~ ^[a-f0-9]+$ ]] ||
    fail "Unexpected worker guest start projection ($name)."

  guest_worker_company[$name]=$company
  guest_worker_family[$name]=$family
  guest_worker_flow[$name]=$flow
  guest_worker_projection[$name]=$projection
}

worker_guest_start_sql() {
  local name=$1 full=${2:-false}
  printf "select signing_guest_start_race.submit_worker_start('%s', '%s', '%s', convert_from(decode('%s', 'hex'), 'UTF8')::jsonb, %s);\n" \
    "${guest_worker_company[$name]}" "${guest_worker_family[$name]}" "${guest_worker_flow[$name]}" \
    "${guest_worker_projection[$name]}" "$full"
}

verify_worker_guest_start() {
  local name=$1 snapshot result
  mkfifo "$work/guest_proof_read.in" "$work/guest_proof_read.out"
  sql guest_start_worker_read < "$work/guest_proof_read.in" > "$work/guest_proof_read.out" 2>/dev/null &
  writer_pid=$!
  exec 3>"$work/guest_proof_read.in" 4<"$work/guest_proof_read.out"
  printf '%s\n' 'begin isolation level read committed;' "set local lock_timeout = '4s';" \
    "select signing_guest_start_race.read_worker_start('${guest_worker_company[$name]}', '${guest_worker_flow[$name]}');" >&3
  IFS= read -r -t 6 -n 2048 -u 4 snapshot && [[ ${#snapshot} -lt 2048 ]] ||
    fail "Could not read the locked worker guest start ($name)."

  # Keep the company and row locks until the worker has checked this readback.
  printf 'verify %s %s\n' "$name" "$snapshot" >&"$guest_proof_write" &&
    IFS= read -r -t 6 -n 2048 -u "$guest_proof_read" result && [[ "$result" == ok ]] ||
    fail "The worker guest start checks failed ($name)."
  printf '%s\n' 'rollback;' '\q' >&3
  exec 3>&- 4<&-
  wait "$writer_pid" || fail "The worker guest start read did not finish ($name)."
  writer_pid=''
  rm -- "$work/guest_proof_read.in" "$work/guest_proof_read.out"
}

issue_worker_guest_start first worker-home signer
if [[ "$suite" == --signing-guest-starts-worker-cleanup ]]; then
  fail 'Controlled signing guest start worker cleanup probe.'
fi
first_result=$(sql guest_start_first_tab 2>/dev/null <<< "$(worker_guest_start_sql first)") ||
  fail 'Could not admit the first worker guest tab.'
[[ "$first_result" == t ]] || fail 'The first worker guest tab was not admitted.'

issue_worker_guest_start winner worker-home signer
issue_worker_guest_start loser worker-home signer
issue_worker_guest_start away away viewer
start_guest_start_writer worker-last-slot "$(worker_guest_start_sql winner)"
start_guest_start_waiter worker-last-slot "$(worker_guest_start_sql loser true)"
assert_guest_start 'The uncommitted worker admission was visible.' "
select count(*) = 15 and bool_or(flow_id = '${guest_worker_flow[first]}')
  and not bool_or(flow_id = '${guest_worker_flow[winner]}')
from opencharter_private.signing_guest_starts where company_id = '${guest_worker_company[first]}';"

viewer_result=$(sql guest_start_viewer_tab 3>&- 2>/dev/null <<SQL
begin isolation level read committed;
set local lock_timeout = '4s';
$(worker_guest_start_sql away)
commit;
SQL
) || fail 'The worker viewer tab could not commit during signer contention.'
[[ "$viewer_result" == t ]] || fail 'The worker viewer tab was not admitted.'
finish_guest_start_race worker-last-slot commit t t

assert_guest_start 'The worker signer race did not commit exactly the expected live tabs.' "
select count(*) = 16 and bool_and(expires_at_ms > signing_guest_start_race.clock_ms())
  and count(*) filter (where flow_id in ('${guest_worker_flow[first]}', '${guest_worker_flow[winner]}')) = 2
  and not bool_or(flow_id = '${guest_worker_flow[loser]}')
from opencharter_private.signing_guest_starts where company_id = '${guest_worker_company[first]}';"
assert_guest_start 'Signer contention changed the separate viewer company unexpectedly.' "
select count(*) = 4 and count(*) filter (where expires_at_ms > signing_guest_start_race.clock_ms()) = 3
  and bool_or(flow_id = '${guest_worker_flow[away]}')
from opencharter_private.signing_guest_starts where company_id = '${guest_worker_company[away]}';"
for tab in first winner loser away; do
  verify_worker_guest_start "$tab"
done

# The earlier SQL-only retirement rolled back, leaving this company at 32 retained.
issue_worker_guest_start retired retained-rollback signer
assert_guest_start_state retained-rollback "$retained_base" 8
start_guest_start_writer worker-retirement "$(guest_start_retirement_sql retained-rollback)"
start_guest_start_waiter worker-retirement "$(worker_guest_start_sql retired)"
assert_guest_start_state retained-rollback "$retained_base" 8
finish_guest_start_race worker-retirement commit t t
assert_guest_start 'Worker admission after retirement changed the wrong pending rows.' "
select count(*) = 25 and count(*) filter (where expires_at_ms > signing_guest_start_race.clock_ms()) = 9
  and bool_or(flow_id = '${guest_worker_flow[retired]}')
  and array_agg(flow_id order by flow_id) filter (where flow_id <> '${guest_worker_flow[retired]}') =
    array(select signing_guest_start_race.flow(slot)
      from unnest(array(select generate_series(5, 12)) || array(select generate_series(17, 32))) as slots(slot)
      order by slot)
from opencharter_private.signing_guest_starts where company_id = '${guest_worker_company[retired]}';"
verify_worker_guest_start retired

finish_guest_proofs || fail 'The worker guest start helper did not finish.'
echo 'Worker guest start proofs matched locked committed rows across tabs, companies and retirement.'
