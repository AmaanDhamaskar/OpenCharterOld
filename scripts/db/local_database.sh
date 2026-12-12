# Shared CLI selection and local target used by both database runners.
export DO_NOT_TRACK=1 SUPABASE_TELEMETRY_DISABLED=1
if command -v supabase >/dev/null 2>&1; then
  supabase_cli=(supabase)
else
  supabase_cli=(pnpm exec supabase)
fi

resolve_local_database() {
  local project_id="${OPENCHARTER_LOCAL_PROJECT_ID:-opencharter}"
  local bindings bind
  if ! local_db_container=$(docker inspect --type container \
    --format '{{if .State.Running}}{{.Id}}{{end}}' "supabase_db_${project_id}" 2>/dev/null) ||
    [[ -z "$local_db_container" ]] ||
    ! bindings=$(docker port "$local_db_container" 5432/tcp 2>/dev/null) ||
    [[ -z "$bindings" ]]; then
    echo "Start the selected local Supabase stack with its PostgreSQL port published." >&2
    return 1
  fi

  # Docker lists one address per line, in host:port or [IPv6]:port form.
  bind=${bindings%%$'\n'*}
  local_db_port=${bind##*:}
  local_db_host=${bind%:*}
  local_db_host=${local_db_host#\[}
  local_db_host=${local_db_host%\]}
  case "$local_db_host" in
    0.0.0.0) local_db_host=127.0.0.1 ;;
    ::) local_db_host=::1 ;;
  esac
  if [[ -z "$local_db_host" || ! "$local_db_port" =~ ^[0-9]+$ ]]; then
    echo "Could not resolve the selected local Supabase database address." >&2
    return 1
  fi
}

migrate_local_database() {
  local password
  if ! password=$(docker exec "$local_db_container" printenv POSTGRES_PASSWORD 2>/dev/null) ||
    [[ -z "$password" ]] ||
    ! SUPABASE_EXPERIMENTAL_STACK=0 SUPABASE_SERVICES_HOSTNAME="$local_db_host" \
      SUPABASE_DB_PORT="$local_db_port" PGSERVICE= PGHOST="$local_db_host" \
      PGPORT="$local_db_port" PGUSER=postgres PGPASSWORD="$password" PGDATABASE=postgres \
      PGSSLMODE=disable "${supabase_cli[@]}" db push --remote=postgresql:/// \
      --yes --skip-vault --agent=no >/dev/null 2>&1; then
    echo "Local migrations failed. Check the selected stack and the pinned Supabase CLI." >&2
    return 1
  fi
  echo "Database migrations are up to date."
}
