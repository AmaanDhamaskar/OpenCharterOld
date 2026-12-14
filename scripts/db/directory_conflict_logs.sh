#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

fail() { echo "$*" >&2; exit 1; }
[[ $# -eq 0 ]] || fail 'Usage: bash scripts/db/directory_conflict_logs.sh'

conflict_migration=supabase/migrations/20261201001300_directory_conflicts.sql
[[ -f "$conflict_migration" ]] || fail 'The directory conflict migration is missing.'
image=public.ecr.aws/supabase/postgres:17.12.0.006
local_docker=(docker --host unix:///var/run/docker.sock)
"${local_docker[@]}" image inspect "$image" >/dev/null 2>&1 || fail "The local Docker image $image is required."

container=''
cleanup() {
  if [[ -n "$container" ]] && ! "${local_docker[@]}" rm --force --volumes "$container" >/dev/null 2>&1; then
    fail 'Could not remove the disposable directory test container.'
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Keep all server diagnostics in a private tmpfs with no host mounts or Docker log stream.
container=$("${local_docker[@]}" run --pull=never --detach --network=none --log-driver=none --user postgres \
  --tmpfs /tmp:rw,nosuid,nodev,size=300m,mode=1777 --entrypoint /bin/sh "$image" -ec '
    umask 077
    initdb -D /tmp/directory-test -E UTF8 --locale=C -U postgres --auth-local=trust --auth-host=reject >/dev/null 2>&1
    exec postgres -D /tmp/directory-test -k /tmp -c listen_addresses="" -c shared_buffers=32MB \
      -c statement_timeout=15000 -c log_line_prefix="%a " -c log_error_verbosity=default \
      -c log_min_messages=warning -c log_min_error_statement=error -c log_statement=none \
      -c log_parameter_max_length_on_error=0 -c log_parameter_max_length=0 >/tmp/directory-test.log 2>&1
  ' 2>/dev/null) || fail 'Could not create the disposable directory test container.'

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
[[ "$ready" == true ]] || fail 'The disposable directory database did not start.'

{
  cat <<'SQL'
create role anon;
create role authenticated;
create role service_role bypassrls;
create role supabase_auth_admin;
create schema auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, encrypted_password text);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
SQL
  for migration in supabase/migrations/*.sql; do
    cat "$migration"
    printf '\n'
    if [[ "$migration" == "$conflict_migration" ]]; then break; fi
  done
  cat <<'SQL'
insert into auth.users (id) values (md5('directory-log-actor')::uuid);
insert into public.companies (id, name) values (md5('directory-log-company')::uuid, 'Fictional Log Company');
insert into public.memberships (company_id, user_id, role)
values (md5('directory-log-company')::uuid, md5('directory-log-actor')::uuid, 'admin');
select set_config('request.jwt.claim.sub', md5('directory-log-actor')::uuid::text, false);
set role authenticated;
select public.save_person(md5('directory-log-company')::uuid, 'Fictional-Directory-Conflict-Probe');
select public.save_person(md5('directory-log-company')::uuid, 'Fictional Rename Target');
select public.save_organization(md5('directory-log-company')::uuid, 'Fictional-Directory-Conflict-Probe');
select public.save_organization(md5('directory-log-company')::uuid, 'Fictional Rename Target');
SQL
} 2>/dev/null | sql setup >/dev/null 2>&1 || fail 'Could not migrate or seed the disposable directory database.'

probe() {
  local rpc=$1 table=$2 operation=$3
  local target_query='' version_args='' version_binds=''
  if [[ "$operation" == rename ]]; then
    target_query="select id, updated_at from public.$table where company_id = :'company' and name = 'Fictional Rename Target'"
    target_query+=$'\n\\gset'
    version_args=', $3, $4'
    version_binds=' :id :updated_at'
  fi

  local status=0
  sql "$rpc-$operation" >/dev/null 2>&1 <<SQL || status=$?
select md5('directory-log-company')::uuid as company
\gset
select set_config('request.jwt.claim.sub', md5('directory-log-actor')::uuid::text, false);
set role authenticated;
$target_query
select public.$rpc(\$1, \$2$version_args)
\bind :company '  Fictional-Directory-Conflict-Probe  '$version_binds
\g
SQL
  [[ "$status" == 3 ]] || fail "The $rpc $operation did not fail as expected."
}

probe save_person people create
probe save_person people rename
probe save_organization organizations create
probe save_organization organizations rename

# Match both the fixed ERROR and the bound STATEMENT for each RPC in the server log.
# Inspect the entire file for the canonical name and its unnormalized input.
"${local_docker[@]}" exec -u postgres "$container" awk '
  /Fictional-Directory-Conflict-Probe/ { leak = 1 }
  $2 == "ERROR:" { errors[$1]++ }
  /ERROR: +Directory name already exists$/ { fixed[$1]++ }
  $2 == "STATEMENT:" && index($0, "$1, $2") { bound[$1]++ }
  END {
    split("save_person-create save_person-rename save_organization-create save_organization-rename", probes)
    for (i in probes) {
      name = probes[i]
      if (errors[name] != 1 || fixed[name] != 1 || bound[name] != 1) exit 1
    }
    exit leak
  }
' /tmp/directory-test.log >/dev/null 2>&1 || fail 'Directory conflict log regression failed.'

echo 'Verified name-free server diagnostics for both directory creates and renames.'
