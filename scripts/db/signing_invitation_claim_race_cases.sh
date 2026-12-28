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
