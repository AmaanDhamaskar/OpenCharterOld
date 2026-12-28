# 0073 Observe page facts inside the standard PDF renderer

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-28 |
| Decided by | Orchestrator after [M4-T114 review](../reviews/tasks/M4-T114.md) |
| Proposed by | M4-T114 executor |
| Task | [M4-T114](../tasks/M4/M4-T114-poppler-page-evidence.md) |
| Related | [ADR 0043](0043-pdf-page-geometry.md), [ADR 0051](0051-signing-renderer-runtime.md), [ADR 0055](0055-signing-inspector-dependency-update.md) |

## Context

Standard signing and secure send require independent agreement with the renderer for every
page of the reviewed set before bitmap allocation. T75 establishes pikepdf's interpretation
of the admitted PDF. The current T76 Poppler adapter checks the finished PPM dimensions and
synthetic pixel controls. The stock utilities leave gaps in page identity, effective
geometry and the relationship between the visible rectangle and the raster slice.
[T75 inspector](../signing-inspector.md) · [T76 renderer](../signing-renderer.md)

## Decision

Qualify a separately supplied GPL-3.0-only Poppler system utility that observes and draws with
the same pinned Debian Poppler/Splash code path. Prefer an upstream or distribution feature
that can plan the whole set without creating Splash and gate drawing on the approved plan.
Use Poppler's own ordered page objects and its actual drawing state. Bind each observation
and each bitmap to the exact admitted bytes and renderer profile through private descriptors.
Keep the OpenCharter admission, comparison and supervision code under AGPL-3.0-or-later.
[Source trace and qualification plan](../signing-renderer-facts.md)

The Xpdf terms permit GPLv3 and the Poppler changes in the traced files permit GPLv2 or
later. The existing utility linkage is the baseline for compatibility. Check the applicable
terms of every modified file and the actual direct and transitive links before approving a
future build. Require the corresponding sources, build material and notices for any
distributed utility or runtime image.
[Xpdf grant](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/README-XPDF#L32-L56) ·
[Distribution requirements](../signing-renderer-facts.md#licences-and-distribution)

Keep the scale, clipping, whole-set budgets and exact agreement required by ADR 0043.
Treat the pinned pipeline as synthetic-only pending implementation, independent review,
native qualification on Linux x86-64 and arm64, the T82 inspector release gate and
qualification of the actual service sandbox. This decision adds no runtime settings,
dependencies or executable code.

## Alternatives considered

Rounded `pdfinfo` results alongside `pdftoppm` dimensions leave page references and the
effective drawing window unverified. An additional pikepdf or PDFBox read observes a
different parser. Poppler's public C++, GLib and Qt wrappers expose subsets of the facts
and do not attest the selected `pdftoppm` slice and allocation path. Direct worker linkage
would introduce private ABI and combined-work licensing questions.

The sealed PDF.js build supplies page references, view and viewport data. Reusing it for
standard rendering would need a separately qualified isolated drawing adapter, assets and
pixel behavior and a reviewed update to the standard renderer choice. The current PDFBox
verifier observes Java float geometry and its stock renderer floors pixel extents. Preserve
both tools in their existing roles while qualifying the Poppler utility.
