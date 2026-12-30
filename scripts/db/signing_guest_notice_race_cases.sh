# The T199 worker exchange has committed both qualified verification fixtures.
notice_helpers=$(cat supabase/tests/isolated/signing_verified_guest_session_logout.sql \
  supabase/tests/isolated/signing_guest_notice_audit.sql)

if ! sql signing_notice_probes >"$work/signing-notice-probes.out" 2>&1 <<SQL
\set VERBOSITY verbose
$notice_helpers
select pg_temp.seed_guest_notice_documents();
begin;
select pg_temp.check_guest_notice_denials('signer retry', 'viewer success',
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 10000);
rollback;
begin;
select pg_temp.check_guest_notice_denials('viewer success', 'signer retry',
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 10000);
rollback;

select args, verify_operation, gen_random_uuid() as operation,
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 10000 as deadline
from pg_temp.guest_logout_target('signer retry') \gset
select signing_verify_fixture.session_snapshot((:'args'::jsonb->>'company')::uuid, :'verify_operation') as snapshot \gset
begin;
select pg_temp.prepare_guest_notice(:'args', :'operation', :'deadline') as prepared \gset
select pg_temp.guest_notice_verdict(:'prepared') as old_verdict \gset
select pg_temp.record_guest_notice(:'args', :'operation', :'deadline', :'prepared');
rollback;

begin;
select pg_current_xact_id() is not null;
select pg_temp.assert_guest_notice_denied(:'args', :'operation', :'deadline', :'old_verdict');
select not exists (select 1 from opencharter_private.signing_guest_notice_audits)
  and signing_verify_fixture.session_snapshot((:'args'::jsonb->>'company')::uuid, :'verify_operation') = :'snapshot'::jsonb
  as intact \gset
\if :intact
\else
    select 1 / 0;
\endif
rollback;

begin;
select floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 1000 as short_deadline, gen_random_uuid() as short_op \gset
select pg_temp.prepare_guest_notice(:'args', :'short_op', :'short_deadline') as prepared \gset
select pg_sleep_until(to_timestamp(:'short_deadline'::bigint / 1000.0));
select pg_temp.assert_guest_notice_denied(:'args', :'short_op', :'short_deadline', pg_temp.guest_notice_verdict(:'prepared'));
rollback;

begin;
select gen_random_uuid() as operation, floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 10000 as deadline \gset
select pg_temp.prepare_guest_notice(:'args', :'operation', :'deadline') as prepared \gset
select pg_temp.record_guest_notice(:'args', :'operation', :'deadline', :'prepared');
commit;

begin;
select pg_temp.assert_guest_notice_committed(:'args', :'verify_operation', :'operation', :'snapshot',
  pg_temp.guest_notice_verdict(:'prepared'));
rollback;
SQL
then
  sed -nE 's/^(psql:<stdin>:[0-9]+: )?ERROR:  ([A-Z0-9]{5}): .*$/Guest notice probe SQLSTATE \2/p' \
    "$work/signing-notice-probes.out" >&2
  fail 'The isolated notice proof, rollback or exact signer audit failed.'
fi

if sql signing_notice_unfinished >"$work/signing-notice-unfinished.out" 2>&1 <<SQL
$notice_helpers
begin;
select pg_temp.prepare_guest_notice(args, gen_random_uuid(),
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 10000) is not null
from pg_temp.guest_logout_target('viewer success');
commit;
SQL
then
  fail 'A verified guest notice preparation committed without a verdict.'
fi
grep -Fq 'ERROR:  Invalid signing code entry transition' "$work/signing-notice-unfinished.out" ||
  fail 'An unfinished notice returned an unexpected diagnostic.'

# Logout holds the original ordered locks. The concurrent notice must
# check its deadlines after waiting, even if the logout rolls back.
start_writer signing_notice_logout "
$notice_helpers
select args, gen_random_uuid() as operation from pg_temp.guest_logout_target('viewer success') \gset
select pg_temp.prepare_guest_logout(:'args', :'operation') as prepared \gset" \
  'The isolated logout could not acquire the viewer locks before notice.'
notice_expiry_waiter() {
  sql signing_notice_expiry 3>&- >/dev/null 2>&1 <<SQL
$notice_helpers
begin;
do \$notice_expiry\$
declare
  args jsonb;
  cutoff bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 1500;
begin
  select t.args into strict args from pg_temp.guest_logout_target('viewer success') as t;
  perform pg_temp.assert_guest_notice_denied(args || jsonb_build_object('authority', cutoff), gen_random_uuid(), cutoff);
  if floor(extract(epoch from clock_timestamp()) * 1000)::bigint < cutoff then
    raise exception 'The guest notice did not wait for its deadline';
  end if;
  perform signing_verify_fixture.lock_session(args);
end;
\$notice_expiry\$;
rollback;
SQL
}
notice_expiry_waiter &
contender_pid=$!
wait_for_blocker signing_notice_expiry signing_notice_logout 'The notice request did not wait behind logout.'
printf '%s\n' 'select pg_sleep(2);' 'rollback;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The isolated viewer logout rollback failed.'
writer_pid=''
wait "$contender_pid" || fail 'The waiting notice request did not recheck expiry.'
contender_pid=''

# Hold the notice locks before a second admission with the same live
# session. The second transaction must see the committed audit and deny.
start_writer signing_notice_winner "
$notice_helpers
select args, verify_operation, gen_random_uuid() as operation,
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 15000 as deadline
from pg_temp.guest_logout_target('viewer success') \gset
select signing_verify_fixture.session_snapshot((:'args'::jsonb->>'company')::uuid, :'verify_operation') as snapshot \gset
select pg_temp.prepare_guest_notice(:'args', :'operation', :'deadline') as prepared \gset" \
  'The viewer notice winner did not prepare.'
notice_duplicate_waiter() {
  sql signing_notice_duplicate 3>&- >/dev/null 2>&1 <<SQL
$notice_helpers
begin;
select pg_temp.assert_guest_notice_denied(args, gen_random_uuid(),
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 15000)
from pg_temp.guest_logout_target('viewer success');
select signing_verify_fixture.lock_session(args) is not null from pg_temp.guest_logout_target('viewer success');
rollback;
SQL
}
notice_duplicate_waiter &
contender_pid=$!
wait_for_blocker signing_notice_duplicate signing_notice_winner 'The second notice did not wait behind the first.'
cat >&3 <<'SQL'
select pg_temp.record_guest_notice(:'args', :'operation', :'deadline', :'prepared');
commit;
begin;
select pg_temp.assert_guest_notice_committed(:'args', :'verify_operation', :'operation', :'snapshot',
  pg_temp.guest_notice_verdict(:'prepared'));
rollback;
\q
SQL
exec 3>&-
wait "$writer_pid" || fail 'The isolated viewer notice winner did not commit its exact audit.'
writer_pid=''
wait "$contender_pid" || fail 'The concurrent notice did not observe its committed predecessor.'
contender_pid=''

if ! {
  printf '%s\n' '\set VERBOSITY verbose' 'begin;'
  cat supabase/tests/signing_guest_notice_audit.sql || exit 1
  printf '%s\n' "$notice_helpers" 'savepoint notice_rls_fixture;' 'select pg_temp.assert_guest_notice_rls();' \
    'rollback to savepoint notice_rls_fixture;'
  cat supabase/tests/signing_guest_notice_audit.sql || exit 1
  printf '%s\n' 'rollback;'
} | sql signing_notice_rls -f - >"$work/signing-notice-rls.out" 2>&1; then
  sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Guest notice RLS input line \1 SQLSTATE \2/p' \
    "$work/signing-notice-rls.out" >&2
  fail 'Isolated notice audit ACL, owner, tenant or RLS controls failed.'
fi

echo 'Guest notice audit checked both committed families, exact checkpoints and permissions, rollback, replay, expiry, logout contention and tenant RLS.'
