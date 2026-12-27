# 0051 Offline standard PDF renderer qualification runtime

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T74 review](../reviews/tasks/M4-T74.md) |
| Proposed by | M4-T74 executor |
| Task | [M4-T74](../tasks/M4/M4-T74-pdf-renderer-runtime.md) |

## Context

[ADR 0028](0028-signing-pdf-tools.md) selects distribution Poppler for
standard PDFs. [ADR 0050](0050-signing-inspector-runtime.md) records the
exact pikepdf wheel set and its release gates. The standard worker needs
a real qpdf checker and repeatable system font substitutions alongside
that Python environment.

## Decision

Use the verified Debian 13 trixie-slim OCI layers on native x86-64 and arm64
with packages from a dated signed Debian snapshot. Keep qpdf CLI 12.4.4
alongside the independently checked 12.4.4 library bundled in pikepdf. Select
the Base 14 substitutes from the pinned URW OTF package with an explicit
configuration that only reads the distribution font directory. Use the
existing read-only qualification workflow to exercise both architectures
with a private container and fixed synthetic inputs at 144 DPI.

## Consequences

The [runtime guide](../signing-renderer-runtime.md) records the inputs,
notices, local command, denial checks and packaging limits. Pin changes
require qualification on both architectures. This evidence supports
standard renderer prerequisites. Enabling a deployment also requires
host policy tests, redistribution review and the [T82 patched dependency
gate](../tasks/M4/M4-T82-inspector-dependency-update.md).
