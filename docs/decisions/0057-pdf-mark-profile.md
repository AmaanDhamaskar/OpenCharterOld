# 0057 Draw and verify static signing field marks

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-28 |
| Decided by | Orchestrator after [M4-T86 review](../reviews/tasks/M4-T86.md) |
| Task | [M4-T86](../tasks/M4/M4-T86-pdf-mark-profile.md) |
| Requirements | [SIG-1, SIG-3, SIG-5 and SIG-6](../PRODUCT.md#8-signing-and-sending) |

## Context

A valid field draft and a valid rectangle can still produce an unreadable
mark or conceal part of a document. The mark shown before an individual
signature must also be reproducible when the final PDF is reviewed and sealed.
The two runtimes have different PDF and font implementations.

## Decision

Use the [static-mark-v1 profile](../signing-marks.md) in both signing modes.
Derive a stencil from a pinned Spleen 12×24 bitmap or the fixed checkbox
grammar. Use one-bit static page image masks, fixed dimensions and exact
T85 clips. Require clear white space under each whole-pixel field, exact
preservation of the T84 background and a comparison of every pixel on
the actual rendered page. The checked and unchecked boxes both have
visible marks. The signer confirms the displayed current draft. In sealed
mode each signer independently compares their own marks while inspecting
the full candidate set. The exact covered bytes carry the checked marks
into issuance and authenticated export.

## Licence and distribution

The maintainer's Spleen 2.3.0 release and tagged BDF identify BSD-2-Clause.
The upstream licence permits source and binary redistribution, with or
without modification, subject to retaining the copyright, conditions
and disclaimer in source or reproducing them in accompanying binary
distribution materials. It has no embedding restriction. Ship that exact
upstream notice with any future vendored BDF and generated bitmap table
in source, and in the third-party notices shipped with worker and browser
distributions. Attribute Frederic Cambus and identify the Spleen version.
Each PDF carries only the stencil samples used to draw its particular
marks. Supply the same notice with the export's accompanying materials
for distribution of those derived samples. Keep notices outside the covered
document page content and keep font programs out of the PDF.
[Upstream licence](https://github.com/fcambus/spleen/blob/b2d04a6180d44f47396dc530f3b2ca46b87e618b/LICENSE) ·
[Upstream release](https://github.com/fcambus/spleen/releases/tag/2.3.0)

Existing Poppler and PDF.js redistribution remains subject to their
[standard runtime](../signing-renderer-runtime.md#inputs-and-notices) and
[sealed build notices](../signing-pdfjs.md#files-and-redistribution).

## Alternatives

Base 14 fonts depend on runtime font selection and metrics. Embedded
outline fonts require equivalent shaping, font decoding and rasterization
under the restricted worker profile. A white backing fill could erase
underlying terms. The selected bitmap and stencil give an exact expected
raster and preserve the approved background transparently.

## Consequences

Unsupported characters and narrow or inked fields can block signing.
Template authors need clear space for all expected values. The fixed
repertoire can expand only with a newly qualified profile. Existing parser
limits and value validation stay in force. This proposal introduces no
runtime asset, dependency or setting. The matrix must pass on the packaged
runtimes before either path uses the mark profile for user documents.
