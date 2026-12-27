# Static source PDF resources

In the isolated standard or sealed processing job, call
`readPdfSourceResources(reader, layout)` with the same reader and
[single-revision layout](signing-pdf-layout.md). The resource check runs the
[unsigned source structure check](signing-pdf-sources.md), which resolves the
[ordered page tree](signing-pdf-pages.md). It uses
[stream admission](signing-pdf-streams.md) to obtain bounded, owned bytes for
every classified stream from the same snapshot.

## Supported resources

- A page uses its own `/Resources` dictionary or the entire dictionary from
  the nearest defining ancestor. An empty dictionary replaces inherited
  resources. A page without either declaration has empty maps. Every
  declaration is checked, including entries absent from drawing commands and
  declarations overridden at every descendant. A stream in such a dictionary
  must still pass the image profile and byte checks.
- `/Contents` may be absent, reference one stream or contain an ordered
  array of stream references. The array may be direct or reached through one
  reference. An empty array and an admitted empty stream are supported.
- `/Font` names designate simple `/Subtype /Type1` dictionaries with
  `/BaseFont` set to `/Courier`, `/Helvetica` or `/Times-Roman` and an explicit
  `/Encoding /WinAnsiEncoding`. The subtype, font and encoding names are
  direct. The profile excludes font descriptors, embedded fonts, alternate
  encoding dictionaries, differences, custom widths and Unicode maps.
  The operator gate still decides which text bytes and operations are allowed.
- `/XObject` names designate indirect `/Subtype /Image` streams with
  direct positive integer `/Width` and `/Height`, `/ColorSpace /DeviceRGB`
  and `/BitsPerComponent 8`. Admitted data contains exactly three sample bytes
  per pixel in row order. The profile allows the ordinary stream keys supported
  by T50 and optional `/Type /XObject`. Forms, masks, alternate color spaces,
  predictors, interpolation settings, external data and other entries fail.
- `/ProcSet` accepts the structural profile's legacy names as hints. The
  actual drawing resources come from the separate font and image maps.

Page mappings carry the T47 page identity, ordered content stream object
numbers and decoded font and image resource names. Image entries carry the
generation-zero object number and dimensions. Names have page-local, typed
scope. One object can be shared under several names or on several pages in
the same role. The layout and structure gates reject duplicate decoded keys,
unresolved references, reference chains, cycles and conflicting roles. Every
stream must have a page contents or a declared image role.

## Resource budgets

| Budget                                | Per source PDF |
| ------------------------------------- | -------------: |
| Resource work units                   |         32,768 |
| Pixels in distinct declared images    |     16,000,000 |
| Pixels across all page image bindings |     32,000,000 |
| Decoded content bytes across pages    |         32 MiB |

Resource work counts layout visits, dictionary lookups, stream and resource
reference visits, and page bindings. Shared dictionary and font definitions
are cached by identity. Shared images are checked and decoded once per object.
Every page-local name is charged to the binding budget, and every occurrence
of a content stream is charged to the page content budget in order. Image
pixels are charged per page-local image name even when two names identify the
same stream. The [T29 limits](signing-limits.md) also bound each image side
to 4,096 and each image to 16 megapixels. Its exact sample size must fit the
T50 per-stream ceiling. T50 applies its independent raw, decoded and work limits
to the entire file. All limits are inclusive.

The result includes resource usage and T50 stream usage for the isolated job
to carry across the ordered source set. Keep admitted bytes and page mappings
for one document at a time and treat them as read-only. Discard the entire job
state on failure or cancellation. Resource failures use
`invalid_pdf_source_resources` or `pdf_source_resource_limit`. Upstream gates
retain their own fixed codes. Diagnostics contain no source content.

## Remaining gates

Before rendering, check page geometry and run the drawing operator gate
against the exact page maps and admitted streams. It must check stream
boundaries, resource operands and permitted text bytes, reject inline images
and unsupported operators, and charge repeated drawing, glyph and transformation
work. The resource pass budgets declarations and bindings. Actual drawing
requires its own bounds.

Source files carry only the supported declarations. The isolated Poppler and
PDF.js deployments must separately qualify their fixed packaged font assets,
asset licences and resolution, and prove agreement on the admitted subset.
Use the fixed assets and isolation policy in the
[PDF signing contract](signing-pdf.md). Before activation, confirm the worker and
browser use the same page identities, resource names, fonts and samples, keep
font and image processing inside the isolated jobs, and reject renderer
warnings, disagreement, asset fetches or fallback outside the qualified
runtime. These checks add no configuration, runtime assets or dependencies.
The code and tests use the repository's AGPL-3.0-or-later licence.

[PDF resource dictionaries](https://pdf-issues.pdfa.org/32000-2-2020/clause07.html) ·
[PDF.js standard fonts](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/core/standard_fonts.js) ·
[PDF.js encodings](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/core/encodings.js)
