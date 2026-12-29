# Native Poppler probe

[M4-T187](tasks/M4/M4-T187-poppler-native-probe.md) exercises the private interfaces
proposed in [ADR 0073](decisions/0073-renderer-page-facts.md). It operates on an
embedded synthetic PDF in the two native PDF Inspector jobs. Release staging
remains denied and the probe has no application entry point.

## Reproduce

Run the **Qualify the pinned Poppler plan and draw interfaces in a private
sandbox** step from the PDF Inspector workflow. It requires a native Linux
x86-64 or arm64 runner with Docker and the workflow's pinned CPython. The
launcher accepts only the required architecture and scratch directory. It builds the
existing T74 system stage from its hash-pinned Debian root filesystem and
three verified signed trixie snapshot indices. For this stage it adds exact-version
`libpoppler147`, `libpoppler-dev` and `libpoppler-private-dev` packages matching
`poppler-utils` at `25.03.0-5+deb13u4`. The GNU C++ and binutils inputs resolve
from the same signed and digest-pinned indices. No wheel inputs enter this build.
[T74 provenance](signing-renderer-runtime.md#inputs-and-notices) ·
[T114 source verification](signing-renderer-facts.md#pinned-debian-source)

Before compilation the stage checks installed package architecture and source
identity, the compiler target and package, the ELF architecture and Poppler SONAME,
and the exported binary64 Splash matrix signature. It compiles offline against the
private headers with binary64 and IEC 559 assertions, contraction off, no fast math
and a rounding-aware compiler profile. It verifies that the CLI and probe resolve
the same exact Poppler file through the Debian loader, copies the probe's native
ELF closure and checks that the compiler's C++ runtime matches. Each library is
associated with its Debian package and source version. CI reports fixed version and
SHA-256 records for the compiler, loader, utility, core library and package and
library inventory.

The T138 disposable sandbox imports only the probe and its measured libraries.
It runs without network, checkout, credentials or writable root. It uses an
unprivileged identity with no capabilities, 128 MiB memory, one CPU, 16 processes,
5 CPU seconds and a 15-second container deadline per control. The launcher caps
the private capture at 4 KiB and verifies the exact exit status and diagnostics.
At runtime the probe verifies the actual loaded closure with `dl_iterate_phdr`,
matches the loader to the kernel's `AT_BASE` and resolves the real bitmap
constructor in the expected core library. The rounding mode and subnormal
behavior are checked before reading the fixture. A separate control loads a
byte-identical Poppler library from another directory and requires rejection
before parsing. The sandbox removes its containers and imported image.
[T138 sandbox](signing-inspector-release.md)

## Observations

The two-page PDF puts object 4 generation 1 before object 3 generation 0 in
the page tree. The first page inherits a translated and rotated CropBox and
tests endpoint clamping, while the second requests 1 × 1. A millionth-point
negative MediaBox endpoint exercises the lexer's native binary64 digit
accumulation. A plan-only output device receives the real `Page::displaySlice`
dispatch and uses the same `Page::createGfx` implementation to observe the Gfx
window, matrix, floating dimensions and separate crop callback. It returns
before page operators and records zero bitmap allocations. Both pages must
pass before Splash is constructed. A changed expectation for the second page
requires denial after the first page has passed, with zero allocations.

The draw device checks the real dispatch and Gfx state again, immediately
before the base `SplashOutputDev::startPage`. It reads all six live Splash
matrix coefficients after the base call and checks the first drawing operator
and an RGB marker. The normal role uses the stock crop-clip setting and reuses
the initial 1 × 1 bitmap. A separate role requests an explicit crop and checks
the closed crop path in both plan and draw, alongside the live 14 × 16 resize.

The probe interposes on the pinned ELF bitmap constructor and scopes its malloc
observer to the original constructor's RGB and alpha storage calls. This sees
the initial 1 × 1 construction and storage independently of the final
dimensions. The stock constructor also creates a 4 × 4 monochrome antialias
mask before the utility can switch antialiasing off. The probe observes that
separate allocation and requires zero RGB and mask allocations on plan denial.
One denial control returns ENOMEM for initial RGB storage, checks
the real constructor's null storage and exits before Splash can use it. Another
returns ENOMEM during the 14 × 16 resize and observes the original
`startPage` fall back to 1 × 1. It denies the fallback before page drawing.
An exact exit and allocation observation are required to pass either control.

## Limits of qualification

The probe measures the two fixture profiles and the exercised allocation sites.
The stock private interfaces expose the dispatched slice and Gfx state, clip
callback and resulting Splash matrix. The bitmap constructor runs before a
Splash subclass can enter its page callbacks. Its RGB failure and the resize
fallback have no dedicated status channel. The ELF and malloc observations are
test instrumentation tied to this native build. They establish the synthetic
failure behavior and its timing.

A deployable utility still needs an explicit failure path at initial and
subsequent allocation, checked before either buffer is used, and a shared or
retained Poppler plan consumed by the approved draw. A private source build with
reviewed hooks may be required to enforce these checks without interposition.
Qualification still needs the actual compiled Poppler floating-point flags,
including contraction across the admitted arithmetic, a whole-set immutable
handoff, a proven visible clip and fractional edge policy, complete resource
bounds, pinned fonts, and the evidence frame and release checks described in
T114. The probe neither processes user files nor emits bitmaps or release
artifacts. Existing T74 renderer, T76 render checks and T82 staging denial
continue to run.

## Licences and source

The checked-in probe source is AGPL-3.0-or-later. The isolated native probe is
the only new executable linked to Poppler. The pinned Poppler headers and core
include Xpdf files with a GPLv2 or GPLv3 choice and Poppler files under
GPL-2.0-or-later, alongside the component notices in Debian's copyright file.
Use GPLv3 for the Poppler side of the combined work under GPLv3 §13 and keep
the OpenCharter worker across the T114 process boundary. The GNU toolchain
includes GPL-covered components, the GCC runtime library exception applies to
the eligible runtime libraries and glibc carries LGPL terms. The native
closure also includes the Poppler image, compression, font, color and TLS
dependencies described by T114, including LGPL GnuTLS, GpgME++'s GPL/LGPL
grants, MPL-2.0 NSS and NSPR, and the component-specific FreeType, IJG, TIFF,
PNG, zlib, MIT and BSD notices. T74's system build retains its URW font
embedding exception and Poppler CMap terms. The probe sandbox copies only the
measured ELF closure and no font or CMap files.
[Debian Poppler copyright](https://sources.debian.org/src/poppler/25.03.0-5%2Bdeb13u4/debian/copyright/) ·
[T114 linked component notices](signing-renderer-facts.md#licences-and-distribution) ·
[GPLv3 §13](https://www.gnu.org/licenses/gpl-3.0.html#section13) ·
[GCC Runtime Library Exception](https://www.gnu.org/licenses/gcc-exception-3.1.html)

Before any distribution, retain the actual per-architecture installed package
inventory and applicable notices, verify each runtime grant including
MPL secondary licence eligibility, and provide the applicable corresponding
source and build scripts. For Poppler this includes the exact Debian source
archive and patches, and any utility patches and configuration. The T114
signed source record identifies those inputs. No probe executable, package,
image or build artifact is published by this qualification.
