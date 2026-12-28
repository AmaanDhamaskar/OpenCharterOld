# Standard signing PDF rasterization

[M4-T76](tasks/M4/M4-T76-pdf-standard-render.md) qualifies a private renderer in
the [T74 offline Linux image](signing-renderer-runtime.md). The image runs
synthetic controls on native x86-64 and arm64. The renderer has no production
entry point or settings.

## Caller contract

1. In the isolated job, complete [T61 admission](signing-source-admission.md)
   for the full reviewed standard set. Hold the frame in trusted custody from
   the [T94 handoff](signing-inspector-handoff.md) through the call to
   `open_standard_renderer`. Supply its trusted ordinal, document count and
   remaining T99 `FrameBudget` in review order.
2. Pass the absolute monotonic deadline for the whole job and a cancellation
   predicate. T99 reads a blocking channel through EOF, and T75 checks the
   immutable source and claims on that channel. Enforce a hard external
   deadline and cancellation around this work as well as the rasterization.
   The supervising job owns the isolation, process tree and scratch lifetime.
3. Use one renderer context at a time. For a given document, consume
   `render_page` sequentially from zero through `page_count - 1` and release
   each RGB surface before allocating another. Supply the remaining pixel and
   raw RGB byte budgets at each call and debit actual work. Carry the
   returned `remaining` frame budget across documents. Separately enforce
   the cumulative limits for CPU, elapsed time, projected and actual raster
   work, scratch, and output document and set sizes.
4. Keep results provisional until successful cleanup and every page and
   document has passed. Abort and discard every staged result from the set
   if any later check, deadline or cancellation fails.

## Raster checks

T75 independently compares the admitted PDF's effective boxes, rotation,
page identity, page order and streams on the exact bytes written to private
read-only scratch. The renderer selects one checked ordinal with Poppler's
one-based first and last page arguments. The pinned executable uses the
CropBox, its own PDF rotation, 144 DPI, T74's URW font mapping and an opaque
white background. Both antialiasing settings are disabled as in T74. It
writes RGB samples to a private temporary descriptor with no shell and no
input-derived options, font paths or environment.

Before drawing, the adapter checks the remaining pixel and RGB byte budgets.
It rejects potentially expanding Poppler crops when a crop extent meets or
exceeds the media extent and their intersection differs from the media box
on that axis. After drawing, it checks the output length on disk before
allocation and requires the literal header `P6\n<width> <height>\n255\n`
with exactly three bytes per pixel and EOF. The dimensions must agree with
the [T48 geometry](signing-pdf-geometry.md). When an exact extent ends partway
through a pixel, the pinned CLI's integer slice can include padding. The
adapter requires a white last column or row at that edge. It rejects
non-white fractional edges because it cannot distinguish visible ink from
ink in the padding of those pixels.

A warning on stderr, an additional output file, a child error, incomplete
or excess raster output, a bad page selection, late output, or cancellation
fails the renderer. The adapter kills and reaps a running child on failure.
It applies a per-page wall limit of at most 20 seconds within the caller's
deadline. The context removes its private files and exposes only the fixed
`pdf_standard_render_unavailable` failure. The T74 runtime supplies
additional file, CPU, memory and scratch limits. Keep its limits when running
the synthetic controls. A future production sandbox needs bounds appropriate
to its authorized page profile.

The [ADR 0043](decisions/0043-pdf-page-geometry.md) deployment gate still
requires independent full-precision Poppler page identity, order, effective
bounds and rotation before drawing. Stock `pdftoppm` returns raster
dimensions and samples. `pdfinfo -box` rounds coordinates to two decimal
places and omits object identity. The exact T75 agreement, crop guard and
synthetic Poppler pixel markers qualify this adapter but cannot independently
observe all of Poppler's geometry for each source.
[Poppler CropBox handling](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/Page.cc#L115-L152) ·
[Poppler PPM output](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/utils/pdftoppm.cc#L281-L335) ·
[Poppler box reporting](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/utils/pdfinfo.cc#L224-L227)

The later [static mark qualification](signing-marks.md#qualification-matrix) uses this
pinned Poppler runtime to render the reopened normalized and marked PDFs at 144 DPI.
Its pixel checks use the exact reviewed background and the expected stencil. Source-page
inspection and renderer geometry checks precede those appearance checks.

The worker code and synthetic controls are AGPL-3.0-or-later. The task
reuses the pinned T74 Poppler, URW fonts and inspector dependencies. The
[runtime inventory](signing-renderer-runtime.md#inputs-and-notices)
records the distribution licences, notices and release restrictions.
