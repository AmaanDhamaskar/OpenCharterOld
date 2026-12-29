#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
set -Eeuo pipefail
export LC_ALL=C
umask 022
phase=packages
trap 'printf "Poppler build phase failed (%s).\n" "$phase" >&2' ERR

version=25.03.0-5+deb13u4
architecture=$(dpkg --print-architecture)
case "$architecture" in
  amd64) loader=ld-linux-x86-64.so.2; machine='Advanced Micro Devices X86-64'; triplet=x86_64-linux-gnu ;;
  arm64) loader=ld-linux-aarch64.so.1; machine=AArch64; triplet=aarch64-linux-gnu ;;
  *) exit 1 ;;
esac

for package in poppler-utils libpoppler147 libpoppler-dev libpoppler-private-dev; do
  test "$(dpkg-query -W -f='${Version} ${source:Package} ${source:Version} ${Architecture}' "$package")" \
    = "$version poppler $version $architecture"
done
test "$(g++ -dumpmachine)" = "$triplet"
compiler=$(realpath /usr/bin/g++)
test "$(dpkg-query -S "$compiler" | wc -l)" = 1
test -f /usr/include/poppler/SplashOutputDev.h
test -f /usr/include/poppler/splash/SplashTypes.h

phase=elf
library=$(realpath "/usr/lib/$triplet/libpoppler.so")
interpreter=$(realpath "/lib/$loader" 2>/dev/null || true)
if [[ ! -f "$interpreter" ]]; then
  interpreter=$(realpath "/lib64/$loader")
fi
test -f "$interpreter"
readelf -h "$library" | grep -E "Machine:[[:space:]]+$machine$" >/dev/null
readelf -h "$interpreter" | grep -E "Machine:[[:space:]]+$machine$" >/dev/null
readelf -d "$library" | grep -F 'Library soname: [libpoppler.so.147]' >/dev/null
test "$(dpkg-query -S "$library")" = "libpoppler147:$architecture: $library"

phase=symbols
nm -D --defined-only "$library" > /tmp/poppler-symbols
read -r address constructor < <(
  awk '$3 ~ /^_ZN12SplashBitmapC1E.*@@POPPLER_147$/ { sub(/@@POPPLER_147$/, "", $3); print $1, $3 }' /tmp/poppler-symbols
)
test "$(awk '$3 ~ /^_ZN12SplashBitmapC[12]E.*@@POPPLER_147$/ { print $1 }' /tmp/poppler-symbols)" = "$(printf '%s\n%s' "$address" "$address")"
grep -Eq ' T _ZN6Splash9setMatrixEPd@@POPPLER_147

phase=compile
mkdir -p /out/runtime
g++ -std=c++20 -O2 -fno-fast-math -ffp-contract=off -frounding-math -fPIE -pie \
  -Wall -Wextra -Werror -isystem /usr/include/poppler \
  "-DPROBE_LOADER=\"$loader\"" "-DREAL_BITMAP_CTOR=\"$constructor\"" \
  "-Wl,--dynamic-linker=/runtime/$loader" -Wl,-z,now -Wl,--export-dynamic \
  /probe.cc -lpoppler -o /out/probe

phase=loader
readelf -h /out/probe | grep -E "Machine:[[:space:]]+$machine$" >/dev/null
readelf -l /out/probe | grep -F "[Requesting program interpreter: /runtime/$loader]" >/dev/null
readelf -d /out/probe | grep -F 'Shared library: [libpoppler.so.147]' >/dev/null
readelf -Ws /out/probe | grep -F "$constructor" >/dev/null
"$interpreter" --list /usr/bin/pdftoppm > /tmp/poppler-cli-closure
"$interpreter" --list /out/probe > /tmp/poppler-probe-closure
for manifest in /tmp/poppler-cli-closure /tmp/poppler-probe-closure; do
  resolved=$(awk '$1 == "libpoppler.so.147" && $2 == "=>" && NF == 4 { print $3 }' "$manifest")
  test "$(realpath "$resolved")" = "$library"
done
"$interpreter" /usr/bin/pdftoppm -v >/tmp/poppler-version 2>&1
head -n1 /tmp/poppler-version | grep -Fxq 'pdftoppm version 25.03.0'

# Bind every native dependency copy to its installed package and exact bytes.
record_library() {
  local soname=$1 source=$2 resolved owner
  [[ "$soname" =~ ^[A-Za-z0-9_.+-]+$ && "$source" == /* && -f "$source" && ! -e "/out/runtime/$soname" ]]
  resolved=$(realpath "$source")
  if ! owner=$(dpkg-query -S "$resolved" 2>/dev/null); then
    # Some package manifests retain a pre-usrmerge path.
    owner=$(dpkg-query -S "$source")
  fi
  [[ "$owner" == *": /"* && "$owner" != *$'\n'* && "$owner" != *,* ]]
  dpkg-query -W -f='${binary:Package} ${Version} ${source:Package} ${source:Version}\n' "${owner%%: *}" >> /tmp/poppler-inventory
  install -m0444 "$resolved" "/out/runtime/$soname"
  printf '/runtime/%s\n' "$soname" >> /out/closure
}

phase=closure
record_library "$loader" "$interpreter"
while read -r name arrow source address; do
  case "$name" in
    linux-vdso.so.1|*/"$loader"|"$loader") continue ;;
  esac
  test "$arrow" = '=>'
  [[ "$address" =~ ^\(0x[0-9a-f]+\)$ ]]
  record_library "$name" "$source"
done < /tmp/poppler-probe-closure
chmod 0555 "/out/runtime/$loader" /out/probe
cmp -s "$library" /out/runtime/libpoppler.so.147
grep -Fxq "/runtime/libstdc++.so.6" /out/closure
test "$(realpath "$(g++ -print-file-name=libstdc++.so.6)")" = "$(realpath "/usr/lib/$triplet/libstdc++.so.6")"
cmp -s "/usr/lib/$triplet/libstdc++.so.6" /out/runtime/libstdc++.so.6

phase=inventory
cd /out
{
  printf 'Debian Poppler %s %s; GNU C++ %s.\n' "$version" "$architecture" "$(g++ -dumpfullversion)"
  sha256sum runtime/libpoppler.so.147 "runtime/$loader" /usr/bin/pdftoppm "$compiler"
  { sort /tmp/poppler-inventory; sha256sum runtime/*; } | sha256sum
} > /out/identity
 /tmp/poppler-symbols

phase=compile
mkdir -p /out/runtime
g++ -std=c++20 -O2 -fno-fast-math -ffp-contract=off -frounding-math -fPIE -pie \
  -Wall -Wextra -Werror -isystem /usr/include/poppler \
  "-DPROBE_LOADER=\"$loader\"" "-DREAL_BITMAP_CTOR=\"$constructor\"" \
  "-Wl,--dynamic-linker=/runtime/$loader" -Wl,-z,now -Wl,--export-dynamic \
  /probe.cc -lpoppler -o /out/probe

phase=loader
readelf -h /out/probe | grep -E "Machine:[[:space:]]+$machine$" >/dev/null
readelf -l /out/probe | grep -F "[Requesting program interpreter: /runtime/$loader]" >/dev/null
readelf -d /out/probe | grep -F 'Shared library: [libpoppler.so.147]' >/dev/null
readelf -Ws /out/probe | grep -F "$constructor" >/dev/null
"$interpreter" --list /usr/bin/pdftoppm > /tmp/poppler-cli-closure
"$interpreter" --list /out/probe > /tmp/poppler-probe-closure
for manifest in /tmp/poppler-cli-closure /tmp/poppler-probe-closure; do
  resolved=$(awk '$1 == "libpoppler.so.147" && $2 == "=>" && NF == 4 { print $3 }' "$manifest")
  test "$(realpath "$resolved")" = "$library"
done
"$interpreter" /usr/bin/pdftoppm -v >/tmp/poppler-version 2>&1
head -n1 /tmp/poppler-version | grep -Fxq 'pdftoppm version 25.03.0'

# Bind every native dependency copy to its installed package and exact bytes.
record_library() {
  local soname=$1 source=$2 resolved owner
  [[ "$soname" =~ ^[A-Za-z0-9_.+-]+$ && "$source" == /* && -f "$source" && ! -e "/out/runtime/$soname" ]]
  resolved=$(realpath "$source")
  if ! owner=$(dpkg-query -S "$resolved" 2>/dev/null); then
    # Some package manifests retain a pre-usrmerge path.
    owner=$(dpkg-query -S "$source")
  fi
  [[ "$owner" == *": /"* && "$owner" != *$'\n'* && "$owner" != *,* ]]
  dpkg-query -W -f='${binary:Package} ${Version} ${source:Package} ${source:Version}\n' "${owner%%: *}" >> /tmp/poppler-inventory
  install -m0444 "$resolved" "/out/runtime/$soname"
  printf '/runtime/%s\n' "$soname" >> /out/closure
}

phase=closure
record_library "$loader" "$interpreter"
while read -r name arrow source address; do
  case "$name" in
    linux-vdso.so.1|*/"$loader"|"$loader") continue ;;
  esac
  test "$arrow" = '=>'
  [[ "$address" =~ ^\(0x[0-9a-f]+\)$ ]]
  record_library "$name" "$source"
done < /tmp/poppler-probe-closure
chmod 0555 "/out/runtime/$loader" /out/probe
cmp -s "$library" /out/runtime/libpoppler.so.147
grep -Fxq "/runtime/libstdc++.so.6" /out/closure
test "$(realpath "$(g++ -print-file-name=libstdc++.so.6)")" = "$(realpath "/usr/lib/$triplet/libstdc++.so.6")"
cmp -s "/usr/lib/$triplet/libstdc++.so.6" /out/runtime/libstdc++.so.6

phase=inventory
cd /out
{
  printf 'Debian Poppler %s %s; GNU C++ %s.\n' "$version" "$architecture" "$(g++ -dumpfullversion)"
  sha256sum runtime/libpoppler.so.147 "runtime/$loader" /usr/bin/pdftoppm "$compiler"
  { sort /tmp/poppler-inventory; sha256sum runtime/*; } | sha256sum
} > /out/identity
