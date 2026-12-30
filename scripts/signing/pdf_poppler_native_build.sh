#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
set -Eeuo pipefail
export LC_ALL=C
umask 022
phase=packages
trap 'printf "Poppler build phase failed (%s).\n" "$phase" >&2' ERR

version=25.03.0-5+deb13u4
probe_source=/probe.cc
pdftoppm=/usr/bin/pdftoppm
includes=(-isystem /usr/include/poppler)
link=(-lpoppler)
loader_options=()
probe_flags=()
if [[ ${1-} == source ]]; then
  if [[ $# == 2 && $2 == checked-draw ]]; then
    probe_flags=(-DPOPPLER_ALLOCATION_CONTROL -DPOPPLER_CHECKED_DRAW)
  elif [[ $# == 2 && $2 == allocation ]]; then
    probe_flags=(-DPOPPLER_ALLOCATION_CONTROL)
  else
    test "$#" = 1
  fi
  work=/tmp/poppler
  probe_source=/qualification/pdf_poppler_native_probe.cc
  pdftoppm=$work/compiled/utils/pdftoppm
  includes=(-isystem "$work/include" -isystem "$work/include/poppler" -isystem "$work/compiled")
  link=("$work/compiled/libpoppler.so.147")
  loader_options=(--library-path "$work/compiled")
else
  test "$#" = 0
fi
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
packaged=$(realpath "/usr/lib/$triplet/libpoppler.so")
library=$packaged
if [[ ${#loader_options[@]} != 0 ]]; then
  library=$(realpath "${link[0]}")
  test "$library" = "$work/compiled/libpoppler.so.147.0.0"
fi
interpreter=$(realpath "/lib/$loader" 2>/dev/null || true)
if [[ ! -f "$interpreter" ]]; then
  interpreter=$(realpath "/lib64/$loader")
fi
test -f "$interpreter"
readelf -h "$library" | grep -E "Machine:[[:space:]]+$machine$" >/dev/null
readelf -h "$interpreter" | grep -E "Machine:[[:space:]]+$machine$" >/dev/null
readelf -d "$library" | grep -F 'Library soname: [libpoppler.so.147]' >/dev/null
test "$(dpkg-query -S "$packaged")" = "libpoppler147:$architecture: $packaged"
if [[ "$library" != "$packaged" ]]; then
  phase=dependencies
  # The compiler may move a loader or GCC unwind dependency between a direct
  # edge and the transitive closure. All other core SONAMEs must match.
  direct_links() {
    readelf -d "$1" | awk '/NEEDED/ {print $NF}' | sort
  }
  direct_links "$library" > /tmp/poppler-source-needed
  direct_links "$packaged" > /tmp/poppler-packaged-needed
  functional_links() {
    awk -v loader="[$loader]" '$0 != loader && $0 != "[libgcc_s.so.1]"' "$1"
  }
  diff <(functional_links /tmp/poppler-source-needed) <(functional_links /tmp/poppler-packaged-needed)
  for soname in "$loader" libgcc_s.so.1; do
    edge=equal
    if grep -Fxq "[$soname]" /tmp/poppler-source-needed; then
      if ! grep -Fxq "[$soname]" /tmp/poppler-packaged-needed; then edge=source-direct; fi
    elif grep -Fxq "[$soname]" /tmp/poppler-packaged-needed; then
      edge=packaged-direct
    fi
    printf '%s %s\n' "$soname" "$edge" >> /tmp/poppler-system-links
  done
fi

phase=symbols
nm -D --defined-only "$library" > /tmp/poppler-symbols
read -r address constructor < <(
  awk '$3 ~ /^_ZN12SplashBitmapC1E.*@@POPPLER_147$/ { sub(/@@POPPLER_147$/, "", $3); print $1, $3 }' /tmp/poppler-symbols
)
test "$(awk '$3 ~ /^_ZN12SplashBitmapC[12]E.*@@POPPLER_147$/ { print $1 }' /tmp/poppler-symbols)" = "$(printf '%s\n%s' "$address" "$address")"
grep -Eq ' T _ZN6Splash9setMatrixEPd@@POPPLER_147$' /tmp/poppler-symbols
if [[ ${#probe_flags[@]} != 0 ]]; then
  grep -Eq ' T _ZN6Splash5clearEPhh@@POPPLER_147$' /tmp/poppler-symbols
fi
if [[ ${2-} == checked-draw ]]; then
  grep -Eq ' T _ZN12SplashBitmapD1Ev@@POPPLER_147$' /tmp/poppler-symbols
fi

phase=compile
mkdir -p /out/runtime
g++ -std=c++20 -O2 -fno-fast-math -ffp-contract=off -frounding-math -fPIE -pie \
  -Wall -Wextra -Werror "${includes[@]}" "${probe_flags[@]}" \
  "-DPROBE_LOADER=\"$loader\"" "-DREAL_BITMAP_CTOR=\"$constructor\"" \
  "-Wl,--dynamic-linker=/runtime/$loader" -Wl,-z,now -Wl,--export-dynamic \
  "$probe_source" "${link[@]}" -o /out/probe 2>/tmp/poppler-compiler.log || {
    awk -F: -v source="$probe_source" '
      $2 ~ /^[0-9]+$/ && $3 ~ /^[0-9]+$/ && $4 ~ /error/ {
        file = ""
        if ($1 == source) {
          file = "probe"
        } else if ($1 ~ /\/pdf_poppler_native_(facts|draw|grant)\.hh$/) {
          file = $1
          sub(/^.*\/pdf_poppler_native_/, "", file)
          sub(/\.hh$/, "", file)
        }
        if (file != "") {
          printf "Poppler probe compiler rejected %s line %d.\n", file, $2
          if (++reported == 4) exit
        }
      }' /tmp/poppler-compiler.log >&2
    false
  }

phase=loader
readelf -h /out/probe | grep -E "Machine:[[:space:]]+$machine$" >/dev/null
readelf -l /out/probe | grep -F "[Requesting program interpreter: /runtime/$loader]" >/dev/null
readelf -d /out/probe | grep -F 'Shared library: [libpoppler.so.147]' >/dev/null
readelf -Ws /out/probe | grep -F "$constructor" >/dev/null
"$interpreter" "${loader_options[@]}" --list "$pdftoppm" > /tmp/poppler-cli-closure
"$interpreter" "${loader_options[@]}" --list /out/probe > /tmp/poppler-probe-closure
if [[ "$library" != "$packaged" ]]; then
  phase=dependencies
  "$interpreter" --list /out/probe > /tmp/poppler-packaged-closure
  resolved_links() {
    awk '$2 == "=>" && $1 != "libpoppler.so.147" {print $1, $3}' "$1" | sort
  }
  diff <(resolved_links /tmp/poppler-probe-closure) <(resolved_links /tmp/poppler-packaged-closure)
  phase=loader
fi
for manifest in /tmp/poppler-cli-closure /tmp/poppler-probe-closure; do
  resolved=$(awk '$1 == "libpoppler.so.147" && $2 == "=>" && NF == 4 { print $3 }' "$manifest")
  test "$(realpath "$resolved")" = "$library"
done
"$interpreter" "${loader_options[@]}" "$pdftoppm" -v >/tmp/poppler-version 2>&1
head -n1 /tmp/poppler-version | grep -Fxq 'pdftoppm version 25.03.0'

# Bind every native dependency copy to its installed package and exact bytes.
record_library() {
  local soname=$1 source=$2 resolved owner measured
  [[ "$soname" =~ ^[A-Za-z0-9_.+-]+$ && "$source" == /* && -f "$source" && ! -e "/out/runtime/$soname" ]]
  resolved=$(realpath "$source")
  if [[ "$soname" == libpoppler.so.147 && "$library" != "$packaged" ]]; then
    test "$resolved" = "$library"
    printf 'source-poppler %s poppler %s\n' "$version" "$version" >> /tmp/poppler-inventory
  else
    if ! owner=$(dpkg-query -S "$resolved" 2>/dev/null); then
      # Some package manifests retain a pre-usrmerge path.
      owner=$(dpkg-query -S "$source")
    fi
    [[ "$owner" == *": /"* && "$owner" != *$'\n'* && "$owner" != *,* ]]
    dpkg-query -W -f='${binary:Package} ${Version} ${source:Package} ${source:Version}\n' "${owner%%: *}" >> /tmp/poppler-inventory
  fi
  measured=$(sha256sum < "$resolved")
  printf '%s %s\n' "${measured%% *}" "$soname" >> /tmp/poppler-runtime-digests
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
  printf '%s\n' "$architecture"
  sort -k2 /tmp/poppler-runtime-digests
} > /out/runtime-digests
{
  printf 'Debian Poppler %s %s; GNU C++ %s.\n' "$version" "$architecture" "$(g++ -dumpfullversion)"
  sha256sum runtime/libpoppler.so.147 "runtime/$loader" /usr/bin/pdftoppm "$compiler"
  { sort /tmp/poppler-inventory; cat runtime-digests; } | sha256sum
} > /out/identity
