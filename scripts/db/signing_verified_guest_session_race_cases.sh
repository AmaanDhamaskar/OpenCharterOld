# Reuse the T198 winner's committed viewer session. Commit the pending
# source retirement on the disposable cluster, then roll back lookup probes.
verified_session_fixture=$(cat <<'SQL'
create function pg_temp.verified_session_target()
returns table (args jsonb, operation_id uuid, challenge_id uuid, code_operation_id uuid,
  issuance_command_id uuid, admission_invalidated boolean, historical_until bigint, session_until bigint)
language sql stable as $$
  select jsonb_build_object(
    'company', g.company_id, 'origin', f.origin, 'proofKeyGeneration', p.proof_key_generation,
    'flow', g.flow_id, 'credentialKeyVersion', p.credential_key_version, 'principal', p.service_principal_id,
    'purpose', p.purpose, 'command', 'open-notice', 'session', g.session_id, 'authority', p.authority_expires_at_ms),
    g.operation_id, g.challenge_id, w.operation_id, w.issuance_command_id, a.invalidated,
    greatest(a.expires_at_ms, f.bundle_expires_at_ms, floor(extract(epoch from v.expires_at) * 1000)::bigint,
      floor(extract(epoch from h.expires_at) * 1000)::bigint),
    (extract(epoch from s.expires_at) * 1000)::bigint
  from opencharter_private.signing_verified_guest_flows as g
  join opencharter_private.signing_code_verification_preparations as p
    on (p.company_id, p.operation_id) = (g.company_id, g.operation_id)
  join opencharter_private.signing_guest_code_flows as f
    on (f.company_id, f.flow_id) = (g.company_id, g.flow_id)
  join opencharter_private.signing_initial_code_work as w
    on (w.company_id, w.challenge_id, w.operation_id) = (f.company_id, f.challenge_id, f.code_operation_id)
  join opencharter_private.signing_code_verification_admissions as a
    on (a.company_id, a.operation_id) = (g.company_id, g.operation_id)
  join opencharter_private.signing_guest_sessions as s
    on (s.company_id, s.id) = (g.company_id, g.session_id)
  join opencharter_private.signing_guest_challenges as h
    on (h.company_id, h.id) = (g.company_id, g.challenge_id)
  join opencharter_private.signing_guest_invitations as v
    on (v.company_id, v.verifier) = (h.company_id, h.invitation_verifier)
  where v.verifier = rpad('t195entry-verified-first-slot', 43, 'A');
$$;
SQL
)

if ! sql signing_session_retire >"$work/verified-session-retire.out" 2>&1 <<SQL
\set VERBOSITY verbose
begin;
$verified_session_fixture
do \$retire\$
declare
  target record;
begin
  select * into strict target from pg_temp.verified_session_target();
  if target.admission_invalidated or target.historical_until >= target.session_until then
    raise exception 'The isolated verification did not leave a live session and intact admission' using errcode = 'OC207';
  end if;
  perform pg_sleep_until(to_timestamp(target.historical_until / 1000.0));
  perform opencharter_private.retire_invalidated_signing_code_source(
    (target.args->>'company')::uuid, (target.args->>'flow')::uuid, target.challenge_id,
    target.code_operation_id, target.issuance_command_id, (target.args->>'principal')::uuid);
end;
\$retire\$;
commit;
SQL
then
  sed -nE 's/^(psql:<stdin>:[0-9]+: )?ERROR:  ([A-Z0-9]{5}): .*$/Verified session retirement probe SQLSTATE \2/p' \
    "$work/verified-session-retire.out" >&2
  fail 'The isolated retirement of the historical pending admission did not commit.'
fi

if ! sql signing_session_historical >"$work/verified-session-historical.out" 2>&1 <<SQL
\set VERBOSITY verbose
begin;
$verified_session_fixture
do \$historical\$
declare
  target record;
  company uuid;
  before_lookup jsonb;
  checked jsonb;
begin
  select * into strict target from pg_temp.verified_session_target();
  if not target.admission_invalidated then
    raise exception 'The isolated lookup did not observe the committed retirement' using errcode = 'OC209';
  end if;
  company := (target.args->>'company')::uuid;
  before_lookup := signing_verify_fixture.session_snapshot(company, target.operation_id);
  checked := signing_verify_fixture.lock_session(target.args);
  if (checked->>'checkedAt')::bigint < target.historical_until
    or (checked #>> '{state,session,expiresAt}')::bigint is distinct from target.session_until
    or signing_verify_fixture.completed(company, target.operation_id)->>'outcome' is distinct from 'session_created'
    or before_lookup is null
    or signing_verify_fixture.session_snapshot(company, target.operation_id) is distinct from before_lookup
  then
    raise exception 'The isolated session did not preserve the historical success' using errcode = 'OC208';
  end if;
end;
\$historical\$;
rollback;
SQL
then
  sed -nE 's/^(psql:<stdin>:[0-9]+: )?ERROR:  ([A-Z0-9]{5}): .*$/Verified session historical probe SQLSTATE \2/p' \
    "$work/verified-session-historical.out" >&2
  fail 'The verified session did not survive pending-source retirement and the historical deadlines.'
fi

start_writer signing_session_locker "
$verified_session_fixture
select 1 from opencharter_private.signing_guest_sessions as s
join pg_temp.verified_session_target() as t
  on (s.company_id, s.id) = ((t.args->>'company')::uuid, (t.args->>'session')::uuid)
for update of s;" 'The isolated verified session locker did not acquire the session row.'

sql signing_session_timeout 3>&- >/dev/null 2>&1 <<SQL || fail 'The verified session did not surface fixed contention diagnostics.'
begin;
$verified_session_fixture
set local lock_timeout = '100ms';
do \$session_timeout\$
declare
  target record;
  detail text;
  hint text;
begin
  select * into strict target from pg_temp.verified_session_target();
  perform signing_verify_fixture.lock_session(target.args);
  raise exception 'The isolated verified session ignored lock contention';
exception when serialization_failure then
  get stacked diagnostics detail = pg_exception_detail, hint = pg_exception_hint;
  if (sqlerrm, detail, hint) is distinct from ('Signing verified guest session contention', '', '') then
    raise exception 'The isolated verified session timeout did not use fixed diagnostics';
  end if;
end;
\$session_timeout\$;
rollback;
SQL

verified_session_waiter() {
  sql signing_session_waiter 3>&- >/dev/null 2>&1 <<SQL
begin;
$verified_session_fixture
do \$session_waiter\$
declare
  target record;
  cutoff bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 1500;
begin
  select * into strict target from pg_temp.verified_session_target();
  perform signing_verify_fixture.assert_session_denied(target.args || jsonb_build_object('authority', cutoff));
  if floor(extract(epoch from clock_timestamp()) * 1000)::bigint < cutoff then
    raise exception 'The isolated session denial preceded its authority cutoff';
  end if;
  -- The same rows still resolve under a live workload deadline.
  perform signing_verify_fixture.lock_session(target.args);
end;
\$session_waiter\$;
rollback;
SQL
}

verified_session_waiter &
contender_pid=$!
wait_for_blocker signing_session_waiter signing_session_locker 'The verified session waiter did not contend for the exact session.'
printf '%s\n' 'select pg_sleep(2);' 'rollback;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The isolated verified session locker did not roll back.'
writer_pid=''
wait "$contender_pid" || fail 'The isolated verified session did not recheck authority expiry after waiting.'
contender_pid=''

sql signing_session_isolation -c 'begin isolation level repeatable read' \
  -c 'select opencharter_private.lock_verified_signing_guest_session(null, null, null, null, null, null, null, null, null, null)' \
  >"$work/session-isolation.out" 2>&1 &&
  fail 'The isolated verified session accepted Repeatable Read.'
grep -Fq 'Signing verified guest session requires Read Committed' "$work/session-isolation.out" ||
  fail 'The isolated verified session Repeatable Read denial was unexpected.'

echo 'Verified session locks survived committed pending-source retirement, preserved independent expiry and used fixed diagnostics.'
