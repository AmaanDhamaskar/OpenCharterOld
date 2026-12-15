#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

fail() { echo "$*" >&2; exit 1; }
[[ $# -eq 0 ]] || fail 'Usage: bash scripts/db/equity_decision_races.sh'

read_migration=supabase/migrations/20261201002100_equity_proposal_reads.sql
version_migration=supabase/migrations/20261201002200_membership_versions.sql
[[ -f "$read_migration" && -f "$version_migration" ]] || fail 'The Equity read or membership version migration is missing.'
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
    echo 'Could not remove the disposable Equity decision test container.' >&2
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
  ' 2>/dev/null) || fail 'Could not create the disposable Equity decision test container.'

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
[[ "$ready" == true ]] || fail 'The disposable Equity decision database did not start.'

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

create function equity_race.issuer(p_id text)
returns jsonb language sql immutable as $$
  select jsonb_build_object('id', p_id, 'object_type', 'ISSUER', 'legal_name', 'Fictional Equity Issuer',
    'formation_date', '2025-12-01', 'country_of_formation', 'US', 'initial_shares_authorized', '1000');
$$;
SQL
  for migration in supabase/migrations/*.sql; do
    cat "$migration"
    printf '\n'
    if [[ "$migration" == "$read_migration" ]]; then break; fi
  done
  cat scripts/db/membership_version_upgrade.sql "$version_migration"
  printf '%s\n' 'select equity_race.check_reinstated_grants(true);' 'select equity_race.check_rotated_grants();'
  for migration in supabase/migrations/*.sql; do
    [[ "$migration" > "$version_migration" ]] || continue
    cat "$migration"
    printf '\n'
    if [[ "$migration" == "$session_migration" ]]; then break; fi
  done
  cat scripts/db/equity_decision_races.sql
} 2>/dev/null | sql setup >/dev/null 2>&1 || fail 'Could not migrate or seed the disposable Equity decision database.'

sql read_isolation < scripts/db/equity_proposal_read_isolation.sql >/dev/null 2>&1 \
  || fail 'The authorized Equity proposal list did not pass at READ COMMITTED and return 25000 at REPEATABLE READ.'
echo 'Authorized Equity proposal list passed at READ COMMITTED and was denied at REPEATABLE READ.'

start_writer() {
  local mutation=${1:-} attempt
  mkfifo "$work/writer.in"
  : > "$work/writer.out"
  sql writer < "$work/writer.in" > "$work/writer.out" 2>/dev/null &
  writer_pid=$!
  exec 3> "$work/writer.in"
  printf '%s\n' 'begin;' \
    "select id from public.companies where id = md5('home')::uuid for no key update;" \
    "$mutation" '\echo ready' >&3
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

start_writer
# Every denial must finish before the writer releases its lock. A lock attempt fails with 55P03.
sql contender 3>&- >/dev/null 2>&1 <<'SQL' || fail 'An unauthorized decision did not return the expected denial before lock release.'
set lock_timeout = '500ms';
select equity_race.expect_denial('admin-request', 'foreign-admin', '42501', 'Equity decision authority unavailable');
select equity_race.expect_denial('admin-request', 'member', '42501', 'Equity decision authority unavailable');
select equity_race.expect_denial('admin-request', 'admin', '42501', 'Equity decision authority unavailable',
  p_grant => md5('reviewer-grant')::uuid);
select equity_race.expect_denial('admin-request', 'admin', '42501', 'Equity decision authority unavailable',
  p_version => equity_race.grant_version() - interval '1 microsecond');
select equity_race.expect_denial('admin-request', 'admin', '42501', 'Equity decision authority unavailable',
  p_is_anonymous => 'null'::jsonb);
SQL
finish_writer

race() {
  local label=$1 mutation=$2 check=$3 writer_setup=${4:-} blocked=false attempt
  start_writer "$writer_setup"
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

race 'changed admin grant' \
  "update public.memberships set role = 'member', workspace_scopes = array['equity'] where id = md5('reviewer-grant')::uuid;" \
  "select equity_race.expect_denial('admin-request', 'reviewer', '42501', 'Equity decision authority unavailable');"
race 'changed proposer grant' \
  "update public.memberships set workspace_scopes = array['equity', 'record'] where id = md5('member-grant')::uuid;" \
  "select equity_race.expect_denial('member-request', 'admin', '42501', 'Equity decision authority unavailable');"
race 'changed ledger revision' \
  'select equity_race.advance_ledger();' \
  "select equity_race.expect_denial('admin-request', 'admin', 'P0002', 'Equity ledger revision changed');"

sql observer >/dev/null 2>&1 <<'SQL' || fail 'The race fixtures did not retain the expected state.'
do $$
begin
  if exists (select 1 from public.equity_decisions where company_id = md5('home')::uuid)
    or exists (select 1 from public.events where company_id = md5('home')::uuid
      and kind in ('equity.proposal.approved', 'equity.proposal.rejected'))
    or exists (select 1 from public.audit_log where company_id = md5('home')::uuid
      and action in ('equity.proposal.approved', 'equity.proposal.rejected'))
    or not exists (select 1 from public.equity_postings where company_id = md5('home')::uuid and ledger_revision = 1)
  then
    raise exception 'Unexpected Equity race state';
  end if;
end;
$$;
SQL
echo 'Unauthorized decisions returned before lock release. Waiting decisions rejected changed grants and ledger revision.'

sql version_setup >/dev/null 2>&1 <<'SQL' || fail 'The membership upgrade did not preserve grants and reserve historical IDs.'
create function equity_race.expect_retired_id(p_id uuid, p_tenant text, p_actor text)
returns void language plpgsql as $$
begin
  set local role service_role;
  insert into public.memberships (id, company_id, user_id, role, updated_at)
  values (p_id, md5(p_tenant)::uuid, md5(p_actor)::uuid, 'member',
    '2100-02-03T04:05:06.123456Z');
  raise exception 'Retired ID accepted';
exception when unique_violation then
  if sqlerrm <> 'Membership grant identity already used' then raise; end if;
end;
$$;

select equity_race.expect_retired_id(md5('legacy-audit-grant')::uuid, 'legacy-tenant', 'legacy-audit');
select equity_race.expect_retired_id(md5('legacy-proposer-grant')::uuid, 'legacy-tenant', 'legacy-proposer');
select equity_race.expect_retired_id(md5('legacy-decider-grant')::uuid, 'legacy-tenant', 'legacy-decider');
select equity_race.expect_retired_id(md5('legacy-form-grant')::uuid, 'legacy-tenant', 'legacy-audit');

do $$
begin
  if not exists (select 1 from public.memberships as m
    join public.equity_proposals as p on p.company_id = m.company_id and p.proposer_membership_id = m.id
    where m.id = md5('admin-grant')::uuid and p.submission_id = md5('admin-request')::uuid
      and m.updated_at = p.proposer_membership_updated_at and m.updated_at = equity_race.grant_version())
  then
    raise exception 'Unexpected membership migration state';
  end if;
end;
$$;
SQL

floor_grant=$(sql observer -c "select id from public.memberships where company_id = md5('legacy-tenant')::uuid
  and user_id = md5('legacy-floor')::uuid;" 2>/dev/null)
[[ -n "$floor_grant" ]] || fail 'Could not resolve the rotated membership for the race fixtures.'

race 'simultaneous grant edits' '' \
  "do \$\$ declare version timestamptz; begin
    set local role service_role;
    update public.memberships set workspace_scopes = array['equity', 'record'] where id = '$floor_grant'
      returning updated_at into strict version;
    if version <> '2100-02-03T04:05:06.123457Z' then raise exception 'Concurrent version failed to advance'; end if;
  end; \$\$;" \
  "set local role service_role;
   update public.memberships set workspace_scopes = '{}' where id = '$floor_grant';"

race 'concurrent reuse of a revoked ID' '' \
  "select equity_race.expect_retired_id('$floor_grant', 'legacy-tenant', 'legacy-floor');" \
  "set local role service_role; delete from public.memberships where id = '$floor_grant';"

sql observer >/dev/null 2>&1 <<SQL || fail 'Concurrent membership changes did not retain the expected audit evidence.'
do \$\$
begin
  if exists (select 1 from public.memberships where id = '$floor_grant')
    or not exists (select 1 from opencharter_private.used_membership_ids where id = '$floor_grant')
    or (select array_agg(action order by action) from public.audit_log where resource_type = 'memberships'
      and resource_id = '$floor_grant') is distinct from array['delete', 'membership.identity.rotated', 'update', 'update']
  then
    raise exception 'Unexpected concurrent membership state';
  end if;
end;
\$\$;
SQL
echo 'Membership upgrade reserved historical IDs and invalidated stale access forms, proposals and decisions.'
echo 'Simultaneous edits advanced the version and concurrent ID reuse failed.'
