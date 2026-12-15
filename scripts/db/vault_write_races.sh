#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

fail() { echo "$*" >&2; exit 1; }
[[ $# -eq 0 ]] || fail 'Usage: bash scripts/db/vault_write_races.sh'

# Borrow the Docker container's PostgreSQL binaries and start a private, Unix-only cluster.
container="supabase_db_${OPENCHARTER_LOCAL_PROJECT_ID:-opencharter}"
local_docker=(docker --host unix:///var/run/docker.sock)
as_postgres=("${local_docker[@]}" exec -u postgres "$container")
"${as_postgres[@]}" pg_ctl --version >/dev/null 2>&1 || fail 'Start the selected local Supabase database container.'

work=$(mktemp -d)
cluster=''
cleanup() {
  local status=$?
  if [[ -n "$cluster" ]] && ! "${as_postgres[@]}" sh -ec '
    if [ -f "$1/data/postmaster.pid" ]; then
      pg_ctl -D "$1/data" -m fast -t 20 -w stop >/dev/null
    fi
    rm -r -- "$1"
  ' sh "$cluster"; then
    echo 'Could not clean up the disposable vault race cluster.' >&2
    status=1
  fi
  rm -r -- "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
cluster=$("${as_postgres[@]}" mktemp -d /tmp/opencharter-vault-races.XXXXXXXXXX)
"${as_postgres[@]}" initdb -D "$cluster/data" -E UTF8 --locale=C -U postgres \
  --auth-local=trust --auth-host=reject >/dev/null
"${as_postgres[@]}" pg_ctl -D "$cluster/data" -l /dev/null -t 20 -w start \
  -o "-p 5432 -k $cluster -c listen_addresses='' -c statement_timeout=15000 -c idle_in_transaction_session_timeout=60000" \
  >/dev/null

sql() {
  local session=$1
  shift
  "${local_docker[@]}" exec -i -u postgres "$container" env -u PGOPTIONS -u PGHOSTADDR -u PGSERVICE \
    -u PGPASSWORD -u PGPASSFILE PGAPPNAME="$session" PGCONNECT_TIMEOUT=5 \
    psql -XqAtw -h "$cluster" -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate "$@"
}

# The races use explicit actor IDs and have no Auth session.
{
  cat <<'SQL'
create role anon;
create role authenticated;
create role service_role bypassrls;
create role supabase_auth_admin;
create schema auth;
create table auth.users (
  id uuid primary key, email text, email_confirmed_at timestamptz, encrypted_password text,
  is_anonymous boolean not null default false
);
create function auth.uid() returns uuid language sql stable as $$ select null::uuid; $$;
create function auth.jwt() returns jsonb language sql stable as $$ select null::jsonb; $$;
SQL
  # Keep transaction-scoped locks through the whole migration.
  for migration in supabase/migrations/*.sql; do
    printf 'begin;\n'
    cat "$migration"
    printf '\ncommit;\n'
  done
  cat scripts/db/vault_write_races.sql
} | sql observer

start_writer() {
  mkfifo "$work/writer.in"
  sql writer < "$work/writer.in" > "$work/writer.out" &
  writer_pid=$!
  exec 3> "$work/writer.in"
  printf '%s\n' 'begin;' "$1" '\echo ready' >&3
  for attempt in {1..100}; do
    if grep -qx ready "$work/writer.out"; then return; fi
    kill -0 "$writer_pid" 2>/dev/null || break
    sleep 0.05
  done
  fail 'The writer did not finish its first statement.'
}

assert_contender_waits() {
  local contender_pid=$1
  for attempt in {1..50}; do
    if [[ $(sql observer 3>&- <<'SQL'
select exists (
  select 1 from pg_stat_activity as contender, pg_stat_activity as writer
  where contender.application_name = 'contender' and writer.application_name = 'writer'
    and writer.pid = any (pg_blocking_pids(contender.pid))
);
SQL
    ) == t ]]; then return; fi
    kill -0 "$contender_pid" 2>/dev/null || break
    sleep 0.05
  done
  fail 'The contender did not wait on the writer.'
}

commit_writer() {
  printf '%s\n' 'commit;' '\q' >&3
  exec 3>&-
  wait "$writer_pid"
  rm -- "$work/writer.in" "$work/writer.out"
}

start_writer 'set local role service_role; select vault_race.require(vault_race.initialize(1) = vault_race.candidate(1));'
sql contender 3>&- <<'SQL' &
set role service_role;
select vault_race.require(vault_race.initialize(2) = vault_race.candidate(1));
SQL
contender_pid=$!
assert_contender_waits "$contender_pid"
commit_writer
wait "$contender_pid"
sql observer -c 'select vault_race.require((select count(*) = 1 and bool_and(wrapped_key = vault_race.candidate(1)) from public.company_keys));'
echo 'Concurrent initializers returned the same stored company key.'

sql observer <<'SQL'
set role service_role;
select vault_race.require(vault_race.create_document('record-document', 'record', false) = 1);
select vault_race.require(vault_race.create_document('legal-document', 'legal', true) = 1);
SQL
start_writer "set local role service_role; select vault_race.require(vault_race.append('admin', 'record-document', 'winning-version') = 2);"
sql contender 3>&- <<'SQL' &
set role service_role;
select vault_race.require_append_error('admin', 'record-document', '23505', 'Document head changed');
SQL
contender_pid=$!
assert_contender_waits "$contender_pid"
commit_writer
wait "$contender_pid"
echo 'Only one concurrent append advanced the document head.'

start_writer "with locked as (
  select 1 from public.documents where company_id = md5('tenant')::uuid and id = md5('legal-document')::uuid for update
) select vault_race.require((select count(*) = 1 from locked));"
sql contender 3>&- <<'SQL'
set role service_role;
set lock_timeout = '250ms';
select vault_race.require_append_error('member', 'legal-document', 'P0002', 'Document unavailable');
select vault_race.require_append_error('counsel', 'legal-document', 'P0002', 'Document unavailable');
select vault_race.require_append_error('member', 'missing-document', 'P0002', 'Document unavailable');
select vault_race.require_edit_error('member', 'legal-document', 'legal-document-first', 1, 'P0002', 'Document unavailable');
SQL
commit_writer
sql observer <<'SQL'
select vault_race.require((select count(*) = 3 from public.document_versions));
select vault_race.require((select count(*) = 3 from public.events));
select vault_race.require((select document_id = md5('record-document')::uuid and version_number = 2
  from public.document_versions where id = md5('winning-version')::uuid));
select vault_race.require((select count(*) = 1 from public.events
  where kind = 'vault.document.version_appended' and payload #>> '{source,document_version_id}' = md5('winning-version')::uuid::text));
SQL
echo 'Restricted writes returned the missing-document error while the row remained locked.'

start_writer "set local role service_role;
  select vault_race.require(vault_race.edit('admin', 'record-document', 'winning-version', 1, 'winning-tag') = 2);"
sql contender 3>&- <<'SQL' &
set role service_role;
select vault_race.require_edit_error('member', 'record-document', 'winning-version', 1,
  '23505', 'Document metadata or head changed');
SQL
contender_pid=$!
assert_contender_waits "$contender_pid"
commit_writer
wait "$contender_pid"
sql observer <<'SQL'
select vault_race.require((select count(*) = 1 and bool_and(tag = 'winning-tag') from public.document_tags));
select vault_race.require((select count(*) = 1 and bool_and(payload #>> '{after,metadata_revision}' = '2'
  and payload #>> '{source,document_version_id}' = md5('winning-version')::uuid::text)
  from public.events where kind = 'vault.document.metadata_edited'));
SQL
echo 'Only one concurrent edit advanced the metadata revision and stored its tag.'

start_writer "set local role service_role;
  select vault_race.require(vault_race.append('admin', 'record-document', 'new-head', 'winning-version') = 3);"
sql contender 3>&- <<'SQL' &
begin isolation level repeatable read;
set local role service_role;
select vault_race.require_edit_error('member', 'record-document', 'winning-version', 2,
  '40001', 'could not serialize access due to concurrent update');
rollback;
SQL
contender_pid=$!
assert_contender_waits "$contender_pid"
commit_writer
wait "$contender_pid"
echo 'A version append invalidated an edit waiting with a stale repeatable-read snapshot.'

start_writer "with locked as (
  select 1 from public.companies where company_id = md5('tenant')::uuid for update
) select vault_race.require((select count(*) = 1 from locked));
update public.memberships set workspace_scopes = '{}'
  where company_id = md5('tenant')::uuid and user_id = md5('member')::uuid;"
sql contender 3>&- <<'SQL' &
set role service_role;
select vault_race.require_edit_error('member', 'record-document', 'new-head', 2, 'P0002', 'Document unavailable');
SQL
contender_pid=$!
assert_contender_waits "$contender_pid"
commit_writer
wait "$contender_pid"
echo 'A waiting edit enforced the workspace revocation after it committed.'

sql observer <<'SQL'
select vault_race.require((
  select d.metadata_revision = 2 and d.updated_at = max(e.created_at)
    and count(distinct e.created_at) = 4
    and array_agg(e.kind order by e.created_at) = array[
      'vault.document.created', 'vault.document.version_appended',
      'vault.document.metadata_edited', 'vault.document.version_appended'
    ]
  from public.documents as d
  join public.events as e on e.company_id = d.company_id and e.payload ->> 'record_id' = d.id::text
  where d.company_id = md5('tenant')::uuid and d.id = md5('record-document')::uuid
  group by d.id
));
SQL
echo 'The document timestamp matches its latest event and its event times are ordered.'
