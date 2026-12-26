#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
umask 077

fail() { printf '%s\n' "$1" >&2; exit 1; }

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
source "$script_dir/openssl-release.sh"

[[ $# == 1 && -d "$1" ]] ||
  fail 'Usage: bash scripts/signing/verify-openssl.sh INSTALLED_PREFIX'
prefix=$(realpath -e -- "$1" 2>/dev/null) || fail 'OpenSSL runtime directory is unavailable.'
[[ "$prefix" =~ ^/[a-zA-Z0-9_./+-]+$ ]] || fail 'OpenSSL runtime directory is not portable.'

cli="$prefix/bin/openssl"
library="$prefix/lib/libcrypto.a"
for artifact in "$cli" "$library" "$prefix/share/licenses/openssl/LICENSE.txt" \
  "$prefix/include/openssl/"{cms,crypto,opensslv,pkcs12}.h; do
  [[ -s "$artifact" && -f "$artifact" && "$(realpath -e -- "$artifact" 2>/dev/null)" == "$artifact" ]] ||
    fail 'OpenSSL runtime artifact is missing or outside its installation.'
done
[[ -x "$cli" ]] || fail 'OpenSSL CLI is not executable.'

check_elf_linkage() {
  local dynamic
  dynamic=$(readelf -dW -- "$1" 2>/dev/null) || fail 'OpenSSL executable is not a readable ELF.'
  if [[ "$dynamic" =~ \(NEEDED\).*(\[|/)lib(crypto|ssl)\.so ]]; then
    fail 'OpenSSL executable depends on a shared OpenSSL library.'
  fi
}

# Keep the probe and verifier CLI separate and provide only private OpenSSL paths.
run_offline() {
  env -i LC_ALL=C OPENSSL_CONF=/dev/null OPENSSL_MODULES="$prefix/lib/ossl-modules" \
    OPENSSL_ENGINES="$prefix/lib/engines-3" SSL_CERT_FILE=/dev/null \
    SSL_CERT_DIR="$prefix/ssl/certs" "$@" </dev/null
}

check_elf_linkage "$cli"
cli_version=$(run_offline "$cli" version 2>/dev/null) || fail 'OpenSSL CLI version could not be read.'
[[ "$cli_version" == "OpenSSL $openssl_release "*"(Library: OpenSSL $openssl_release "*')' ]] ||
  fail 'OpenSSL CLI version does not match the pinned release.'
run_offline "$cli" cms -help >/dev/null 2>&1 || fail 'OpenSSL CMS CLI is unavailable.'

work=$(mktemp -d 2>/dev/null) || fail 'OpenSSL probe workspace could not be created.'
trap 'rm -rf -- "$work"' EXIT
gcc -std=c11 -Wall -Wextra -Werror -I"$prefix/include" \
  "-DEXPECTED_OPENSSL_VERSION=\"$openssl_release\"" \
  -MD -MF "$work/probe.d" -MT openssl-probe \
  -c "$script_dir/openssl-smoke.c" -o "$work/probe.o" >/dev/null 2>&1 ||
  fail 'OpenSSL native API probe could not be compiled.'

# Inspect the actual includes from the compile-only step. GCC's -MD includes system headers.
[[ -s "$work/probe.d" ]] || fail 'OpenSSL probe header dependencies are unavailable.'
while read -r -a dependencies; do
  for header in "${dependencies[@]}"; do
    case "$header" in
      "$prefix/include/openssl/"*.h)
        [[ "$(realpath -e -- "$header" 2>/dev/null)" == "$header" ]] ||
          fail 'OpenSSL probe header is outside its installation.'
        ;;
      */openssl/*.h) fail 'OpenSSL probe resolved a system header.' ;;
    esac
  done
done < "$work/probe.d"

gcc "$work/probe.o" "$library" -pthread -ldl -o "$work/probe" >/dev/null 2>&1 ||
  fail 'OpenSSL native API probe could not be linked.'
check_elf_linkage "$work/probe"
if run_offline "$work/probe" >/dev/null 2>&1; then
  printf '%s\n' 'Pinned OpenSSL runtime qualification passed.'
else
  case $? in
    1) fail 'OpenSSL header version does not match the pinned release.' ;;
    2) fail 'OpenSSL library version does not match the pinned release.' ;;
    *) fail 'OpenSSL native API probe failed.' ;;
  esac
fi
