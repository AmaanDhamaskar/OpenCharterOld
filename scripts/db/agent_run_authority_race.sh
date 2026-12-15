#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

fail() { echo "$*" >&2; exit 1; }
[[ $# -eq 0 ]] || fail 'Usage: bash scripts/db/agent_run_authority_race.sh'

migration=supabase/migrations/20261201004000_agent_run_authority.sql
[[ -f "$migration" ]] || fail 'The agent run authority migration is missing.'
image=public.ecr.aws/supabase/postgres:17.12.0.006
local_docker=(docker --host unix:///var/run/docker.sock)
"${local_docker[@]}" image inspect "$image" >/dev/null 2>&1 || fail 'The pinned local Supabase Postgres image is required.'

work=$(mktemp -d)
container=''
revoker_pid=''
creator_pid=''
cleanup() {
  local status=$?
  exec 3>&-
  if [[ -n "$container" ]] && ! "${local_docker[@]}" rm --force --volumes "$container" >/dev/null 2>&1; then
    echo 'Could not remove the disposable agent run test container.' >&2
    status=1
  fi
  if [[ -n "$revoker_pid" ]]; then wait "$revoker_pid" || true; fi
  if [[ -n "$creator_pid" ]]; then wait "$creator_pid" || true; fi
  rm -r -- "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# The fixture database has no network, published ports, or external connection settings.
container=$("${local_docker[@]}" run --pull=never --detach --network=none --log-driver=none --user postgres \
  --tmpfs /tmp:rw,nosuid,nodev,size=300m,mode=1777 --entrypoint /bin/sh "$image" -ec '
    initdb -D /tmp/agent-run-test -E UTF8 --locale=C -U postgres --auth-local=trust --auth-host=reject >/dev/null
    exec postgres -D /tmp/agent-run-test -k /tmp -c listen_addresses="" -c shared_buffers=32MB \
      -c statement_timeout=25000 -c idle_in_transaction_session_timeout=60000
  ' 2>/dev/null) || fail 'Could not create the disposable agent run test container.'

sql() {
  local session=$1
  shift
  "${local_docker[@]}" exec -i -u postgres "$container" env PGAPPNAME="$session" PGCONNECT_TIMEOUT=5 \
    psql -XqAtw -h /tmp -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"
}

ready=false
for attempt in {1..100}; do
  if sql setup -c 'select 1' </dev/null >/dev/null 2>&1; then ready=true; break; fi
  sleep 0.2
done
[[ "$ready" == true ]] || fail 'The disposable agent run database did not start.'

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
  for file in supabase/migrations/*.sql; do
    cat "$file" || exit 1
    printf '\n'
    if [[ "$file" == "$migration" ]]; then break; fi
  done
  cat <<'SQL'
insert into auth.users (id, email_confirmed_at)
select md5(who)::uuid, now() from unnest(array['admin', 'member']) as users(who);
insert into auth.sessions (id, user_id) values (md5('member-session')::uuid, md5('member')::uuid);
insert into public.companies (id, name) values (md5('tenant')::uuid, 'Fictional Run Company');
insert into public.memberships (id, company_id, user_id, role, workspace_scopes, updated_at)
values
  (md5('admin-grant')::uuid, md5('tenant')::uuid, md5('admin')::uuid, 'admin', '{}', '2026-01-01T00:00:00Z'),
  (md5('member-grant')::uuid, md5('tenant')::uuid, md5('member')::uuid, 'member', '{compliance}', '2026-01-01T00:00:00Z');
SQL
} 2>/dev/null | sql setup >/dev/null 2>&1 || fail 'Could not migrate or seed the disposable agent run database.'

member_claims="select set_config('request.jwt.claims', jsonb_build_object(
  'sub', md5('member')::uuid, 'role', 'authenticated', 'is_anonymous', false,
  'session_id', md5('member-session')::uuid)::text, true);"
create_run="public.create_agent_run(md5('tenant')::uuid, md5('member')::uuid,
  md5('member-grant')::uuid, '2026-01-01T00:00:00Z', 'compliance', 'compliance_obligations', md5('request')::uuid)"

sql creator -c "begin; $member_claims set local role authenticated; select run_id from $create_run; rollback;" >/dev/null 2>&1 ||
  fail 'The exact synthetic grant could not create a run in the rollback check.'

mkfifo "$work/revoker.in"
sql revoker < "$work/revoker.in" > "$work/revoker.out" 2>/dev/null &
revoker_pid=$!
exec 3> "$work/revoker.in"
# Pause after the revoker's first lock, before it can reach the membership.
printf '%s\n' 'begin;' \
  "select id from public.companies where id = md5('tenant')::uuid for update;" '\echo ready' >&3
ready=false
for attempt in {1..100}; do
  if grep -Fxq ready "$work/revoker.out"; then ready=true; break; fi
  kill -0 "$revoker_pid" 2>/dev/null || break
  sleep 0.05
done
[[ "$ready" == true ]] || fail 'The revoker did not acquire the company lock.'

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
creator_pid=$!

blocked=false
for attempt in {1..100}; do
  if [[ $(sql observer 3>&- 2>/dev/null <<'SQL'
select exists (
  select 1 from pg_stat_activity as creator, pg_stat_activity as revoker
  where creator.application_name = 'creator' and revoker.application_name = 'revoker'
    and revoker.pid = any (pg_blocking_pids(creator.pid))
);
SQL
  ) == t ]]; then blocked=true; break; fi
  kill -0 "$creator_pid" 2>/dev/null || break
  sleep 0.05
done
[[ "$blocked" == true ]] || fail 'Run creation did not wait behind the revoker.'

cat >&3 <<'SQL'
select set_config('request.jwt.claims',
  jsonb_build_object('sub', md5('admin')::uuid, 'role', 'authenticated', 'is_anonymous', false)::text, true);
set local role authenticated;
select public.revoke_membership_access(md5('tenant')::uuid, md5('member-grant')::uuid, '2026-01-01T00:00:00Z', true);
commit;
\q
SQL
exec 3>&-
wait "$revoker_pid" || fail 'The approved revocation failed while the run was waiting.'
revoker_pid=''
wait "$creator_pid" || fail 'The waiting run did not receive the expected authority denial.'
creator_pid=''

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
