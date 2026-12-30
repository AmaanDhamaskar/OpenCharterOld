# SPDX-License-Identifier: AGPL-3.0-or-later
# Sourced by the network-free invitation suite after the other guest cases.
if ! {
  printf '%s\n' '\set VERBOSITY verbose' 'begin;'
  cat scripts/db/signing/receipt_recovery.sql || exit 1
  cat <<'SQL'
insert into signing_receipt_recovery.workload (company_id, guest_login)
select distinct company_id, guest_login from signing_receipt_fixture.cases;
SQL
  cat supabase/tests/isolated/signing_receipt_recovery_acl_fixture.sql || exit 1
  printf '%s\n' 'commit;'
} | sql receipt_install -f - >"$work/receipt-install.out" 2>&1; then
  sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Receipt installer input line \1 SQLSTATE \2/p' \
    "$work/receipt-install.out" >&2
  fail 'The isolated receipt recovery installer failed.'
fi

# Qualify each actual caller against the same explicit command set. The
# checker requires a distinct signature per lane in each manifest.
for receipt_login in oc_receipt_guest_sign oc_receipt_guest_view; do
  if ! {
    cat <<'SQL'
begin isolation level repeatable read read only;
set local search_path = pg_catalog;
select set_config('opencharter.signing_login_acl_manifest',
  signing_receipt_fixture.manifest(:'login')::text, true) is not null as manifest_loaded \gset
SQL
    cat scripts/db/signing/login_acl.sql || exit 1
    printf '%s\n' 'rollback;'
  } | sql receipt_login_check -f - -v "login=$receipt_login" >"$work/receipt-login.out" 2>&1; then
    sed -nE 's/^DETAIL:  (Signing login ACL phase [a-z-]+( SQLSTATE [0-9A-Z]{5})?)$/\1/p' \
      "$work/receipt-login.out" >&2
    fail 'The isolated receipt recovery login failed the T122 allowlist.'
  fi
  grep -Fxq 'Signing login ACL checks complete.' "$work/receipt-login.out" ||
    fail 'The isolated receipt recovery login check did not complete.'
done

receipt_frame() {
  local receipt_case=$1
  sql receipt_frame -v "fixture=$receipt_case" 3>&- 2>/dev/null <<'SQL'
select encode(signing_receipt_fixture.frame(:'fixture'), 'hex');
SQL
}

receipt_call() {
  local receipt_session=$1 receipt_login=$2 receipt_entry=$3 receipt_tuple=$4 expected=$5
  if ! sql "$receipt_session" -U "$receipt_login" -v "entry=$receipt_entry" \
    -v "frame=$receipt_tuple" -v "expected=$expected" -v "login=$receipt_login" -f - \
    3>&- >"$work/$receipt_session.result" 2>&1 <<'SQL'
\set VERBOSITY verbose
begin isolation level read committed;
select current_user = session_user and session_user = :'login' and
  coalesce(signing_receipt_recovery.:"entry"(decode(:'frame', 'hex')), 'unavailable') = :'expected' as matched \gset
\if :matched
\else
select 1 / 0;
\endif
commit;
SQL
  then
    sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Receipt command input line \1 SQLSTATE \2/p' \
      "$work/$receipt_session.result" >&2
    return 1
  fi
}

receipt_writer() {
  local receipt_case=$1 receipt_login=$2 writer_label="receipt_writer_$1"
  start_writer "$writer_label" "
\\set ON_ERROR_STOP off
grant usage on schema signing_receipt_fixture to $receipt_login;
grant execute on function signing_receipt_fixture.finish(text) to $receipt_login;
set local session authorization $receipt_login;
select signing_receipt_fixture.finish('$receipt_case');
\\echo Receipt fixture status :SQLSTATE :LAST_ERROR_MESSAGE
reset session authorization;
revoke execute on function signing_receipt_fixture.finish(text) from $receipt_login;
revoke usage on schema signing_receipt_fixture from $receipt_login;
\\set ON_ERROR_STOP on" \
    'The real verification writer did not reach its undecided transaction.'
  if ! grep -Eq '^Receipt fixture status 00000( |$)' "$work/$writer_label.out"; then
    sed -nE 's/^Receipt fixture status [0-9A-Z]{5} (Receipt fixture writer (projection|prepare|finish) SQLSTATE [0-9A-Z]{5})$/\1/p' \
      "$work/$writer_label.out" >&2
    fail 'The receipt fixture could not stage its real verification effects.'
  fi
}

sign_frame=$(receipt_frame recovery-signing) || fail 'The signer fixture did not pin its tuple.'
view_frame=$(receipt_frame recovery-viewer) || fail 'The viewer fixture did not pin its tuple.'
rollback_frame=$(receipt_frame recovery-rollback) || fail 'The rollback fixture did not pin its tuple.'
for receipt_tuple in "$sign_frame" "$view_frame" "$rollback_frame"; do
  [[ "$receipt_tuple" =~ ^[0-9a-f]{160}$ ]] || fail 'A pinned receipt fixture has an invalid frame.'
done

# Isolate and roll back a probe of each internal helper as the same
# authenticated login before starting concurrent writers.
sql receipt_helpers -v "frame=$sign_frame" -f - >"$work/receipt-helpers.out" 2>&1 <<'SQL' || {
\set VERBOSITY verbose
begin;
grant execute on function signing_receipt_recovery.open_context(text,bytea),
  signing_receipt_recovery.lock_company(uuid), signing_receipt_recovery.close_context()
  to oc_receipt_guest_sign;
set local session authorization oc_receipt_guest_sign;
select signing_receipt_recovery.open_context('sign', decode(:'frame', 'hex')) as tenant \gset
select signing_receipt_recovery.lock_company(:'tenant'::uuid);
select signing_receipt_recovery.close_context();
rollback;
SQL
  sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Receipt helper input line \1 SQLSTATE \2/p' \
    "$work/receipt-helpers.out" >&2
  fail 'The isolated recovery helpers did not accept their exact bound context.'
}

receipt_call receipt_empty_probe oc_receipt_guest_sign recover_sign "$sign_frame" unavailable ||
  fail 'The physical signer login did not accept its pinned empty receipt lookup.'

receipt_writer recovery-signing oc_receipt_guest_sign
receipt_call receipt_sign_waiter oc_receipt_guest_sign recover_sign "$sign_frame" session_created &
contender_pid=$!
wait_for_blocker receipt_sign_waiter receipt_writer_recovery-signing \
  'Signer recovery did not wait for its original company writer.'
printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The signer verification did not commit.'
writer_pid=''
wait "$contender_pid" || fail 'Signer recovery did not see the receipt newly committed while waiting.'
contender_pid=''

receipt_writer recovery-viewer oc_receipt_guest_view
receipt_call receipt_view_waiter oc_receipt_guest_view recover_view "$view_frame" metered_denial &
contender_pid=$!
wait_for_blocker receipt_view_waiter receipt_writer_recovery-viewer \
  'Viewer recovery did not wait for its original company writer.'
printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The fifth failure did not commit.'
writer_pid=''
wait "$contender_pid" || fail 'Viewer recovery did not see its metered denial after the wait.'
contender_pid=''

receipt_writer recovery-rollback oc_receipt_guest_view
receipt_call receipt_rollback_waiter oc_receipt_guest_view recover_view "$rollback_frame" unavailable &
contender_pid=$!
wait_for_blocker receipt_rollback_waiter receipt_writer_recovery-rollback \
  'Recovery did not wait for the verification that would roll back.'
printf '%s\n' 'rollback;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The isolated verification writer did not roll back.'
writer_pid=''
wait "$contender_pid" || fail 'Recovery reported an outcome from a rolled-back verification.'
contender_pid=''

start_writer receipt_cancel_lock "
select c.id from public.companies as c join signing_receipt_fixture.cases as f
  on c.id = f.company_id where f.label = 'recovery-viewer' for update of c;" \
  'The interruption fixture did not hold the exact company lock.'
sql receipt_cancel_waiter -U oc_receipt_guest_view -v "frame=$view_frame" 3>&- >/dev/null 2>&1 <<'SQL' &
begin;
\set ON_ERROR_STOP off
select signing_receipt_recovery.recover_view(decode(:'frame', 'hex'));
\set recovery_state :SQLSTATE
\set recovery_message :LAST_ERROR_MESSAGE
\set ON_ERROR_STOP on
rollback;
select :'recovery_state' = '40001' and :'recovery_message' = 'Signing guest code receipt contention' as cancelled \gset
\if :cancelled
\else
select 1 / 0;
\endif
SQL
contender_pid=$!
wait_for_blocker receipt_cancel_waiter receipt_cancel_lock 'Recovery did not block before interruption.'
[[ $(sql receipt_cancel -c "select pg_cancel_backend(pid) from pg_stat_activity
  where application_name = 'receipt_cancel_waiter'" 3>&- 2>/dev/null) == t ]] ||
  fail 'Could not interrupt the isolated receipt reader.'
wait "$contender_pid" || fail 'Interrupted receipt recovery did not return its fixed diagnostic.'
contender_pid=''
printf '%s\n' 'rollback;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The interruption fixture did not release its company lock.'
writer_pid=''

sql receipt_lifecycle -v "sign_frame=$sign_frame" -v "view_frame=$view_frame" -v "rollback_frame=$rollback_frame" \
  -f - <supabase/tests/isolated/signing_receipt_recovery.sql >"$work/receipt-lifecycle.out" 2>&1 || {
  sed -nE 's/^psql:.*:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Receipt lifecycle input line \1 SQLSTATE \2/p' \
    "$work/receipt-lifecycle.out" >&2
  fail 'The isolated receipt lifecycle or context qualification failed.'
}
sql receipt_acl -f - <supabase/tests/isolated/signing_receipt_recovery_acl.sql >"$work/receipt-acl.out" 2>&1 || {
  sed -nE 's/^psql:.*:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Receipt ACL input line \1 SQLSTATE \2/p;
    s/^psql:.*:[0-9]+: ERROR:  [0-9A-Z]{5}: (Receipt fixture (access failed at [A-Za-z -]+|assertion failed: [A-Za-z ,_-]+))$/\1/p' \
    "$work/receipt-acl.out" >&2
  fail 'The isolated receipt recovery effective ACL or RLS qualification failed.'
}
echo 'Exact signer and viewer receipt recovery passed with restricted logins, committed and rolled-back writers, interrupted reads and historical credential state.'
