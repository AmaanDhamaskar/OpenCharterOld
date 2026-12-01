#!/usr/bin/env bash
set -euo pipefail

stop_supabase() {
  if ! pnpm supabase stop --agent=no >/dev/null 2>&1; then
    echo 'Could not stop the local Supabase stack.' >&2
    return 1
  fi
}

trap stop_supabase EXIT

# Supabase startup output can contain generated credentials.
if ! pnpm supabase start --agent=no >/dev/null 2>&1; then
  echo 'Could not start local Supabase. Check Docker and the local Supabase configuration.' >&2
  exit 1
fi

pnpm test:db
pnpm test:e2e
