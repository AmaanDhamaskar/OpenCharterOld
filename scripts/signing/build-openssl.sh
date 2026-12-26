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

work=$(mktemp -d -- "$parent/.openssl-build.XXXXXXXX" 2>/dev/null) ||
  fail 'OpenSSL build workspace could not be created.'
trap 'rm -rf -- "$work"' EXIT
archive="$work/openssl.tar.gz"
if [[ $# == 2 ]]; then
  [[ -f "$2" ]] && cp -- "$2" "$archive" 2>/dev/null ||
    fail 'OpenSSL source archive could not be read.'
else
  release_archive="openssl-$openssl_release.tar.gz"
  url="https://github.com/openssl/openssl/releases/download/openssl-$openssl_release/$release_archive"
  curl_options=(-q --fail --silent --location --proto '=https' --proto-redir '=https'
    --retry 2 --retry-max-time 120 --connect-timeout 15 --max-time 90)
  curl "${curl_options[@]}" --output "$work/upstream.sha256" "$url.sha256" >/dev/null 2>&1 ||
    fail 'OpenSSL upstream checksum download failed.'
  if ! read -r release_hash release_file extra < "$work/upstream.sha256" ||
    [[ "$release_hash" != "$openssl_sha256" || "${release_file#\*}" != "$release_archive" || -n "$extra" ]]; then
    fail 'OpenSSL upstream checksum does not match the repository pin.'
  fi
  curl "${curl_options[@]}" --output "$archive" "$url" >/dev/null 2>&1 ||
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
