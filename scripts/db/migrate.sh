#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

source scripts/db/local_database.sh

case "${1:-}" in
  "")
    resolve_local_database
    migrate_local_database
    ;;
  --remote)
    if [[ $# -ne 1 || -z "${SUPABASE_DB_URL:-}" ]]; then
      echo "Provide SUPABASE_DB_URL and no additional arguments for deployment migrations." >&2
      exit 2
    fi
    if ! node scripts/db/migrate_connection.mjs "${supabase_cli[@]}"; then
      echo "Deployment migrations failed. Check database connectivity, permissions and migration history." >&2
      exit 1
    fi
    ;;
  *)
    echo "Usage: scripts/db/migrate.sh [--remote]" >&2
    exit 2
    ;;
esac
