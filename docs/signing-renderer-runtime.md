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
newer, unzip, and private scratch outside the checkout. Run as a regular user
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
each face, failure with the empty font inventory, and the location and
amount of visible text ink. A synthetic 2×2 RGB image exercises a clipped,
rotated surface and compares the complete raster. The controls use
[T48](signing-pdf-geometry.md)'s scale of 144 DPI.

## Inputs and notices

| Input | Source, pin and terms |
| --- | --- |
| Linux base | Debian 13 trixie-slim Official Images root filesystem dated 2026-12-18. The staging lock binds both native layers to their OCI commits, byte counts and SHA-256. Base packages and source versions are listed in the upstream manifests and the in-image package inventory. |
| Poppler and Fontconfig | Debian trixie, updates and security main archives frozen at 2026-12-27 00:00 UTC. APT verifies Debian signatures and the recipe checks SHA-256 pins for all three signed release files before installation. Their index digests bind the exact versions and package hashes of dependencies. Poppler utilities 25.03.0-5+deb13u4 come from the pinned signed Debian security archive and carry GPL terms with per-file exceptions and variants. Fontconfig 2.15.0-2.3 carries MIT-style and Unicode data terms. |
| Font and mapping data | Debian's fonts-urw-base35 20200910-8 (AGPL-3.0 with the font embedding exception) and poppler-data 0.4.12-1 (separate Adobe CMap and other notices), locked by the same signed snapshot. Fontconfig uses only the installed URW OTF directory and stores its temporary cache in the private scratch. |
| qpdf CLI | Upstream Linux native binary ZIPs for 12.4.4, checked against release asset sizes and SHA-256. qpdf is Apache-2.0 with the applicable NOTICE, including public-domain Rijndael and the permissive sphlib notice. Reconcile any bundled dynamic libraries against the upstream release build and retain their terms before redistribution. |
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

The full wheel archives are build-only. The private installation excludes
both unlicensed lxml extraction stylesheets, `RNG2Schtrn.xsl` and
`XSD2Schtrn.xsl`, before any installed Python files enter the runtime
layer. Reconcile the separate ISO/IEC 2015 schema notice, Schematron skeleton
terms, statically linked LGPL libiconv relinking obligations, and any
corresponding source or licence obligations before redistribution.

## Deployment gates

Keep this image for private synthetic checks. Before any release or user
document processing, [T82](tasks/M4/M4-T82-inspector-dependency-update.md)
must qualify a patched dependency set for the Pillow advisory and revisit the
wheel and redistribution inventory. Deployers must track the distribution
and upstream security advisories, update the base, signed package snapshot
and native artifact pins together, and rerun both architectures. Preserve
the corresponding sources, patches and notices for any distributed image.

Qualification covers this Docker sandbox on hosted native runners. Test the
actual service policy under a dedicated unprivileged worker account, using
the [converter sandbox](converter-sandbox.md) requirements. Verify unprivileged
user, mount, PID, IPC and network namespace creation, the intended seccomp
denials, process-tree cleanup on cancellation and timeout, outbound network
denial, and the exact dependency and input mount layout inside that deployment.
The PDF admission, full geometry disagreement and issued artifact checks
remain in the [signing PDF verification matrix](signing-pdf.md#verification-matrix).
