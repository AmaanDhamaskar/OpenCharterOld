#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
umask 077

[[ $# == 1 && -d "$1" ]] || { printf '%s\n' 'A qualified OpenSSL prefix is required.' >&2; exit 1; }
prefix=$(realpath -e -- "$1")
native=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../packages/signing/native" && pwd -P)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

if ! gcc -std=c11 -Wall -Wextra -Werror -I"$prefix/include" \
  "$native/bundle-inspection.c" "$native/bundle-inspection-test.c" \
  "$prefix/lib/libcrypto.a" -Wl,--wrap=PKCS12_parse -pthread -ldl -o "$work/test-bundle" >/dev/null 2>&1; then
  printf '%s\n' 'The bundle inspection controls could not be built.' >&2
  exit 1
fi

env -i LC_ALL=C OPENSSL_CONF=/dev/null OPENSSL_MODULES=/dev/null \
  OPENSSL_ENGINES=/dev/null SSL_CERT_FILE=/dev/null SSL_CERT_DIR=/dev/null "$work/test-bundle"
