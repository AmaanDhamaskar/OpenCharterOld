# Run on the network-free T174 database after the earlier worker checks.
code_settlement_calls=$(cat supabase/tests/isolated/signing_initial_code_settlement_calls.sql)
settlement_origin="pg_temp.code_dispatch_args(rpad('t175settle', 43, 'A'), (
  select a.dispatch_id from opencharter_private.signing_guest_invitations as v
  join opencharter_private.signing_initial_code_work as w using (company_id, issuance_id)
  join opencharter_private.signing_code_dispatch_attempts as a using (company_id, operation_id, challenge_id)
  where v.verifier = rpad('t175settle', 43, 'A')
))"
settlement_accept="pg_temp.code_settlement_input($settlement_origin, 'accepted')"
settlement_reject="pg_temp.code_settlement_input($settlement_origin, 'failed')"

start_writer code_settlement_winner "$code_dispatch_calls
$code_settlement_calls
do \$stage\$
declare
  a jsonb := $settlement_accept;
  recorded timestamptz;
  recovered timestamptz;
begin
  execute pg_temp.code_settlement_call(a) into strict recorded;
  execute pg_temp.code_settlement_call(a, true) into strict recovered;
  perform pg_temp.assert_code_dispatch(recorded is not null and recovered is null,
    'winning observation is tentative before commit');
end;
\$stage\$;" 'Could not stage the winning code observation.'

sql code_settlement_contender 3>&- >/dev/null 2>&1 <<SQL &
$code_dispatch_calls
$code_settlement_calls
select pg_temp.deny_code_dispatch(pg_temp.code_settlement_call($settlement_reject),
  '23505', 'second conclusive observation rejected after waiting', 'Signing code observation identity already used');
SQL
contender_pid=$!
wait_for_blocker code_settlement_contender code_settlement_winner 'Code observations did not serialize on the company.'

printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The winning code observation did not commit.'
writer_pid=''
wait "$contender_pid" || fail 'The competing conclusive observation did not reject the winner.'
contender_pid=''

if ! sql code_settlement_recovery >/dev/null 2>&1 <<SQL
$code_dispatch_calls
$code_settlement_calls
do \$recover\$
declare
  a jsonb := $settlement_origin;
  o opencharter_private.signing_code_observations;
  found_at timestamptz;
begin
  select * into strict o from opencharter_private.signing_code_observations
  where (company_id, operation_id, dispatch_id) =
    ((a->>'company')::uuid, (a->>'operation')::uuid, (a->>'dispatch')::uuid);

  execute pg_temp.code_settlement_call(a || jsonb_build_object(
    'observation', o.command_id, 'observer', o.service_principal_id, 'outcome', o.outcome,
    'evidence', o.evidence_id, 'receipt', o.handoff_receipt_id), true) into strict found_at;
  perform pg_temp.assert_code_dispatch(found_at = o.observed_at and o.outcome = 'accepted'
    and o.handoff_receipt_id is not null, 'fresh session recovers the exact winning receipt');
  perform pg_temp.assert_code_dispatch((select count(*) = 1 from opencharter_private.signing_events as e
    where (e.company_id, e.envelope_id) = (o.company_id, o.envelope_id)
      and e.event_type in ('delivery_unknown', 'delivery_failed', 'delivery_accepted'))
    and exists (select 1 from opencharter_private.signing_envelopes as e
      where (e.company_id, e.id, e.journal_head_sequence, e.journal_head_digest) =
        (o.company_id, o.envelope_id, o.event_sequence, o.event_digest)),
    'rejected contender leaves only the accepted event and its exact head');
end;
\$recover\$;
SQL
then
  fail 'Fresh recovery of the winning code observation failed.'
fi
echo 'First-code settlement serialized competing outcomes and recovered one committed receipt in a fresh session.'
