# The network-free runner has committed the two actual T163 controls.
entry_read_context() {
  local family=$1
  cat <<SQL
  select v.company_id, f.origin, f.key_generation, f.flow_id, v.key_version, w.service_principal_id,
    v.purpose, w.challenge_id, v.expires_at, w.dispatch_deadline, w.custody_expires_at into strict entry
  from opencharter_private.signing_guest_invitations as v
  join opencharter_private.signing_initial_code_work as w using (company_id, issuance_id)
  join opencharter_private.signing_guest_code_flows as f
    on (f.company_id, f.code_operation_id, f.challenge_id) = (w.company_id, w.operation_id, w.challenge_id)
  where v.verifier = rpad('t183entry-$family', 43, 'A');
  projection := opencharter_private.read_initial_signing_code_entry(
    entry.company_id, entry.origin, entry.key_generation, entry.flow_id
  );
SQL
}

entry_lock_args='entry.company_id, entry.origin, entry.key_generation, entry.flow_id,
  entry.key_version, entry.service_principal_id, entry.purpose'
entry_grant_scope() {
  local family=$1
  cat <<SQL
(m.company_id, m.id) = (
  select t.company_id, t.reviewer_membership_id
  from opencharter_private.signing_review_terms as t
  join opencharter_private.signing_guest_invitations as v using (company_id, envelope_id, review_revision_id)
  where v.verifier = rpad('t183entry-$family', 43, 'A')
)
SQL
}

# Earlier races have passed the original invitation and volatile custody deadlines.
if ! sql code_entry_independent_deadlines >/dev/null 2>&1 <<SQL
begin;
do \$independent_deadlines\$
declare
  entry record;
  projection jsonb;
  result jsonb;
  message text;
  detail text;
  hint text;
begin
$(entry_read_context signing)
  result := opencharter_private.lock_initial_signing_code_entry(
    $entry_lock_args, 'verify', entry.challenge_id, 9007199254740991, projection
  );
  if clock_timestamp() < greatest(entry.expires_at, entry.dispatch_deadline, entry.custody_expires_at)
    or (result->>'checkedAt')::bigint < floor(extract(epoch from entry.expires_at) * 1000)::bigint
    or (result->>'checkedAt')::bigint >= (result->>'eligibleUntil')::bigint
  then
    raise exception 'The original code did not remain independently live';
  end if;
  begin
    perform opencharter_private.lock_initial_signing_code_entry(
      $entry_lock_args, 'continue', null, 9007199254740991, projection
    );
    raise exception 'An expired redemption source stayed eligible';
  exception when check_violation then
    get stacked diagnostics message = message_text, detail = pg_exception_detail, hint = pg_exception_hint;
    if (message, detail, hint) is distinct from ('Invalid signing initial code entry', '', '') then
      raise exception 'The expired redemption source did not produce fixed diagnostics';
    end if;
  end;
end;
\$independent_deadlines\$;
rollback;
SQL
then
  fail 'The original code entry did not keep expiry and custody independent.'
fi

# Prove a successful entry holds the exact reviewer grant until commit.
viewer_grant=$(entry_grant_scope viewer)
start_writer code_entry_grant_holder "
do \$held_entry\$
declare
  entry record;
  projection jsonb;
begin
$(entry_read_context viewer)
  perform opencharter_private.lock_initial_signing_code_entry(
    $entry_lock_args, 'verify', entry.challenge_id, 9007199254740991, projection
  );
end;
\$held_entry\$;" 'The worker did not lock the committed viewer entry.'

sql code_entry_grant_writer 3>&- >/dev/null 2>&1 <<SQL &
begin;
select 1 from public.memberships as m where $viewer_grant for update of m;
rollback;
SQL
contender_pid=$!
wait_for_blocker code_entry_grant_writer code_entry_grant_holder 'The exact reviewer grant was not held.'
printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The viewer entry holder could not commit.'
writer_pid=''
wait "$contender_pid" || fail 'The reviewer grant was not released at commit.'
contender_pid=''

code_entry_waiter() {
  local application=$1 family=$2 authority=$3 condition=$4 state=$5 diagnostic=$6
  sql "$application" 3>&- >/dev/null 2>&1 <<SQL
begin;
$condition
do \$waiting_entry\$
declare
  entry record;
  projection jsonb;
  authority bigint;
  message text;
  detail text;
  hint text;
begin
$(entry_read_context "$family")
  authority := $authority;
  begin
    perform opencharter_private.lock_initial_signing_code_entry(
      $entry_lock_args, 'verify', entry.challenge_id, authority, projection
    );
    raise exception 'Waiting code entry unexpectedly succeeded';
  exception when sqlstate '$state' then
    get stacked diagnostics message = message_text, detail = pg_exception_detail, hint = pg_exception_hint;
    if (message, detail, hint) is distinct from ('$diagnostic', '', '') then
      raise exception 'Waiting code entry did not produce fixed diagnostics';
    end if;
  end;
end;
\$waiting_entry\$;
rollback;
SQL
}

# Hold only the assigned row. First prove the fixed contention diagnostic,
# then let an otherwise eligible operation reach its deadline while blocked.
start_writer code_entry_flow_holder "
select 1 from opencharter_private.signing_guest_code_flows as f
join opencharter_private.signing_initial_code_work as w
  on (w.company_id, w.operation_id) = (f.company_id, f.code_operation_id)
join opencharter_private.signing_guest_invitations as v
  on (v.company_id, v.issuance_id) = (w.company_id, w.issuance_id)
where v.verifier = rpad('t183entry-viewer', 43, 'A')
for update of f;" 'The assigned viewer flow was not locked.'

code_entry_waiter code_entry_lock_timeout viewer 9007199254740991 "set local lock_timeout = '150ms';" \
  '40001' 'Signing initial code entry contention' || fail 'The flow wait did not return fixed contention diagnostics.'

code_entry_waiter code_entry_expiring viewer \
  'floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 2000' '' \
  '23514' 'Invalid signing initial code entry' &
contender_pid=$!
wait_for_blocker code_entry_expiring code_entry_flow_holder 'The expiring worker did not wait on the assigned flow.'
printf '%s\n' 'select pg_sleep(2);' 'rollback;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The flow holder did not release after the worker deadline.'
writer_pid=''
wait "$contender_pid" || fail 'The waiting code entry did not deny the expired worker authority.'
contender_pid=''

# Change only the exact reviewer's grant version while the original signer
# entry waits for that row. The caller loaded the hint before the writer commits.
signer_grant=$(entry_grant_scope signing)
start_writer code_entry_grant_changer "
update public.memberships as m set updated_at = clock_timestamp() where $signer_grant;" \
  'The signer reviewer grant version change did not acquire the row lock.'

code_entry_waiter code_entry_stale_grant signing 9007199254740991 '' \
  '23514' 'Invalid signing initial code entry' &
contender_pid=$!
wait_for_blocker code_entry_stale_grant code_entry_grant_changer 'The signer entry did not wait for the exact reviewer grant.'
printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The reviewer grant version change could not commit.'
writer_pid=''
wait "$contender_pid" || fail 'The waiting code entry did not deny the changed reviewer grant.'
contender_pid=''

echo 'Committed initial code entry kept invitation expiry and custody independent, held exact grants through commit and rejected grant drift and expiry after waits.'
