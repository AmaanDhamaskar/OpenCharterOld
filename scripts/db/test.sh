#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

shopt -s nullglob
migrations=(supabase/migrations/*.sql)
tests=(supabase/tests/*.sql)
if (( ${#migrations[@]} == 0 || ${#tests[@]} == 0 )); then
  echo "Missing database migrations or tests." >&2
  exit 1
fi

case "${1:-}" in
  "")
    source scripts/db/local_database.sh
    resolve_local_database
    migrate_local_database
    {
      echo 'begin;'
      for source in "${tests[@]}"; do
        cat "$source"
        echo
      done
      echo 'rollback;'
    } | docker exec -i "$local_db_container" \
        psql -Xq -v ON_ERROR_STOP=1 -h /var/run/postgresql -U postgres -d postgres
    ;;
  --remote)
    if [[ $# -ne 1 || -z "${OPENCHARTER_TEST_DB_URL:-}" ]]; then
      echo "Set OPENCHARTER_TEST_DB_URL to a dedicated, empty Supabase test database." >&2
      exit 2
    fi
    {
      cat <<'SQL'
begin;
set local lock_timeout = '5s';
set local statement_timeout = '90s';

do $opencharter_test_runner$
begin
  if exists (
    select 1 from pg_catalog.pg_class
    where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')
  ) then
    raise exception 'Remote tests require an empty application database';
  end if;
SQL
      # PostgreSQL disallows transaction control inside these server-side calls.
      for source in "${migrations[@]}" "${tests[@]}"; do
        if grep -Fq -e '$opencharter_test_runner$' -e '$opencharter_test_source$' "$source"; then
          echo "Reserved test runner delimiter in $source." >&2
          exit 1
        fi
        echo '  execute $opencharter_test_source$'
        cat "$source"
        echo
        echo '  $opencharter_test_source$;'
      done
      printf 'end;\n$opencharter_test_runner$;\nrollback;\n'
    } | python3 scripts/db/test_connection.py
    ;;
  *)
    echo "Usage: scripts/db/test.sh [--remote]" >&2
    exit 2
    ;;
esac
echo "Database tests passed. Fixtures were rolled back."
