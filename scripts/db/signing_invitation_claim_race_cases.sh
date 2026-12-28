# Sourced by the pinned race harness after migrations have been applied.
writer_company=c1290000-0000-4000-8000-000000000011
waiter_company=c1290000-0000-4000-8000-000000000012
claim_command=c1290000-0000-4000-8000-000000000013
writer_instance=c1290000-0000-4000-8000-000000000014
waiter_instance=c1290000-0000-4000-8000-000000000015
fixture=$(<scripts/db/signing_invitation_claim_race_fixture.sql)

start_writer claim_writer "$fixture
select pg_temp.signing_claim_race_intent('$writer_company') as intent \gset
select opencharter_private.append_signing_invitation_claim('$writer_company', :'intent', '$claim_command',
  '$writer_instance', 1);" 'The first company could not stage its claim.'

sql claim_waiter 3>&- >"$work/claim_waiter.out" 2>/dev/null <<SQL &
begin;
set local lock_timeout = '15s';
$fixture
create function pg_temp.verify_claim_after_rollback(
  p_company_id uuid, p_intent uuid, p_command uuid, p_worker uuid
)
returns void language plpgsql as \$\$
declare
  failure_message text;
  failure_detail text;
  failure_hint text;
  rejected_at timestamptz;
begin
  begin
    perform opencharter_private.append_signing_invitation_claim(p_company_id, p_intent, p_command, p_worker, 1);
    raise exception 'The expired claim survived the insert.';
  exception when check_violation then
    get stacked diagnostics failure_message = message_text,
      failure_detail = pg_exception_detail, failure_hint = pg_exception_hint;
    if failure_message <> 'Invalid signing invitation claim' or failure_detail <> '' or failure_hint <> '' then
      raise exception 'The expiry rejection exposed unexpected diagnostics.';
    end if;
  end;

  rejected_at := clock_timestamp();
  if exists (
    select 1 from opencharter_private.signing_invitation_claims as c
    where (c.company_id, c.intent_operation_id) = (p_company_id, p_intent) or c.claim_command_id = p_command
  ) then
    raise exception 'The rejected insert left a row or a command reservation.';
  end if;
  perform opencharter_private.append_signing_invitation_claim(p_company_id, p_intent, p_command, p_worker, 1);
  if not exists (
    select 1 from opencharter_private.signing_invitation_claims as c
    where (c.company_id, c.intent_operation_id, c.claim_command_id, c.worker_instance_id, c.fence) =
      (p_company_id, p_intent, p_command, p_worker, 1)
      and c.claimed_at >= rejected_at and c.lease_expires_at = c.claimed_at + interval '5 seconds'
  ) then
    raise exception 'A fresh eligible retry did not acquire the exact first fence.';
  end if;
end;
\$\$;
select pg_temp.signing_claim_race_intent('$waiter_company') as intent \gset
select pg_temp.verify_claim_after_rollback('$waiter_company', :'intent', '$claim_command', '$waiter_instance');
rollback;
\echo verified
SQL
contender_pid=$!
wait_for_blocker claim_waiter claim_writer 'PostgreSQL did not report the cross-company command wait.'

# The waiting INSERT sampled wall time before reaching the unique index. Keep
# its blocker open for a whole lease interval after observing the dependency.
printf '%s\n' 'select pg_sleep(5);' 'rollback;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The first company did not finish rolling back.'
writer_pid=''
wait "$contender_pid" || fail 'The waiting company did not reject and retry the expired claim.'
contender_pid=''
grep -Fxq verified "$work/claim_waiter.out" || fail 'The waiting company did not finish rolling back.'

clean=$(sql claim_observer 2>/dev/null <<SQL
select not exists (select 1 from public.companies where id in ('$writer_company', '$waiter_company'))
  and not exists (select 1 from opencharter_private.signing_invitation_claims where claim_command_id = '$claim_command');
SQL
) || fail 'Could not check the invitation claim fixture rollback.'
[[ "$clean" == t ]] || fail 'The invitation claim race left fixture data.'
echo 'Invitation claim expiry, command reuse and fixture rollback passed after observed cross-company contention.'

# Commit the setup only in the disposable database so the eligibility holder
# and its contenders start without any row locks from fixture creation.
# Use a distinct decision authorizer so the membership probe tests a lock
# beyond the reviewer's existing review-terms lock.
eligibility_company=c1290000-0000-4000-8000-000000000016
eligibility_command=c1290000-0000-4000-8000-000000000017
eligibility_worker=c1290000-0000-4000-8000-000000000018
eligibility_intent=$(sql eligibility_setup 2>/dev/null <<SQL
begin;
$fixture
select pg_temp.signing_claim_race_intent('$eligibility_company', true) as intent \gset
select 1 as claimed
from opencharter_private.append_signing_invitation_claim(
  '$eligibility_company', :'intent', '$eligibility_command', '$eligibility_worker', 1
) \gset
commit;
\echo :intent
SQL
) || fail 'Could not commit the eligibility fixture and its first claim.'
[[ "$eligibility_intent" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] ||
  fail 'The eligibility fixture did not return its exact intent.'

start_writer eligibility_holder "
select true as live_claim
from opencharter_private.lock_initial_signing_invitation_eligibility(
  '$eligibility_company', '$eligibility_intent'
) as e
join opencharter_private.signing_invitation_claims as c
  on (c.company_id, c.intent_operation_id, c.claim_command_id, c.worker_instance_id, c.fence) =
    ('$eligibility_company', '$eligibility_intent', '$eligibility_command', '$eligibility_worker', 1)
where e.checked_at >= c.claimed_at and e.checked_at < c.lease_expires_at
\gset" 'The two-argument eligibility check did not succeed during the exact live claim.'

eligibility_target="select i.company_id, i.authorizing_membership_id, i.envelope_id,
  i.review_revision_id, i.review_revision_number, i.assignment_id
from opencharter_private.signing_invitation_intents as i
where (i.company_id, i.operation_id) = ('$eligibility_company', '$eligibility_intent')"
eligibility_probes=(membership account assignment)
eligibility_probe_pids=()
for row in "${eligibility_probes[@]}"; do
  case "$row" in
    membership)
      lock_row="select m.id from target as t join public.memberships as m
        on (m.company_id, m.id) = (t.company_id, t.authorizing_membership_id)
        for no key update of m"
      ;;
    account)
      lock_row="select u.id from target as t join public.memberships as m
        on (m.company_id, m.id) = (t.company_id, t.authorizing_membership_id)
        join auth.users as u on u.id = m.user_id for no key update of u"
      ;;
    assignment)
      lock_row="select a.assignment_id from target as t
        join opencharter_private.signing_envelope_recipients as a
        on (a.company_id, a.envelope_id, a.review_revision_id, a.review_revision_number, a.assignment_id) =
          (t.company_id, t.envelope_id, t.review_revision_id, t.review_revision_number, t.assignment_id)
        for no key update of a"
      ;;
  esac

  # Probe one row per session. NO KEY UPDATE conflicts with SHARE and still
  # permits KEY SHARE, so incidental foreign-key locks cannot pass this check.
  sql "eligibility_$row" 3>&- >"$work/eligibility_$row.out" 2>/dev/null <<SQL &
begin;
set local lock_timeout = '15s';
with target as ($eligibility_target)
$lock_row
\gset
rollback;
\echo verified
SQL
  contender_pid=$!
  eligibility_probe_pids+=("$contender_pid")
  wait_for_blocker "eligibility_$row" eligibility_holder \
    "PostgreSQL did not report the exact eligibility $row row wait."
done

printf '%s\n' 'rollback;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The eligibility transaction did not roll back.'
writer_pid=''
for index in "${!eligibility_probes[@]}"; do
  row=${eligibility_probes[$index]}
  contender_pid=${eligibility_probe_pids[$index]}
  wait "$contender_pid" || fail "The exact eligibility $row row was not acquired after release."
  contender_pid=''
  grep -Fxq verified "$work/eligibility_$row.out" || fail "The eligibility $row probe did not finish rolling back."
done
echo 'Invitation eligibility held the exact membership, Auth account and assignment rows until rollback.'

source scripts/db/signing_invitation_closure_race_cases.sh
source scripts/db/signing_invitation_dispatch_race_cases.sh
