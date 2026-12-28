#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

fail() { echo "$*" >&2; exit 1; }
[[ $# -eq 0 ]] || fail 'Usage: bash scripts/db/signing_member_lock_races.sh'

local_docker=(docker --host unix:///var/run/docker.sock)
work=$(mktemp -d)
trap 'rm -r -- "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

run_case() {
  local mode=$1 case_dir status=0 containers container
  case_dir=$(mktemp -d "$work/case.XXXXXXXX")
  TMPDIR="$case_dir" timeout --kill-after=5s 95s \
    bash scripts/db/agent_run_authority_race.sh "$mode" >"$work/result" 2>&1 || status=$?

  # This label identifies only the container from this unique case directory.
  containers=$(timeout --kill-after=2s 10s "${local_docker[@]}" ps -aq --no-trunc \
    --filter "label=opencharter.signing-member-lock-race=$case_dir" 2>/dev/null) ||
    fail 'Could not inspect signing member lock race teardown.'
  if [[ -n "$containers" ]]; then
    while IFS= read -r container; do
      [[ "$container" =~ ^[0-9a-f]{64}$ ]] || fail 'Unexpected signing member race container identifier.'
      timeout --kill-after=2s 15s "${local_docker[@]}" rm --force --volumes "$container" >/dev/null 2>&1 ||
        fail 'Could not remove a leftover signing member lock race container.'
    done <<< "$containers"
    fail 'Signing member lock race teardown left a disposable container.'
  fi

  rmdir -- "$case_dir" 2>/dev/null || fail 'Signing member lock race teardown left temporary files.'
  if [[ "$mode" == --signing-member-locks-cleanup ]]; then
    [[ "$status" == 1 ]] && grep -Fxq 'Signing member lock race: Controlled signing member lock cleanup probe.' "$work/result" ||
      fail 'The signing member lock cleanup probe did not fail at the expected point.'
    echo 'Signing member lock race teardown passed with two active transactions.'
  else
    if [[ "$status" != 0 ]]; then
      sed -n 's/^Signing member lock race: //p' "$work/result" >&2
      fail 'Signing member lock race verification failed.'
    fi
    echo 'Signing member profile changes, sign-out, deadlines and tenant independence passed.'
  fi
}

run_case --signing-member-locks
run_case --signing-member-locks-cleanup
