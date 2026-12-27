#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C TZ=UTC
umask 077

fail() { printf '%s\n' "$1" >&2; exit 1; }

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
source "$script_dir/openssl-release.sh"

[[ $# -ge 1 && $# -le 2 ]] ||
  fail 'Usage: bash scripts/signing/build-openssl.sh ABSOLUTE_PREFIX [LOCAL_ARCHIVE]'
prefix=$1
# The prefix is embedded in upstream Makefiles and the default OpenSSL directories.
[[ "$prefix" =~ ^/[a-zA-Z0-9_./+-]+$ && "$prefix" != */ ]] ||
  fail 'OpenSSL installation prefix must be an absolute portable path.'
parent=$(dirname -- "$prefix")
[[ -d "$parent" && "$(realpath -m -- "$prefix")" == "$prefix" ]] ||
  fail 'OpenSSL installation prefix must have an existing parent and be canonical.'
[[ ! -e "$prefix" && ! -L "$prefix" ]] || fail 'OpenSSL installation prefix already exists.'

[[ "$(uname -s)" == Linux ]] && getconf GNU_LIBC_VERSION >/dev/null 2>&1 ||
  fail 'OpenSSL build requires native Linux with glibc.'
case "$(uname -m)" in
  x86_64) target=linux-x86_64 ;;
  aarch64) target=linux-aarch64 ;;
  *) fail 'OpenSSL build architecture is unsupported.' ;;
esac

# Curl 8.4.0 added size enforcement for responses with no advertised length.
require_curl() {
  local banner format version major minor
  banner=$(timeout --signal=KILL 5 curl -q --version 2>/dev/null) || return 1
  format='^curl ([0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}) \([^[:cntrl:]]+\) libcurl/([0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3})([[:space:]]|$)'
  [[ "$banner" =~ $format ]] || return 1
  for version in "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}"; do
    IFS=. read -r major minor _ <<< "$version"
    (( 10#$major > 8 || (10#$major == 8 && 10#$minor >= 4) )) || return 1
  done
}

download() (
  local url=$1 destination=$2 bytes=$3 attempt_seconds=$4 total_seconds=$5
  # Some libcurl versions write a chunk before checking its running byte count.
  set +o posix # Bash reports file-size limits in 1024-byte blocks in this mode.
  ulimit -f "$((bytes / 1024))" || return 1
  trap '' XFSZ # A write at the limit fails normally without generating a core dump.
  # The outer deadline includes retries, whose last attempt can exceed --retry-max-time.
  timeout --signal=KILL "$total_seconds" curl -q --fail --silent --location \
    --proto '=https' --proto-redir '=https' --retry 2 --retry-max-time "$total_seconds" \
    --connect-timeout 15 --max-time "$attempt_seconds" --max-filesize "$bytes" \
    --output "$destination" "$url"
)

work=$(mktemp -d -- "$parent/.openssl-build.XXXXXXXX" 2>/dev/null) ||
  fail 'OpenSSL build workspace could not be created.'
trap 'rm -rf -- "$work" 2>/dev/null' EXIT
archive="$work/openssl.tar.gz"
checksum_limit=1024
archive_limit=$((64 * 1024 * 1024))
if [[ $# == 2 ]]; then
  local_archive=$2
  [[ "$local_archive" == /* ]] || local_archive="./$local_archive"
  # Read one extra byte to distinguish an exact-limit copy from truncated input.
  if [[ ! -f "$local_archive" ]] ||
    ! { timeout --signal=KILL 30 head --bytes="$((archive_limit + 1))" -- "$local_archive" > "$archive"; } 2>/dev/null ||
    ! archive_size=$(stat --format=%s -- "$archive" 2>/dev/null); then
    fail 'OpenSSL source archive could not be read.'
  fi
  (( archive_size <= archive_limit )) || fail 'OpenSSL source archive exceeds the size limit.'
else
  require_curl 2>/dev/null || fail 'OpenSSL source downloads require curl and libcurl 8.4.0 or later.'
  release_archive="openssl-$openssl_release.tar.gz"
  url="https://github.com/openssl/openssl/releases/download/openssl-$openssl_release/$release_archive"
  download "$url.sha256" "$work/upstream.sha256" "$checksum_limit" 25 30 >/dev/null 2>&1 ||
    fail 'OpenSSL upstream checksum download failed.'
  if ! read -r release_hash release_file extra 2>/dev/null < "$work/upstream.sha256" ||
    [[ "$release_hash" != "$openssl_sha256" || "${release_file#\*}" != "$release_archive" || -n "$extra" ]]; then
    fail 'OpenSSL upstream checksum does not match the repository pin.'
  fi
  download "$url" "$archive" "$archive_limit" 90 120 >/dev/null 2>&1 ||
    fail 'OpenSSL source download failed.'
fi

# The trusted hash lives in the repository. Check the private copy before extraction.
printf '%s  %s\n' "$openssl_sha256" "$archive" |
  sha256sum --check --status 2>/dev/null || fail 'OpenSSL source checksum mismatch.'
mkdir -- "$work/source" 2>/dev/null ||
  fail 'OpenSSL source directory could not be created.'
tar --extract --gzip --file="$archive" --directory="$work/source" \
  --strip-components=1 --no-same-owner --no-same-permissions >/dev/null 2>&1 ||
  fail 'OpenSSL source extraction failed.'

export SOURCE_DATE_EPOCH="$openssl_source_date_epoch"
if ! (
  cd -- "$work/source" &&
    CC=gcc ./Configure "$target" no-shared no-tests no-docs no-legacy no-engine \
      --prefix="$prefix" --libdir=lib --openssldir="$prefix/ssl" &&
    make -j4 build_sw &&
    make -j4 DESTDIR="$work/stage" install_sw
) >/dev/null 2>&1; then
  fail 'OpenSSL native build or staging failed.'
fi

staged="$work/stage$prefix"
install -Dm644 -- "$work/source/LICENSE.txt" "$staged/share/licenses/openssl/LICENSE.txt" \
  >/dev/null 2>&1 || fail 'OpenSSL license installation failed.'
bash "$script_dir/verify-openssl.sh" "$staged" || exit 1

# Publish the qualified tree on the same filesystem and never overwrite a destination.
mv -T --no-clobber -- "$staged" "$prefix" 2>/dev/null &&
  [[ ! -e "$staged" ]] || fail 'OpenSSL installation could not be published.'
printf '%s\n' 'Pinned OpenSSL runtime installed.'
