# 0050 Python PDF inspector qualification

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T73 review](../reviews/tasks/M4-T73.md) |
| Proposed by | M4-T73 executor |
| Task | [M4-T73](../tasks/M4/M4-T73-pdf-inspector-pins.md) |

## Context

[ADR 0028](0028-signing-pdf-tools.md) requires a pinned Python and qpdf stack
before standard-mode PDF inspection is enabled. The test boundary needs strict
syntax checks and attributable runtime and library versions on Linux x86-64 and
arm64.

## Decision

Keep the ADR 0028 pikepdf 10.19.0 and qpdf 12.4.4 pins. As of 2026-12-27,
they are the latest stable releases published by their maintainers. Pikepdf
10.19.0 supports CPython 3.11 and newer, and its release rolls up parser fixes
and the qpdf 12.4.4 security fixes. Published repository advisories checked at
qualification did not identify an affecting version range for either pin.
[Tagged pikepdf release](https://github.com/pikepdf/pikepdf/releases/tag/v10.19.0) · [Tagged qpdf release](https://github.com/qpdf/qpdf/releases/tag/v12.4.4) · [Pikepdf advisories](https://github.com/pikepdf/pikepdf/security/advisories) · [qpdf advisories](https://github.com/qpdf/qpdf/security/advisories)

Pin standard CPython 3.14.11 because the maintained 3.14 line has compatible
published pikepdf `cp314-abi3` and matching lxml and Pillow `cp314-cp314` wheels
for both glibc architectures. Use lxml 6.2.1 and packaging 26.4. Their exact
PyPI versions reported no published vulnerability entries in the qualification
check. The lxml 6.2.1 release includes follow-up fixes to 6.2.0 security changes.
[CPython release](https://www.python.org/downloads/release/python-31411/) · [lxml changelog](https://github.com/lxml/lxml/blob/lxml-6.2.1/CHANGES.txt) · [packaging release](https://pypi.org/project/packaging/26.4/)

Pin Pillow 13.0.0 for synthetic qualification only. PyPI reports
GHSA-rr9w-vmjp-9cg9 (CVE-2026-137940) through 13.0.0, affecting Pillow ImageMath,
which the probe does not invoke. No patched stable release was available on the
qualification date. An alternative production pin requires an updated decision
and fresh qualification. [Pillow release](https://pypi.org/project/Pillow/13.0.0/) · [Published advisory](https://github.com/advisories/GHSA-rr9w-vmjp-9cg9)

Use a disposable, read-only CI qualification job with fixed preverified wheels,
no cache publication and a bounded offline probe. Preserve the full wheel
licence inventory and keep the runtime independent of signing keys.
[Qualification guide](../signing-inspector.md)

## Consequences

This decision covers synthetic qualification. Standard-mode processing requires
a patched compatible wheel set, source and notice reconciliation for the
distributed image, and the deployment isolation checks in the qualification
guide. Qualification uses its own Python environment.

## Alternatives considered

A distro pikepdf build would depend on its distro qpdf version and wheel
contents. A source build would require an independently pinned and qualified
native build toolchain. CPython 3.14 and the exact upstream wheels give both
architectures a shared, testable dependency set for the synthetic check.
