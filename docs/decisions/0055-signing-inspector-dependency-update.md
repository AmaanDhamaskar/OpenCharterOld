# 0055 Keep the PDF inspector on synthetic inputs pending a patched Pillow lock

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T82 review](../reviews/tasks/M4-T82.md) |
| Proposed by | M4-T82 executor |
| Task | [M4-T82](../tasks/M4/M4-T82-inspector-dependency-update.md) |

## Release decision

Pillow 13.0.0 remains the current stable upstream release. The maintainers'
advisory GHSA-rr9w-vmjp-9cg9 (CVE-2026-137940) includes Pillow versions through
13.0.0 and identifies no fixed version. No official distribution build with
published remediation and compatible standard CPython 3.14 Linux glibc
artifacts for both x86-64 and arm64 has been qualified. Canonical's published
OSV record lists no fixed Pillow package version, including Ubuntu 24.04,
26.04 and 26.10. A distribution fix for a different interpreter ABI or native
dependency set would require its own lock and qualification. [Pillow stable releases](https://github.com/python-pillow/Pillow/releases) ·
[Reviewed advisory record](https://github.com/github/advisory-database/blob/a5bdfa4cfa27ba09109f41afa783b1723d1821f8/advisories/github-reviewed/2026/12/GHSA-rr9w-vmjp-9cg9/GHSA-rr9w-vmjp-9cg9.json) ·
[Debian Pillow tracker](https://security-tracker.debian.org/tracker/source-package/pillow) ·
[Canonical OSV record](https://github.com/canonical/ubuntu-security-notices/blob/387219b64595bf6e9e96f6679f2c9a757ba5e71a/osv/cve/2026/UBUNTU-CVE-2026-137940.json)

Keep the exact CPython 3.14.11, pikepdf 10.19.0, qpdf 12.4.4, Pillow 13.0.0,
lxml 6.2.1 and packaging 26.4 artifacts from [ADR 0050](0050-signing-inspector-runtime.md)
and [ADR 0051](0051-signing-renderer-runtime.md) for private synthetic checks.
The release staging preflight fails closed unless the wheel lock matches
the separately qualified Pillow SHA-256 values for both native architectures.
There are currently no approved values. The successful synthetic runs do
not confer release or deployment approval.

## Qualification evidence

The x86-64 and arm64 jobs exercise the actual native runtime selected by
the [wheel lock](../../scripts/signing/pdf_inspector_pins.py) and
[renderer input lock](../../scripts/signing/pdf_renderer_inputs.py).
The latter also pins the Debian base and official CPython and qpdf archives
by size and SHA-256. The Docker build verifies the signed Debian package
snapshot and installs the wheels offline without a dependency resolver.
The inspector and renderer confirm the installed distribution set, import
origins, bundled qpdf origin and version, and lxml native versions. The
offline inspector also checks the Pillow wheel library and SBOM inventory
and the Raqm, FriBiDi and zlib origins. The renderer checks both stylesheet
exclusions, retained notices, and the existing PDF, renderer and frame
controls. Each native harness first submits the exact synthetic wheel lock
to the release staging preflight and requires the fixed denial and an empty
staging directory. The controls use only synthetic PDFs and version,
origin, configuration and resource checks.

The x86-64 job rechecks the upstream release, reviewed advisory, PyPI
identities for both native locks, and the Debian CVE and Canonical OSV records.
Distribution lookup failures or missing records cannot establish
remediation. The workflow records public metadata separately from the
frozen synthetic runtime. [Qualification workflow](../../.github/workflows/pdf-inspector.yml) ·
[Inspector and wheel inventory](../signing-inspector.md) ·
[Renderer sources and native inventory](../signing-renderer-runtime.md)

## Remaining release work

Obtain an official fixed version or officially patched compatible build.
Bind the remediation to the exact source revision and signed provenance
or published wheel digests for both architectures. Review the complete
transitive and bundled component inventories against current upstream and
distribution security records, including the deployment base packages
and optional host libraries. Rerun the offline identity and synthetic
controls with the approved set and test rejection of the previous affected
artifacts.

The private renderer removes both unlicensed lxml extraction stylesheets
during offline installation and copies only the pruned tree into the final
runtime. Keep the original lxml wheel out of distributed layers. Retain the
separate ISO/IEC schema and Schematron skeleton notices and meet their
conditions. Resolve source and relinking material for statically linked
LGPL libiconv, the exact source provenance for compiled-in nanobind, and
the corresponding sources or permissible library replacement for the
actual LGPL libraries. Preserve upstream notices, the Poppler GPL
conditions and exceptions, URW's font embedding exception and the GCC
Runtime Library Exception where applicable. The exact lxml 6.2.1 source
recipe applies named backports to libxml2 and libxslt. Preserve those
patches with the matching source. [lxml native build recipe](https://github.com/lxml/lxml/blob/lxml-6.2.1/buildlibxml.py) ·
[Licence and notice inventory](../signing-inspector.md#dependency-and-licence-inventory)

Qualify the actual deployment's unprivileged worker, exact mounts,
network and process isolation, aggregate budgets, cancellation and
cleanup, and absence of keys and service credentials before accepting user
PDFs. The hosted synthetic check covers the private qualification runtime.
The service sandbox requires its own deployment denial tests. [Converter
sandbox requirements](../converter-sandbox.md) · [PDF verification matrix](../signing-pdf.md#verification-matrix)
