#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

fail() { echo "$*" >&2; exit 1; }
[[ $# -eq 0 ]] || fail 'Usage: bash scripts/db/extraction_jobs.sh'

jobs_migration=supabase/migrations/20261201001200_document_extraction_jobs.sql
[[ -f "$jobs_migration" ]] || fail 'The extraction jobs migration is missing.'
image=public.ecr.aws/supabase/postgres:17.12.0.006
local_docker=(docker --host unix:///var/run/docker.sock)
"${local_docker[@]}" image inspect "$image" >/dev/null 2>&1 || fail "The local Docker image $image is required."

work=$(mktemp -d)
container=''
first_pid=''
cleanup() {
  local status=$?
  exec 3>&-
  if [[ -n "$container" ]] && ! "${local_docker[@]}" rm --force --volumes "$container" >/dev/null; then
    echo 'Could not remove the disposable extraction test container.' >&2
    status=1
  fi
  if [[ -n "$first_pid" ]]; then wait "$first_pid" || true; fi
  rm -r -- "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Use a fresh cluster with no network, mounts from a running stack, or application credentials.
container=$("${local_docker[@]}" run --pull=never --detach --network=none --user postgres \
  --tmpfs /tmp:rw,nosuid,nodev,size=300m,mode=1777 --entrypoint /bin/sh "$image" -ec '
    initdb -D /tmp/extraction-test -E UTF8 --locale=C -U postgres --auth-local=trust --auth-host=reject >/dev/null
    exec postgres -D /tmp/extraction-test -k /tmp -c listen_addresses="" -c shared_buffers=32MB \
      -c statement_timeout=15000 -c idle_in_transaction_session_timeout=60000 \
      -c log_statement=none -c log_min_error_statement=panic
  ')

sql() {
  local session=$1
  shift
  "${local_docker[@]}" exec -i -u postgres "$container" env PGAPPNAME="$session" PGCONNECT_TIMEOUT=5 \
    psql -XqAtw -h /tmp -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -v VERBOSITY=terse "$@"
}

ready=false
for attempt in {1..100}; do
  if sql setup -c 'select 1' </dev/null >/dev/null 2>&1; then ready=true; break; fi
  sleep 0.2
done
[[ "$ready" == true ]] || fail 'The disposable extraction database did not start.'

{
  cat <<'SQL'
create role anon;
create role authenticated;
create role service_role bypassrls;
create role supabase_auth_admin;
create schema auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, encrypted_password text);
create function auth.uid() returns uuid language sql stable as $$ select null::uuid; $$;
SQL
  for migration in supabase/migrations/*.sql; do
    if [[ "$migration" == "$jobs_migration" ]]; then break; fi
    cat "$migration"
    printf '\n'
  done
  cat scripts/db/extraction_jobs_fixture.sql
} | sql setup

sql migration < "$jobs_migration"
sql observer <<'SQL'
select extraction_fixture.require((select count(*) = 3 from public.document_extraction_jobs) and not exists (
  select 1 from public.document_versions as v
  join public.documents as d on d.company_id = v.company_id and d.id = v.document_id
  left join public.document_extraction_jobs as j on j.company_id = v.company_id and j.document_version_id = v.id
  where (d.privileged and j.document_version_id is not null)
    or (not d.privileged and (j.document_id, j.created_by, j.status, j.attempt, j.available_at)
      is distinct from (v.document_id, v.created_by, 'queued'::text, 0, v.created_at))
), 'migration backfills each eligible version exactly once and skips privileged versions');

create function extraction_fixture.require_claim(p_version text, p_actor text)
returns void language plpgsql as $$
declare
  claim jsonb := public.claim_document_extraction_job(md5('home')::uuid);
begin
  perform extraction_fixture.require(claim ->> 'company_id' = md5('home')::uuid::text
    and claim ->> 'document_id' = md5('regular')::uuid::text
    and claim ->> 'document_version_id' = md5(p_version)::uuid::text
    and claim ->> 'actor_id' = md5(p_actor)::uuid::text
    and claim ->> 'attempt' = '1'
    and (claim ->> 'lease_expires_at')::timestamptz > clock_timestamp(), 'first lease for ' || p_version);
end;
$$;
SQL
echo 'Migration queued every eligible preexisting version and skipped the privileged version.'

mkfifo "$work/first.in"
: > "$work/first.out"
sql first < "$work/first.in" > "$work/first.out" &
first_pid=$!
exec 3> "$work/first.in"
cat >&3 <<'SQL'
begin;
set local role service_role;
select extraction_fixture.require_claim('regular-v1', 'admin');
\echo ready
SQL
ready=false
for attempt in {1..100}; do
  if grep -qx ready "$work/first.out"; then ready=true; break; fi
  kill -0 "$first_pid" 2>/dev/null || break
  sleep 0.05
done
[[ "$ready" == true ]] || fail 'The first worker did not claim the oldest job.'

# Worker one still holds the row lock. A waiting claim must fail the bounded lock timeout.
sql second 3>&- <<'SQL'
set lock_timeout = '1s';
set role service_role;
select extraction_fixture.require_claim('regular-v2', 'member');
select extraction_fixture.require(public.claim_document_extraction_job(md5('home')::uuid) is null,
  'no duplicate lease while the first claim is uncommitted');
SQL

printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$first_pid"
first_pid=''

sql observer <<'SQL'
select extraction_fixture.require((
  select count(*) = 2 and bool_and(status = 'running' and attempt = 1 and lease_expires_at > clock_timestamp())
  from public.document_extraction_jobs where company_id = md5('home')::uuid
), 'both ready jobs retain one running lease after the claims commit');
SQL
echo 'The second worker claimed a different ready job while the first claim held its row lock.'
