#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

export DO_NOT_TRACK=1 SUPABASE_TELEMETRY_DISABLED=1
if command -v supabase >/dev/null 2>&1; then
  supabase_cli=(supabase)
else
  supabase_cli=(pnpm exec supabase)
fi

case "${1:-}" in
  "")
    if ! "${supabase_cli[@]}" db push --yes --skip-vault --agent=no >/dev/null 2>&1; then
      echo "Local migrations failed. Install the pinned Supabase CLI and start the local stack." >&2
      exit 1
    fi
    ;;
  --remote)
    if [[ $# -ne 1 || -z "${SUPABASE_DB_URL:-}" ]]; then
      echo "Provide SUPABASE_DB_URL and no additional arguments for deployment migrations." >&2
      exit 2
    fi
    if ! "${supabase_cli[@]}" db push --remote="$SUPABASE_DB_URL" --yes --skip-vault --agent=no >/dev/null 2>&1; then
      echo "Deployment migrations failed. Check database connectivity, permissions and migration history." >&2
      exit 1
    fi
    ;;
  *)
    echo "Usage: scripts/db/migrate.sh [--remote]" >&2
    exit 2
    ;;
esac
echo "Database migrations are up to date."
