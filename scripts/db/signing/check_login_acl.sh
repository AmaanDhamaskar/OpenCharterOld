#!/usr/bin/env bash
set +x
set -euo pipefail

fail() { echo 'Signing login ACL check failed.' >&2; exit 1; }
[[ $# -eq 1 && -f "$1" && -r "$1" ]] || fail

# Read a bounded manifest without accepting NUL bytes or placing it in argv.
manifest=''
if LC_ALL=C IFS= read -r -d '' -n 65537 manifest 2>/dev/null <"$1"; then
  fail
fi
[[ -n "$manifest" ]] || fail
export OPENCHARTER_SIGNING_LOGIN_ACL_MANIFEST="$manifest"

script_dir=$(cd -- "$(dirname -- "$0")" && pwd)
if ! (
  cat <<'SQL' || exit 1
\set ECHO none
\getenv manifest OPENCHARTER_SIGNING_LOGIN_ACL_MANIFEST
begin isolation level repeatable read read only;
set local search_path = pg_catalog;
select set_config('opencharter.signing_login_acl_manifest', :'manifest', true) is not null
  as manifest_loaded \gset
\unset manifest
SQL
  cat "$script_dir/login_acl.sql" || exit 1
  printf '\nrollback;\n'
) 2>/dev/null | psql -X -q -w -v ON_ERROR_STOP=1 2>/dev/null |
    grep -Fx 'Signing login ACL checks complete.' >/dev/null; then
  fail
fi
echo 'Signing login ACL check passed.'
