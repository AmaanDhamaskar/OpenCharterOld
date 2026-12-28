# Sourced by the invitation races on the same disposable database.
# The main tests roll back their own fixture blocks. Reuse the session-local
# helpers here, then run the separate fixture that commits synthetic rows.
if ! {
  printf '%s\n' '\set VERBOSITY verbose'
  cat supabase/tests/signing_invitation_claims.sql || exit 1
  cat supabase/tests/isolated/signing_invitation_dispatch.sql || exit 1
} | sql dispatch_commit_fixture >"$work/dispatch_commit_fixture.out" 2>&1; then
  sed -nE 's/^ERROR:  ([0-9A-Z]{5}): .*$/Invitation dispatch fixture SQLSTATE \1/p;
    s/^ERROR:  P0001: (Signing invitation claim assertion failed: [A-Za-z0-9 ,_-]+)$/\1/p' \
    "$work/dispatch_commit_fixture.out" >&2
  fail 'The disposable invitation dispatch commit fixture failed.'
fi
echo 'Invitation dispatch required committed issuance and retained exact history under the populated role checks.'

stage_dispatch_issuance() {
  local scenario=$1 verifier=$2 company
  company=$(race_company "$scenario")
  sql dispatch_setup 3>&- >/dev/null 2>&1 <<SQL || fail 'Could not stage the exact issued dispatch closure.'
begin;
$(append_claim "$scenario" 1)
select opencharter_private.close_initial_signing_invitation_claim(
  $(race_claim_args "$scenario" 1), md5('t147-$scenario-closure')::uuid, 'issued',
  i.envelope_id, i.review_revision_id, i.assignment_id, i.credential_purpose, i.mode, i.recipient_role,
  repeat('$verifier', 42) || 'A', 1, date_trunc('milliseconds', clock_timestamp() + interval '10 minutes'),
  a.lease_expires_at
)
from opencharter_private.signing_invitation_intents as i
join opencharter_private.signing_invitation_claims as a
  on (a.company_id, a.intent_operation_id) = (i.company_id, i.operation_id)
where i.company_id = $company;
commit;
SQL
}

record_dispatch() {
  printf "select opencharter_private.record_initial_signing_invitation_dispatch(
    c.company_id, c.intent_operation_id, c.closure_command_id, c.issuance_id, c.claim_command_id, c.worker_instance_id,
    c.fence, 1, c.dispatch_deadline, %s)
  from opencharter_private.signing_invitation_closures as c where c.company_id = %s;" \
    "$2" "$(race_company "$1")"
}

sql dispatch_setup >/dev/null 2>&1 <<SQL || fail 'Could not create the dispatch race fixtures.'
begin;
$fixture
select pg_temp.signing_claim_race_intent(company_id)
from (values ($(race_company dispatch-owner)), ($(race_company dispatch-waiter)),
  ($(race_company dispatch-revoked))) as fixtures(company_id);
commit;
SQL

shared_dispatch="md5('t147-shared-dispatch')::uuid"
invalid_dispatch='Invalid signing invitation dispatch'
stage_dispatch_issuance dispatch-owner X
start_writer dispatch_locker "$(record_dispatch dispatch-owner "$shared_dispatch")" \
  'Could not stage the first dispatch attempt.'
stage_dispatch_issuance dispatch-waiter Y
start_closure_contender dispatch_lease "$(expect_denial "$(record_dispatch dispatch-waiter "$shared_dispatch")" "$invalid_dispatch")"
wait_for_blocker dispatch_lease dispatch_locker 'PostgreSQL did not report the cross-company dispatch ID wait.'
dispatch_wait=$(sql dispatch_observer 3>&- 2>/dev/null <<SQL
select exists (
  select 1 from pg_stat_activity
  where application_name = 'dispatch_lease' and wait_event_type = 'Lock' and wait_event = 'transactionid'
) and exists (
  select 1 from opencharter_private.signing_invitation_closures
  where company_id = $(race_company dispatch-waiter) and clock_timestamp() < dispatch_deadline
);
SQL
) || fail 'Could not identify the waiting dispatch ID lock.'
[[ "$dispatch_wait" == t ]] || fail 'The dispatch ID contender did not wait during a live dispatch window.'
wait_through_lease dispatch-waiter
finish_closure_race dispatch_lease rollback

dispatch_state=$(sql dispatch_observer 2>/dev/null <<SQL
select count(*) = 2 and count(*) filter (where dispatch_deadline <= clock_timestamp()) = 2
  and not exists (
    select 1 from opencharter_private.signing_invitation_dispatch_attempts
    where company_id in ($(race_company dispatch-owner), $(race_company dispatch-waiter)) or dispatch_id = $shared_dispatch
  )
from opencharter_private.signing_invitation_closures
where company_id in ($(race_company dispatch-owner), $(race_company dispatch-waiter)) and outcome = 'issued';
SQL
) || fail 'Could not inspect the expired dispatch ID.'
[[ "$dispatch_state" == t ]] || fail 'The expired attempt changed issuance history or reserved a dispatch ID.'
echo 'Invitation dispatch rejected the expired window after an observed cross-company unique ID wait.'

# Directly hold the credential row independently of the company lock. The
# dispatcher must wait, then see the newly committed revocation while still live.
retired_dispatch="md5('t147-revoked-dispatch')::uuid"
retired_company=$(race_company dispatch-revoked)
stage_dispatch_issuance dispatch-revoked Z
start_writer dispatch_revoker "
update opencharter_private.signing_guest_invitations set revoked_at = clock_timestamp()
where company_id = $retired_company;" 'Could not stage invitation revocation.'
start_closure_contender dispatch_after_revocation \
  "$(expect_denial "$(record_dispatch dispatch-revoked "$retired_dispatch")" "$invalid_dispatch")"
wait_for_blocker dispatch_after_revocation dispatch_revoker \
  'PostgreSQL did not report dispatch waiting on the revoked invitation.'
finish_closure_race dispatch_after_revocation commit

revoked_state=$(sql dispatch_observer 2>/dev/null <<SQL
select exists (
  select 1 from opencharter_private.signing_invitation_closures as c
  join opencharter_private.signing_guest_invitations as v using (company_id, issuance_id)
  where c.company_id = $retired_company and v.revoked_at < c.dispatch_deadline
    and clock_timestamp() < c.dispatch_deadline
) and not exists (
  select 1 from opencharter_private.signing_invitation_dispatch_attempts
  where company_id = $retired_company or dispatch_id = $retired_dispatch
);
SQL
) || fail 'Could not inspect the dispatch after revocation.'
[[ "$revoked_state" == t ]] || fail 'Dispatch changed state or missed the live revocation test window.'
echo 'Invitation dispatch rejected committed revocation after an observed wait on the invitation row.'
