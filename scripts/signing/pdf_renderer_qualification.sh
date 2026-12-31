#!/usr/bin/env bash
set -euo pipefail
umask 077

cpython=$1
architecture=$2
node=${4:-}
scratch=$(mktemp -d "$3/opencharter-renderer.XXXXXXXX")
source_dir=$(cd -- "$(dirname -- "$0")" && pwd)
export HOME=$scratch
export DOCKER_BUILDKIT=1

cleanup() {
  for cid in "$scratch/cid" "$scratch"/cid-*; do
    if [[ -s "$cid" ]]; then
      docker rm -f "$(cat "$cid")" >/dev/null 2>&1 || true
    fi
  done
  if [[ -s "$scratch/iid" ]]; then
    docker image rm "$(cat "$scratch/iid")" >/dev/null 2>&1 || true
  fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

mkdir "$scratch/context"
if "$cpython" -IB "$source_dir/pdf_renderer_inputs.py" "$scratch/context" "$architecture" \
    --release >"$scratch/release.log" 2>&1; then
  printf '%s\n' 'Release staging accepted the synthetic-only Pillow wheels.' >&2
  exit 1
fi
if ! cmp -s "$scratch/release.log" <(printf '%s\n' 'Release staging blocked: Pillow remediation is unqualified.') ||
   [[ -n "$(find "$scratch/context" -mindepth 1 -print -quit)" ]]; then
  printf '%s\n' 'Release staging did not reject before writing inputs.' >&2
  exit 1
fi
printf '%s\n' 'Release staging refused the synthetic-only Pillow lock before downloading inputs.'
TMPDIR=$scratch "$cpython" -IB "$source_dir/pdf_renderer_input_controls.py"
"$cpython" -IB "$source_dir/pdf_renderer_inputs.py" "$scratch/context" "$architecture"
if ! timeout --kill-after=10s 360s prlimit --fsize=2097152:2097152 -- \
    docker build --progress=plain --file "$scratch/context/pdf_renderer.Dockerfile" --iidfile "$scratch/iid" \
    "$scratch/context" >"$scratch/build.log" 2>&1; then
  if grep -Eq '^#[0-9]+ [0-9.]+ Pinned Debian archive metadata integrity check failed\.$' "$scratch/build.log"; then
    printf '%s\n' 'Pinned Debian archive metadata integrity check failed.' >&2
  elif grep -Eq '^#[0-9]+ [0-9.]+ (E:|W:) .*snapshot\.debian\.org' "$scratch/build.log"; then
    printf '%s\n' 'Pinned Debian snapshot metadata or package download failed.' >&2
  elif grep -Eq '^#[0-9]+ [0-9.]+ Pinned qpdf bundle qualification failed \([a-zA-Z0-9_+.-]+\)\.$' "$scratch/build.log"; then
    grep -Eo 'Pinned qpdf bundle qualification failed \([a-zA-Z0-9_+.-]+\)\.' "$scratch/build.log" | head -n 1 >&2
  elif grep -q 'RUN --network=none --mount=type=bind,source=wheels' "$scratch/build.log"; then
    printf '%s\n' 'Offline inspector installation or resource exclusion failed.' >&2
  else
    printf '%s\n' 'Pinned renderer image build failed.' >&2
  fi
  exit 1
fi

run_probe() {
  local output=$1
  local cid=$2
  local interactive=$3
  shift 3
  local input=()
  if [[ "$interactive" == yes ]]; then
    input=(--interactive)
  fi
  if ! timeout --kill-after=5s 60s prlimit --fsize=16384:16384 -- \
      docker run --rm --cidfile "$cid" --pull=never --log-driver none \
      --network none --ipc none --cgroupns private --read-only --user 65532:65532 \
      --cap-drop ALL --security-opt no-new-privileges=true \
      --pids-limit 24 --memory 512m --memory-swap 512m --cpus 1 \
      --ulimit cpu=12:12 --ulimit fsize=1048576:1048576 --ulimit nofile=64:64 --ulimit core=0:0 \
      --tmpfs /tmp:rw,nosuid,nodev,noexec,mode=0700,uid=65532,gid=65532,size=16m \
      "${input[@]}" "$(cat "$scratch/iid")" "$@" >"$output" 2>&1; then
    grep -Ex 'Renderer check failed \([a-z_]+\)\.' "$output" >&2 ||
      case "$(cat "$output")" in
        *'Permission denied'*) printf '%s\n' 'Offline renderer runtime permissions failed.' >&2 ;;
        *'exec format error'*) printf '%s\n' 'Offline renderer executable does not match the native architecture.' >&2 ;;
        *'No such file or directory'*) printf '%s\n' 'Offline renderer executable or dynamic loader was absent.' >&2 ;;
        *'unknown flag'* | *'invalid argument'*) printf '%s\n' 'Docker rejected a required isolation option.' >&2 ;;
        *) printf '%s\n' 'Offline renderer container failed to start or exceeded its deadline.' >&2 ;;
      esac
    return 1
  fi
}

run_probe "$scratch/probe.log" "$scratch/cid" no
grep -Ex 'Debian package (poppler-utils|poppler-data|fontconfig|fonts-urw-base35) [0-9A-Za-z.+:~-]+\.' "$scratch/probe.log"
grep -Fx 'Offline renderer identity, limits, strict inspection, Base 14 glyph masks, wrong-raster denials and RGB image control passed.' "$scratch/probe.log"
grep -Fx 'Pinned independent PDF syntax differential controls passed.' "$scratch/probe.log"
printf 'Qualified the offline renderer on native Linux %s.\n' "$architecture"

if [[ -n "$node" ]]; then
  for control in 0 1 2 3 4 5; do
    if ! timeout --kill-after=3s 20s env -i PATH=/usr/bin:/bin \
        "$node" "$source_dir/pdf-inspector-fixtures.mjs" "$control" 2>/dev/null |
        run_probe "$scratch/frame.log" "$scratch/cid-$control" yes --frame-control "$control"; then
      printf '%s\n' 'Offline PDF inspector frame qualification failed.' >&2
      exit 1
    fi
    if ! cmp -s "$scratch/frame.log" <(
      printf '%s\n' 'Offline PDF inspector frame control passed.' \
        'Offline PDF inspector agreement control passed.'
    ); then
      printf '%s\n' 'Offline PDF inspector emitted an unexpected diagnostic.' >&2
      exit 1
    fi
    cat "$scratch/frame.log"
  done
  if ! timeout --kill-after=3s 20s env -i PATH=/usr/bin:/bin \
      "$node" "$source_dir/pdf_renderer_fixtures.mjs" 2>/dev/null |
      run_probe "$scratch/standard.log" "$scratch/cid-standard" yes --standard-render-control; then
    printf '%s\n' 'Offline standard PDF render qualification failed.' >&2
    exit 1
  fi
  if ! cmp -s "$scratch/standard.log" <(printf '%s\n' 'Offline standard PDF render controls passed.'); then
    printf '%s\n' 'Offline standard PDF renderer emitted an unexpected diagnostic.' >&2
    exit 1
  fi
  cat "$scratch/standard.log"
fi
