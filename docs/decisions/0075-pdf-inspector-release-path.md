# 0075 Qualify a Pillow-free inspector for standard PDF signing

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-28 |
| Decided by | Orchestrator after [M4-T131 review](../reviews/tasks/M4-T131.md) |
| Proposed by | M4-T131 executor |
| Task | [M4-T131](../tasks/M4/M4-T131-pdf-inspector-release-path.md) |
| Related | [ADR 0028](0028-signing-pdf-tools.md), [ADR 0055](0055-signing-inspector-dependency-update.md), [ADR 0065](0065-pdf-inspector-handoff.md), [ADR 0073](0073-renderer-page-facts.md) |

## Context

The public Pillow records still identify 13.0.0 as the latest stable release and
as affected by CVE-2026-137940. No supported fixed build was identified for the
standard CPython 3.14 glibc lock on both Linux architectures. The pinned wheels
and the current renderer image remain private synthetic qualification inputs.
[Remediation and wheel evidence](../signing-inspector-release.md#pillow-remediation-and-provenance)

## Decision

Qualify a small offline C++ inspector using the public API of the pinned
qpdf 12.4.4 shared library from the T74 native bundles. Retain the T61 admission
and T94/T99 frame contract. Require the inspector's own bounded serialized layout
preflight and independently derived qpdf facts to match the complete frame
before renderer use. Qualify a separate Pillow-free release build for the
inspector and Poppler renderer. Use T114 to measure the actual renderer's page
identities, geometry and drawing window for the complete set before allocation.
[API evidence, comparison and qualification plan](../signing-inspector-release.md)

## Consequences

The native inspector, Pillow-free images, renderer evidence adapter and service
sandbox each require implementation, qualification on native Linux x86-64 and
arm64, and independent review. ADR 0055's release staging denial remains in force.
The proposed path adds no runtime settings or dependencies in this task.
Standard signing and secure send remain disabled for user PDF processing through
this pipeline until all release gates pass.

## Alternatives considered

A supported upstream Pillow update could preserve the existing Python path
after both ABI-specific locks, native dependencies, source and notice inventories
and deployment controls qualify. Neither native wheel has that evidence today.

PDFBox has an independent strict parser, object-offset map and stream APIs.
Qualifying its source interpretation would need dedicated exact geometry,
name, warning and decode evidence and a separate offline JVM. Preserve the
existing PDFBox export coverage verification. The pinned qpdf public API gives
direct access to the objects, byte names, decimal strings and stream pipes
required by T75. [Alternative assessment](../signing-inspector-release.md#independent-alternative)
