# The verification suite immediately precedes the live logout probes.
# The historical probe runs after T206 commits retirement and observes expiry.
logout_helpers=$(cat supabase/tests/isolated/signing_verified_guest_session_logout.sql)

if [[ "$1" == --historical ]]; then
  if ! sql signing_logout_historical >"$work/signing-logout-historical.out" 2>&1 <<SQL
\set VERBOSITY verbose
$logout_helpers
begin;
select args, gen_random_uuid() as operation from pg_temp.guest_logout_target('historical') \gset
select pg_temp.prepare_guest_logout(:'args', :'operation') as prepared \gset
select pg_temp.check_guest_logout('historical', :'operation', :'prepared');
commit;
begin;
select pg_temp.assert_logout_fences('historical');
rollback;
SQL
  then
    sed -nE 's/^(psql:<stdin>:[0-9]+: )?ERROR:  ([A-Z0-9]{5}): .*$/Historical logout probe SQLSTATE \2/p' \
      "$work/signing-logout-historical.out" >&2
    fail 'Verified viewer logout did not commit after historical retirement.'
  fi
  echo 'Verified viewer logout committed after historical retirement and preserved the original signing records.'
  return
fi

if ! sql signing_logout_rollback >"$work/signing-logout-rollback.out" 2>&1 <<SQL
\set VERBOSITY verbose
$logout_helpers
select signing_verify_fixture.expected_active(
  (args->>'company')::uuid, verify_operation, (args->>'authority')::bigint) as expected
from pg_temp.guest_logout_target('signer retry') \gset
begin;
select pg_temp.check_logout_then_rollback('signer retry', 'viewer success', :'expected');
rollback;

select pg_temp.assert_logout_session_active('signer retry');
select signing_verify_fixture.expected_active(
  (args->>'company')::uuid, verify_operation, (args->>'authority')::bigint) as expected
from pg_temp.guest_logout_target('viewer success') \gset
begin;
select pg_temp.check_logout_then_rollback('viewer success', 'signer retry', :'expected');
rollback;

begin;
select pg_temp.assert_logout_session_active('viewer success');
rollback;

begin;
do \$logout_finish_expiry\$
declare
  target record;
  operation uuid := gen_random_uuid();
  cutoff bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 1000;
  args jsonb;
  prepared jsonb;
begin
  select * into strict target from pg_temp.guest_logout_target('viewer success');
  args := target.args || jsonb_build_object('authority', cutoff);
  prepared := pg_temp.prepare_guest_logout(args, operation);
  perform pg_sleep_until(to_timestamp(cutoff / 1000.0));
  perform pg_temp.assert_guest_logout_denied(args, operation, prepared->'proofCheck' || '{"verified":true}');
end;
\$logout_finish_expiry\$;
rollback;

begin;
select args, gen_random_uuid() as operation from pg_temp.guest_logout_target('signer retry') \gset
select (pg_temp.prepare_guest_logout(:'args', :'operation')->'proofCheck') || '{"verified":true}' as verdict \gset
rollback;

begin;
select pg_current_xact_id() is not null;
select pg_temp.assert_guest_logout_denied(:'args', :'operation', :'verdict');
select signing_verify_fixture.lock_session(:'args') is not null;
rollback;
SQL
then
  sed -nE 's/^(psql:<stdin>:[0-9]+: )?ERROR:  OC215: (Isolated (signer|viewer) guest logout denied at phase [a-z ]+)$/\2/p;
    s/^(psql:<stdin>:[0-9]+: )?ERROR:  ([A-Z0-9]{5}): .*$/Guest logout rollback probe SQLSTATE \2/p' \
    "$work/signing-logout-rollback.out" >&2
  fail 'Verified guest logout rollback or exact proof-binding checks failed.'
fi

if sql signing_logout_unfinished >"$work/signing-logout-unfinished.out" 2>&1 <<SQL
$logout_helpers
begin;
select pg_temp.prepare_guest_logout(args, gen_random_uuid()) is not null
from pg_temp.guest_logout_target('viewer success');
commit;
SQL
then
  fail 'A verified guest logout preparation committed without a verdict.'
fi
grep -Fq 'ERROR:  Invalid signing code entry transition' "$work/signing-logout-unfinished.out" ||
  fail 'A verified guest logout preparation failed with an unexpected diagnostic.'

# An already admitted open-notice operation owns the T206 lock set. A
# waiting logout must observe the elapsed workload deadline after it can lock.
start_writer signing_logout_notice "
$logout_helpers
select signing_verify_fixture.lock_session(args) is not null from pg_temp.guest_logout_target('viewer success');" \
  'The verified notice did not acquire the viewer session locks.'

logout_expiry_waiter() {
  sql signing_logout_expiry 3>&- >/dev/null 2>&1 <<SQL
$logout_helpers
begin;
do \$logout_expiry\$
declare
  target record;
  cutoff bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 1500;
begin
  select * into strict target from pg_temp.guest_logout_target('viewer success');
  perform pg_temp.assert_guest_logout_denied(target.args || jsonb_build_object('authority', cutoff),
    gen_random_uuid(), null, true);
  if floor(extract(epoch from clock_timestamp()) * 1000)::bigint < cutoff then
    raise exception 'The verified logout did not wait for expiry';
  end if;
  perform signing_verify_fixture.lock_session(target.args);
end;
\$logout_expiry\$;
rollback;
SQL
}
logout_expiry_waiter &
contender_pid=$!
wait_for_blocker signing_logout_expiry signing_logout_notice 'The verified logout did not wait behind notice admission.'
printf '%s\n' 'select pg_sleep(2);' 'rollback;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The verified viewer notice locker failed.'
writer_pid=''
wait "$contender_pid" || fail 'The waiting verified guest logout did not recheck its deadline.'
contender_pid=''

# The signer logout owns the locks before the concurrent notice request.
# After commit the waiter sees the revoked session in a fresh statement.
start_writer signing_logout_writer "
$logout_helpers
select args, gen_random_uuid() as operation from pg_temp.guest_logout_target('signer retry') \gset
select pg_temp.prepare_guest_logout(:'args', :'operation') as prepared \gset" \
  'The signer logout could not prepare under the verified session locks.'

logout_notice_waiter() {
  sql signing_logout_notice_waiter 3>&- >/dev/null 2>&1 <<SQL
$logout_helpers
begin;
select signing_verify_fixture.assert_session_denied(args)
from pg_temp.guest_logout_target('signer retry');
select pg_temp.assert_logout_fences('signer retry');
select signing_verify_fixture.lock_session(args) is not null
from pg_temp.guest_logout_target('viewer success');
rollback;
SQL
}
logout_notice_waiter &
contender_pid=$!
wait_for_blocker signing_logout_notice_waiter signing_logout_writer 'Verified notice did not wait behind the exact logout.'
cat >&3 <<'SQL'
select pg_temp.check_guest_logout('signer retry', :'operation', :'prepared');
commit;
\q
SQL
exec 3>&-
wait "$writer_pid" || fail 'The signer logout did not commit.'
writer_pid=''
wait "$contender_pid" || fail 'Verified notice did not observe committed logout or independent flow authority.'
contender_pid=''

echo 'Verified logout checked both guest families, verdict binding, rollback, expiry under contention and isolated committed revocation.'
