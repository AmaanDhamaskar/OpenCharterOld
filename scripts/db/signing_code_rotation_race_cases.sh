# The T183 viewer's actual committed issuance is still live.
rotation_helpers=$(sed '/^begin;$/,$d' supabase/tests/isolated/signing_code_rotation.sql)
rotation_load="
$(entry_read_context viewer)
  args := jsonb_build_object('company', entry.company_id, 'origin', entry.origin,
    'proofKeyGeneration', entry.key_generation, 'flow', entry.flow_id, 'keyVersion', entry.key_version,
    'principal', entry.service_principal_id, 'purpose', entry.purpose, 'challenge', entry.challenge_id);
"

rotation_waiter() {
  local application=$1 deadline=$2 sequence=$3
  sql "$application" 3>&- >/dev/null 2>&1 <<SQL
begin;
$rotation_helpers
do \$rotation_waiter\$
declare
  entry record;
  projection jsonb;
  args jsonb;
  message text;
  detail text;
  hint text;
begin
$rotation_load
  args := args || jsonb_build_object('liveUntil', $deadline);
  begin
    perform pg_temp.code_rotation_prepare(args, projection, 'continue', gen_random_uuid(), $sequence);
    raise exception 'The blocked rotation unexpectedly succeeded';
  exception when check_violation then
    get stacked diagnostics message = message_text, detail = pg_exception_detail, hint = pg_exception_hint;
    if (message, detail, hint) is distinct from ('Invalid signing code entry transition', '', '') then
      raise exception 'The rotation did not return fixed diagnostics';
    end if;
  end;
end;
\$rotation_waiter\$;
rollback;
SQL
}

start_writer code_rotation_overlay_holder "
select 1 from opencharter_private.signing_code_entry_current as c
join opencharter_private.signing_guest_code_flows as f using (company_id, flow_id)
join opencharter_private.signing_initial_code_work as w
  on (w.company_id, w.operation_id) = (f.company_id, f.code_operation_id)
join opencharter_private.signing_guest_invitations as v
  on (v.company_id, v.issuance_id) = (w.company_id, w.issuance_id)
where v.verifier = rpad('t183entry-viewer', 43, 'A')
for update of c;" 'The current-state row control did not acquire its lock.'
rotation_waiter code_rotation_expiry 'floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 2000' 1 &
contender_pid=$!
wait_for_blocker code_rotation_expiry code_rotation_overlay_holder 'The code rotation did not wait on the current-state row.'
printf '%s\n' 'select pg_sleep(2);' 'rollback;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The current-state row control did not release after expiry.'
writer_pid=''
wait "$contender_pid" || fail 'The rotation did not reject authority expiry after a row wait.'
contender_pid=''

start_writer code_rotation_first "$rotation_helpers
do \$rotation_first\$
declare
  entry record;
  projection jsonb;
  args jsonb;
  operation uuid := gen_random_uuid();
  locked jsonb;
  candidate jsonb;
begin
$rotation_load
  locked := pg_temp.code_rotation_prepare(args, projection, 'continue', operation, 1);
  candidate := pg_temp.code_rotation_candidate(locked, 't184-first');
  if pg_temp.code_rotation_finish(args, projection, 'continue', operation, 1,
    locked->'proofCheck' || '{\"verified\":true}'::jsonb, candidate) is distinct from projection || candidate
  then
    raise exception 'First rotation produced the wrong entry';
  end if;
end;
\$rotation_first\$;" 'The first code rotation did not hold its flow.'

rotation_waiter code_rotation_racing '9007199254740991' 4 &
contender_pid=$!
wait_for_blocker code_rotation_racing code_rotation_first 'The racing rotation did not wait on its company.'
printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The first code rotation could not commit.'
writer_pid=''
wait "$contender_pid" || fail 'The competing rotation did not reject its stale generation.'
contender_pid=''

if ! sql code_rotation_higher >/dev/null 2>&1 <<SQL
begin;
$rotation_helpers
do \$rotation_higher\$
declare
  entry record;
  projection jsonb;
  args jsonb;
  operation uuid := gen_random_uuid();
  locked jsonb;
  issued jsonb;
  result jsonb;
  sequence bigint;
begin
$rotation_load
  if projection #>> '{current,context,generation}' <> '3' then
    raise exception 'The committed first rotation was not current';
  end if;
  foreach sequence in array array[1, 0] loop
    begin
      perform pg_temp.code_rotation_prepare(args, projection, 'continue', operation, sequence);
      raise exception 'A nonincreasing sequence unexpectedly succeeded';
    exception when check_violation then
      null;
    end;
  end loop;

  -- Simulate a lost successful reply and a new explicit request from the
  -- original document. The private retained source is still the first one.
  locked := pg_temp.code_rotation_prepare(args, projection, 'continue', operation, 4);
  issued := pg_temp.code_rotation_candidate(locked, 't184-higher');
  begin
    perform pg_temp.code_rotation_finish(args, projection, 'continue', operation, 4,
      locked->'proofCheck' || '{"verified":true}'::jsonb,
      jsonb_set(issued, '{current,verify}', projection #> '{current,logout}'));
    raise exception 'The active rotated verifier was reused';
  exception when unique_violation then
    null;
  end;
  result := pg_temp.code_rotation_finish(args, projection, 'continue', operation, 4,
    locked->'proofCheck' || '{"verified":true}'::jsonb, issued);
  if result is distinct from projection || issued or result #>> '{current,context,generation}' <> '4'
    or result #>> '{retained,source,generation}' <> '1'
    or not exists (
      select 1 from opencharter_private.signing_code_entry_current as c
      where (c.company_id, c.flow_id, c.last_continue_sequence) = (entry.company_id, entry.flow_id, 4)
        and c.pending is null and c.retired_at is null
    )
  then
    raise exception 'The lost response retry did not keep the original source and next bundle';
  end if;
end;
\$rotation_higher\$;
commit;
SQL
then
  fail 'The lost response retry with a higher sequence did not commit.'
fi

if ! sql code_rotation_retirement >/dev/null 2>&1 <<SQL
begin;
$rotation_helpers
do \$rotation_retirement\$
declare
  entry record;
  projection jsonb;
  args jsonb;
  operation uuid := gen_random_uuid();
  locked jsonb;
  result jsonb;
  sequence bigint;
begin
$rotation_load
  foreach sequence in array array[2, 4] loop
    begin
      perform pg_temp.code_rotation_prepare(args, projection, 'continue', operation, sequence);
      raise exception 'A decreasing or repeated sequence unexpectedly succeeded';
    exception when check_violation then
      null;
    end;
  end loop;
  locked := pg_temp.code_rotation_prepare(args, projection, 'logout', operation, null);
  result := pg_temp.code_rotation_finish(args, projection, 'logout', operation, null,
    locked->'proofCheck' || '{"verified":true}'::jsonb, null);
  if result is distinct from projection || '{"retained":null}'::jsonb then
    raise exception 'Admission did not retire only the retained source';
  end if;
end;
\$rotation_retirement\$;
commit;
SQL
then
  fail 'The separately committed successor retirement did not commit.'
fi

if ! sql code_rotation_after_retirement >/dev/null 2>&1 <<SQL
begin;
$rotation_helpers
do \$rotation_after_retirement\$
declare
  entry record;
  projection jsonb;
  args jsonb;
  operation uuid := gen_random_uuid();
  locked jsonb;
  result jsonb;
begin
$rotation_load
  if projection #>> '{current,context,generation}' <> '4' or projection->'retained' <> 'null'::jsonb
    or opencharter_private.lock_initial_signing_code_entry(
      $entry_lock_args, 'logout', entry.challenge_id, 9007199254740991, projection
    )->'entry' is distinct from projection
  then
    raise exception 'Retirement lost the current generation';
  end if;
  begin
    perform pg_temp.code_rotation_prepare(args, projection, 'continue', gen_random_uuid(), 5);
    raise exception 'A retired source became eligible';
  exception when check_violation then
    null;
  end;
  -- This later operation fails in its own transaction.
  begin
    locked := pg_temp.code_rotation_prepare(args, projection, 'logout', operation, null);
    result := pg_temp.code_rotation_finish(args, projection, 'logout', operation, null,
      locked->'proofCheck' || '{"verified":true}'::jsonb, null);
    if result is distinct from projection then
      raise exception 'A retry changed the already retired source or current generation';
    end if;
    raise exception 'Synthetic successor failed' using errcode = 'OC184';
  exception when sqlstate 'OC184' then
    null;
  end;
end;
\$rotation_after_retirement\$;
rollback;
SQL
then
  fail 'The retired source or the current entry changed during subsequent work.'
fi

sql code_rotation_retained >/dev/null 2>&1 <<SQL || fail 'A later failure changed the committed retirement.'
do \$rotation_retained\$
declare
  entry record;
  projection jsonb;
  args jsonb;
begin
$rotation_load
  if projection #>> '{current,context,generation}' <> '4' or projection->'retained' <> 'null'::jsonb then
    raise exception 'The committed retirement did not persist';
  end if;
end;
\$rotation_retained\$;
SQL

echo 'Signing code rotation verified stale generations, a higher lost-response sequence, expiry after waits, and separately committed retirement.'
