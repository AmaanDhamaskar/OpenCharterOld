# Run only in the network-free T163 harness. The original issuance races
# have just committed race2, which is still in its short custody window.
code_dispatch_calls=$(cat supabase/tests/isolated/signing_initial_code_dispatch_calls.sql)
code_dispatch_id=$(sql code_dispatch_id -c 'select gen_random_uuid()' 2>/dev/null) ||
  fail 'Could not choose a code dispatch race identity.'
[[ "$code_dispatch_id" =~ ^[0-9a-f-]{36}$ ]] || fail 'Missing code dispatch identity.'
code_dispatch_args="pg_temp.code_dispatch_args(rpad('race2', 43, 'A'), '$code_dispatch_id')"

start_writer code_dispatch_winner "$code_dispatch_calls
do \$mark\$
declare
  a jsonb := $code_dispatch_args;
  evidence record;
begin
  execute pg_temp.code_dispatch_call(a) into strict evidence;
  perform pg_temp.assert_code_dispatch(evidence.dispatch_transaction_id = pg_current_xact_id(),
    'the original worker staged one marker');
end;
\$mark\$;" 'Could not stage the original worker marker.'

# A version-only update that bypasses the company lock still waits for the
# exact reviewer membership row retained by T141 until the marker commits.
sql code_dispatch_grant_writer 3>&- >/dev/null 2>&1 <<SQL &
begin;
update public.memberships as m set updated_at = clock_timestamp()
from opencharter_private.signing_guest_invitations as v
join opencharter_private.signing_review_terms as t using (company_id, envelope_id, review_revision_id)
where v.verifier = rpad('race2', 43, 'A')
  and (m.company_id, m.id) = (t.company_id, t.reviewer_membership_id);
rollback;
SQL
contender_pid=$!
wait_for_blocker code_dispatch_grant_writer code_dispatch_winner 'Marker did not retain the exact reviewer grant.'

sql code_dispatch_competitor 3>&- >/dev/null 2>&1 <<SQL &
$code_dispatch_calls
select pg_temp.deny_code_dispatch(pg_temp.code_dispatch_call($code_dispatch_args),
  '23505', 'waiting duplicate rejected', 'Signing code dispatch identity already used');
SQL
dispatch_competitor_pid=$!
# The runner owns contender_pid during teardown. The grant session has a
# bounded SQL timeout and its only transaction rolls back on disconnect.
grant_competitor_pid=$contender_pid
contender_pid=$dispatch_competitor_pid
wait_for_blocker code_dispatch_competitor code_dispatch_winner 'Competitor did not wait for the marker transaction.'

printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The winning marker did not commit.'
writer_pid=''
wait "$contender_pid" || fail 'The exact competing marker did not reject the winner.'
contender_pid=''
wait "$grant_competitor_pid" || fail 'The retained grant was not released at commit.'

if ! sql code_dispatch_recovery >/dev/null 2>&1 <<SQL
$code_dispatch_calls
do \$recover\$
declare
  a jsonb := $code_dispatch_args;
  evidence record;
begin
  execute pg_temp.code_dispatch_call(a, true) into strict evidence;
  perform pg_temp.assert_code_dispatch(exists (
    select 1 from opencharter_private.signing_code_dispatch_attempts as d
    join opencharter_private.signing_dispatch_identities as r using (company_id, dispatch_id)
    where (d.company_id, d.operation_id, d.dispatch_id, r.code_operation_id, d.attempted_at, d.dispatch_transaction_id) =
      ((a->>'company')::uuid, (a->>'operation')::uuid, (a->>'dispatch')::uuid, (a->>'operation')::uuid,
        evidence.attempted_at, evidence.dispatch_transaction_id)
  ), 'fresh session recovers the exact committed marker and identity');
end;
\$recover\$;
SQL
then
  fail 'Fresh exact recovery of the competing marker failed.'
fi
echo 'Competing first-code markers serialized, retained the exact grant through commit and recovered one marker.'

# Hold the registry relation so the contender passes its first deadline
# sample before waiting on the actual shared identity write.
start_writer code_identity_locker   'lock table opencharter_private.signing_dispatch_identities in share mode;'   'Could not hold the shared dispatch identity write.'
if ! sql code_dispatch_short_custody 3>&- >/dev/null 2>&1 <<SQL
$first_code_calls
$code_dispatch_calls
do \$short_custody\$
declare
  tenant uuid := $redemption_company;
  flow uuid := gen_random_uuid();
  now_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  insert into opencharter_private.signing_guest_starts
    (company_id, flow_id, origin, family, key_generation, binding_generation, command_generation,
      started_at_ms, expires_at_ms, cookie_verifier, tab_verifier, redeem_verifier, continue_verifier, logout_verifier)
  values (tenant, flow, 'https://signing.example.test', 'signer', 7, 1, 1, now_ms, now_ms + 900000,
    rpad('t174a', 43, 'A'), rpad('t174b', 43, 'A'), rpad('t174c', 43, 'A'), rpad('t174d', 43, 'A'), rpad('t174e', 43, 'A'));
  perform pg_temp.stage_code_dispatch(tenant, rpad('t174expires', 43, 'A'), flow, interval '5 seconds');
end;
\$short_custody\$;
SQL
then
  fail 'Could not issue the short-custody first code.'
fi

sql code_dispatch_expiring 3>&- >/dev/null 2>&1 <<SQL &
$code_dispatch_calls
select pg_temp.deny_code_dispatch(pg_temp.code_dispatch_call(
  pg_temp.code_dispatch_args(rpad('t174expires', 43, 'A'), gen_random_uuid())),
  '23514', 'dispatch time rechecked after identity write waited', 'Invalid signing code dispatch');
SQL
contender_pid=$!
wait_for_blocker code_dispatch_expiring code_identity_locker 'Dispatch did not reach the shared identity write before expiry.'
sql code_dispatch_wait_for_clock 3>&- >/dev/null 2>&1 <<SQL ||
select pg_sleep_until(w.dispatch_deadline)
from opencharter_private.signing_initial_code_work as w
join opencharter_private.signing_guest_invitations as v using (company_id, issuance_id)
where v.verifier = rpad('t174expires', 43, 'A');
SQL
  fail 'Could not observe the exclusive dispatch deadline.'

printf '%s\n' 'rollback;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'Could not release the shared identity write.'
writer_pid=''
wait "$contender_pid" || fail 'Dispatch admitted an expired marker after the write wait.'
contender_pid=''
echo 'The shared dispatch identity write rechecked the exclusive deadline after waiting.'
