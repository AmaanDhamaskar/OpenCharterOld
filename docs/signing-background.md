# Build a fresh signing PDF background

[M4-T83](tasks/M4/M4-T83-pdf-normalized-background.md) builds an exclusively
owned writer document for one [T61 admitted source](signing-source-admission.md).
The normalized review and the filled candidate use this same background
profile. Both use the upright, exact physical dimensions and the render
scale from [ADR 0043](decisions/0043-pdf-page-geometry.md).

## Render and transfer one page at a time

Call `buildPdfBackground` with the injected [T53 writer](signing-writer.md),
the admitted set, its original checked review and abort signal, the
zero-based document slot, and remaining set page, pixel and artifact byte
allowances. Use the corresponding allowance for the output stage. The
helper checks that T61 admitted the set for this review and signal. It
checks the selected document's page and pixel work before opening the
adapter. Return the full document only after every page and the end of the
adapter sequence have been checked.

The trusted adapter receives the exact admitted slot. Bind all inspection
and rendering to that slot's private `copyBytes()` snapshot. It pulls pages
in order and returns observations without allocating a raster. Each
observation consists of the source document and version identifiers, the
one-based page number, the renderer's observed PDF object identity, clipped
view box, normalized rotation, raster width and height, `rgb8` format and
byte length. Independently observe the source and renderer facts inside
the adapter. Require successful independent source inspection, actual render
agreement and clean runtime diagnostics before delivering the result.

After validating the observation against T48, the helper authorizes one
allocation of exactly three bytes per pixel. The adapter receives one render
request per page. It returns the completed tightly packed, top-down
RGB raster with independently observed handoff facts. Composite any source
transparency against the qualified opaque page backdrop in the renderer.
Each row starts with the leftmost pixel and each pixel uses red, green and
blue order. The helper rechecks geometry and actual byte length and accepts
a whole, fixed, transferable `ArrayBuffer` viewed as `Uint8Array`. Transfer
detaches the adapter's views before compression. Shared, resizable, offset,
detached and untransferable backing storage is rejected. The writer gets
only these pixels, fresh page data and fixed drawing operations.

Return `undefined` at the end of the sequence. A missing, extra or reordered
page, a changed handoff, a source mismatch, a limit failure or cancellation
discards the result. The helper returns coarse failure codes and clears
each transferred RGB buffer after compression. The adapter and writer run
with trusted runtime-selected code under the same bounded job. The caller
disposes the job and its remaining renderer and writer resources after
failure, completion or cancellation.

## Static background profile

Create a fresh PDF 1.7 document with a flat page tree and omitted document
metadata and file identifier. Each page has origin `[0, 0]`, identical
MediaBox and CropBox with the exact upright dimensions, and the default
upright orientation. Its only resource is the local `/Bg` image. Use an
8-bit opaque DeviceRGB image with `/FlateDecode`, default sample decoding
and interpolation disabled. The fixed uncompressed content stream saves
graphics state, clips to the exact page rectangle, paints `/Bg` once and
restores state. All stream lengths are direct. Source object identities
and structures stay inside the renderer and admission path.

For physical dimensions `W` and `H`, and raster dimensions `w` and `h`, the
image matrix is `[w/2, 0, 0, h/2, 0, H-h/2]` in PDF coordinates. The top
and left image edges coincide with the physical page. The clip removes
any excess from rounding the raster dimensions up, on the bottom and right.
The exact point dimensions use T48's millionth-of-a-point precision. Keep
the object and resource order, stream encoding and writer version fixed.
Repeated controlled inputs produce the same bytes with the qualified
writer.

## Limits and integration gates

Each page spends its rounded T48 pixel area once and receives at most
48,000,000 RGB bytes. Compression consumes one bounded raster synchronously
through the pinned writer's `PDFContext.flateStream` and its pinned
`fflate@0.8.4` default zlib encoder. That encoder uses a bounded match
chain and window, one worst-case output workspace of
`n + 5 * (1 + ceil(n / 7000)) + 6` bytes for `n` RGB bytes, and a trimmed
output copy of at most that size. The writer retains only the compressed
image and the small drawing stream for each completed page. Bound the sum
of these streams by the lesser of the remaining set bytes and the T29
mode-specific artifact byte limit. The page limit also bounds the flat
tree, with three new indirect objects per page plus the initial root and
tree. Budget separately for renderer scratch, encoder match tables,
retained streams, garbage collection, writer objects, and the eventual
serialization and verification buffers. Check cancellation between
operations. Enforce the external deadline in the sandbox or dedicated
browser worker, since synchronous compression cannot yield to it.

Before allocating serialized PDF output, the caller must check the exact
classic serialization size, including all object headers, direct stream
lengths, xref and trailer. Enforce both the mode-specific 24 MiB standard
or 16 MiB sealed ceiling and the remaining 32 MiB ordered set budget.
Recheck actual serialized length, object profile, page order and physical
geometry before freezing a normalized artifact in T84. For a candidate,
budget the marks and complete signature reservation and hand a newly owned
document to [T54](signing-blank-candidate.md). Check actual rendered mark
visibility and verify the exact finished candidate under the later
candidate profile.

Keep source parsing, authoring and verification within the
[offline isolation and bounds](signing-pdf.md#isolation-and-bounds) contract.
Qualify the exact worker and sealed browser builds before enabling use,
including ownership transfer and memory bounds, renderer agreement and
independent output reopening. The tests reopen synthetic writer bytes with
the independent T39/T47 reader and inflate only bounded RGB streams. They
also exercise the T54 blank reservation on a fresh background.

There are no new settings or dependencies. The helper and fixtures use
AGPL-3.0-or-later. The existing pinned writer and its fflate dependency use
MIT, with redistribution notices documented in the
[writer qualification](signing-writer.md#dependency-and-notices).

[Writer context API](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/core/PDFContext.ts) ·
[Pinned zlib encoder](https://github.com/101arrowz/fflate/blob/v0.8.4/src/index.ts) ·
[Structured clone transfer](https://html.spec.whatwg.org/multipage/structured-data.html#structuredserializewithtransfer)
