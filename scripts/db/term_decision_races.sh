#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

fail() { echo "$*" >&2; exit 1; }
[[ $# -eq 0 ]] || fail 'Usage: bash scripts/db/term_decision_races.sh'

container="supabase_db_${OPENCHARTER_LOCAL_PROJECT_ID:-opencharter}"
local_docker=(docker --host unix:///var/run/docker.sock)
as_postgres=("${local_docker[@]}" exec -u postgres "$container")
"${as_postgres[@]}" pg_ctl --version >/dev/null 2>&1 || fail 'Start the selected local Supabase database container.'

work=$(mktemp -d)
cluster=''
cleanup() {
  local status=$?
  exec 3>&-
  if [[ -n "$cluster" ]] && ! "${as_postgres[@]}" sh -ec '
    if [ -f "$1/data/postmaster.pid" ]; then
      pg_ctl -D "$1/data" -m fast -t 20 -w stop >/dev/null
    fi
    rm -r -- "$1"
  ' sh "$cluster"; then
    echo 'Could not clean up the disposable term-decision cluster.' >&2
    status=1
  fi
  rm -r -- "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

cluster=$("${as_postgres[@]}" mktemp -d /tmp/opencharter-term-races.XXXXXXXXXX)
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
  cat <<'SQL'
create function vault_race.decide(p_actor text, p_document text, p_action text)
returns jsonb language sql as $$
  select public.record_document_term_decision(md5('tenant')::uuid, md5(p_actor)::uuid, md5(p_document)::uuid,
    md5(p_document || '-first')::uuid, md5(p_actor || p_document)::uuid, 0, p_action, vault_race.payload(4));
$$;

create function vault_race.expect_decision_failure(p_document text, p_sqlstate text)
returns void language plpgsql as $$
begin
  perform vault_race.decide('member', p_document, 'correct');
  raise exception 'Expected decision to fail';
exception when others then
  if sqlstate is distinct from p_sqlstate then raise; end if;
end;
$$;

set role service_role;
do $$
declare
  claim jsonb;
  document text;
begin
  perform vault_race.initialize(1);
  foreach document in array array['competing', 'stale', 'snapshot'] loop
    perform vault_race.require(vault_race.create_document(document, 'record', false) = 1);
    claim := public.claim_document_extraction_job(md5('tenant')::uuid);
    perform vault_race.require(claim ->> 'document_id' = md5(document)::uuid::text);
    perform public.complete_document_extraction_job(md5('tenant')::uuid, md5(document)::uuid,
      md5(document || '-first')::uuid, 1, 'text', 1, 1, vault_race.payload(4), vault_race.payload(4), null);
  end loop;
end;
$$;
reset role;
SQL
} | sql observer

race() {
  local write=$1 check=$2 isolation=$3 writer_pid contender_pid
  local ready=false blocked=false
  mkfifo "$work/writer.in"
  : > "$work/writer.out"
  sql writer < "$work/writer.in" > "$work/writer.out" &
  writer_pid=$!
  exec 3> "$work/writer.in"
  printf '%s\n' 'begin; set local role service_role;' "$write" '\echo ready' >&3
  for attempt in {1..100}; do
    if grep -qx ready "$work/writer.out"; then ready=true; break; fi
    kill -0 "$writer_pid" 2>/dev/null || break
    sleep 0.05
  done
  [[ "$ready" == true ]] || fail 'The writer did not finish its first statement.'

  printf '%s\n' "begin isolation level $isolation; set local role service_role;" "$check" 'rollback;' | sql contender 3>&- &
  contender_pid=$!
  for attempt in {1..50}; do
    if [[ $(sql observer 3>&- <<'SQL'
select exists (
  select 1 from pg_stat_activity as contender, pg_stat_activity as writer
  where contender.application_name = 'contender' and writer.application_name = 'writer'
    and writer.pid = any (pg_blocking_pids(contender.pid))
);
SQL
    ) == t ]]; then blocked=true; break; fi
    kill -0 "$contender_pid" 2>/dev/null || break
    sleep 0.05
  done
  [[ "$blocked" == true ]] || fail 'The contender did not wait on the writer.'

  printf '%s\n' 'commit;' '\q' >&3
  exec 3>&-
  wait "$writer_pid"
  wait "$contender_pid"
  rm -- "$work/writer.in" "$work/writer.out"
}

race "select vault_race.require(vault_race.decide('admin', 'competing', 'confirm') ->> 'action' = 'confirm');" \
  "select vault_race.expect_decision_failure('competing', '23505');" 'read committed'
race "select vault_race.require(vault_race.append('admin', 'stale', 'stale-v2') = 2);" \
  "select vault_race.expect_decision_failure('stale', 'P0002');" 'read committed'
race "select vault_race.require(vault_race.append('admin', 'snapshot', 'snapshot-v2') = 2);" \
  "select vault_race.expect_decision_failure('snapshot', '40001');" 'repeatable read'

sql observer <<'SQL'
select vault_race.require((select count(*) = 1 and bool_and(document_id = md5('competing')::uuid
  and document_version_id = md5('competing-first')::uuid and action = 'confirm' and created_by = md5('admin')::uuid)
  from public.document_term_decisions));
select vault_race.require((select count(*) = 1 from public.events where kind = 'vault.document.term_decided'));
select vault_race.require((select count(*) = 1 from public.audit_log where action = 'vault.document.term_decided'));
SQL
echo 'One concurrent decision committed. New document versions fenced both stale decision attempts.'
