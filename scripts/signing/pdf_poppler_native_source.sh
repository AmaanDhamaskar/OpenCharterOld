#!/bin/bash
# SPDX-License-Identifier: AGPL-3.0-or-later
set -Eeuo pipefail
umask 022
phase='source verification'
trap 'printf "Poppler source build phase failed (%s).\n" "$phase" >&2' ERR

allocation=false
checked_draw=false
case "$#:${1-}" in
  0:) ;;
  1:allocation) allocation=true ;;
  1:checked-draw) allocation=true; checked_draw=true ;;
  *) exit 1 ;;
esac

work=/tmp/poppler
version=25.03.0-5+deb13u4
dsc=poppler_$version.dsc
verify_archives() (
  cd "$1" &&
  test "$(stat -c %s "$dsc")" = 3966 &&
  test "$(stat -c %s poppler_25.03.0.orig.tar.xz)" = 1954516 &&
  test "$(stat -c %s "poppler_$version.debian.tar.xz")" = 44732 &&
  sha256sum --check --status --strict <<'PINS'
b895e1e28568a486523f93dd5a8707ecb16767c5f134a6e23510b0597114c628  poppler_25.03.0-5+deb13u4.dsc
97da4ff88517a6bbd729529f195f85c8d7a0c3bb4a3d57cb0c685cbb052fe837  poppler_25.03.0.orig.tar.xz
2605b5d7e6ce17a307d067048386deedfc41fdac6f75f81ad76050f517fc0de4  poppler_25.03.0-5+deb13u4.debian.tar.xz
PINS
)
verify_archives /archives
mkdir -p "$work/changed"
cp /archives/* "$work/changed/"
# Preserve the byte count so this denial exercises the archive digest.
printf '!' | dd of="$work/changed/$dsc" bs=1 seek=0 conv=notrunc status=none
if verify_archives "$work/changed"; then
  false
fi
rm -rf "$work/changed"

phase=packages
python3 -IB -c "import hashlib, pathlib, shlex"
test "$(g++ -dumpfullversion)" = 14.2.0
architecture=$(dpkg --print-architecture)
case "$architecture" in
  amd64) target=x86_64-linux-gnu; machine_flags='-march=x86-64 -mtune=generic -msse2 -mfpmath=sse' ;;
  arm64) target=aarch64-linux-gnu; machine_flags='-march=armv8-a -mtune=generic' ;;
  *) false ;;
esac
test "$(g++ -dumpmachine)" = "$target"
test "$(gcc -dumpmachine)" = "$target"
test "$(gcc -dumpfullversion)" = 14.2.0
fpu_flags="-fno-fast-math -fno-unsafe-math-optimizations -fno-associative-math -fno-finite-math-only"
fpu_flags="$fpu_flags -ffp-contract=off -frounding-math -fexcess-precision=standard"
export SOURCE_DATE_EPOCH=1798329600
cat > "$work/strict-fp.h" <<'CPP'
#if __FLT_EVAL_METHOD__ != 0 || __DBL_MANT_DIG__ != 53 || __DBL_MAX_EXP__ != 1024 || defined(__FAST_MATH__) || __FINITE_MATH_ONLY__
#error The Poppler qualification requires strict binary64 arithmetic.
#endif
CPP

src=$work/source
obj=$work/compiled
cd "$work"
for build in first second; do
  phase=extraction
  # APT authenticated these exact archives; dpkg-source applies 3.0 (quilt)
  # offline without consulting an additional, ambient maintainer keyring.
  dpkg-source -x --no-check /archives/"$dsc" "$src"
  (cd "$src" && sha256sum --check --status --strict <<'PINS'
484de4197d7d27f12f5b18df19e557808fa0bbbd060004bd56385c5f7cbfd880  debian/copyright
a9eae3fef99cbc8358972a90b28174f12aa2a5cdfb884a4ecf195a464c21bdce  debian/patches/series
71ec2aeadd82dcdc5185b568e80180b804feb5683047a5ee8671806f641f50fe  poppler/PDFDoc.cc
072c9373c876caa4b0d4137040b35834ed9c707ac3c3874cb78f7013f65e4396  poppler/Page.cc
f551d09a1dce5dda5787cc66305714259a0ba24766a765cbbcd9af27cc0cd741  poppler/SplashOutputDev.cc
PINS
  )

  if "$allocation"; then
    phase='allocation source'
    printf '%s  %s\n' '2d09c8b1518845310cd8c1485f2552538f16636bfa711d711e9d0dbf9ab9e30b' /qualification/pdf_poppler_native_allocation.py \
      | sha256sum --check --status --strict
    python3 -IB /qualification/pdf_poppler_native_allocation.py "$src" \
      /qualification/pdf_poppler_native_allocation.hh > "$work/$build-allocation"
    if "$checked_draw"; then
      printf '%s  %s\n' '636816b65f2521a37cdf5cf0d425c550db13810172df378352d3971ba3654349' /qualification/pdf_poppler_native_draw_source.py \
        | sha256sum --check --status --strict
      python3 -IB /qualification/pdf_poppler_native_draw_source.py "$src" \
        /qualification/pdf_poppler_native_draw_allocation.hh > "$work/$build-draw"
    fi
  fi

  phase=configuration
  flags="$machine_flags $fpu_flags -include $work/strict-fp.h"
  cmake -S "$src" -B "$obj" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_COMPILER=/usr/bin/gcc -DCMAKE_CXX_COMPILER=/usr/bin/g++ \
    "-DCMAKE_C_FLAGS=$flags" "-DCMAKE_CXX_FLAGS=$flags" \
    -DCMAKE_SKIP_RPATH=ON -DCMAKE_SHARED_LINKER_FLAGS=-Wl,--build-id=sha1 \
    -DCMAKE_EXE_LINKER_FLAGS=-Wl,--build-id=sha1 \
    -DBUILD_SHARED_LIBS=ON -DUSE_FLOAT=OFF -DENABLE_UNSTABLE_API_ABI_HEADERS=ON \
    -DENABLE_BOOST=ON -DENABLE_UTILS=ON -DENABLE_LCMS=ON -DENABLE_LIBCURL=ON \
    -DENABLE_GPGME=ON -DENABLE_NSS3=ON -DENABLE_LIBTIFF=ON \
    -DCURL_LIBRARY="/usr/lib/$target/libcurl-gnutls.so" \
    -DENABLE_LIBOPENJPEG=openjpeg2 -DENABLE_DCTDECODER=libjpeg \
    -DENABLE_CPP=OFF -DENABLE_GLIB=OFF -DENABLE_QT5=OFF -DENABLE_QT6=OFF \
    -DBUILD_MANUAL_TESTS=OFF -DRUN_GPERF_IF_PRESENT=OFF

  phase='core compilation'
  if ! cmake --build "$obj" --parallel 4 --verbose --target pdftoppm > "$work/compile.log" 2>&1; then
    diagnostics=$work/compile.log
    if grep -Eq 'missing and no known rule to make it' "$diagnostics"; then
      phase='missing build prerequisite'
      awk -F"'" '/missing and no known rule to make it/ {
          parts = split($2, path, "/")
          if (path[parts] ~ /^[A-Za-z0-9_.+-]+$/ && length(path[parts]) < 60)
            printf "Poppler build prerequisite missing: %s.\n", path[parts]
        }' "$diagnostics" >&2
    elif grep -Eq 'No such file or directory|file not found' "$diagnostics"; then
      phase='compiler input missing'
    elif grep -Eq 'unrecognized command.line option|is not supported|not valid for' "$diagnostics"; then
      phase='compiler flags rejected'
    elif grep -Eq 'strict binary64 arithmetic' "$diagnostics"; then
      phase='binary64 compiler guard'
    elif grep -Eq 'Killed signal|Cannot allocate memory|virtual memory exhausted|No space left on device' "$diagnostics"; then
      phase='compiler resource limit'
    elif grep -Eq 'ninja: .*posix_spawn|Resource temporarily unavailable|Permission denied' "$diagnostics"; then
      phase='compiler process rejected'
    elif grep -Eq 'ninja: .*unknown target' "$diagnostics"; then
      phase='missing CLI build target'
    elif grep -Eq '^[^:]+:.*(fatal error:|error:)' "$diagnostics"; then
      phase='compiler rejected source'
    elif grep -Eq 'undefined reference|cannot find -l' "$diagnostics"; then
      phase='native linker rejected'
    fi
    awk -F: '$1 ~ /^\/tmp\/poppler\/source\/(poppler|splash|goo|utils)\/[A-Za-z_0-9]+[.](h|c|cc)$/ &&
        $2 ~ /^[0-9]+$/ && $3 ~ /^[0-9]+$/ && $4 ~ /error/ {
        sub(/^.*\//, "", $1)
        printf "Poppler compiler rejected public source %s line %d.\n", $1, $2
        exit
      }' "$diagnostics" >&2
    printf 'Poppler source build commands started: %s.\n' \
      "$(grep -Ec '^\[[0-9]+/[0-9]+\] ' "$diagnostics" || true)" >&2
    false
  fi
  phase=flags
  python3 -IB /qualification/pdf_poppler_native_flags.py "$architecture" "$work" > "$work/$build"
  cd "$obj"
  sha256sum libpoppler.so.147.0.0 utils/pdftoppm >> "$work/$build"
  cd "$work"
  if [[ "$build" == first ]]; then
    rm -rf -- "$src" "$obj" "$work/compile.log"
  fi
done

phase=repeatability
cmp -s first second

# Use the rebuilt private headers and generated configuration for T187's probe.
phase='probe headers'
mkdir -p "$work/include/poppler"
ln -s "$src"/poppler/*.h "$src/splash" "$src/goo" \
  "$obj/poppler/poppler-config.h" "$obj/poppler_private_export.h" "$work/include/poppler/"
if "$allocation"; then
  cmp -s first-allocation second-allocation
  install -m0444 second-allocation /out/allocation-identity
  if "$checked_draw"; then
    cmp -s first-draw second-draw
    install -m0444 second-draw /out/draw-identity
    /bin/bash /qualification/pdf_poppler_native_build.sh source checked-draw
  else
    /bin/bash /qualification/pdf_poppler_native_build.sh source allocation
  fi
else
  /bin/bash /qualification/pdf_poppler_native_build.sh source
fi

phase=inventory
{
  printf 'Poppler source %s %s; GNU C++ 14.2.0.\n' "$version" "$architecture"
  build_id=$(readelf -n /out/runtime/libpoppler.so.147 | awk '$1 == "Build" && $2 == "ID:" {print $3}')
  [[ "$build_id" =~ ^[a-f0-9]{40}$ ]]
  printf 'GNU build ID %s.\n' "$build_id"
  cat /tmp/poppler-system-links
  sed -n 's/  libpoppler\.so\.147\.0\.0$/  source-library/p; s#  utils/pdftoppm$#  source-pdftoppm#p' second
  sed -n '/  fp-commands$/p; /  fp-objects$/p' second
  {
    cat /usr/share/doc/renderer-packages.tsv
    sort /tmp/poppler-inventory
    sha256sum /usr/bin/{gcc,g++,ld,cmake,ninja,dpkg-source} /archives/* /out/runtime/*
  } | sha256sum | sed 's/  -$/  build-and-runtime-inputs/'
} > /out/source-identity
