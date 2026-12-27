# Signing PDF page geometry

[M4-T48](tasks/M4/M4-T48-pdf-page-geometry.md) projects the visible pages for
standard and sealed signing or secure send. The internal `readPdfGeometrySet`
helper in `packages/signing/src/pdf/page-geometry.ts` takes one fresh
`PdfValueReader` per document, in review order. It reads the [validated
layout](signing-pdf-layout.md), consumes the [ordered page tree](signing-pdf-pages.md)
and reads the selected numeric tokens from that same snapshot. The result keeps
the document order and each document's `Kids` order. Each page carries its
generation-zero object identity.

## Supported coordinates

Each selected box has exactly four numbers in the order left, bottom, right,
top. Box arrays and their numbers may each be direct or use a single
generation-zero reference to a non-stream value. The effective MediaBox is
required. An absent CropBox defaults to the MediaBox. Each box must have
strictly positive width and height, and their intersection must also have
strictly positive width and height. The intersection gives the visible source
rectangle. Box order and offsets are preserved when finding it.

Coordinates range from −32,768 to +32,768 points, inclusive, with at most six
significant fractional decimal places. Trailing fractional zeros are allowed.
A point is 1/72 inch. The helper decodes each original decimal as an integer
number of millionths of a point. It rejects excess precision without rounding.
Each endpoint and every difference and scaled extent is within the safe integer
range. Point results use the nearest JavaScript number for the exact decimal.

The page tree accepts a unit scale of 1. Rotation defaults to 0. An explicit
rotation must be an integer multiple of 90 in the inclusive range −3,600 to
+3,600 degrees. A single generation-zero reference to a non-stream integer is
allowed. The helper reduces rotations to 0, 90, 180 or 270 degrees clockwise.
The bound limits work in renderers that normalize rotations with repeated
addition or subtraction.

## Map a page to review coordinates

For the clipped rectangle `[L, B, R, T]`, source coordinates are in PDF points
with y increasing up. Upright review points start at the visible top-left, with
x increasing right and y increasing down. Apply the returned `toUpright` tuple
`[a, b, c, d, e, f]` to source point `(x, y)` as
`(a*x + c*y + e, b*x + d*y + f)`.

| Clockwise rotation | Upright point | Upright width × height |
| --- | --- | --- |
| 0° | `(x − L, T − y)` | `(R − L) × (T − B)` |
| 90° | `(y − B, x − L)` | `(T − B) × (R − L)` |
| 180° | `(R − x, y − B)` | `(R − L) × (T − B)` |
| 270° | `(T − y, R − x)` | `(T − B) × (R − L)` |

[ADR 0043](decisions/0043-pdf-page-geometry.md) sets the raster scale at two
pixels per point, or 144 DPI. Multiply each exact upright extent by two and
round each up independently for the integer surface dimensions. Anchor the
surface at the upright origin. Keep the exact clipping edges within that
surface, including any fractional right or bottom remainder. Keep the upright
point dimensions for the physical size of the normalized PDF page.

## Bound and compare the raster job

The helper checks all pages before any surface allocation. It applies T29's
[dimension check](signing-limits.md) to each rounded size and enforces the
eight-document and 200-page set limits. The page tree enforces the 128-page
document limit. Sum the rounded width × height across all pages, with inclusive
ceilings of 128,000,000 pixels per document and 256,000,000 per ordered set.
Malformed or unsupported geometry reports `invalid_pdf_page_geometry`. A
geometry budget overflow reports `pdf_page_geometry_limit`. Layout and tree
failures retain their existing codes. Failures expose only fixed codes.

Use `assertPdfRendererGeometry` with the actual renderer's independently
observed object identity, effective source view box, clockwise orientation
and integer pixel dimensions. The comparison requires exact agreement for
each value. A mismatch reports `pdf_renderer_geometry_mismatch`. A square
page can have equal dimensions at several rotations, and a shifted crop can
keep the same width and height. Check the renderer's own metadata, page
count and order against the projection before allocating, and compare the
actual bitmap dimensions after rendering before using the result. Keep all
checks in the isolated worker or sealed browser job from [ADR
0028](decisions/0028-signing-pdf-tools.md). Discard partial results on failure.

The renderer adapter qualification must exercise the pinned Poppler and PDF.js
builds with synthetic corner marks and test clipping, origin, orientation,
fractional last pixels and differing effective boxes. For example, Poppler
can adjust a CropBox that is wider than the MediaBox before clipping, which
may change the visible edges. Require agreement with the projection and
reject disagreements. Qualify how the renderer exposes full-precision source
bounds and page identity, and make it enforce allocation, stream, operator
and wall-clock budgets inside its isolation boundary. Surface bounds alone
do not establish source admission or rendered visibility.
[Poppler box handling](https://github.com/tsdgeos/poppler_mirror/blob/master/poppler/Page.cc#L141-L207) ·
[PDF.js visible box and rotation](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/core/document.js#L216-L265) ·
[PDF.js viewport](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/page_viewport.js#L48-L142)

T14's [placement check](signing-placement.md) compares rectangles in the
upright [review coordinate system](signing-plan.md), whose integer axes run
from 0 to 10,000. Scale each axis by the corresponding upright point extent
divided by 10,000. Apply that map once to the normalized page and account for
the drawing API's origin convention. Later field work must check actual marks
for fit, clipping, glyph support and readable pixel-level visibility at review
and finalization.

The policy is fixed for both modes. The change adds zero settings or
dependencies. The module and tests use AGPL-3.0-or-later.
