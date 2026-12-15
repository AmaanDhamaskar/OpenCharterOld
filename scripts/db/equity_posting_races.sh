#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

fail() { echo "$*" >&2; exit 1; }
[[ $# -eq 0 ]] || fail 'Usage: bash scripts/db/equity_posting_races.sh'

session_migration=supabase/migrations/20261201002800_equity_rpc_session.sql
[[ -f "$session_migration" ]] || fail 'The Equity RPC session migration is missing.'
image=public.ecr.aws/supabase/postgres:17.12.0.006
local_docker=(docker --host unix:///var/run/docker.sock)
"${local_docker[@]}" image inspect "$image" >/dev/null 2>&1 || fail "The local Docker image $image is required."

work=$(mktemp -d)
container=''
writer_pid=''
contender_pid=''
cleanup() {
  local status=$?
  exec 3>&-
  if [[ -n "$container" ]] && ! "${local_docker[@]}" rm --force --volumes "$container" >/dev/null 2>&1; then
    echo 'Could not remove the disposable Equity posting test container.' >&2
    status=1
  fi
  if [[ -n "$writer_pid" ]]; then wait "$writer_pid" || true; fi
  if [[ -n "$contender_pid" ]]; then wait "$contender_pid" || true; fi
  rm -r -- "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Use only a new container, a private Unix socket, and synthetic fixtures.
container=$("${local_docker[@]}" run --pull=never --detach --network=none --log-driver=none --user postgres \
  --tmpfs /tmp:rw,nosuid,nodev,size=300m,mode=1777 --entrypoint /bin/sh "$image" -ec '
    initdb -D /tmp/equity-test -E UTF8 --locale=C -U postgres --auth-local=trust --auth-host=reject >/dev/null
    exec postgres -D /tmp/equity-test -k /tmp -c listen_addresses="" -c shared_buffers=32MB \
      -c statement_timeout=25000 -c idle_in_transaction_session_timeout=60000
  ' 2>/dev/null) || fail 'Could not create the disposable Equity posting test container.'

sql() {
  local session=$1
  shift
  "${local_docker[@]}" exec -i -u postgres "$container" env PGAPPNAME="$session" PGCONNECT_TIMEOUT=5 \
    psql -XqAtw -h /tmp -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate "$@"
}

ready=false
for attempt in {1..100}; do
  if sql setup -c 'select 1' </dev/null >/dev/null 2>&1; then ready=true; break; fi
  sleep 0.2
done
[[ "$ready" == true ]] || fail 'The disposable Equity posting database did not start.'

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
  is_anonymous boolean not null default false
);
create function auth.jwt() returns jsonb language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true), '')::jsonb;
$$;
create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid; $$;
create schema equity_race;

SQL
  for migration in supabase/migrations/*.sql; do
    cat "$migration"
    printf '\n'
    if [[ "$migration" == "$session_migration" ]]; then break; fi
  done
  cat scripts/db/equity_posting_races.sql
} 2>/dev/null | sql setup >/dev/null 2>&1 || fail 'Could not migrate or seed the disposable Equity posting database.'

start_writer() {
  local attempt
  mkfifo "$work/writer.in"
  : > "$work/writer.out"
  sql writer < "$work/writer.in" > "$work/writer.out" 2>/dev/null &
  writer_pid=$!
  exec 3> "$work/writer.in"
  printf '%s\n' 'begin;' \
    "do \$\$ begin perform 1 from public.companies where id = md5('home')::uuid for no key update; end \$\$;" \
    '\echo ready' >&3
  for attempt in {1..100}; do
    if rg -qx ready "$work/writer.out"; then return; fi
    kill -0 "$writer_pid" 2>/dev/null || break
    sleep 0.05
  done
  fail 'The writer did not reach its pause before commit.'
}

finish_writer() {
  printf '%s\n' 'commit;' '\q' >&3
  exec 3>&-
  wait "$writer_pid" || fail 'The writer could not commit.'
  writer_pid=''
  rm -- "$work/writer.in" "$work/writer.out"
}

race() {
  local label=$1 mutation=$2 check=$3 blocked=false attempt
  start_writer
  sql contender -c "$check" 3>&- >/dev/null 2>&1 &
  contender_pid=$!
  for attempt in {1..100}; do
    if [[ $(sql observer 3>&- 2>/dev/null <<'SQL'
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
  [[ "$blocked" == true ]] || fail "The contender did not wait for the writer during $label."

  # The writer may change state again after the contender is known to be waiting.
  printf '%s\n' "$mutation" >&3
  finish_writer
  wait "$contender_pid" || fail "The waiting contender failed during $label."
  contender_pid=''
}

sql isolation >/dev/null 2>&1 <<'SQL' || fail 'Posting did not deny REPEATABLE READ.'
begin isolation level repeatable read;
select equity_race.expect_denial('first', '25000');
rollback;
SQL

start_writer
sql contender 3>&- >/dev/null 2>&1 <<'SQL' || fail 'Foreign authority was not denied before the company lock released.'
set lock_timeout = '500ms';
select equity_race.expect_denial('first', '42501', 'foreign');
SQL
finish_writer

race 'simultaneous consumption of one approval' \
  "insert into equity_race.committed_receipts values ('first', equity_race.commit_posting('first'));" \
  "select equity_race.expect_same_receipt('first');"

sql setup >/dev/null 2>&1 <<'SQL' || fail 'Could not prepare approvals for the next revision.'
select equity_race.expect_denial('competing-approval', 'P0002');
select equity_race.prepare('second', 1);
select equity_race.prepare('stale-revision', 1);
SQL

race 'revision advanced under the lock' \
  "insert into equity_race.committed_receipts values ('second', equity_race.commit_posting('second'));" \
  "select equity_race.expect_denial('stale-revision', 'P0002');"

sql setup >/dev/null 2>&1 <<'SQL' || fail 'Could not recover the advanced-head receipt or prepare the next approval.'
select equity_race.expect_same_receipt('first', true);
select equity_race.prepare('changed-proposer', 2);
SQL

race 'proposer grant advanced under the lock' \
  "update public.memberships set workspace_scopes = array['equity', 'record'] where id = md5('member-grant')::uuid;" \
  "select equity_race.expect_denial('changed-proposer', '42501');"

sql setup -c "select equity_race.prepare('changed-approver', 2);" >/dev/null 2>&1 \
  || fail 'Could not prepare an approval with the new proposer grant.'

race 'approver grant advanced under the lock' \
  "update public.memberships set workspace_scopes = array['record'] where id = md5('admin-grant')::uuid;" \
  "select equity_race.expect_denial('changed-approver', '42501');"

sql observer >/dev/null 2>&1 <<'SQL' || fail 'Unexpected posting, OCF, event or audit state after contention.'
do $$
declare
  home constant uuid := md5('home')::uuid;
begin
  if (select array_agg(o.ocf_id order by o.ledger_revision) from public.ocf_objects as o
      where o.company_id = home) is distinct from array['first', 'second'] then
    raise exception 'Unexpected posted objects';
  end if;
  if (select count(*) from public.equity_postings where company_id = home) <> 2
    or (select count(*) from public.events where company_id = home and kind = 'equity.posting.committed') <> 2
    or (select count(*) from public.audit_log where company_id = home and action = 'equity.posting.committed') <> 2 then
    raise exception 'Unexpected number of postings or evidence records';
  end if;
end;
$$;
SQL
echo 'Concurrent consumption produced one receipt and one posting. Waiting writes rejected stale state and grants.'
