#!/usr/bin/env bash
set -euo pipefail

workdir=$(mktemp -d)
trap 'rm -rf -- "$workdir"' EXIT

# Verify the release archive before executing the scanner.
archive="$workdir/gitleaks.tar.gz"
curl --fail --silent --show-error --location --retry 3 \
  https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz \
  --output "$archive"
if ! printf '%s  %s\n' 551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb "$archive" |
  sha256sum --check --status; then
  echo 'Gitleaks archive failed SHA-256 verification.' >&2
  exit 1
fi
tar -xzf "$archive" -C "$workdir" gitleaks
printf '[extend]\nuseDefault = true\n' > "$workdir/gitleaks.toml"

scan() {
  "$workdir/gitleaks" git --no-banner --log-level warn --redact=100 --exit-code 42 \
    --config "$workdir/gitleaks.toml" --gitleaks-ignore-path "$workdir" --ignore-gitleaks-allow \
    --log-opts='--all --full-history -m' "$1"
}

# Commit a synthetic match, then remove it to verify that history is scanned.
fixture="$workdir/fixture"
git init --quiet "$fixture"
printf 'fixture = "%s%s"\n' 'ghp_' 'A7c9E2h4J6k8M1n3P5q7R9s2T4u6V8w1X3y5' > "$fixture/test.txt"
git -C "$fixture" add test.txt
git -C "$fixture" -c user.name=CI -c user.email=ci@example.invalid commit --quiet -m 'Add fixture'
git -C "$fixture" rm --quiet test.txt
git -C "$fixture" -c user.name=CI -c user.email=ci@example.invalid commit --quiet -m 'Remove fixture'
fixture_status=0
scan "$fixture" >/dev/null 2>&1 || fixture_status=$?
if [[ "$fixture_status" != 42 ]]; then
  echo 'Secret scanner did not detect the synthetic history fixture.' >&2
  exit 1
fi

git ls-files -z -- ':(glob)**/.env*' | python3 -c '
import sys
paths = sys.stdin.buffer.read().split(b"\0")
if any(path and path.rsplit(b"/", 1)[-1] != b".env.example" for path in paths):
    sys.exit("A prohibited .env file is tracked. Only .env.example may be committed.")
'
scan .
