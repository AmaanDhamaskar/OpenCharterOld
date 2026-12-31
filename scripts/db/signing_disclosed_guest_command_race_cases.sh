disclosed_helpers=$(cat supabase/tests/isolated/signing_verified_guest_session_logout.sql \
  supabase/tests/isolated/signing_disclosed_guest_command_lock.sql)
disclosed_preview='{"command":"preview","ordinal":1}'

if ! {
  printf '%s\n' '\set VERBOSITY verbose'
  cat supabase/tests/signing_disclosed_guest_command_lock.sql
  printf '%s\n' "$disclosed_helpers" 'select pg_temp.check_disclosed_controls();'
} | sql signing_disclosed_controls -f - >"$work/signing-disclosed-controls.out" 2>&1; then
  sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Guest command input line \1 SQLSTATE \2/p' \
    "$work/signing-disclosed-controls.out" >&2
  fail 'The disposable disclosed command metadata or selector controls failed.'
fi

sql signing_disclosed_isolation >/dev/null 2>&1 <<SQL ||
begin isolation level repeatable read;
$disclosed_helpers
select pg_temp.assert_disclosed_denied(null, null, 1, '25000', 'Signing disclosed guest command requires Read Committed');
commit;
SQL
  fail 'The disclosed command did not enforce Read Committed.'

start_writer signing_disclosed_peer "
$disclosed_helpers
select pg_temp.disclosed_lookup(args, '$disclosed_preview') is not null
from pg_temp.disclosed_signer_target();
select event_count
from pg_temp.disclosed_signer_target() as t
join opencharter_private.signing_guest_notice_audits as a
  on (a.company_id, a.flow_id) = ((t.args->>'company')::uuid, (t.args->>'flow')::uuid)
cross join lateral opencharter_private.append_signing_event(
  a.company_id, a.envelope_id, a.review_revision_id, 'failed', 'recipient', a.assignment_id,
  a.review_commitment, gen_random_uuid());" 'The disclosed command peer did not retain its locks.'

sql signing_disclosed_contention 3>&- >/dev/null 2>&1 <<SQL ||
begin;
set local lock_timeout = '100ms';
$disclosed_helpers
select pg_temp.disclosed_lookup(args, '$disclosed_preview') is not null
from pg_temp.guest_logout_target('viewer committed notice');
select pg_temp.assert_disclosed_denied(args, '$disclosed_preview',
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 5000,
  '40001', 'Signing disclosed guest command contention')
from pg_temp.disclosed_signer_target();
commit;
SQL
  fail 'The disclosed command did not isolate the peer flow and return fixed contention.'

disclosed_expiry_waiter() {
  sql signing_disclosed_expiry 3>&- >/dev/null 2>&1 <<SQL
$disclosed_helpers
do \$expiry\$
declare
  args jsonb;
  fresh jsonb;
  original_count integer;
  deadline bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 1500;
begin
  select t.args, t.consent_sequence into strict args, original_count
  from pg_temp.disclosed_signer_target() as t;
  perform pg_temp.assert_disclosed_denied(args, '$disclosed_preview', deadline);
  if floor(extract(epoch from clock_timestamp()) * 1000)::bigint < deadline then
    raise exception 'The waiting command did not recheck time';
  end if;
  fresh := pg_temp.disclosed_lookup(args, '$disclosed_preview');
  if (fresh #>> '{journal,count}')::integer is distinct from original_count + 1 then
    raise exception 'The waiting command did not read the current journal';
  end if;
end;
\$expiry\$;
SQL
}

disclosed_expiry_waiter &
contender_pid=$!
wait_for_blocker signing_disclosed_expiry signing_disclosed_peer 'The disclosed command did not wait on its peer.'
printf '%s\n' 'select pg_sleep(1.6);' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The disclosed peer journal append did not commit.'
writer_pid=''
wait "$contender_pid" || fail 'The waiting command did not recheck its deadline and journal.'
contender_pid=''

if ! {
  printf '%s\n' '\set VERBOSITY verbose' "$disclosed_helpers"
  cat supabase/tests/isolated/signing_disclosed_guest_command_edges.sql
} | sql signing_disclosed_edges -f - >"$work/signing-disclosed-edges.out" 2>&1; then
  sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Guest command edge input line \1 SQLSTATE \2/p' \
    "$work/signing-disclosed-edges.out" >&2
  fail 'The disclosed command deadline equality or committed signature control failed.'
fi

# An editor can update an exact membership without the company lock.
# Keep its role and scopes while advancing the version.
start_writer signing_disclosed_grant "
$disclosed_helpers
update public.memberships as m set updated_at = clock_timestamp()
from pg_temp.disclosed_signer_target() as t
where (m.company_id, m.id) = ((t.args->>'company')::uuid, t.authority_grant);" \
  'The disclosed command grant writer did not acquire the exact membership.'

disclosed_denial_waiter() {
  local app=$1 target=$2
  sql "$app" 3>&- >/dev/null 2>&1 <<SQL
$disclosed_helpers
select pg_temp.assert_disclosed_denied(args, '$disclosed_preview')
from $target;
SQL
}

disclosed_denial_waiter signing_disclosed_stale 'pg_temp.disclosed_signer_target()' &
contender_pid=$!
wait_for_blocker signing_disclosed_stale signing_disclosed_grant 'The disclosed command did not wait for the exact grant version.'
printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The exact grant version change did not commit.'
writer_pid=''
wait "$contender_pid" || fail 'The waiting command used a stale membership version.'
contender_pid=''

start_writer signing_disclosed_logout "
$disclosed_helpers
select args, gen_random_uuid() as operation
from pg_temp.guest_logout_target('viewer committed notice') \gset
select pg_temp.prepare_guest_logout(:'args', :'operation') as prepared \gset
select pg_temp.finish_guest_logout(:'args', :'operation',
  (:'prepared'::jsonb->'proofCheck') || '{\"verified\":true}'::jsonb) = '{\"status\":\"revoked\"}'::jsonb as revoked \gset
\if :revoked
\else
\quit
\endif" 'The disclosed command logout did not acquire the session locks.'

document_preparation_logout_waiter() {
  sql signing_disclosed_revoked 3>&- >/dev/null 2>&1 <<SQL
$document_preparation_helpers
select pg_temp.assert_document_denied(args, gen_random_uuid(), '$disclosed_preview',
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 5000)
from pg_temp.guest_logout_target('viewer committed notice');
select pg_temp.assert_disclosed_denied(args, '$disclosed_preview')
from pg_temp.guest_logout_target('viewer committed notice');
SQL
}

document_preparation_logout_waiter &
contender_pid=$!
wait_for_blocker signing_disclosed_revoked signing_disclosed_logout 'The document preparation did not wait for the viewer logout.'
printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The viewer logout did not commit.'
writer_pid=''
wait "$contender_pid" || fail 'The waiting preparation did not observe the committed revocation.'
contender_pid=''

echo 'Disclosed guest commands checked exact selectors, peer contention, current journal, grant versions, deadlines, committed signatures and logout.'
