#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C
umask 077

fail() { printf '%s\n' "$1" >&2; exit 1; }

[[ $# == 1 && -d "$1" ]] || fail 'Usage: bash scripts/signing/test-openssl.sh INSTALLED_PREFIX'
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
prefix=$(realpath -e -- "$1" 2>/dev/null) || fail 'OpenSSL test runtime is unavailable.'
work=$(mktemp -d 2>/dev/null) || fail 'OpenSSL test workspace could not be created.'
trap 'rm -rf -- "$work"' EXIT

expect_failure() {
  local expected=$1 output
  shift
  if output=$("$@" 2>&1) || [[ "$output" != "$expected" ]]; then
    fail "OpenSSL failure control did not produce its expected result. $expected"
  fi
}

build=(bash "$script_dir/build-openssl.sh")
verify=(bash "$script_dir/verify-openssl.sh")
candidate="$work/candidate"
archive="$candidate/lib/libcrypto.a"
cli="$candidate/bin/openssl"

"${verify[@]}" "$prefix"
printf '%s\n' 'Synthetic input with a mismatched digest' > "$work/wrong.tar.gz"
expect_failure 'OpenSSL source checksum mismatch.' "${build[@]}" "$work/output" "$work/wrong.tar.gz"
[[ ! -e "$work/output" ]] || fail 'OpenSSL checksum failure left an installation behind.'
source "$script_dir/openssl-release.sh"
python3 -I "$script_dir/test-openssl-inputs.py" "$work" "$openssl_release" "$openssl_sha256"

# Copy the runtime into disposable scratch, including across filesystems.
cp -a --reflink=auto -- "$prefix" "$candidate" 2>/dev/null || fail 'OpenSSL control tree could not be created.'
mv -- "$archive" "$work/libcrypto.a"
expect_failure 'OpenSSL runtime artifact is missing or outside its installation.' "${verify[@]}" "$candidate"

if ! (
  cat > "$work/wrong-library.c" <<'EOF'
#include <openssl/cms.h>
#include <openssl/pkcs12.h>

const char *OpenSSL_version(int type)
{
    (void)type;
    return "0.0.0";
}

int CMS_final_digest(CMS_ContentInfo *cms, const unsigned char *digest,
                     unsigned int length, BIO *detached, unsigned int flags)
{
    return 0;
}

int PKCS12_parse(PKCS12 *bundle, const char *password, EVP_PKEY **key,
                 X509 **certificate, STACK_OF(X509) **chain)
{
    return 0;
}
EOF
  gcc -I"$candidate/include" -c "$work/wrong-library.c" -o "$work/wrong-library.o" &&
    ar rcs "$archive" "$work/wrong-library.o"
) >/dev/null 2>&1; then
  fail 'OpenSSL mismatched library control could not be built.'
fi
expect_failure 'OpenSSL library version does not match the pinned release.' "${verify[@]}" "$candidate"
mv -f -- "$work/libcrypto.a" "$archive"

mv -- "$cli" "$work/openssl"
gcc -x c - -o "$cli" >/dev/null 2>&1 <<'EOF' ||
#include <stdio.h>

int main(void)
{
    puts("OpenSSL 0.0.0 (Library: OpenSSL 0.0.0)");
    return 0;
}
EOF
  fail 'OpenSSL mismatched CLI control could not be built.'
expect_failure 'OpenSSL CLI version does not match the pinned release.' "${verify[@]}" "$candidate"

# A synthetic shared object supplies the system-lib soname without distro headers or libraries.
if ! (
  gcc -shared -fPIC -Wl,-soname,libcrypto.so.3 -x c - -o "$work/libcrypto.so.3" <<'EOF' &&
int synthetic_libcrypto(void)
{
    return 0;
}
EOF
  gcc -Wl,--no-as-needed "$work/libcrypto.so.3" -x c - -o "$cli" <<'EOF'
int main(void)
{
    return 0;
}
EOF
) >/dev/null 2>&1; then
  fail 'OpenSSL shared library fallback control could not be built.'
fi
expect_failure 'OpenSSL executable depends on a shared OpenSSL library.' "${verify[@]}" "$candidate"
printf '%s\n' 'Pinned OpenSSL runtime failure controls passed.'
