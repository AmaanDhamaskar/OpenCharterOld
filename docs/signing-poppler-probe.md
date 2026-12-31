# Native Poppler probe

[M4-T187](tasks/M4/M4-T187-poppler-native-probe.md) exercises the private interfaces
proposed in [ADR 0073](decisions/0073-renderer-page-facts.md). [M4-T201](tasks/M4/M4-T201-signing-poppler-build.md)
runs the same embedded synthetic PDF against an offline rebuild of the pinned
Debian source. [M4-T210](tasks/M4/M4-T210-signing-poppler-allocation.md)
qualifies a separate source build that requires actual bitmap allocation success.
The PDF Inspector workflow runs all three profiles on native Linux x86-64 and arm64. Release staging remains denied and the probe has no
application entry point.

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

## Reproduce the source build

Run **Qualify the verified, repeatable offline Poppler source build** on the
same native runners. The launcher takes the same scratch and architecture
arguments with `--from-source`. The existing packaged jobs continue to run
independently. The source job adds the trixie `deb-src` index alongside the T74
binary indices. The T74 keyring and pinned `InRelease` records authenticate
both. APT checks the signed indices' sizes and hashes before staging the exact
packages and downloading the source. The offline step checks the T114 byte
counts and SHA-256 pins of the three archives again, and verifies that a
same-length change to the source descriptor is denied. It extracts with
`dpkg-source` and checks the exact patch-series digest and the patched page,
document and Splash output source identified by T114.
[T114 signed source pins and evidence](signing-renderer-facts.md#pinned-debian-source)

The compile stage runs as an unprivileged user in an offline build container.
It uses a 1 GiB disposable build filesystem, four compiler jobs, per-process
memory, file, process and descriptor limits, and an 18-minute deadline.
The stage uses the signed snapshot's CMake, Ninja and GNU C++ 14.2.0.
The two clean builds use the same absolute paths, C locale, UTC, snapshot
epoch, Release optimization, native baseline ISA and explicit CMake options.
The build targets only `pdftoppm` and the core it requires. It uses the
verified archive's pre-generated lookup sources, disables C++, GLib and Qt
wrappers, omits build rpaths and preserves the native core's packaged
dependency profile. Source and CLI ELF bytes, compile commands and compiled
C++ object digests must match between the clean builds on each architecture.
[Poppler release build definitions](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/CMakeLists.txt)

The auditor reads the actual verbose Ninja compile invocations and requires
the matching object files, including the lexer, catalog, page planning, Gfx,
Splash output device, Splash implementation and CLI. GCC must use
`-fno-fast-math -fno-unsafe-math-optimizations -fno-associative-math
-fno-finite-math-only -ffp-contract=off -frounding-math
-fexcess-precision=standard`. x86-64 uses baseline SSE2 scalar arithmetic and
arm64 the baseline Armv8-A floating-point instructions. The compile-time
guard requires `__FLT_EVAL_METHOD__ == 0` and binary64 double limits. The
probe retains its binary64 Splash and runtime rounding and subnormal checks.
The auditor exercises missing commands, duplicate commands, absent flags
and unsafe overrides as denial controls.
[GCC 14.2 optimization options](https://gcc.gnu.org/onlinedocs/gcc-14.2.0/gcc/Optimize-Options.html)

The probe compiles against the rebuilt private headers and generated
configuration. ELF inspection checks the architecture, SONAME, exported
binary64 matrix and bitmap symbols, and the native dependency profile. A loader or GCC unwind dependency may
move between a direct and transitive edge. The complete resolved dependency
set and paths must match the packaged probe's closure apart from the rebuilt
core. The glibc loader must resolve the actual source-built library for both the
rebuilt CLI and probe. The build compares the staged core bytes with that
file. The launcher rechecks the exported core SHA-256 before importing the
read-only offline runtime. The probe checks the loaded closure, loader and
resolved bitmap constructor before it parses the fixture. A byte-identical
library in a different directory must still be denied. The source job prints
fixed control outcomes and build identity records including the core GNU build
ID and the library, CLI, compile and package inventory digests.

## Reproduce the allocation build

Run **Qualify the verified, repeatable offline Poppler allocation build** with
`--allocation-profile` on the same native runners. This lane starts from T201's
verified Debian archives and patched tree. Before either clean compile, it
checks the digest of the reviewed modification script. The script verifies the
original and modified bytes of `poppler/SplashOutputDev.cc`, `splash/Splash.cc`
and `splash/SplashBitmap.cc` and the digest of the original OpenCharter allocation helper. It requires a
single match at each edit site. The two clean builds must agree on modified
source, compile and object evidence, core and CLI bytes. The separate complete
profile includes the probe, verified source modification record, rebuilt core
and native runtime. Each architecture has independent runtime and complete
profile pins. The launcher denies changed or unpinned inputs before staging or
T61 admission and runs the same T209 planning and replay checks.
[Source and helper digest pins](../scripts/signing/pdf_poppler_native_allocation.py) ·
[Runtime manifest measurement](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52677870340) ·
[x86-64 complete profile measurement](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52684270958/job/163045528955) ·
[arm64 complete profile measurement](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52684270958/job/163045528729)

The checked source path validates the initial RGB bitmap before constructing
Splash. It checks the initial monochrome antialias mask before using it. At
`startPage` it validates floating dimensions before conversion, preserves
Splash rounding and admits the approved 1 × 1 and 14 × 16 surfaces. It
requires a top-down RGB8 surface with the expected padded stride, dimensions,
RGB storage and alpha storage even on initial allocation or reuse. The RGB
stride is 4 bytes at 1 × 1 and 44 bytes at 14 × 16, with 1 and 224 bytes of
alpha storage respectively. The 4 × 4 mask requires four bytes at stride 1.
A resize
must allocate and validate the entire replacement before it can displace
the previous bitmap. Allocation denial exits with fixed status 28 and discards
the process's provisional output. No fallback allocation, page drawing or
pixel extraction follows denial.

The original T187 live geometry, initial reuse and resized pixel controls run
in this lane. Tests inject failure for the initial RGB bitmap object, RGB and
alpha storage, the mask object and storage, and the resized bitmap object, RGB
and alpha storage. Each site also exercises failure of its separation metadata
allocation. Five controls allocate a valid 1 × 1 bitmap and change exactly
one metadata field after construction. They vary stride, row padding, width,
height and color mode separately while preserving all allocated storage.
Other controls pass out-of-bounds, nonfinite and zero dimensions to the real
`startPage` preflight. All 19 controls require a fixed fault observation and
the source build's fixed failure result.

The allocation probe checks the versioned `Splash::clear` symbol and
observes calls from inside Poppler at the entry to the real pixel fill. The
successful reuse and resize controls each call it once during device
construction and once during page setup, then draw and read a marker pixel.
Initial bitmap and mask faults must precede the first clear. Resize and
dimension preflight faults follow the successful initial clear and must
prevent the next one. If any clear is reached after a fault, the test fails
before writing pixels. The verified Poppler source makes the allocation
decision independently of this observer.

The checked helper and edit script are AGPL-3.0-or-later. Distribution would
require the exact original Debian source and quilt patches, the reviewed
edit script and helper, build and configuration inputs, and the linked
components' applicable notices and corresponding source. See
[Licences and source](#licences-and-source).

## Hosted comparison

The native source jobs used Debian Poppler `25.03.0-5+deb13u4` with GNU C++
`14.2.0`. Each verified a clean rebuild and reached the same six fixed
geometry, bitmap and denial outcomes as the packaged T187 controls. x86-64
preserved the packaged direct core links. On arm64 the packaged core lists
`ld-linux-aarch64.so.1` directly, and the rebuilt core lists `libgcc_s.so.1`
directly. Both resolve the same native dependency set from the same paths
apart from the measured Poppler core.

| Native architecture | Rebuilt core GNU build ID | Rebuilt core SHA-256 |
| --- | --- | --- |
| x86-64 | `8536d76d239c8087dc0dec72b9390c9db4f12e50` | `9b7c4f382815c79155fff168b060e7b37608b2b1f77cb44d8bb87ab5c8222cb2` |
| arm64 | `f85a17a9ae02ada83f826296e226bf6c3102f7dc` | `aba46bd6724c62033109ed51d0cbe66fdddc2c57ab57db4d388b92c36baaf07c` |

The job records also identify the CLI, actual compiler commands, compiled
objects and signed build and runtime inputs. Both builds remain synthetic
qualification inputs and T82 release staging stays closed.
[x86-64 source evidence](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52649795563/job/162931989706) ·
[arm64 source evidence](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52649795563/job/162931989102)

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

## Ordered facts and independent replay

[M4-T209](tasks/M4/M4-T209-signing-poppler-facts.md) qualifies a plan-only
role on both the packaged and rebuilt runtimes. Two generation-zero
documents contain four pages with different rotations, translated inherited
boxes, a partially out-of-media crop, and fractional padding. The order of
the page tree differs from the order of the objects. The original
generation-one T187 PDF remains a separate plan and draw control.

Before the native build, the launcher checks the generated PDFs against the
independent size, SHA-256 and order pins. It compiles those exact synthetic
bytes and their pinned digests into the probe. The bridge later admits the
complete ordered set through T61 and holds the original job and review while
the native sandbox runs. The launcher checks the admitted copies against the
same pins and stages them with a private descriptor in the read-only image.
The descriptor contains the 32-byte profile digest followed by one 39-byte
record per slot with its ordinal, length, digest and expected page count.
The probe compares each staged PDF byte for byte against its compiled
fixture and checks the descriptor digest before giving the same immutable
buffer to Poppler. Warnings, xref recovery, incomplete traversal, budget
overruns and cancellation deny the entire set. The independent fixture bytes
and T61's bounded page-tree walk establish completeness. Poppler's past-count
page lookup is a defensive assertion about its API.

The pinned Debian build measures each resolved ELF before exporting it and
records the digest under its runtime SONAME in the architecture-specific
manifest. The launcher checks the full manifest against the independently
recorded SHA-256 for that architecture and build lane, then compares its
entries with the exact closure. Before staging, the launcher verifies the
complete profile against a separate pin for each architecture and build
lane. That profile covers the measured probe, native build identity, closure,
runtime manifest and source identity for the rebuilt lane. An unpinned or
changed profile fails before image creation or T186 admission. The launcher
archives the verified probe and closure bytes and checks each runtime ELF
against the manifest as it archives it. One control changes the probe with
the original runtime manifest. Another changes the loader bytes under the
original name. Both must be denied before import.
[Native manifest baselines](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52664594989) ·
[Separate complete profile measurements](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52670899696)

At 144 DPI the actual slice dispatch supplies the selected boxes, rotation,
page reference and slice. Gfx supplies the live draw window, transform and
floating raster dimensions. The plan observes the separate closed crop
callback for padded windows and applies Splash's allocation rounding to the
live dimensions. The only output from a successful native plan is one complete
provisional T114 v1 frame, with raw binary64 words and bounded counts. The
probe denies any bitmap constructor and returns before page contents. A
changed descriptor, a same-length changed source in the second slot and
cancellation after the first slot produce fixed denials with zero bitmap
allocations. Once publication starts, SIGTERM exits with a failure status.
The controls raise SIGTERM after the first write and after the last write.
The launcher checks that both partial and complete output from those
processes have a failing exit status. It passes only the zero-exit frame
to the bridge.

The workflow uses the existing pinned Node and pnpm with the frozen signing
fixture install. The launcher takes the Node location in
`PDF_POPPLER_FIXTURE_NODE` and runs the bridge with a fixed deadline and
network access disabled. The bridge checks the unchanged frame through
T186, which runs T128 and T127 against the T61 admission and original review
and cancellation signal. A late matrix disagreement reaches T186 after
passing T128. The controls also reject a missing required clip, changed
source and profile descriptors, missing or extra facts, a different review
and cancelled input. Only fixed control outcomes leave scratch.

## Whole-set acceptance before draw

[M4-T217](tasks/M4/M4-T217-signing-poppler-draw-grant.md) adds a separate
acceptance-only matrix for the pinned Debian library and checked allocation
build on native x86-64 and arm64. Use the matching PDF Inspector step with
`--draw-grant` and, for the checked source lane, `--allocation-profile`.
The original T209 fixtures, ordered replay and T210 allocation denials
continue in their original jobs.
[Independent native profile measurements](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52697967391)

The ordered colored fixture set has two PDFs with five pages. Four larger
pages use translated crop boxes and the four rotations. Each larger page
has red, green, blue and magenta marks identifying its four PDF-space
corners. Black marks outside the crop expose a missing clip on a fractional
edge when T211 draws the same bytes. The 1 × 1 page has a blank crop with
two fractional edges because its only pixel must stay white under T76.
The launcher checks the admitted blank page content and the planned 1 × 1
extent. The generator uses T61-admitted image operations and reusable 1 × 1
DeviceRGB samples for the colored pages. The launcher independently pins
each PDF's exact size, digest, page count and position before compilation
and after T61 admission.

An independently measured complete native profile is required before the
launcher stages any job. The coordinator holds a fresh job context with
a random identity, a monotonic deadline, the verified profile and fixed
144 DPI crop, top-down RGB8, opaque white, antialiasing-off and annotation-off
settings. Node performs actual T61 admission and holds the original review
and cancellation signal while Poppler plans the complete ordered set. The
bridge runs T186, including T128 and T127, and serializes its full accepted
result. This includes the ordered source descriptors and every binary64,
geometry and dispatch fact. The coordinator checks exact equality with the
original frame and consumes its private authority for any terminal outcome,
including failure or cancellation. A duplicate dispatch cannot re-use it.

Only a successful handoff makes the private grant bytes available through a
read-only scratch mount. The native caller takes an exclusive lock on the
separate per-job state file and empties it before planning. This file is the
only writable mount in the synthetic consumer. It lives inside the
coordinator's private scratch directory, and the coordinator empties and
removes it on exit, including launch failure. A fresh consumer gets the same
spent state and rejects the identical approved record on replay.
The consumer checks every immutable source against its compiled fixture and
runs the actual T209 planning path again. It compares the complete frame,
job context and fixed settings and checks the live deadline before
returning with zero page operators and bitmap allocations. The coordinator
removes the scratch grant and the sandbox verifies container and image
teardown. Fixture bytes, frame bytes and grants stay private. The grant
consumer uses the existing 4 KiB capture bound, an 8 KiB bridge limit and
fixed diagnostics.

Controls deny a late matrix change that passes T128, a different review or
cancellation signal, cancellation, stale deadlines, changed profile and source
descriptors, changed native source bytes, a different job identity, a changed
replanned frame, identical native replay, duplicate dispatch and short,
surplus or absent bytes. T211 uses the checked allocation profile for actual draw and verifies
pixel positions, active clipping and white fractional edges below. Independent T200
agreement on the complete source set and the trusted service handoff are
explicit release gates. T82 staging stays closed.

The added fixture bridge, coordinator and native consumer are
AGPL-3.0-or-later and use the existing pinned inputs. The native linkage and
modified allocation build retain the notices and corresponding-source
obligations below, including the exact Debian sources, reviewed edits and
build inputs. The workflow does not publish qualification artifacts.

## Reproduce the checked draw

Run the **Qualify the verified, repeatable offline Poppler inspected checked draw
build** step with `--checked-draw` on native Linux x86-64 and arm64. The separate lane
requires the original T210 source checks before it extends the bitmap allowlist
to the exact T217 surface sizes. It checks the pinned source edits, strict
compiler profile, two clean builds and complete pinned manifest for each
architecture before T61 admits any fixtures. Both earlier draw-grant lanes
continue to test the acceptance-only handoff.
[Independent checked draw measurements](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52726067814)

[M4-T244](tasks/M4/M4-T244-signing-inspected-draw.md) adds independent inspection
of each T217 attempt before the bridge receives the Poppler plan for T186
approval. The same T61 admission supplies the source bytes and the T94
records, under the original review and cancellation signal. The coordinator
checks the two ordered descriptors against the fixture pins and matches the
actual T94 source bytes to the admitted copies.

The separate T138 inspector sandbox runs the T228 supervisor, site-free
CPython preflight (T139 and T149), and pinned qpdf 12.4.4 (T164 through T200).
The supervisor passes the two original T94 records over the bounded private
pipes. It waits for exact EOF on both native channels, the whole-set result
and both zero exit statuses before writing the 32-byte job receipt as 64
hexadecimal digits. The coordinator verifies the receipt and daemon-confirmed
process status before it sends the plan for replay. The fresh job identifier
binds both measured native profiles, the ordered sizes, digests and page
counts, draw settings and the
shared monotonic deadline. The inspected attempt has at most ten seconds
from context issuance. Closing the T228 cancellation pipe wakes both
inspector children and retires the attempt without a receipt. A missing or
different receipt consumes the attempt before planning approval. The
coordinator closes the waiting bridge on denial.

On each architecture the joined lane exercises a second-slot projection
disagreement, reordered sources, a changed source digest, a completed
inspection for another job, an inspector failure, cancellation with input
still open, cancellation after both children exit and before receipt output,
cancellation after the provisional receipt write, cancellation after the
supervisor's final check and expiry with EOF pending. At receipt publication,
the supervisor keeps the watched signal handlers installed for container PID 1.
CPython writes delivered signal numbers to the private receipt channel through
exit. Those bytes are outside the receipt's hexadecimal alphabet. The
coordinator latches cancellation on the one-use job and checks it before bridge
replay and again before draw dispatch. The terminal control sends SIGTERM
after the final check and requires a matching provisional receipt, a signal
byte and zero exit status. Each control requires an empty grant path and
denies a second dispatch. The inspector filesystem is read-only and the
runtime has no network, checkout, credentials or writable root. The
container shares a 128 MiB memory limit, a 16-process limit and a one-CPU
quota. The supervisor and each child have a separate five-second CPU time
limit. Inspection and draw share the attempt's monotonic wall-clock deadline.
The original T228 tests separately
retain their fragmentation, backpressure and child teardown controls.
The coordinator caps the joined T94 intake at 64 KiB and the private
receipt capture at 16 KiB, requiring exactly 64 receipt bytes for success. The
existing Poppler 4 KiB provisional raster cap and per-page limits apply.
Both disposable images and private captures are removed. When Ubuntu Snapshot
returns an HTTP error for a qpdf notice package, staging can retrieve the same
package from the official Ubuntu archive for that architecture. The pinned
package size, SHA-256 and bundled library build ID checks still apply.
[Python signal wakeup descriptor](https://docs.python.org/3.14/library/signal.html#signal.set_wakeup_fd) ·
[Linux PID namespace signals](https://man7.org/linux/man-pages/man7/pid_namespaces.7.html)

The synthetic probe consumes the fresh T217 grant after T186 approves the
entire frame. It retains the exact two admitted sources and ordered plan. Before each
page allocation it checks the dispatch source and repeats the real Poppler plan
for that page against the approved binary64 record. The output device checks
the actual draw dispatch and live Gfx state before constructing Splash, including
its startup bitmap and mask. Changed dispatch and Gfx controls require zero
bitmap allocations. The probe checks the allocation result, RGB8 stride,
matrix and active rectangular crop through the last pixel. Splash initializes
its clip at width and height minus 0.001 device units. The probe checks the
exact intersection of those native bounds with the approved crop after the
real clip callback and throughout the draw.
[Upstream SplashState](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/splash/SplashState.cc)

Splash rounds image bounds down at the lower edge and up to the next integer
at the upper edge. The private probe binds each fixture image to its exact
eighth-point operands and checks the corresponding live binary64 transform.
It culls an image only when its exact PDF-space rectangle has no positive-area
intersection with the approved visible crop. Every positively intersecting
image follows the actual Splash draw and the native clip stays active. The
T76 reader independently rejects nonwhite trailing fractional pixels and
the palette check rejects any outside marker ink.
[Upstream Splash image bounds](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/splash/Splash.cc)

The probe uses a white background, top-down RGB, 144 DPI and
a callback that denies annotation drawing. Font loading, font and vector
antialiasing during page draw are disabled.

The sandbox processes one PDF at a time, writes one provisional P6 page at a
time and releases each page, initial mask and scaled marker bitmap. Source,
surface and RGB byte limits apply to each page and to remaining work across
each PDF and the set. The coordinator waits for a successful terminal status,
consumed native state and exact total capture size. It checks one provisional
page at a time with the same T76 reader used by the standard renderer.
Color samples independently identify each PDF-space corner at all rotations.
The exact RGB check requires every marker rectangle and every white pixel
on all five pages.
Wrong or absent crop, wrong matrix, a changed second source, cancellation,
expiry, extra output and a fault after the first page cause a terminal
denial. The expiry control advances the monotonic clock after page one.
The next normal checkpoint rejects the original grant and the coordinator
discards the provisional page without decoding it. Successful qualification
returns fixed control diagnostics only.
The sandbox, grant and provisional captures are disposable.

The synthetic coordinator, checked draw and shared raster checker use
AGPL-3.0-or-later. The independent inspection image uses the existing
Apache-2.0 qpdf, zlib and PSF-licensed CPython inputs, with their component
notices. Retain the exact qpdf archive, CPython and system library inputs
and notices identified by T228, plus the Poppler source edits, Debian
sources, per-architecture build inputs, notices and applicable corresponding
source below. The qualification publishes no artifacts.
[Inspector inputs and release gates](signing-inspector-release.md#native-inputs-and-licences)

T82 staging remains denied and the production approval list remains empty.
Deployment still requires independent T200 agreement over the entire admitted
set, an authenticated and revocable service transport, separately constrained
parser and rendering processes, full warning equivalence, checked font and
CMap inputs, broader operation and allocation limits, and all remaining
T114 checks. T244 covers the two synthetic T217 sources only.

### Hosted inspected draw evidence

The initial native jobs for commit `16c619b247aea590259038d1c4e0b3ab9f82816b` each verified the complete
T217 set through independent inspection, replay and draw. Both checked
every RGB pixel on all five pages and passed all seven pre-grant denial
controls. The qpdf digest measures the private image used in that job.
The Poppler digest identifies the existing pinned checked-draw profile.

| Native Linux | qpdf inspection image SHA-256 | Poppler checked draw profile SHA-256 | Evidence |
| --- | --- | --- | --- |
| x86-64 | `140e7e31144403040c6b4619d5a50bafe9a5140491c8a76acfc88974a6807acc` | `b1397219815a43479c11ff2a7b0806fc9317b652ff481c4cc404bc0aebec65b1` | [x86-64 job](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52973447555/job/164014802188) |
| arm64 | `cf3613785d85a0ed5635243c66d0c8a968748b97a9cf565329c550ea1fac5c72` | `a50ccaeff98f46bdbd785ebe7e56755af8757ce8e3a0c1b6f2d0ba076f4c5658` | [arm64 job](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52973447555/job/164014802170) |

The independent reruns at `c27c1c239acefbaa5f772c1543f34a9e8650ad28`
verified the same five pages and all ten refusal cases on
[x86-64](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52993217349/job/164091407934)
and [arm64](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52993217349/job/164093766894).
The three additional cases covered cancellation before receipt output,
during publication and after the supervisor’s final check. The last case
denied the grant despite a matching provisional receipt and zero exit status.

## Limits of qualification

The original T210 checked allocation lane covers the synthetic page and its
startup mask. The stock probe controls use ELF and malloc observations tied
to the packaged or rebuilt ABI. T210 makes the bitmap decision directly from
the allocation result before use, even when the planned dimensions are
already 1 × 1. T211 adds the exact unmasked RGB8 fixture images described
above. Glyph caches, other images, patterns, transparency, transfer and
extraction, the secondary Splash constructor and antialiasing during page
draw remain outside qualification. This
qualification covers the bitmap surfaces, pixel and alpha storage and separation metadata.
Parser, font and other internal allocations need their own bounds
and failure qualification.

The release path still needs a trusted whole-set handoff, complete resource
bounds, pinned fonts and the remaining T114 release checks. The
probe uses only synthetic PDFs and keeps all frames in disposable scratch.
Existing T74 renderer, T76 render checks and T82 staging denial continue to run.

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


The source rebuild adds build-time inputs from the same Debian snapshot.
CMake is BSD-3-Clause, Ninja Apache-2.0, pkgconf ISC, Python PSF-2.0 with
component notices, dpkg GPL-2.0-or-later, GNU Patch GPL-3.0-or-later, and the
compiled Boost headers carry BSL-1.0. GNU GCC and binutils contain GPL-covered
components at the pinned snapshot revisions and the applicable GCC runtime
exception remains distinct from the compiler's own licence. Bash and GNU
Coreutils carry GPL-3.0-or-later terms, and util-linux has per-component
GPL, LGPL and permissive terms. Retain package copyright and per-file notices
for the exact build inputs, including generated or incorporated material.
[Debian package sources](https://snapshot.debian.org/archive/debian/20261227T000000Z/) ·
[Boost Software License](https://www.boost.org/LICENSE_1_0.txt)

The utility retains the packaged core's codec, Fontconfig, FreeType, Little
CMS, curl/GnuTLS, GpgME and NSS/NSPR SONAME profile. The build uses the
existing GNU Coreutils and Python SHA-256 implementations to verify the
fixture and runtime inputs. Preserve the package notices and applicable
corresponding source for those components and their loaded closure, including
the existing LGPL GnuTLS runtime. This includes
compression and image library grants, font and Unicode text processing
notices, and the MIT, ISC, BSD, GPL, LGPL and MPL file-level terms in the
supporting TLS, authentication and system libraries. The build retains a
digest of the actual installed build inputs and ELF inventory per architecture.
Before distribution, retain the full component-specific licence texts and
corresponding source for the selected runtime and build inputs as applicable.
Keep GPLv3 conveyance, LGPL replacement and installation rights, and MPL
secondary licence eligibility in the release review.
[T114 per-component evidence](signing-renderer-facts.md#licences-and-distribution)
