# Bind reviewed fields to normalized PDF pages

[M4-T85](tasks/M4/M4-T85-pdf-field-coordinates.md) defines the internal
`mapNormalizedPdfFields` helper. Use it inside the private PDF job with the
complete [T84 normalized set](signing-normalized.md) and the original checked
review. T84 supplies the actual generation-zero page object and exact upright
box edges in millionths of a point after reopening the serialized PDF.
Normalization binds the set to the original review and its validated
contents. A changed review, copied set or cancelled job fails the binding.

The mapper rechecks the document grants and [T14 placement rules](signing-placement.md).
It reruns the [T29 set matcher](signing-limits.md) with the measured byte and
page counts, in document and version order. Each field keeps its ID, kind,
recipient, document version, one-based page and normalized page object
number. Results follow reviewed field order in both routing modes. A complete
standard secure-send set returns an empty field list.

## Coordinate frames

Let the measured physical width and height be `W` and `H`. For a reviewed
rectangle `(x, y, w, h)`, its exact PDF edges are
`[W*x, H*(10000-y-h), W*(x+w), H*(10000-y)] / 10000`, ordered left, bottom,
right and top. The result represents each edge as an integer in ten
billionths of a PDF point. With T29's 4,096-pixel side limit at two pixels
per point, the largest possible edge numerator is 20,480,000,000,000,
within JavaScript's exact integer range. The intermediate products and
divisions use integer arithmetic.

For top-left pixel coordinates, multiply the exact upright point offsets
by two. Round the left and top up and the right and bottom down.
`pixelBounds` uses exclusive right and bottom edges. Each included whole
pixel cell lies inside the assigned rectangle. The rounded-up page surface
can include a fractional last pixel at the right or bottom. The transform
uses the original physical width and height at the fixed
[144 DPI scale](decisions/0043-pdf-page-geometry.md) and leaves that padding
outside the paint bounds. T84 has already applied clipping and rotation.

## Drawing and verification

Convert the whole pixel bounds into bottom-left PDF points using the
physical page height. Move each edge strictly inward to the next multiple
of 1/1024 point. Serialize the resulting PDF clip as exact, nonnegative
decimal tokens for `x y width height re W n`. The binary fractions and
their differences are exactly representable over the allowed page range.
Clip under the normalized page coordinate transform, bracket each field's
graphics state and keep all field paint inside its clip. Use the tokens
directly as PDF decimal operands.

The clip is contained strictly within the whole pixel cells, and those
cells are contained within the exact assigned rectangle. T14 allows shared
edges and rejects shared interiors. The inward bounds therefore keep the
serialized clips and allowed pixel cells disjoint even for abutting fields.
Any span without a full pixel or with a nonpositive serialized dimension
fails with `unusable_field_geometry`. Binding or ordered-slot disagreement
yields `review_mismatch`. An exceeded set budget yields `processing_limit`.
One failure discards the whole mapping.

Measure mark fit with the actual field appearance and reject any clipped,
obscured or unreadable output. The preview and verifier must check the
actual rendered pages against the exact normalized backgrounds and allow
changes only in the assigned pixel bounds. Renderer behavior, readable
size, glyph fit and participant approval are separate requirements under the
[PDF contract](signing-pdf.md). The frozen geometry facts contain no field
values or PDF bytes.

The helper adds no settings or dependencies. Its code and tests use
AGPL-3.0-or-later. The existing writer used by the synthetic T84 tests
keeps its [qualified pin and notices](signing-writer.md#dependency-and-notices).
