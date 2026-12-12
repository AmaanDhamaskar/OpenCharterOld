#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

if [[ $# -gt 1 || ( $# -eq 1 && "$1" != --check ) ]]; then
  echo "Usage: pnpm db:seed [--check]. The demo requires local Supabase." >&2
  exit 2
fi

project_id="${OPENCHARTER_LOCAL_PROJECT_ID:-opencharter}"
if [[ ! "$project_id" =~ ^[[:alnum:]][[:alnum:]_-]*$ ]]; then
  echo "Invalid OPENCHARTER_LOCAL_PROJECT_ID." >&2
  exit 2
fi

read_sql() {
  local file=$1 contents
  if [[ ! -f "$file" || ! -r "$file" ]] ||
    ! contents=$(cat -- "$file" 2>/dev/null) ||
    [[ "$contents" != *[![:space:]]* ]]; then
    printf 'Demo seed failed to load %s. Restore a readable, nonempty copy.\n' "$file" >&2
    return 1
  fi
  printf '%s\n' "$contents"
}

# Read all required SQL before opening the database connection.
seed_sql=$(read_sql supabase/seed-lumen-labs.sql) || exit 1
if [[ ${1:-} == --check ]]; then
  run_sql=$(read_sql supabase/seed-lumen-labs-check.sql) || exit 1
  end_sql='rollback;'
else
  run_sql='do $$ begin perform pg_temp.seed_lumen_labs(); end $$;'
  end_sql='commit;'
fi

# Pin the resolved socket for both inspect and exec. Docker contexts can point
# at remote engines even when no database URL was provided.
if [[ -n "${DOCKER_HOST:-}" && -z "${DOCKER_CONTEXT:-}" ]]; then
  docker_host="$DOCKER_HOST"
else
  docker_host=$(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null) ||
    docker_host=
fi
case "$docker_host" in
  unix:///* | npipe:///*) ;;
  *)
    echo "Select a local Docker socket to seed the demo." >&2
    exit 1
    ;;
esac

local_docker() {
  DOCKER_CONTEXT= DOCKER_TLS_VERIFY= docker --host "$docker_host" "$@"
}

if ! container=$(local_docker inspect --type container \
  --format '{{.Id}} {{.State.Running}} {{index .Config.Labels "com.supabase.cli.project"}}' \
  "supabase_db_${project_id}" 2>/dev/null); then
  container=
fi
read -r container_id running container_project <<< "$container"
if [[ ! "$container_id" =~ ^[0-9a-f]{64}$ || "$running" != true || "$container_project" != "$project_id" ]]; then
  echo "Start the selected local Supabase project before seeding the demo." >&2
  exit 1
fi

if ! output=$(printf '%s\n' \
  'begin isolation level read committed;' \
  "set local lock_timeout = '5s';" \
  "set local statement_timeout = '30s';" \
  "set local opencharter.local_demo_seed = 'on';" \
  "$seed_sql" "$run_sql" "$end_sql" |
  local_docker exec -i "$container_id" \
    psql -Xq -v ON_ERROR_STOP=1 -h /var/run/postgresql -U postgres -d postgres 2>/dev/null); then
  echo "Demo seed failed. Start local Supabase with Auth, apply migrations, and check for a demo company or email collision." >&2
  exit 1
fi

if [[ ${1:-} == --check ]]; then
  if [[ "$output" != opencharter_demo_checks_completed ]]; then
    echo "Demo checks did not complete. Restore the full supabase/seed-lumen-labs-check.sql file and try again." >&2
    exit 1
  fi
  echo "Lumen Labs demo checks passed. Changes were rolled back."
else
  echo "Lumen Labs demo is ready."
fi
