#!/usr/bin/env bash
set -euo pipefail
set +x
export LC_ALL=C
umask 077
ulimit -c 0

[[ $# == 1 && -d "$1" ]] || { printf '%s\n' 'A qualified OpenSSL prefix is required.' >&2; exit 1; }
prefix=$(realpath -e -- "$1")
native=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../packages/signing/native" && pwd -P)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

if ! gcc -std=c11 -Wall -Wextra -Werror -I"$prefix/include" \
  "$native/bundle-inspection.c" "$native/certificate-policy.c" \
  "$native/certificate-policy-test.c" "$prefix/lib/libcrypto.a" \
  -pthread -ldl -o "$work/test-policy" >/dev/null 2>&1; then
  printf '%s\n' 'The seal certificate policy controls could not be built.' >&2
  exit 1
fi

offline=(env -i LC_ALL=C OPENSSL_CONF=/dev/null OPENSSL_MODULES=/dev/null
  OPENSSL_ENGINES=/dev/null SSL_CERT_FILE=/dev/null SSL_CERT_DIR=/dev/null)
if ! "${offline[@]}" "$prefix/bin/openssl" rand -hex 32 2>/dev/null |
  "${offline[@]}" "$work/test-policy"; then
  printf '%s\n' 'The seal certificate policy controls failed.' >&2
  exit 1
fi
