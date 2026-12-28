#!/usr/bin/env bash
set +x
set -euo pipefail

script_dir=$(cd -- "$(dirname -- "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -r -- "$work"' EXIT

export T122_SMOKE_MANIFEST="$work/signing manifest.json"
export T122_SMOKE_CLIENT="$work/client"
cat >"$T122_SMOKE_MANIFEST" <<'JSON'
{
  "database": "synthetic_signing",
  "lanes": {
    "member": {"login": "fixture'\\member", "schema": "fixture_commands", "commands": []},
    "guest": {"login": "fixture_guest", "schema": "fixture_commands", "commands": []},
    "effect": {"login": "fixture_effect", "schema": "fixture_commands", "commands": []},
    "issuer": {"login": "fixture_issuer", "schema": "fixture_commands", "commands": []},
    "control": {"login": "fixture_control", "schema": "fixture_commands", "commands": []}
  }
}
JSON

cat >"$work/psql" <<'BASH'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' called >"$T122_SMOKE_CLIENT"
[[ $# -eq 5 && $1 == -X && $2 == -q && $3 == -w && $4 == -v && $5 == ON_ERROR_STOP=1 ]]
printf '%s' "$OPENCHARTER_SIGNING_LOGIN_ACL_MANIFEST" | cmp -s "$T122_SMOKE_MANIFEST" -
sql=$(cat)
[[ "$sql" == *'\getenv manifest OPENCHARTER_SIGNING_LOGIN_ACL_MANIFEST'* ]]
[[ "$sql" == *"set_config('opencharter.signing_login_acl_manifest', :'manifest', true)"* ]]
printf '%s\n' validated >"$T122_SMOKE_CLIENT"

printf '%s\n' 'Signing login ACL checks complete.'
printf '%s\n' 'Synthetic client diagnostic' >&2
[[ "$T122_SMOKE_PSQL_RESULT" == success ]] || exit 3
BASH
chmod +x "$work/psql"

fail() { printf 'Signing login ACL wrapper smoke failed in %s.\n' "$1" >&2; exit 1; }

check_wrapper() {
  local scenario=$1 psql_result=$2 manifest_file=$3
  local status=0 stdout="$work/stdout" stderr="$work/stderr"
  : >"$T122_SMOKE_CLIENT"
  PATH="$work:$PATH" T122_SMOKE_PSQL_RESULT="$psql_result" \
    bash "$script_dir/check_login_acl.sh" "$manifest_file" >"$stdout" 2>"$stderr" || status=$?

  if [[ "$psql_result" == skipped ]]; then
    [[ ! -s "$T122_SMOKE_CLIENT" ]] || fail "$scenario"
  else
    [[ $(<"$T122_SMOKE_CLIENT") == validated ]] || fail "$scenario"
  fi

  if [[ "$psql_result" == success ]]; then
    [[ "$status" -eq 0 && ! -s "$stderr" ]] || fail "$scenario"
    printf '%s\n' 'Signing login ACL check passed.' | cmp -s "$stdout" - || fail "$scenario"
  else
    [[ "$status" -eq 1 && ! -s "$stdout" ]] || fail "$scenario"
    printf '%s\n' 'Signing login ACL check failed.' | cmp -s "$stderr" - || fail "$scenario"
  fi
}

: >"$work/empty.json"
printf '{"fixture":"value\0tail"}\n' >"$work/nul.json"
printf '%65537s' '' >"$work/oversized.json"

check_wrapper 'valid manifest' success "$T122_SMOKE_MANIFEST"
check_wrapper 'database failure after completion marker' failure "$T122_SMOKE_MANIFEST"
check_wrapper 'missing manifest' skipped "$work/missing.json"
check_wrapper 'empty manifest' skipped "$work/empty.json"
check_wrapper 'manifest with a NUL byte' skipped "$work/nul.json"
check_wrapper 'oversized manifest' skipped "$work/oversized.json"
echo 'Signing login ACL wrapper smoke passed.'
