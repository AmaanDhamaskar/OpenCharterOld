#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

fail() { printf '%s\n' "$*" >&2; exit 1; }
image=public.ecr.aws/supabase/postgres:17.12.0.006
local_docker=(docker --host unix:///var/run/docker.sock)
work=$(mktemp -d)
cleanup() {
  local status=$? container
  if [[ -s "$work/container-id" ]]; then
    container=$(<"$work/container-id")
    if ! [[ "$container" =~ ^[0-9a-f]{64}$ ]] ||
      ! timeout --kill-after=2s 15s "${local_docker[@]}" rm --force --volumes "$container" >/dev/null 2>&1; then
      printf '%s\n' 'Could not dispose of the sealed confidentiality database.' >&2
      status=1
    fi
  fi
  rm -r -- "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

timeout --kill-after=2s 10s "${local_docker[@]}" image inspect "$image" >/dev/null 2>&1 ||
  fail 'Prepare the pinned PostgreSQL race image before running sealed confidentiality.'
container=$(timeout --kill-after=2s 20s "${local_docker[@]}" run --pull=never --detach \
  --cidfile "$work/container-id" --network=none --log-driver=none --user postgres \
  --tmpfs /tmp:rw,nosuid,nodev,size=300m,mode=1777 --entrypoint /bin/sh "$image" -ec '
    initdb -D /tmp/sealed-pdf-proof -E UTF8 --locale=C -U postgres --auth-local=trust --auth-host=reject >/dev/null
    exec postgres -D /tmp/sealed-pdf-proof -k /tmp -c listen_addresses="" -c shared_buffers=32MB \
      -c statement_timeout=25000 -c idle_in_transaction_session_timeout=30000 \
      -c log_statement=none -c log_min_messages=panic -c log_min_error_statement=panic
  ' 2>/dev/null) || fail 'Could not start the network-free sealed confidentiality database.'

sql() {
  timeout --kill-after=2s 70s "${local_docker[@]}" exec -i -u postgres "$container" \
    psql -XqAtw -h /tmp -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"
}

ready=false
for attempt in {1..100}; do
  if sql -c 'select 1' </dev/null >/dev/null 2>&1; then ready=true; break; fi
  sleep 0.2
done
[[ "$ready" == true ]] || fail 'The sealed confidentiality database did not become ready.'

if ! {
  cat <<'SQL'
create role anon;
create role authenticated;
create role authenticator nologin;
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
    if [[ "$file" == supabase/migrations/20261201005770_signing_document_release.sql ]]; then break; fi
  done
} 2>/dev/null | sql >/dev/null 2>&1; then
  fail 'Could not migrate the disposable sealed confidentiality database.'
fi

timeout --kill-after=3s 75s env -i PATH="$PATH" HOME="$HOME" \
  DO_NOT_TRACK=1 NEXT_TELEMETRY_DISABLED=1 SUPABASE_TELEMETRY_DISABLED=1 \
  node apps/web/e2e/signing-sealed-confidentiality.ts "$container"
