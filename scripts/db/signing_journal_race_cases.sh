# Sourced by the pinned race harness after migrations have been applied.

sql setup >/dev/null 2>&1 <<'SQL' || fail 'Could not seed the disposable signing journal database.'
do $$
declare
  home constant uuid := md5('signing-race-home')::uuid;
  away constant uuid := md5('signing-race-away')::uuid;
  envelope constant uuid := md5('signing-race-envelope')::uuid;
  review constant uuid := md5('signing-race-review')::uuid;
  key_wrap constant jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
begin
  insert into public.companies (id, name)
  values (home, 'Fictional Signing Race Company'), (away, 'Fictional Separate Signing Race Company');

  insert into public.company_keys (company_id, wrapped_key)
  select tenant, key_wrap || '{"masterKeyVersion":1}'::jsonb
  from unnest(array[home, away]) as tenants(tenant);

  insert into opencharter_private.signing_envelopes (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  select tenant, envelope, 'secure-send', 'standard', 1, key_wrap
  from unnest(array[home, away]) as tenants(tenant);

  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, recipient_routing)
  select tenant, envelope, review, 1, 'standard', decode(repeat('ab', 32), 'hex'), 'parallel'
  from unnest(array[home, away]) as tenants(tenant);
end;
$$;
SQL

append_event() {
  local tenant=$1 evidence=$2
  cat <<SQL
set local lock_timeout = '15s';
select event_count as receipt_count, encode(head_digest, 'hex') as receipt_digest
from opencharter_private.append_signing_event(
  md5('signing-race-$tenant')::uuid, md5('signing-race-envelope')::uuid,
  md5('signing-race-review')::uuid, 'sent', 'service', md5('signing-race-service')::uuid,
  decode(repeat('ab', 32), 'hex'), md5('signing-race-$evidence')::uuid
) \gset

-- The session must see its event and the matching head before commit or rollback.
select :'receipt_count' || '|' || :'receipt_digest'
from opencharter_private.signing_envelopes as envelope
join opencharter_private.signing_events as event
  on (event.company_id, event.envelope_id, event.sequence, event.event_digest) =
    (envelope.company_id, envelope.id, envelope.journal_head_sequence, envelope.journal_head_digest)
where (envelope.company_id, envelope.id) =
    (md5('signing-race-$tenant')::uuid, md5('signing-race-envelope')::uuid)
  and event.evidence_id = md5('signing-race-$evidence')::uuid
  and event.sequence = :'receipt_count'::integer and event.event_digest = decode(:'receipt_digest', 'hex');
SQL
}

assert_journal() {
  local tenant=$1 labels=$2 receipts=$3 message=$4 observed
  observed=$(sql observer 3>&- -v "tenant=$tenant" -v "labels=$labels" -v "receipts=$receipts" 2>/dev/null <<'SQL'
with scope as (
  select md5('signing-race-' || :'tenant')::uuid as company_id, md5('signing-race-envelope')::uuid as envelope_id
), events as (
  select event.*, row_number() over journal as observed_sequence,
    lag(event.event_digest, 1, decode(repeat('00', 32), 'hex')) over journal as observed_previous
  from opencharter_private.signing_events as event
  join scope using (company_id, envelope_id)
  window journal as (order by event.sequence)
), expected as (
  select array(
    select md5('signing-race-' || label)::uuid
    from unnest(string_to_array(:'labels', ',')) with ordinality as labels(label, position)
    order by position
  ) as evidence_ids
), actual as (
  select coalesce(array_agg(evidence_id order by sequence), '{}'::uuid[]) as evidence_ids,
    coalesce(string_agg(sequence::text || '|' || encode(event_digest, 'hex'), ',' order by sequence), '') as receipts,
    coalesce(bool_and(
      sequence = observed_sequence and previous_digest = observed_previous
      and review_revision_id = md5('signing-race-review')::uuid and version = 1
      and event_type = 'sent' and principal_kind = 'service' and principal_id = md5('signing-race-service')::uuid
      and source_commitment = decode(repeat('ab', 32), 'hex')
      and event_digest = opencharter_private.signing_event_digest(
        version, company_id, envelope_id, review_revision_id, sequence, occurred_at, event_type,
        principal_kind, principal_id, source_commitment, evidence_id, previous_digest
      )
    ), true) as valid
  from events
)
select actual.valid and actual.evidence_ids = expected.evidence_ids and actual.receipts = :'receipts'
  and envelope.journal_head_sequence is not distinct from nullif(cardinality(expected.evidence_ids), 0)
  and envelope.journal_head_digest is not distinct from (select event_digest from events order by sequence desc limit 1)
from scope
join opencharter_private.signing_envelopes as envelope
  on (envelope.company_id, envelope.id) = (scope.company_id, scope.envelope_id)
cross join expected
cross join actual;
SQL
  ) || fail "$message"
  [[ "$observed" == t ]] || fail "$message"
}

start_appender_pair() {
  local original=$1 waiting=$2
  start_writer appender "$(append_event home "$original")" 'The signing writer did not reach its pause.'

  sql waiting_appender 3>&- > "$work/waiting_appender.out" 2>/dev/null <<SQL &
begin;
$(append_event home "$waiting")
commit;
SQL
  contender_pid=$!
  wait_for_blocker waiting_appender appender 'The second signing writer did not wait behind the first.'
}

finish_appender_pair() {
  local resolution=$1 original_count=$2 waiting_count=$3
  local -a original_output=() waiting_output=()
  printf '%s\n' "$resolution;" '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail 'The first signing writer did not finish.'
  writer_pid=''
  wait "$contender_pid" || fail 'The waiting signing writer did not commit.'
  contender_pid=''

  mapfile -t original_output < "$work/appender.out"
  mapfile -t waiting_output < "$work/waiting_appender.out"
  [[ ${#original_output[@]} == 2 && ${original_output[0]} =~ ^$original_count\|[0-9a-f]{64}$ &&
    ${original_output[1]} == ready && ${#waiting_output[@]} == 1 &&
    ${waiting_output[0]} =~ ^$waiting_count\|[0-9a-f]{64}$ ]] || fail 'Signing writer receipts did not match the exact counts.'
  original_receipt=${original_output[0]}
  waiting_receipt=${waiting_output[0]}
  rm -- "$work/appender.in" "$work/appender.out" "$work/waiting_appender.out"
}

start_appender_pair first second
if [[ "$suite" == --signing-journal-cleanup ]]; then
  fail 'Controlled signing journal cleanup probe.'
fi

assert_journal home '' '' 'An observer saw the uncommitted first signing event or head.'
assert_journal away '' '' 'The separate tenant journal was not initially empty.'
away_receipt=$(sql away_appender 3>&- 2>/dev/null <<SQL
begin;
$(append_event away separate)
commit;
SQL
) || fail 'The separate tenant could not append while both home writers were active.'
[[ "$away_receipt" =~ ^1\|[0-9a-f]{64}$ ]] || fail 'The separate tenant did not return a genesis receipt.'
wait_for_blocker waiting_appender appender 'The home writer stopped waiting during the separate tenant append.'
assert_journal away separate "$away_receipt" 'The separate tenant did not retain its own exact genesis.'
assert_journal home '' '' 'The separate tenant append changed the home journal.'

finish_appender_pair commit 1 2
committed_receipts="$original_receipt,$waiting_receipt"
assert_journal home first,second "$committed_receipts" 'Committed signing appends did not form one continuous journal.'

start_appender_pair rolled-back replacement
assert_journal home first,second "$committed_receipts" 'The paused rollback writer changed the visible signing journal.'
finish_appender_pair rollback 3 3
[[ "$original_receipt" != "$waiting_receipt" ]] || fail 'The replacement signing event reused the rolled-back digest.'
assert_journal home first,second,replacement "$committed_receipts,$waiting_receipt" \
  'The waiter did not extend the last committed event after rollback.'
assert_journal away separate "$away_receipt" 'The home races changed the separate tenant journal.'

source scripts/db/signing_address_evidence_race_cases.sh
