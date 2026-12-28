# Offline standard PDF renderer qualification

[M4-T74](tasks/M4/M4-T74-pdf-renderer-runtime.md) exercises the system tools
needed for standard signing and secure send on native glibc Linux x86-64 and
arm64. See [ADR 0028](decisions/0028-signing-pdf-tools.md) for the toolchain and
[ADR 0051](decisions/0051-signing-renderer-runtime.md) for the proposed runtime.
Both [workflow lanes](../.github/workflows/pdf-inspector.yml) retain the T73
inspector qualification and build and run a disposable renderer on the same
native architecture. The workflow uses read-only repository access and
disables checkout credential persistence.

## Reproduce the checks

Use a native Linux x86-64 or arm64 host with glibc, cgroup v2, Docker with
BuildKit and its default seccomp profile, CPython 3.14.11, curl/libcurl 8.4 or
newer, unzip, dpkg-deb, readelf and private scratch outside the checkout. Run as a regular user
with access to the disposable Docker daemon. Select the host's architecture
for the second argument.

~~~sh
env -i PATH=/usr/bin:/bin bash scripts/signing/pdf_renderer_qualification.sh \
  /absolute/path/to/python3.14 x86_64 /tmp
~~~

Build-time downloads are limited to the fixed official inputs in the recipe.
The build context contains only verified base and executable artifacts, the
locked wheels and qualification files. No repository checkout, custom PDF
input, application configuration, key or service socket enters the runtime.
The image has no registry tag. The harness removes the container, local image
and scratch and publishes no images, caches or artifacts.

During the probe, the root is read-only and the process runs as UID and GID
65532 with all capabilities dropped, privilege escalation blocked, an
active seccomp filter and a private network namespace with loopback only.
The container has a 16 MiB private non-executable tmpfs, no shared-memory
mount, 24 tasks, one CPU of aggregate quota, and a 512 MiB memory cap with
zero swap allowance. Processes inherit 12 seconds of CPU time, 64 open
files, a 1 MiB file limit, zero core output and, after bootstrap, 768 MiB
virtual address space. The runner caps the container at 60 seconds. The
probe checks the effective limits, bounds tool diagnostics to 8 KiB, and
reports fixed outcomes. The harness covers a missing executable, output
overflow and per-tool timeout with small synthetic controls.

The real qpdf CLI and pinned pikepdf both require a clean structure with
recovery disabled and reject the fixed malformed and syntax-warning PDFs.
The Poppler control renders the Base 14 fonts from the pinned URW OTF
directory with an explicit Fontconfig map. It checks the chosen file for
each face and requires the complete text raster to match fixed black and white
glyph masks. The two native runners produced the same masks for Latin H,
Symbol alpha and Zapf Dingbats scissors across the Base 14 fonts. The probe
rejects a raster with Latin M rendered through the same mapped fonts and a
raster with a filled rectangle in the Helvetica glyph's bounding box. It also
checks failure with an empty font inventory. A synthetic 2×2 RGB image
exercises a clipped, rotated surface and compares the complete raster. The
controls use [T48](signing-pdf-geometry.md)'s scale of 144 DPI.

## Inputs and notices

| Input | Source, pin and terms |
| --- | --- |
| Linux base | Debian 13 trixie-slim Official Images root filesystem dated 2026-12-18. The staging lock binds both native layers to their OCI commits, byte counts and SHA-256. Base packages and source versions are listed in the upstream manifests and the in-image package inventory. |
| Poppler and Fontconfig | Debian trixie, updates and security main archives frozen at 2026-12-27 00:00 UTC. APT verifies Debian signatures and the recipe checks SHA-256 pins for all three signed release files before installation. Their index digests bind the exact versions and package hashes of dependencies. Poppler utilities 25.03.0-5+deb13u4 are the Debian trixie security-maintained build and carry GPL terms with per-file exceptions and variants. Fontconfig 2.15.0-2.3 carries MIT-style and Unicode data terms. |
| Font and mapping data | Debian's fonts-urw-base35 20200910-8 (AGPL-3.0 with the font embedding exception) and poppler-data 0.4.12-1 (separate Adobe CMap and other notices), locked by the same signed snapshot. Fontconfig uses only the installed URW OTF directory and stores its temporary cache in the private scratch. |
| qpdf CLI | Upstream Linux native binary ZIPs and companion AppImages for 12.4.4, pinned by release asset byte count and SHA-256. The build verifies the ZIP contents against the AppImage and copies the official notices into the qualified runtime. The exact inventory and redistribution obligations are below. |
| CPython and wheels | CPython 3.14.11 (PSF-2.0 and bundled notices) from the pinned GitHub Actions native release assets, pikepdf 10.19.0 (MPL-2.0), Pillow 13.0.0 (MIT-CMU), lxml 6.2.1 (BSD-3-Clause plus bundled LGPL and schema terms) and packaging 26.4 (Apache-2.0 or BSD-2-Clause), with [T73's full wheel inventory](signing-inspector.md#dependency-and-licence-inventory). |
| System libraries | Preserve Debian's package-specific copyright files and exact source-package inventory, including LGPL glibc, GPL with GCC Runtime Library Exception, the Zlib licence and all transitive library notices. |

[Official Images recipe](https://github.com/docker-library/official-images/blob/master/library/debian) ·
[amd64 OCI metadata](https://github.com/debuerreotype/docker-debian-artifacts/blob/487d9833dca11a746bb161bf9c7d7277a17c41b3/trixie/slim/oci/index.json) ·
[arm64 OCI metadata](https://github.com/debuerreotype/docker-debian-artifacts/blob/c6456e3451089a15330de6fa33c75d47fa1ef247/trixie/slim/oci/index.json) ·
[Debian snapshot](https://snapshot.debian.org/) ·
[Debian Poppler security tracker](https://security-tracker.debian.org/tracker/source-package/poppler) ·
[Debian Poppler security package](https://snapshot.debian.org/package/poppler/25.03.0-5%2Bdeb13u4/) ·
[URW font licence](https://github.com/ArtifexSoftware/urw-base35-fonts/blob/20200910/LICENSE) ·
[qpdf release](https://github.com/qpdf/qpdf/releases/tag/v12.4.4) ·
[CPython binary release](https://github.com/actions/python-versions/releases/tag/3.14.11-48195171397)

### qpdf native bundle

The x86-64 and arm64 ZIPs contain the same named executables and libraries.
The [upstream Ubuntu 22.04 AppImage recipe](https://github.com/qpdf/qpdf/blob/v12.4.4/appimage/Dockerfile)
builds qpdf with the GnuTLS provider and collects its shared dependencies.
The [ZIP recipe](https://github.com/qpdf/qpdf/blob/v12.4.4/build-scripts/build-appimage#L44-L60)
selects the three executables and library directory from that build. A separate
non-root build stage extracts the pinned companion AppImage with networking
disabled. It requires an exact ZIP file inventory and checks each file's bytes
or symbolic link against that architecture's companion AppImage. The stage
retains qpdf's licence and notices from that AppImage.

The staging lock pins the Ubuntu package sizes and hashes from the signed
[Ubuntu Jammy snapshot](https://snapshot.ubuntu.com/ubuntu/20261220T230000Z/).
Both architectures' bundled Ubuntu libraries match their corresponding
package ELF build IDs. Staging copies each matching package's full copyright
file and discards its packaged binaries. The runtime keeps these notices and
qpdf's notices under `/opt/qpdf/notices`. Debian supplies the complete GNU
licence texts referenced by the package copyright files under
`/usr/share/common-licenses`.

| ZIP members | Source and library licence |
| --- | --- |
| `qpdf`, `fix-qdf`, `zlib-flate`, `libqpdf.so.30.4.4`, `libqpdf.so.30` (link to `libqpdf.so.30.4.4`) | qpdf 12.4.4, Apache-2.0. Retain the upstream licence and notice, including the public-domain Rijndael attribution and permissive sphlib terms. The upstream Artistic-2.0 text accompanies the notices. |
| `libffi.so.8` | Ubuntu `libffi8` 3.4.2-4 from libffi, MIT. |
| `libgnutls.so.30` | Ubuntu `libgnutls30` 3.7.3-4ubuntu1.9 from gnutls28, LGPL-2.1-or-later for the library, with file-specific terms in the package copyright. |
| `libhogweed.so.6`, `libnettle.so.8` | Ubuntu `libhogweed6` 3.7.3-1build2 and `libnettle8` 3.7.3-1build2 from nettle, LGPL-3.0-or-later or GPL-2.0-or-later. |
| `libidn2.so.0` | Ubuntu `libidn2-0` 2.3.2-2build1 from libidn2, LGPL-3.0-or-later or GPL-2.0-or-later for the library. |
| `libjpeg.so.8` | Ubuntu `libjpeg-turbo8` 2.1.2-0ubuntu1 from libjpeg-turbo, IJG, BSD-3-Clause and zlib terms. |
| `libp11-kit.so.0` | Ubuntu `libp11-kit0` 0.24.0-6ubuntu0.1 from p11-kit, BSD-3-Clause and other file-specific terms. |
| `libtasn1.so.6` | Ubuntu `libtasn1-6` 4.18.0-4ubuntu0.2 from libtasn1-6, LGPL-2.1-or-later for the library. |
| `libunistring.so.2` | Ubuntu `libunistring2` 1.0-1 from libunistring, LGPL-3.0-or-later or GPL-2.0-or-later for the library. |

The release digests identify the exact bundled bytes and the matching package
build IDs identify the Ubuntu revisions. Before distributing, preserve the
upstream attribution and licence texts, obtain the corresponding sources and
patches for those revisions and meet the applicable LGPL library replacement,
reverse-engineering permissions and corresponding-source requirements.
Use the package-specific notices for file-level terms.

The full wheel archives are available only in a read-only BuildKit bind
mount. The private installation removes both unlicensed lxml extraction
stylesheets, `RNG2Schtrn.xsl` and `XSD2Schtrn.xsl`, in the same offline build
instruction that installs the wheels. The final stage copies the pruned
installation. The native probe checks that neither resource exists in
site-packages and that the separate ISO/IEC 2015 schema and Schematron
skeleton notices remain present. Before any redistribution, reconcile the
licences and corresponding sources, including relinking material for the
statically linked LGPL libiconv.

## Deployment gates

Keep this image for private synthetic checks. The native harness verifies
that release staging rejects the current Pillow lock before any input is
downloaded or written. User document processing remains gated on a compatible
patched wheel set and the redistribution and deployment checks in
[ADR 0055](decisions/0055-signing-inspector-dependency-update.md). Deployers must
track distribution and upstream security advisories, update the base, signed
package snapshot and native artifact pins together, and rerun both
architectures. Preserve the corresponding sources, patches and notices for any
distributed image. [M4-T131's qualification plan](signing-inspector-release.md)
sets the requirements for a separate Pillow-free inspector and renderer build,
in conjunction with the [T114 renderer evidence](signing-renderer-facts.md).

Qualification covers this Docker sandbox on hosted native runners. Test the
actual service policy under a dedicated unprivileged worker account, using
the [converter sandbox](converter-sandbox.md) requirements. Verify unprivileged
user, mount, PID, IPC and network namespace creation, the intended seccomp
denials, process-tree cleanup on cancellation and timeout, outbound network
denial, and the exact dependency and input mount layout inside that deployment.
The PDF admission, full geometry disagreement and issued artifact checks
remain in the [signing PDF verification matrix](signing-pdf.md#verification-matrix).
