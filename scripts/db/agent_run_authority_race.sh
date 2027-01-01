#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

diagnostic_prefix=''
fail() { printf '%s%s\n' "$diagnostic_prefix" "$*" >&2; exit 1; }
suite=${1:-}
race_labels=()
if [[ $# -eq 0 ]]; then
  migration=supabase/migrations/20261201004200_agent_budget.sql
elif [[ $# -eq 1 && "$suite" == --actions ]]; then
  migration=supabase/migrations/20261201004500_agent_closure.sql
elif [[ $# -eq 1 && "$suite" == --jobs ]]; then
  migration=supabase/migrations/20261201004600_agent_jobs.sql
elif [[ $# -eq 1 && "$suite" == --invocations ]]; then
  migration=supabase/migrations/20261201004651_agent_run_invocations.sql
elif [[ $# -eq 1 && "$suite" == --inbox ]]; then
  migration=supabase/migrations/20261201004820_agent_action_receipts.sql
elif [[ $# -eq 1 && "$suite" == --decision-settlement ]]; then
  migration=supabase/migrations/20261201005150_agent_decision_settlement.sql
elif [[ $# -eq 1 && "$suite" == --sweeps ]]; then
  migration=supabase/migrations/20261201004750_sweep_events.sql
elif [[ $# -eq 1 && "$suite" == --findings ]]; then
  migration=supabase/migrations/20261201005240_finding_dismissal_reason.sql
elif [[ $# -eq 1 && "$suite" == --job-history ]]; then
  migration=supabase/migrations/20261201004900_agent_job_history.sql
elif [[ $# -eq 1 && "$suite" == --sweep-metering ]]; then
  migration=supabase/migrations/20261201005000_sweep_metering.sql
elif [[ $# -eq 1 && "$suite" == --signing-role-qualification ]]; then
  diagnostic_prefix='Signing role qualification: '
  migration=''
elif [[ $# -eq 1 && ( "$suite" == --signing-journal || "$suite" == --signing-journal-cleanup ) ]]; then
  diagnostic_prefix='Signing journal race diagnostic: '
  migration=supabase/migrations/20261201005490_signing_owner_rls.sql
  race_labels=(--label "opencharter.signing-journal-race=${TMPDIR:-/tmp}")
elif [[ $# -eq 1 && ( "$suite" == --signing-guest-limits || "$suite" == --signing-guest-limits-cleanup ) ]]; then
  diagnostic_prefix='Signing guest limit race diagnostic: '
  migration=supabase/migrations/20261201005490_signing_owner_rls.sql
  race_labels=(--label "opencharter.signing-guest-limit-race=${TMPDIR:-/tmp}")
elif [[ $# -eq 1 && ( "$suite" == --signing-member-locks || "$suite" == --signing-member-locks-cleanup ) ]]; then
  diagnostic_prefix='Signing member lock race: '
  migration=supabase/migrations/20261201005500_signing_auth_generation.sql
  race_labels=(--label "opencharter.signing-member-lock-race=${TMPDIR:-/tmp}")
elif [[ $# -eq 1 && "$suite" == --signing-invitation-claims ]]; then
  diagnostic_prefix='Signing invitation claim race: '
  migration=supabase/migrations/20261201005580_signing_guest_code_flow.sql
elif [[ $# -eq 1 && ( "$suite" == --signing-guest-starts || "$suite" == --signing-guest-starts-cleanup ||
  "$suite" == --signing-guest-starts-worker-cleanup ) ]]; then
  diagnostic_prefix='Signing guest start race: '
  migration=supabase/migrations/20261201005580_signing_guest_code_flow.sql
  race_labels=(--label "opencharter.signing-guest-start-race=${TMPDIR:-/tmp}")
else
  fail 'Usage: bash scripts/db/agent_run_authority_race.sh [--actions|--jobs|--invocations|--inbox|--sweeps|--findings|--decision-settlement|--job-history|--sweep-metering|--signing-journal|--signing-journal-cleanup|--signing-guest-limits|--signing-guest-limits-cleanup|--signing-role-qualification|--signing-invitation-claims|--signing-member-locks|--signing-member-locks-cleanup|--signing-guest-starts|--signing-guest-starts-cleanup|--signing-guest-starts-worker-cleanup]'
fi
[[ "$suite" == --signing-role-qualification || -f "$migration" ]] ||
  fail 'The final migration for this race suite is missing.'
image=public.ecr.aws/supabase/postgres:17.12.0.006
local_docker=(docker --host unix:///var/run/docker.sock)
timeout --kill-after=2s 10s "${local_docker[@]}" image inspect "$image" >/dev/null 2>&1 || fail 'The pinned local Supabase Postgres image is required.'

work=$(mktemp -d)
container=''
writer_pid=''
contender_pid=''
guest_proof_pid=''
disclosed_command_pid=''
finish_guest_proofs() {
  local read_fd=${GUEST_PROOFS[0]:-} write_fd=${GUEST_PROOFS[1]:-} status=0
  # Bash drops the coprocess descriptors if the helper has already exited.
  # Otherwise, closing its input delivers EOF. The helper has its own timeout.
  if [[ -n "$write_fd" ]]; then exec {write_fd}>&-; fi
  if [[ -n "$read_fd" ]]; then exec {read_fd}<&-; fi
  wait "$guest_proof_pid" 2>/dev/null || status=$?
  guest_proof_pid=''
  return "$status"
}
cleanup() {
  local status=$?
  exec 3>&-
  if [[ -n "$guest_proof_pid" ]]; then
    if ! finish_guest_proofs; then
      echo "The worker guest start helper did not finish during teardown." >&2
      if [[ "$status" == 0 ]]; then status=1; fi
    elif [[ "$suite" == --signing-guest-starts-worker-cleanup ]]; then
      echo "The worker guest start helper exited after pipe closure."
    fi
  fi
  if [[ -s "$work/container-id" ]]; then container=$(<"$work/container-id"); fi
  if [[ -n "$container" ]] && ! timeout --kill-after=2s 15s "${local_docker[@]}" rm --force --volumes "$container" >/dev/null 2>&1; then
    echo 'Could not remove the disposable agent run test container.' >&2
    status=1
  fi
  if [[ -n "$writer_pid" ]]; then wait "$writer_pid" || true; fi
  if [[ -n "$contender_pid" ]]; then wait "$contender_pid" || true; fi
  if [[ -n "$disclosed_command_pid" ]]; then wait "$disclosed_command_pid" || true; fi
  rm -r -- "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# The fixture database has no network, published ports, or external connection settings.
container=$(timeout --kill-after=2s 20s "${local_docker[@]}" run --pull=never --detach --cidfile "$work/container-id" \
  "${race_labels[@]}" --network=none --log-driver=none --user postgres \
  --tmpfs /tmp:rw,nosuid,nodev,size=300m,mode=1777 --entrypoint /bin/sh "$image" -ec '
    initdb -D /tmp/agent-run-test -E UTF8 --locale=C -U postgres --auth-local=trust --auth-host=reject >/dev/null
    exec postgres -D /tmp/agent-run-test -k /tmp -c listen_addresses="" -c shared_buffers=32MB \
      -c statement_timeout=25000 -c idle_in_transaction_session_timeout=60000
  ' 2>/dev/null) || fail 'Could not create the disposable agent run test container.'

sql() {
  local session=$1
  shift
  timeout --kill-after=2s 70s "${local_docker[@]}" exec -i -u postgres "$container" \
    env PGAPPNAME="$session" PGCONNECT_TIMEOUT=5 \
    psql -XqAtw -h /tmp -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"
}

ready=false
for attempt in {1..100}; do
  if sql setup -c 'select 1' </dev/null >/dev/null 2>&1; then ready=true; break; fi
  sleep 0.2
done
[[ "$ready" == true ]] || fail 'The disposable agent run database did not start.'

if [[ "$suite" == --signing-role-qualification ]]; then
  # Use the same fixture as the Supabase suite, on a local initdb superuser connection.
  result="$work/signing-role-qualification.out"
  if ! {
    cat <<'SQL'
begin;
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role authenticator nologin noinherit;
create role service_role nologin noinherit bypassrls;
SQL
    cat supabase/tests/signing_role_qualification.sql || exit 1
    printf '\nrollback;\n'
  } | sql signing-role-qualification >"$result" 2>&1; then
    sed -nE 's/^ERROR:  (Signing role qualification failed at [A-Za-z ]+ \(SQLSTATE [0-9A-Z]{5}\))$/\1/p' "$result" >&2
    fail 'Disposable PostgreSQL fixture failed.'
  fi
  grep -Fxq 'NOTICE:  Signing role qualification passed and rolled back: scoped command, shared lock, four RLS operations and denied callers' "$result" ||
    fail 'Disposable PostgreSQL did not report the complete signing role proof and rollback.'
  echo 'Signing role qualification passed and rolled back on the network-free disposable PostgreSQL runner.'

  # Reuse the read-only checker with rollback-only login fixtures in a fresh session.
  result="$work/signing-login-acl.out"
  if ! {
    cat scripts/db/signing/login_acl_qualification.sql || exit 1
    printf '\n\\set VERBOSITY verbose\n\\echo Signing login ACL empty baseline\n'
    cat scripts/db/signing/login_acl.sql || exit 1
    cat <<'SQL'
\echo Signing login ACL scoped commands
select oc_t122_test.install_commands() is null as commands_installed \gset
select set_config('opencharter.signing_login_acl_manifest',
  oc_t122_test.manifest(true)::text, true) is not null as manifest_loaded \gset
SQL
    cat scripts/db/signing/login_acl.sql || exit 1
    for scenario in {1..56}; do
      printf '\n\\echo Signing login ACL drift case %s\nsavepoint acl_drift;\n' "$scenario"
      printf 'select oc_t122_test.apply_drift(%s) is null as drift_installed \\gset\n' "$scenario"
      printf '\\set ON_ERROR_STOP off\n'
      cat scripts/db/signing/login_acl.sql || exit 1
      cat <<'SQL'
\set acl_sqlstate :SQLSTATE
\set ON_ERROR_STOP on
rollback to savepoint acl_drift;
release savepoint acl_drift;
select :'acl_sqlstate' = 'OC122' as acl_rejected \gset
\if :acl_rejected
\else
do $begin raise exception 'Signing login ACL drift did not produce the expected rejection'; end$;
\endif
SQL
    done
    cat <<'SQL'
\echo Signing login ACL restored baseline
SQL
    cat scripts/db/signing/login_acl.sql || exit 1
    cat <<'SQL'
rollback;
do $rollback$
begin
  if exists (select 1 from pg_roles where rolname::text like 'oc\_t122\_%')
    or exists (select 1 from pg_namespace where nspname in ('oc_t122_commands', 'oc_t122_test'))
    or not has_database_privilege('public', current_database(), 'TEMP')
    or not has_database_privilege('public', 'template1', 'CONNECT')
    or not has_schema_privilege('public', 'public', 'USAGE')
    or not has_schema_privilege('public', 'information_schema', 'USAGE')
    or not has_schema_privilege('public', 'pg_catalog', 'USAGE')
    or not has_function_privilege('public', 'pg_catalog.lo_create(oid)', 'EXECUTE')
    or not has_function_privilege('public', 'information_schema._pg_expandarray(anyarray)', 'EXECUTE')
    or not has_table_privilege('public', 'pg_catalog.pg_database', 'SELECT')
    or not has_table_privilege('public', 'information_schema.tables', 'SELECT')
  then
    raise exception 'Signing login ACL qualification rollback failed';
  end if;
end;
$rollback$;
\echo Signing login ACL qualification passed and rolled back.
SQL
  } | sql signing-login-acl >"$result" 2>&1; then
    sed -nE '/^Signing login ACL (empty baseline|scoped commands|drift case [0-9]{1,2}|restored baseline)$/p' "$result" |
      tail -n 1 >&2
    sed -nE 's/^ERROR:  ([0-9A-Z]{5}): .*$/Signing login ACL SQLSTATE \1/p; s/^DETAIL:  (Signing login ACL phase [a-z-]+( SQLSTATE [0-9A-Z]{5})?)$/\1/p' "$result" |
      tail -n 2 >&2
    fail 'Signing login ACL fixture failed.'
  fi
  grep -Fxq 'Signing login ACL qualification passed and rolled back.' "$result" ||
    fail 'Disposable PostgreSQL did not report the complete signing login ACL proof and rollback.'
  echo 'Signing login ACL qualification passed and rolled back on the network-free disposable PostgreSQL runner.'
  bash scripts/db/signing/login_acl_wrapper_smoke.sh
  exit
fi

{
  cat <<'SQL'
create role anon;
create role authenticated;
create role service_role bypassrls;
create role supabase_auth_admin;
create schema auth;
grant usage on schema auth to authenticated, service_role;
create table auth.users (
  id uuid primary key, email text, email_confirmed_at timestamptz, encrypted_password text,
  is_anonymous boolean not null default false, deleted_at timestamptz, banned_until timestamptz
);
create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users, not_after timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true), '')::jsonb;
$$;
create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid; $$;
SQL
  if [[ "$suite" == --signing-journal* || "$suite" == --signing-guest-limits* ||
    "$suite" == --signing-invitation-claims || "$suite" == --signing-member-locks* ||
    "$suite" == --signing-guest-starts* ]]; then
    # The signing ACL migrations reference the Supabase API role in this disposable cluster.
    printf '%s\n' 'create role authenticator nologin;'
  fi
  for file in supabase/migrations/*.sql; do
    if [[ "$suite" == --signing-invitation-claims && "$file" == "$migration" ]]; then
      break
    fi
    cat "$file" || exit 1
    printf '\n'
    if [[ "$file" == "$migration" ]]; then break; fi
  done
  if [[ "$suite" != --signing-invitation-claims && "$suite" != --signing-member-locks* &&
    "$suite" != --signing-guest-starts* ]]; then
    cat <<'SQL'
insert into auth.users (id, email_confirmed_at)
select md5(who)::uuid, now() from unnest(array['admin', 'member']) as users(who);
insert into auth.sessions (id, user_id)
select md5(who || '-session')::uuid, md5(who)::uuid from unnest(array['admin', 'member']) as users(who);
insert into public.companies (id, name) values (md5('tenant')::uuid, 'Fictional Run Company');
insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
values
  (md5('admin-grant')::uuid, md5('tenant')::uuid, md5('admin')::uuid, 'admin', '{}', '2026-01-01T00:00:00Z'),
  (md5('member-grant')::uuid, md5('tenant')::uuid, md5('member')::uuid, 'member', '{compliance}', '2026-01-01T00:00:00Z');
SQL
  fi
} 2>/dev/null | sql setup >/dev/null 2>&1 || fail 'Could not migrate or seed the disposable agent run database.'

start_writer() {
  local writer=$1 setup=$2 message=$3 attempt
  mkfifo "$work/$writer.in"
  sql "$writer" < "$work/$writer.in" > "$work/$writer.out" 2>/dev/null &
  writer_pid=$!
  exec 3> "$work/$writer.in"
  printf '%s\n' 'begin;' "$setup" '\echo ready' >&3
  for attempt in {1..100}; do
    if grep -Fxq ready "$work/$writer.out"; then return; fi
    kill -0 "$writer_pid" 2>/dev/null || break
    sleep 0.05
  done
  fail "$message"
}

wait_for_blocker() {
  local contender=$1 writer=$2 message=$3 attempt
  for attempt in {1..100}; do
    if [[ $(sql observer -v "contender=$contender" -v "writer=$writer" 3>&- 2>/dev/null <<'SQL'
select exists (
  select 1 from pg_stat_activity as contender, pg_stat_activity as writer
  where contender.application_name = :'contender' and writer.application_name = :'writer'
    and writer.pid = any (pg_blocking_pids(contender.pid))
);
SQL
    ) == t ]]; then return; fi
    kill -0 "$contender_pid" 2>/dev/null || break
    sleep 0.05
  done
  fail "$message"
}

if [[ "$suite" == --actions ]]; then
  source scripts/db/agent_action_race_cases.sh
  exit
elif [[ "$suite" == --jobs ]]; then
  source scripts/db/agent_job_race_cases.sh
  exit
elif [[ "$suite" == --invocations ]]; then
  source scripts/db/agent_invocation_race_cases.sh
  exit
elif [[ "$suite" == --inbox ]]; then
  source scripts/db/agent_inbox_read_cases.sh
  exit
elif [[ "$suite" == --decision-settlement ]]; then
  source scripts/db/agent_decision_settlement_cases.sh
  exit
elif [[ "$suite" == --sweeps ]]; then
  source scripts/db/sweep_race_cases.sh
  exit
elif [[ "$suite" == --findings ]]; then
  source scripts/db/finding_race_cases.sh
  exit
elif [[ "$suite" == --job-history ]]; then
  source scripts/db/agent_job_history_race_cases.sh
  exit
elif [[ "$suite" == --sweep-metering ]]; then
  source scripts/db/sweep_metering_race_cases.sh
  exit
elif [[ "$suite" == --signing-journal* ]]; then
  source scripts/db/signing_journal_race_cases.sh
  exit
elif [[ "$suite" == --signing-guest-limits* ]]; then
  source scripts/db/signing_guest_limit_race_cases.sh
  exit
elif [[ "$suite" == --signing-invitation-claims ]]; then
  source scripts/db/signing_invitation_claim_race_cases.sh
  if ! {
    printf '%s\n' '\set VERBOSITY verbose'
    cat supabase/tests/signing_invitation_claims.sql || exit 1
    cat supabase/tests/signing_guest_redemption_lock.sql || exit 1
    cat supabase/tests/isolated/signing_guest_redemption_lock.sql || exit 1
    cat supabase/tests/signing_invitation_code_work.sql || exit 1
    cat supabase/tests/isolated/signing_invitation_code_work.sql || exit 1
    # Qualify T161 in isolation, then exercise T162 with the T163 extension applied.
    cat "$migration" || exit 1
    cat supabase/migrations/20261201005590_signing_guest_first_code.sql || exit 1
    cat supabase/tests/signing_guest_code_flow.sql || exit 1
    cat supabase/tests/isolated/signing_guest_code_flow.sql || exit 1
    cat supabase/tests/signing_guest_first_code.sql || exit 1
    cat supabase/tests/isolated/signing_guest_first_code_calls.sql || exit 1
    cat supabase/tests/isolated/signing_guest_first_code.sql || exit 1
    cat supabase/migrations/20261201005600_signing_guest_start_projection.sql || exit 1
    cat supabase/tests/signing_guest_start_projection.sql || exit 1
    cat supabase/tests/isolated/signing_guest_start_projection.sql || exit 1
    cat supabase/tests/isolated/signing_guest_redeem_worker.sql || exit 1
    cat supabase/migrations/20261201005610_signing_initial_code_dispatch.sql || exit 1
    cat supabase/tests/signing_initial_code_dispatch.sql || exit 1
    cat supabase/tests/isolated/signing_initial_code_dispatch_calls.sql || exit 1
    cat supabase/tests/isolated/signing_initial_code_dispatch.sql || exit 1
    cat supabase/tests/isolated/signing_initial_code_settlement_legacy.sql || exit 1
    cat supabase/migrations/20261201005620_signing_initial_code_settlement.sql || exit 1
    cat supabase/tests/signing_initial_code_settlement.sql || exit 1
    cat supabase/tests/isolated/signing_initial_code_settlement_calls.sql || exit 1
    cat supabase/tests/isolated/signing_initial_code_settlement.sql || exit 1
    cat supabase/migrations/20261201005630_signing_guest_start_frame.sql || exit 1
    cat supabase/migrations/20261201005640_signing_initial_code_entry.sql || exit 1
    cat supabase/tests/signing_initial_code_entry.sql || exit 1
    cat supabase/tests/isolated/signing_initial_code_entry.sql || exit 1
    cat supabase/migrations/20261201005650_signing_code_rotation.sql || exit 1
    cat supabase/tests/signing_code_rotation.sql || exit 1
    cat supabase/tests/isolated/signing_code_rotation.sql || exit 1
    cat supabase/migrations/20261201005660_signing_code_verification_admission.sql || exit 1
    cat supabase/migrations/20261201005670_signing_code_verification_prepare.sql || exit 1
    cat supabase/tests/signing_code_verification_prepare.sql || exit 1
    cat supabase/tests/signing_code_verification_admission.sql || exit 1
    cat supabase/tests/isolated/signing_code_verification_admission.sql || exit 1
    cat supabase/tests/isolated/signing_code_verification_prepare.sql || exit 1
    cat supabase/migrations/20261201005680_signing_verified_guest_flows.sql || exit 1
    cat supabase/migrations/20261201005685_signing_code_verification_denial.sql || exit 1
    cat supabase/migrations/20261201005690_signing_code_verification_finish.sql || exit 1
    cat supabase/migrations/20261201005700_signing_verified_guest_session_lock.sql || exit 1
    cat supabase/migrations/20261201005710_signing_verified_guest_session_logout.sql || exit 1
    cat supabase/tests/signing_verified_guest_session_lock.sql || exit 1
    cat supabase/tests/signing_verified_guest_session_logout.sql || exit 1
    cat supabase/tests/signing_verified_guest_flows.sql || exit 1
    cat supabase/tests/isolated/signing_verified_guest_flows.sql || exit 1
    cat supabase/tests/signing_code_verification_denial.sql || exit 1
    cat supabase/tests/isolated/signing_code_verification_denial.sql || exit 1
    cat supabase/tests/signing_code_verification_finish.sql || exit 1
    cat supabase/tests/isolated/signing_code_verification_finish.sql || exit 1
    cat supabase/tests/isolated/signing_guest_verify_worker.sql || exit 1
    cat supabase/migrations/20261201005720_signing_pending_guest_logout.sql || exit 1
    cat supabase/migrations/20261201005730_signing_guest_notice_audit.sql || exit 1
    cat supabase/migrations/20261201005740_signing_disclosed_guest_command_lock.sql || exit 1
    cat supabase/migrations/20261201005750_signing_electronic_consent.sql || exit 1
    cat supabase/migrations/20261201005760_signing_document_preparation.sql || exit 1
    cat supabase/migrations/20261201005770_signing_document_release.sql || exit 1
    cat supabase/migrations/20261201005775_signing_draft_issuance.sql || exit 1
    cat supabase/migrations/20261201005776_signing_guest_commit_roles.sql || exit 1
    cat supabase/migrations/20261201005780_signing_standard_receipts.sql || exit 1
    cat supabase/migrations/20261201005790_signing_serial_progression.sql || exit 1
    cat supabase/tests/signing_pending_guest_logout.sql || exit 1
    cat supabase/tests/isolated/signing_pending_guest_logout.sql || exit 1
    cat supabase/tests/isolated/signing_receipt_recovery_fixture.sql || exit 1
  } | sql redemption_commit_fixture -f - >"$work/redemption_commit_fixture.out" 2>&1; then
    sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Guest redemption fixture input line \1 SQLSTATE \2/p;
      s/^psql:<stdin>:[0-9]+: ERROR:  P0001: (Signing (invitation claim|code settlement) assertion failed: [A-Za-z0-9 ,_-]+)$/\1/p' \
      "$work/redemption_commit_fixture.out" >&2
    fail 'The disposable guest redemption fixture failed.'
  fi
  sql signing_guest_start_frame_bounds <supabase/tests/isolated/signing_guest_start_frame.sql >/dev/null 2>&1 ||
    fail 'The disposable guest start frame boundary fixture failed.'
  echo 'Guest start frame verified the 1563-byte T156 handoff and 1564-byte denial in a rolled-back Repeatable Read transaction.'
  # Use a fresh backend so the helper first compiles with this setting off.
  sql signing_guest_start_frame_bounds_strings_off -c 'set standard_conforming_strings = off' -f - \
    <supabase/tests/isolated/signing_guest_start_frame.sql >/dev/null 2>&1 ||
    fail 'The disposable guest start frame boundary fixture failed with standard_conforming_strings off.'
  echo 'Guest start frame boundary checks passed in a fresh rollback-only session with standard_conforming_strings off.'
  echo 'Guest redemption, first code work and flow assignment verified both invitation families, rollback and prior commits.'
  echo 'Pending start projection verified exact signer and viewer hints, scoped denials, expiry and retirement.'
  echo 'Verified guest flow checks passed with real signer and viewer admissions on disposable PostgreSQL.'
  echo 'Code verification denial checks passed with the real preparation and deferred commit guard.'
  source scripts/db/signing_pending_guest_logout_race_cases.sh
  source scripts/db/signing_code_verification_finish_race_cases.sh
  source scripts/db/signing_guest_redemption_race_cases.sh
  source scripts/db/signing_guest_first_code_race_cases.sh
  source scripts/db/signing_initial_code_dispatch_race_cases.sh
  if ! {
    printf '%s\n' '\set VERBOSITY verbose' 'begin;'
    cat scripts/db/signing/receipt_recovery.sql || exit 1
    printf '%s\n' 'commit;'
  } | sql worker_receipt_install -f - >"$work/worker-receipt-install.out" 2>&1; then
    sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Receipt installer input line \1 SQLSTATE \2/p' \
      "$work/worker-receipt-install.out" >&2
    fail 'The isolated receipt recovery installer failed.'
  fi
  timeout --kill-after=2s 85s env -u APP_SIGNING_GUEST_KEY -u APP_SIGNING_GUEST_PROOF_KEY \
    -u APP_SIGNING_GUEST_LANDING_KEY -u NODE_OPTIONS \
    node packages/signing/src/guest-redemption/isolated-exchange.ts "$container" ||
    fail 'The disposable guest worker exchange failed.'
  source scripts/db/signing_guest_notice_race_cases.sh
  timeout --kill-after=2s 35s env -u APP_SIGNING_GUEST_KEY -u APP_SIGNING_GUEST_PROOF_KEY \
    -u APP_SIGNING_GUEST_LANDING_KEY -u NODE_OPTIONS \
    node packages/signing/src/guest-redemption/isolated-exchange.ts "$container" --notice ||
    fail 'The disposable committed notice and consent exchange failed.'
  if ! {
    printf '%s\n' '\set VERBOSITY verbose'
    cat supabase/tests/signing_electronic_consent.sql || exit 1
    cat supabase/tests/isolated/signing_electronic_consent_rls.sql || exit 1
  } | sql signing_electronic_consent_rls -f - >"$work/signing-electronic-consent-rls.out" 2>&1; then
    sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Electronic consent RLS input line \1 SQLSTATE \2/p' \
      "$work/signing-electronic-consent-rls.out" >&2
    fail 'The disposable electronic consent privilege and RLS controls failed.'
  fi
  source scripts/db/signing_document_preparation_cases.sh
  # The new races use the two T79 fixture tenants. Run them while the
  # existing races finish their waits on the separate legacy fixtures.
  (
    trap - EXIT INT TERM
    source scripts/db/signing_disclosed_guest_command_race_cases.sh
  ) &
  disclosed_command_pid=$!
  source scripts/db/signing_verified_guest_logout_race_cases.sh --active
  source scripts/db/signing_initial_code_settlement_race_cases.sh
  source scripts/db/signing_initial_code_entry_race_cases.sh
  source scripts/db/signing_code_rotation_race_cases.sh
  source scripts/db/signing_code_verification_admission_race_cases.sh
  source scripts/db/signing_code_verification_prepare_race_cases.sh
  source scripts/db/signing_verified_guest_session_race_cases.sh
  source scripts/db/signing_verified_guest_logout_race_cases.sh --historical
  source scripts/db/signing/receipt_recovery_cases.sh
  wait "$disclosed_command_pid" || fail 'The disposable disclosed command races failed.'
  disclosed_command_pid=''
  # These new tenants need their own committed credentials. Finish the
  # deadline-bound controls on the earlier tenants before issuing them.
  source scripts/db/signing_document_release_cases.sh
  source scripts/db/signing_draft_issuance_cases.sh
  source scripts/db/signing_guest_commit_roles_cases.sh
  source scripts/db/signing_standard_receipts_cases.sh
  source scripts/db/signing_director_journey_cases.sh
  exit
elif [[ "$suite" == --signing-member-locks* ]]; then
  source scripts/db/signing_member_lock_race_cases.sh
  exit
elif [[ "$suite" == --signing-guest-starts* ]]; then
  source scripts/db/signing_guest_start_race_cases.sh
  exit
fi

member_claims="select set_config('request.jwt.claims', jsonb_build_object(
  'sub', md5('member')::uuid, 'role', 'authenticated', 'is_anonymous', false,
  'session_id', md5('member-session')::uuid)::text, true);"
create_run="public.create_agent_run(md5('tenant')::uuid, md5('member')::uuid,
  md5('member-grant')::uuid, '2026-01-01T00:00:00Z', 'compliance', 'compliance_obligations', md5('request')::uuid)"

sql creator -c "begin; $member_claims set local role authenticated; select run_id from $create_run; rollback;" >/dev/null 2>&1 ||
  fail 'The exact synthetic grant could not create a run in the rollback check.'

# Pause after the revoker's first lock, before it can reach the membership.
start_writer revoker "select id from public.companies where id = md5('tenant')::uuid for update;" \
  'The revoker did not acquire the company lock.'

sql creator 3>&- >/dev/null 2>&1 <<SQL &
begin;
$member_claims
set local role authenticated;
do \$\$
begin
  perform run_id from $create_run;
  raise exception 'Stale grant created a run';
exception when insufficient_privilege then
  if sqlerrm <> 'Agent run authority unavailable' then raise; end if;
end;
\$\$;
commit;
SQL
contender_pid=$!

wait_for_blocker creator revoker 'Run creation did not wait behind the revoker.'

cat >&3 <<'SQL'
select set_config('request.jwt.claims',
  jsonb_build_object('sub', md5('admin')::uuid, 'role', 'authenticated', 'is_anonymous', false)::text, true);
set local role authenticated;
select public.revoke_membership_access(md5('tenant')::uuid, md5('member-grant')::uuid, '2026-01-01T00:00:00Z', true);
commit;
\q
SQL
exec 3>&-
wait "$writer_pid" || fail 'The approved revocation failed while the run was waiting.'
writer_pid=''
wait "$contender_pid" || fail 'The waiting run did not receive the expected authority denial.'
contender_pid=''

sql observer >/dev/null 2>&1 <<'SQL' || fail 'The revocation race left unexpected database state.'
do $$
begin
  if exists (select 1 from public.memberships where id = md5('member-grant')::uuid)
    or not exists (
      select 1 from public.audit_log where company_id = md5('tenant')::uuid
        and action = 'membership.revoke.approved' and resource_id = md5('member-grant')::uuid
        and created_by = md5('admin')::uuid
    )
    or exists (select 1 from opencharter_private.agent_runs where company_id = md5('tenant')::uuid)
  then
    raise exception 'Expected committed revocation and no agent run';
  end if;
end;
$$;
SQL
echo 'Run creation waited for the approved revocation and rejected the stale grant.'

admin_grant="md5('tenant')::uuid, md5('admin')::uuid, md5('admin-grant')::uuid, '2026-01-01T00:00:00Z',
  'compliance', 'compliance_obligations'"
admin_claims="jsonb_build_object('sub', md5('admin')::uuid, 'role', 'authenticated',
  'is_anonymous', false, 'session_id', md5('admin-session')::uuid)"
history_run=$(sql setup 2>/dev/null <<SQL
begin;
select set_config('request.jwt.claims', ($admin_claims)::text, true) as claims \gset
set local role authenticated;
select run_id from public.create_agent_run($admin_grant, md5('history-request')::uuid);
commit;
SQL
) || fail 'Could not create the synthetic history run.'
[[ "$history_run" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] ||
  fail 'The history run did not return a single run UUID.'

# Install the manifest only within the observer transaction. The second call
# exercises migration over the event already persisted by T08.
check_manifest() {
  local expected_sequence=$1 observed
  observed=$(
    {
      printf '%s\n' 'begin;'
      cat supabase/migrations/20261201004250_agent_journal_manifest.sql || exit 1
      cat <<SQL
set local role service_role;
select run_status = 'queued' and committed_last_sequence = $expected_sequence
  and through_sequence = $expected_sequence and next_after_sequence is null
  and entries = case when $expected_sequence = 0 then '[]'::jsonb else jsonb_build_array(
    jsonb_build_object('sequence', 1, 'payload_id', md5('history-payload')::uuid, 'purpose', 'checkpoint')
  ) end
from public.read_agent_run_manifest($admin_grant, '$history_run', $admin_claims, 0, null, 1);
rollback;
SQL
    } | sql observer 3>&- 2>/dev/null
  ) || fail 'The rollback-only manifest observer failed.'
  [[ "$observed" == 't' ]] || fail 'The manifest did not match the committed history snapshot.'
}

append_event="set local role service_role;
select * from public.append_agent_run_event($admin_grant, '$history_run', $admin_claims,
  1, md5('history-payload')::uuid, 'checkpoint',
  '{\"formatVersion\":1,\"nonce\":\"AAAAAAAAAAAAAAAA\",\"ciphertext\":\"\",\"tag\":\"AAAAAAAAAAAAAAAAAAAAAA\"}');"

# Keep the first receipt uncommitted until the observer sees the exact retry waiting.
start_writer appender "$append_event" 'The first history append did not reach its pause before commit.'
sql retry 3>&- > "$work/retry.out" 2>/dev/null <<SQL &
begin;
$append_event
commit;
SQL
contender_pid=$!
wait_for_blocker retry appender 'The exact history retry did not wait behind the original append.'
check_manifest 0

printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The original history append could not commit.'
writer_pid=''
wait "$contender_pid" || fail 'The waiting history retry did not return the original receipt.'
contender_pid=''

mapfile -t appender_output < "$work/appender.out"
mapfile -t retry_output < "$work/retry.out"
[[ ${#appender_output[@]} == 2 && ${#retry_output[@]} == 1 &&
  -n "${appender_output[0]}" && "${appender_output[0]}" == "${retry_output[0]}" ]] ||
  fail 'The history append and retry did not return identical single receipts.'

stored_receipt=$(sql observer -v "run_id=$history_run" 2>/dev/null <<'SQL'
select e.company_id, e.run_id, e.sequence, e.payload_id, e.purpose, r.actor_id, e.created_at
from opencharter_private.agent_run_events as e
join opencharter_private.agent_runs as r on r.company_id = e.company_id and r.id = e.run_id
where e.company_id = md5('tenant')::uuid and e.run_id = :'run_id'::uuid;
SQL
) || fail 'Could not verify the stored history event.'
[[ "$stored_receipt" == "${appender_output[0]}" ]] ||
  fail 'The history run did not retain exactly one event matching the original receipt.'
echo 'The overlapping history append returned the original receipt and retained one event.'
check_manifest 1
echo 'The journal manifest excluded the in-flight append and discovered the existing event after rollout.'

budget_run=$(sql setup 2>/dev/null <<SQL
begin;
select set_config('request.jwt.claims', ($admin_claims)::text, true) as claims \gset
set local role authenticated;
select run_id from public.create_agent_run($admin_grant, md5('budget-request')::uuid);
commit;
SQL
) || fail 'Could not create the competing synthetic budget run.'
[[ "$budget_run" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ && "$budget_run" != "$history_run" ]] ||
  fail 'The competing budget run did not return a distinct UUID.'

reserving_call="public.reserve_agent_model_call($admin_grant, '$history_run', $admin_claims,
  md5('budget-winner')::uuid, 4, 4, 100, 10, 10, 100, 100)"
competing_call="public.reserve_agent_model_call($admin_grant, '$budget_run', $admin_claims,
  md5('budget-contender')::uuid, 4, 4, 100, 10, 10, 100, 100)"

# Each run fits on its own. Hold the first receipt until a second run reaches the lock.
start_writer reserver "set local role service_role; select created from $reserving_call;" \
  'The first reservation did not reach its pause before commit.'

sql competing_reserver 3>&- >/dev/null 2>&1 <<SQL &
begin;
set local role service_role;
do \$\$
begin
  perform created from $competing_call;
  raise exception 'A competing reservation consumed the same balance';
exception when invalid_parameter_value then
  if sqlerrm <> 'Agent model monthly budget exhausted' then raise; end if;
end;
\$\$;
commit;
SQL
contender_pid=$!
wait_for_blocker competing_reserver reserver 'The competing reservation did not wait on the company budget.'

printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The original reservation could not commit.'
writer_pid=''
wait "$contender_pid" || fail 'The waiting reservation did not see the committed monthly charge.'
contender_pid=''

race_state=$(sql observer -v "first_run=$history_run" -v "second_run=$budget_run" 2>/dev/null <<'SQL'
select (select count(*) from opencharter_private.agent_model_calls
  where company_id = md5('tenant')::uuid) = 1
  and exists (select 1 from opencharter_private.agent_model_calls
    where company_id = md5('tenant')::uuid and run_id = :'first_run'::uuid
      and call_id = md5('budget-winner')::uuid and state = 'reserved' and reserved_cost_usd_micros = 100)
  and exists (select 1 from opencharter_private.agent_model_months
    where company_id = md5('tenant')::uuid and accounted_usd_micros = 100)
  and exists (select 1 from opencharter_private.agent_runs
    where company_id = md5('tenant')::uuid and id = :'first_run'::uuid and reserved_cost_usd_micros = 100)
  and exists (select 1 from opencharter_private.agent_runs
    where company_id = md5('tenant')::uuid and id = :'second_run'::uuid and reserved_cost_usd_micros = 0);
SQL
) || fail 'Could not inspect the reservation race state.'
[[ "$race_state" == t ]] || fail 'The reservation race did not leave exactly one charge and receipt.'
echo 'Competing runs serialized and only one consumed the remaining monthly balance.'
