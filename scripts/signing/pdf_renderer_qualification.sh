#!/usr/bin/env bash
set -euo pipefail
umask 077

cpython=$1
architecture=$2
scratch=$(mktemp -d "$3/opencharter-renderer.XXXXXXXX")
source_dir=$(cd -- "$(dirname -- "$0")" && pwd)
export HOME=$scratch
export DOCKER_BUILDKIT=1

cleanup() {
  if [[ -s "$scratch/cid" ]]; then
    docker rm -f "$(cat "$scratch/cid")" >/dev/null 2>&1 || true
  fi
  if [[ -s "$scratch/iid" ]]; then
    docker image rm "$(cat "$scratch/iid")" >/dev/null 2>&1 || true
  fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

mkdir "$scratch/context"
"$cpython" -IB "$source_dir/pdf_renderer_inputs.py" "$scratch/context" "$architecture"
if ! timeout --kill-after=10s 360s prlimit --fsize=2097152:2097152 -- \
    docker build --progress=plain --file "$scratch/context/pdf_renderer.Dockerfile" --iidfile "$scratch/iid" \
    "$scratch/context" >"$scratch/build.log" 2>&1; then
  if grep -q 'snapshot.debian.org.*\(Could not\|Connection\|[45][0-9][0-9] \)' "$scratch/build.log"; then
    printf '%s\n' 'Pinned Debian snapshot metadata or package download failed.' >&2
  elif grep -q 'RUN --network=none --mount' "$scratch/build.log"; then
    printf '%s\n' 'Offline inspector installation or resource exclusion failed.' >&2
  else
    printf '%s\n' 'Pinned renderer image build failed.' >&2
  fi
  exit 1
fi

grep -Eo 'Debian release (debian/trixie(-updates)?|debian-security/trixie-security) [0-9a-f]{64} prlimit --fsize=16384:16384 -- \
    docker run --rm --cidfile "$scratch/cid" --pull=never --log-driver none \
    --network none --ipc none --cgroupns private --read-only --user 65532:65532 \
    --cap-drop ALL --security-opt no-new-privileges=true \
    --pids-limit 24 --memory 512m --memory-swap 512m --cpus 1 \
    --ulimit cpu=12:12 --ulimit fsize=1048576:1048576 --ulimit nofile=64:64 --ulimit core=0:0 \
    --tmpfs /tmp:rw,nosuid,nodev,noexec,mode=0700,uid=65532,gid=65532,size=16m \
    "$(cat "$scratch/iid")" >"$scratch/probe.log" 2>&1; then
  grep -Ex 'Renderer check failed \([a-z_]+\)\.' "$scratch/probe.log" >&2 ||
    case "$(cat "$scratch/probe.log")" in
      *'Permission denied'*) printf '%s\n' 'Offline renderer runtime permissions failed.' >&2 ;;
      *'exec format error'*) printf '%s\n' 'Offline renderer executable does not match the native architecture.' >&2 ;;
      *'No such file or directory'*) printf '%s\n' 'Offline renderer executable or dynamic loader was absent.' >&2 ;;
      *'unknown flag'* | *'invalid argument'*) printf '%s\n' 'Docker rejected a required isolation option.' >&2 ;;
      *) printf '%s\n' 'Offline renderer container failed to start or exceeded its deadline.' >&2 ;;
    esac
  exit 1
fi
grep -Ex 'Debian package (poppler-utils|poppler-data|fontconfig|fonts-urw-base35) [0-9A-Za-z.+:~-]+\.' "$scratch/probe.log"
grep -Fx 'Offline renderer identity, limits, strict inspection, Base 14 text and RGB image controls passed.' "$scratch/probe.log"
printf 'Qualified the offline renderer on native Linux %s.\n' "$architecture"
 "$scratch/build.log"
grep -Eo 'Debian Poppler has trixie-security provenance\. prlimit --fsize=16384:16384 -- \
    docker run --rm --cidfile "$scratch/cid" --pull=never --log-driver none \
    --network none --ipc none --cgroupns private --read-only --user 65532:65532 \
    --cap-drop ALL --security-opt no-new-privileges=true \
    --pids-limit 24 --memory 512m --memory-swap 512m --cpus 1 \
    --ulimit cpu=12:12 --ulimit fsize=1048576:1048576 --ulimit nofile=64:64 --ulimit core=0:0 \
    --tmpfs /tmp:rw,nosuid,nodev,noexec,mode=0700,uid=65532,gid=65532,size=16m \
    "$(cat "$scratch/iid")" >"$scratch/probe.log" 2>&1; then
  grep -Ex 'Renderer check failed \([a-z_]+\)\.' "$scratch/probe.log" >&2 ||
    case "$(cat "$scratch/probe.log")" in
      *'Permission denied'*) printf '%s\n' 'Offline renderer runtime permissions failed.' >&2 ;;
      *'exec format error'*) printf '%s\n' 'Offline renderer executable does not match the native architecture.' >&2 ;;
      *'No such file or directory'*) printf '%s\n' 'Offline renderer executable or dynamic loader was absent.' >&2 ;;
      *'unknown flag'* | *'invalid argument'*) printf '%s\n' 'Docker rejected a required isolation option.' >&2 ;;
      *) printf '%s\n' 'Offline renderer container failed to start or exceeded its deadline.' >&2 ;;
    esac
  exit 1
fi
grep -Ex 'Debian package (poppler-utils|poppler-data|fontconfig|fonts-urw-base35) [0-9A-Za-z.+:~-]+\.' "$scratch/probe.log"
grep -Fx 'Offline renderer identity, limits, strict inspection, Base 14 text and RGB image controls passed.' "$scratch/probe.log"
printf 'Qualified the offline renderer on native Linux %s.\n' "$architecture"
 "$scratch/build.log" || true

if ! timeout --kill-after=5s 60s prlimit --fsize=16384:16384 -- \
    docker run --rm --cidfile "$scratch/cid" --pull=never --log-driver none \
    --network none --ipc none --cgroupns private --read-only --user 65532:65532 \
    --cap-drop ALL --security-opt no-new-privileges=true \
    --pids-limit 24 --memory 512m --memory-swap 512m --cpus 1 \
    --ulimit cpu=12:12 --ulimit fsize=1048576:1048576 --ulimit nofile=64:64 --ulimit core=0:0 \
    --tmpfs /tmp:rw,nosuid,nodev,noexec,mode=0700,uid=65532,gid=65532,size=16m \
    "$(cat "$scratch/iid")" >"$scratch/probe.log" 2>&1; then
  grep -Ex 'Renderer check failed \([a-z_]+\)\.' "$scratch/probe.log" >&2 ||
    case "$(cat "$scratch/probe.log")" in
      *'Permission denied'*) printf '%s\n' 'Offline renderer runtime permissions failed.' >&2 ;;
      *'exec format error'*) printf '%s\n' 'Offline renderer executable does not match the native architecture.' >&2 ;;
      *'No such file or directory'*) printf '%s\n' 'Offline renderer executable or dynamic loader was absent.' >&2 ;;
      *'unknown flag'* | *'invalid argument'*) printf '%s\n' 'Docker rejected a required isolation option.' >&2 ;;
      *) printf '%s\n' 'Offline renderer container failed to start or exceeded its deadline.' >&2 ;;
    esac
  exit 1
fi
grep -Ex 'Debian package (poppler-utils|poppler-data|fontconfig|fonts-urw-base35) [0-9A-Za-z.+:~-]+\.' "$scratch/probe.log"
grep -Fx 'Offline renderer identity, limits, strict inspection, Base 14 text and RGB image controls passed.' "$scratch/probe.log"
printf 'Qualified the offline renderer on native Linux %s.\n' "$architecture"
