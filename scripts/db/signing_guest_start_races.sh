#!/usr/bin/env bash
set +x
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

fail() { echo "$*" >&2; exit 1; }
[[ $# -eq 0 ]] || fail 'Usage: bash scripts/db/signing_guest_start_races.sh'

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
    --filter "label=opencharter.signing-guest-start-race=$case_dir" 2>/dev/null) ||
    fail 'Could not inspect signing guest start race teardown.'
  if [[ -n "$containers" ]]; then
    while IFS= read -r container; do
      [[ "$container" =~ ^[0-9a-f]{64}$ ]] || fail 'Unexpected signing guest start race container identifier.'
      timeout --kill-after=2s 15s "${local_docker[@]}" rm --force --volumes "$container" >/dev/null 2>&1 ||
        fail 'Could not remove a leftover signing guest start race container.'
    done <<< "$containers"
    fail 'Signing guest start race teardown left a disposable container.'
  fi

  rmdir -- "$case_dir" 2>/dev/null || fail 'Signing guest start race teardown left temporary files.'
  if [[ "$mode" == --signing-guest-starts-cleanup ]]; then
    [[ "$status" == 1 ]] && grep -Fxq 'Signing guest start race: Controlled signing guest start cleanup probe.' "$work/result" ||
      fail 'The signing guest start cleanup probe did not fail at the expected point.'
    echo 'Signing guest start race teardown passed with two active transactions.'
  elif [[ "$mode" == --signing-guest-starts-worker-cleanup ]]; then
    [[ "$status" == 1 ]] &&
      grep -Fxq 'Signing guest start race: Controlled signing guest start worker cleanup probe.' "$work/result" &&
      grep -Fxq 'The worker guest start helper exited after pipe closure.' "$work/result" ||
      fail 'The signing guest start worker cleanup probe did not close the pipes and reap the helper.'
    echo 'Signing guest start worker teardown passed after the helper issued a start.'
  else
    if [[ "$status" != 0 ]]; then
      sed -n 's/^Signing guest start race: //p' "$work/result" >&2
      fail 'Signing guest start race verification failed.'
    fi
    echo 'Signing guest start capacity, expiry, bounded retirement and tenant independence passed.'
  fi
}

run_case --signing-guest-starts
run_case --signing-guest-starts-cleanup
run_case --signing-guest-starts-worker-cleanup
