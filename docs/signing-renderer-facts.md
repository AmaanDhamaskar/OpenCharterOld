# Standard signing renderer page facts

[M4-T114](tasks/M4/M4-T114-poppler-page-evidence.md) specifies the evidence the standard
signing and secure-send renderer needs before allocation. [ADR 0073](decisions/0073-renderer-page-facts.md)
keeps the [ADR 0043 geometry](decisions/0043-pdf-page-geometry.md). The existing adapter
remains suitable for synthetic tests.

## Pinned Debian source

T74 installs `poppler-utils` and `libpoppler147` at Debian version `25.03.0-5+deb13u4`
from the `20261227T000000Z` trixie snapshot. The retained source check used the Debian keyring
from T74's hash-pinned base archive and verified the three pinned signed `InRelease` files.
The `trixie` indices supplied the exact `Sources` entry and both architectures' `Packages`
entries. The check verified each archive's signed-index byte count and SHA-256 before unpacking
and inspected both ELF sets without running either one.
[T74 recipe](../scripts/signing/pdf_renderer.Dockerfile) ·
[Debian snapshot source](https://snapshot.debian.org/package/poppler/25.03.0-5%2Bdeb13u4/) ·
[Signed source and binary provenance](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52190406865/job/161388531967)

| Debian source member | SHA-256 |
| --- | --- |
| `poppler_25.03.0-5+deb13u4.dsc` | `b895e1e28568a486523f93dd5a8707ecb16767c5f134a6e23510b0597114c628` |
| `poppler_25.03.0.orig.tar.xz` | `97da4ff88517a6bbd729529f195f85c8d7a0c3bb4a3d57cb0c685cbb052fe837` |
| `poppler_25.03.0-5+deb13u4.debian.tar.xz` | `2605b5d7e6ce17a307d067048386deedfc41fdac6f75f81ad76050f517fc0de4` |

After applying Debian's patches, the CLI files, catalog, lexer, page headers, Gfx state
and PPM writer matched the Poppler 25.03.0 release commit. Full-file hashes differed
for `PDFDoc.cc`, `Page.cc` and `SplashOutputDev.cc`. The retained range check verified
each cited file in the signed original archive against its pinned release digest and
found exactly one byte-for-byte match in the patched Debian source for each of the
34 cited ranges. This covers the matrix handoff at `SplashOutputDev.cc:1348–1359`,
including conversion to `SplashCoord` and the call to `setMatrix`. The check fails on a
missing, ambiguous or differing range.
[Full-file upstream comparison](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52189627285/job/161386018903) ·
[Release commit](https://github.com/tsdgeos/poppler_mirror/commit/7b620e866b6729ceffb5ecb0298e9acc968e1c1f) ·
[Debian patch series](https://sources.debian.org/src/poppler/25.03.0-5%2Bdeb13u4/debian/patches/series/) ·
[Enforced range check](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52194356320/job/161401215486) ·
[Research commit](https://github.com/AmaanDhamaskar/OpenCharterOld/commit/6da4a7b0781c128fbe7dd14b9bd64f73f74a26a1)

## What the standard renderer draws

1. **Count and identity.** `PDFDoc::getNumPages()` uses the catalog `/Count` in the admitted
   non-linearized profile. The catalog walks `/Kids` in order and constructs each `Page` with
   its actual indirect `Ref`. The rendering call uses one-based `PDFDoc::getPage()` and
   `Page::displaySlice()`. Read the `Page`'s `getNum()` and `getRef().num` and `.gen` from that
   path. A linearized file could take a hint-table and xref-generation path instead. T61
   rejects linearization, and the utility must reject recovery, a different path or warnings.
   Require a complete bounded walk of the renderer's page tree, since reading through the
   reported count alone may leave later children unvisited.
   [Count and lookup](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/PDFDoc.cc#L2122-L2182) ·
   [Catalog traversal](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/Catalog.cc#L329-L405) ·
   [Catalog count](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/Catalog.cc#L838-L905) ·
   [Page reference and geometry](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/Page.h#L154-L177) ·
   [Display dispatch](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/PDFDoc.cc#L631-L636)

2. **Effective boxes and rotation.** Poppler inherits MediaBox, CropBox and Rotate, defaults
   the absent CropBox to MediaBox and stores box coordinates as `double`. It orders reversed
   endpoints during parsing, can default an absent MediaBox and normalizes integer Rotate
   into `[0, 360)`. The admitted profile requires ordered boxes, a supplied effective
   MediaBox, unit scale 1 and a rotation of 0, 90, 180 or 270 after normalization. At a leaf
   Poppler first replaces a CropBox axis whose extent exceeds MediaBox with the full media
   axis, then clips the crop endpoints to media when constructing the page. The result can
   differ from the actual intersection required by ADR 0043. For media x `[0, 10]` and crop x
   `[1, 12]`, the required visible interval is `[1, 10]` and Poppler can select `[0, 10]`.
   An exact decimal tie in extent can also take the wider-crop branch after binary subtraction.
   The conservative T76 guard remains necessary for the synthetic stock adapter.
   [Inheritance and normalization](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/Page.cc#L97-L191) ·
   [Box parsing and clipping](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/Page.cc#L193-L268) ·
   [T76 guard](../apps/worker/src/signing/pdf_standard_renderer.py#L55-L61)

3. **CLI sizing and physical slice.** T76 fixes `-f` and `-l` at the same ordinal and uses
   `-singlefile -r 144 -cropbox -hide-annotations -aa no -aaVector no`. With fit/scaling
   flags absent, the CLI subtracts the selected double-precision endpoints, scales by DPI
   over 72 and swaps axes for 90° and 270°. `savePageSlice` fills a zero width or height
   with `ceil` and clamps overruns using the same `ceil`, with zero x and y in T76. It
   calls `displayPageSlice` with extra rotation zero, `useMediaBox=false` and `crop=false`.
   `Page::createGfx` adds the page rotation, and `makeBox` maps the integer slice back into
   PDF points from the rotation-specific corner of the selected box. At 0° with top-down
   output, for instance, the slice starts at the lower x and upper y edges, then advances
   right and down in half-point pixel units. At 180° it anchors at the upper x and lower y
   edges. Those offsets feed the Gfx state and the actual drawing transform.
   [T76 invocation](../apps/worker/src/signing/pdf_standard_renderer.py#L88-L104) ·
   [CLI extent and rotation](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/utils/pdftoppm.cc#L616-L695) ·
   [Slice arguments](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/utils/pdftoppm.cc#L281-L295) ·
   [Slice and origin](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/Page.cc#L719-L777)

4. **Drawing clip, padding and allocation.** `Page::createGfx` supplies a separate CropBox
   clip when `crop` is true or when the slice equals the CropBox and the output device
   requests that clip. `SplashOutputDev` inherits the default false for that request.
   The stock path therefore uses the slice window and bitmap bounds. The integer slice
   can extend past the true crop on the upright right or bottom. T76 requires white on
   such fractional edge rows or columns, which can conservatively reject valid visible
   ink. Gfx computes the point-to-pixel matrix and its double page dimensions from the
   slice. Splash converts the dimensions by adding `0.5` and truncating, with a minimum
   of one pixel. The constructor allocates a 1×1 bitmap even before `startPage`, which can
   fall back to 1×1 on allocation failure. A valid one-pixel result alone would conceal
   that fallback. The proposed utility must reject allocation failure explicitly.
   [Crop decision](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/Page.cc#L535-L560) ·
   [Output-device clip default](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/OutputDev.h#L111-L114) ·
   [Gfx crop application](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/Gfx.cc#L470-L500) ·
   [Gfx transform](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/GfxState.cc#L6366-L6415) ·
   [Initial bitmap](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/SplashOutputDev.cc#L1216-L1244) ·
   [Allocation dimensions](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/SplashOutputDev.cc#L1310-L1347)

`pdftoppm` gives the resulting bitmap dimensions and RGB samples in P6 mode. The CLI
progress report only adds ordinals. The checked `pdfinfo -f 1 -l <count> -box` report gives
the renderer's page count, ordinal, rotation, box summaries at two decimal places and
extent summaries formatted as `%g`. It exposes neither indirect page identity nor the
draw call's slice and clip decision. A translated box keeps its dimensions, a square
keeps them after a quarter turn and a rectangle keeps them after a half turn. Equal-sized
pages can also be swapped. Two boxes shifted by a millionth of a point can print
identically in `pdfinfo`. Keep PPM size and synthetic pixel tests as additional checks.
[PPM and progress](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/utils/pdftoppm.cc#L295-L339) ·
[Box formatting](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/utils/pdfinfo.cc#L224-L227) ·
[Page count and report](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/utils/pdfinfo.cc#L800-L897)

## Qualification contract

Use a distribution or upstream Poppler/Splash executable with a shared plan and render
path. Capture the page, chosen box, integer slice, Gfx page box, transform and separate
crop decision from the same code that feeds Splash. Factor or expose this state before
the bitmap constructor, and have drawing consume the verified state. Private `PDFDoc`,
`Page` and `OutputDev` APIs can resolve the needed state at this version. Debian builds
with `ENABLE_UNSTABLE_API_ABI_HEADERS=ON`. Treat those interfaces as an exact-build
dependency. `getDefaultCTM()` takes a whole box and alone cannot attest `makeBox`'s
integer slice or the actual clip. Keep the real drawing entry under the same check,
including the conversion of the matrix to `SplashCoord` and the bitmap sizing decision.
Qualify binary64 Splash coordinates and reject builds configured for `USE_FLOAT`.
[Private interfaces](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/Page.h#L229-L247) ·
[Splash coordinate type](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/splash/SplashTypes.h#L32-L40) ·
[Matrix handed to Splash](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/SplashOutputDev.cc#L1348-L1359)

1. Complete T61 admission and T75 agreement on every slot from the exact immutable copy
   in private job custody. Verify each pinned length and SHA-256 against the T94 frame.
   Use retained read-only descriptors to those same bytes through planning and draw.
   Prevent replacement or mutation, even by another job. Derive no paths, arguments or
   environment from the source. The supervisor pins the executable bytes, Debian source
   and patches, loader and library closure, CPU and numeric build profile, Fontconfig
   configuration and font data. Use an architecture-specific SHA-256 of that trusted
   manifest for the renderer profile ID.
2. Obtain all ordered facts without allocating any bitmap, including Splash's 1×1
   initial bitmap, and before any page operators run. Bind a private render grant to the
   retained descriptors, manifest and exact accepted plan. The operator may retain parsed
   page objects or re-open the same immutable descriptors sequentially with the same
   binary and settings. Recheck the draw's actual page and plan immediately before any
   allocation in either case. Treat mutation, recovery, incomplete traversal or a recheck
   disagreement as a set failure.
3. Keep the draw profile fixed at 144 DPI on both axes, clockwise PDF rotation with no
   external rotation, zero crop offset, the admitted CropBox, top-down opaque white RGB
   and the T74 URW mapping. Keep annotation drawing and both antialiasing options off.
   Allow no fit flags, additional input-selected transforms or post-render resizing.
   The integer surface may have fractional right or bottom padding. Compare the actual
   draw window and clip with ADR 0043. A window that extends beyond the visible box
   requires a proven exact visible clip. Preserve the T76 white fractional-edge check
   during qualification and deny profiles that cannot establish the required clip and
   visible extent. Verify that the normalized PDF uses the exact physical page size and
   placement transform with padding outside the visible rectangle.
4. After whole-set approval and recheck, allocate and emit one RGB surface at a time
   under the residual work and byte budgets. Require allocation success and exact
   live bitmap dimensions, then independently validate the literal header
   `P6\n<width> <height>\n255\n`, exactly `3 × width × height` bytes and EOF before buffering. Hold output provisional. Any extra output,
   warning, fallback, mismatch, resource limit, timeout or cancellation kills and reaps
   the job and discards the entire set. Return only the fixed unavailable failure.

### Proposed bounded facts

Use a dedicated private facts channel with a fixed binary frame. All integers are unsigned
big-endian. All renderer real numbers are their raw IEEE 754 binary64 bit patterns as
big-endian u64s. A rectangle is four numbers in lower-x, lower-y, upper-x, upper-y order.
Reject other versions, invalid lengths or tags, trailing bytes and nonfinite values.

| Record | Fields in order | Size |
| --- | --- | ---: |
| Set | Eight bytes `4f43504641435400`, u16 version `1`, 32 raw bytes renderer profile SHA-256, u8 document count | 43 bytes |
| Document | u8 zero-based slot, u32 source byte length, 32 raw bytes source SHA-256, u16 observed page count, exactly that many page records | 39 bytes plus page records |
| Page | u16 one-based ordinal, u16 object number, u16 generation, u16 normalized clockwise rotation, four rectangles (MediaBox, post-clamp CropBox, actual drawing window and separate clip), six transform coefficients in T48 order, pre-integer Splash width and height, four u32 slice values (x, y, width, height), u16 planned bitmap width, u16 planned bitmap height, u8 flags | 221 bytes |

Flags bit 0 means CropBox selected, bit 1 means top-down drawing and bit 2 means an
explicit crop clip. Require bits 0 and 1 to be set and bits 3 through 7 to be zero.
When bit 2 is clear,
the clip rectangle is four positive-zero bit patterns. When set, the clip must match the
validated visible bounds. Require strictly ordered MediaBox and CropBox coordinates
within ±32,768 points, rotation in `{0, 90, 180, 270}`, generation zero and object
number in `1..16383`. Reject out-of-order or duplicate slots
or page identities within a document. Validate the complete set against the pre-existing
T29 limits before any draw. The facts cap is `43 + 8 × 39 + 200 × 221 = 44,555` bytes.
Bound before reading and validate the declared document and page counts before iterating.

Decode each finite binary64 into its exact signed integer times a power of two. For
each observed MediaBox and post-clamp CropBox endpoint, multiply this rational by one
million and recover the nearest integer, rejecting a half-millionth tie. Compare the
MediaBox with T48's `boxesInMillionths.media` and the post-clamp CropBox with
`boxesInMillionths.view`, the visible MediaBox and CropBox intersection.

Independently replay the pinned lexer arithmetic from the admitted MediaBox and inherited
CropBox source tokens associated with T48's `boxesInMillionths.media` and
`boxesInMillionths.crop`. Use the effective MediaBox when CropBox is absent. Replay
Poppler's binary extent comparison and wider-axis substitution, then its endpoint clamp
to MediaBox. Compare each observed MediaBox and post-clamp CropBox endpoint with the
resulting binary64 bits. Poppler accumulates digits with a repeated binary `0.1` factor,
so a correctly rounded decimal conversion can produce different bits. Use the lexical
sign and digits and pin floating-point rounding, contraction and evaluation behavior
from the qualified build. Trailing decimal zeros carry no geometric change. Treat signed
zero as zero for the millionth comparison and retain its raw bits for downstream replay.
Reject any binary mismatch, including within the same millionth cell.

For an otherwise valid unrotated page with MediaBox `[0, 0, 10, 10]` and inherited
CropBox `[4, 0, 12, 10]` in points, the binary replay starts from those two boxes.
The crop width of 8 fits within the media width of 10, so clamping produces
`[4, 0, 10, 10]`. The observed post-clamp box passes comparison with both the replay
and T48's visible intersection `[4000000, 0, 10000000, 10000000]` in millionths.
The extent gives a 12 × 20 pixel bitmap at 144 DPI.
[T48 box projection](../packages/signing/src/pdf/page-geometry.ts#L168-L197) ·
[Poppler decimal evaluation](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/Lexer.cc#L206-L292)

Check the selected and actual draw origins and clip separately. Compute the intended
visible rectangle from the admitted integer intersection and the T48 transform at scale
2. Independently replay the pinned slice and matrix operations from the checked bits for
the recorded draw window, rotated origin, actual Splash matrix, floating raster extent and
allocation inputs. Compare those fields exactly with the recorded bits. Require the same
round-up dimensions as the exact integer computation `ceil(2 × extent / 1,000,000)`
after rotation. If a binary subtraction or rounding boundary changes the expected pixel
dimension or clip semantics, fail before drawing. Budget the actual integer dimensions at
most 4,096 per side, 16,000,000 pixels per page, 128,000,000 per document and 256,000,000
per set. Apply checked RGB byte arithmetic, the 8 MiB per document and 32 MiB set source
limits, and separate bounds on parser traversal, decompression, scratch, buffered output,
memory, CPU and elapsed time. Disallow retried or stale render grants across jobs.
[T29 bounds](signing-limits.md) · [T48 transform](signing-pdf-geometry.md) ·
[T94 frame](signing-inspector-handoff.md)

### Whole-set validation in OpenCharter

[M4-T127](tasks/M4/M4-T127-renderer-fact-frame.md) adds the internal
`checkPdfRendererFacts` comparison over a complete v1 frame. The private supervisor supplies
the manifest's renderer profile SHA-256, the reviewed standard input projection and the ordered
per-version source SHA-256 and T48 page geometry. Compute each digest and geometry from the
same retained immutable source bytes used for T61 admission and bound by T94. Associate the
digest and geometry with the exact reviewed document and version in each slot. Use canonical
lowercase hexadecimal digests. The frame supplies observations only.

The helper checks the T29 input projection before taking a bounded private copy of the exact
expected frame length. It verifies the manifest ID, slots, source measurements, page counts,
page identities, rotation, slice, bitmap dimensions, flags, clip encoding and EOF. It
compares the selected boxes in exact millionths, checks the binary CropBox extent's CLI ceil
and Splash allocation rounding, and charges each page against the remaining document and
set pixel budgets. A mismatch in any record returns the fixed `processing_unavailable`
failure for the complete set. A successful result contains detached, frozen facts with the
raw binary64 bit patterns, including signed zeros.

An explicit clip must agree with the visible bounds at millionth precision. A missing clip
uses the four positive-zero sentinel words. The draw gate still needs to establish whether
a clip is required and whether the actual window and clip preserve visibility.

### Coordinate replay

[M4-T128](tasks/M4/M4-T128-renderer-coordinate-replay.md) adds the internal
`checkPdfRendererCoordinates` gate for a completed standard T61 job. It captures a bounded
copy of the frame before the first asynchronous read and uses the admission's private
copies of the ordered source snapshots. It computes each source digest from those bytes
and uses the original review and cancellation signal. T127 checks the frame against that
binding. Every replayed page also matches the full admitted T48 geometry, including its
identity, rotation, projected media, crop and visible boxes, upright transform and raster
dimensions. A failure in any slot returns only the frozen `processing_unavailable`
result. Success returns the complete frozen T127 facts.

T48 supplies the selected MediaBox and CropBox lexemes from its existing bounded value
reader and page walk. Those lexemes come from the resolved numeric spans, including values
in admitted indirect box arrays. T48 can also resolve a one-hop indirect numeric item,
which the document replay tests cover. The T61 static source profile requires direct
numeric items inside those arrays. Absent CropBox uses the effective MediaBox.
The supported coordinate profile has a whole magnitude at most 32,768, up to six
significant fractional places and the T38 limit of 64 bytes per number. These bounds keep
the lexer's whole-number arithmetic exact and allow bounded leading and trailing zeros.

Real lexemes use binary64 round-to-nearest, ties-to-even for the initial `0.1` and
for each digit product, addition and scale update. The profile assumes no multiply-add
contraction, extended intermediates or reassociation. The final sign produces negative
zero for a negative real zero. The lexer's integer path converts `-0` to positive
zero. Wider-axis substitution uses separately rounded binary64 extents. Saturating
each remaining crop endpoint to the media interval uses strict comparisons, so equal
endpoints keep their crop bits, including their zero signs. T127 requires the effective
crop to match T48's visible millionths. T128 also requires every selected endpoint to
match bit for bit.
[Verified lexer arithmetic](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/Lexer.cc#L206-L292) ·
[Verified box selection and clamp](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/poppler/Page.cc#L69-L192)

The signed Debian source check for `25.03.0-5+deb13u4` authenticated the source archives
and verified a byte-for-byte match for both cited ranges after applying Debian's patches.
[Signed source verification](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52287901011)

The synthetic endpoint words were calculated independently by rounding exact integer
ratios at each documented binary64 operation. For example, `+.3` gives
`3fd3333333333334`, `-.000001` gives `beb0c6f7a0b5ed8f` and `-0.` gives
`8000000000000000`. During native qualification, feed the same synthetic source
bytes to the pinned utility on both architectures. Capture the actual MediaBox and
post-clamp CropBox words from the selected page objects before allocation and compare
every word against the test vectors. Include the decimal extent tie, translated narrow
crop near the coordinate limit and integer versus real zero controls. Record the
compiler, target, rounding mode, contraction and evaluation settings and verify the
emitted arithmetic for both builds.

The internal helpers and synthetic tests use AGPL-3.0-or-later. They add no
configuration, dependencies, bundled code or production call sites.
[T94 frame](signing-inspector-handoff.md) · [T48 geometry](signing-pdf-geometry.md)

### Draw window and transform replay

[M4-T186](tasks/M4/M4-T186-renderer-draw-replay.md) adds the internal
`checkPdfRendererDraw` comparison. It takes the original T61 admission, its checked
review and cancellation signal, the supervisor's pinned renderer profile SHA-256 and
a complete v1 facts frame. T128 captures the frame and binds each ordered slot to the
admission's private source copy. T127 and T128 verify the counts, page identities,
coordinates, source digests, flags, profile and budgets before the draw comparison reads
any observations. The whole set returns either the detached frozen facts or the fixed
`processing_unavailable` failure. Cancellation or a mismatch in the last page discards
the complete comparison. The frame and immutable source snapshots remain reusable by
their owners subject to the original admission and signal.

The replay uses the signed Debian source ranges above for 144 DPI in both axes, zero
slice offsets, zero additional rotation, the selected CropBox, top-down drawing and
binary64 Splash coordinates. The CLI multiplies each checked crop extent by 144 and
divides by 72 before the rotated slice is rounded up. Its dimensions must agree with the
exact T48 calculation and limits. The slice advances in half-point steps from the upright
corner. Each axis retains the source operation at its origin, including adding or
subtracting positive zero. Gfx translates the resulting corner to the origin and scales
the rotated axes by two. It derives its floating width and height from the resulting
window, then Splash adds 0.5, truncates and applies its minimum of one pixel. The replay
checks each window and matrix word, the pre-integer Splash dimensions and the planned
integer slice and allocation dimensions. Signed zero is significant in the raw words.

The replay denies an unexpected origin or any window that cuts the selected visible
rectangle, even when the integer dimensions agree and a clip is present. For either
exact T48 fractional padding or a binary overrun of a visible edge, the frame must
supply a separate clip with the post-clamp CropBox's exact replayed words. A shifted
clip or a different word in the same millionth is denied. For an unpadded window an
explicit clip is optional and must still match word for word if supplied. This denies
the stock CLI's unproven visibility for padded slices, including some exact half-point
extents where the native slice endpoint rounds outward. An endpoint that rounds inward
is denied even if the CLI and Splash agree on the integer count.

The synthetic tests cover corner and axis selection at all four rotations, negative
and translated coordinates, a clamped crop, fractional edges, signed zero, adjacent
binary64 words and both sides of a pixel boundary. One comparison with an exact
integer allocation records a noninteger Gfx width. The native interoperability and
live preallocation tests below remain release gates, including separate clip application,
the actual Splash matrix handoff, white edge handling, initial and resized bitmap failure,
immutable same-process descriptor and job binding, stale grant rejection and cleanup
of processes and scratch data. T187 measured the native dispatch and allocation sites on two
synthetic profiles for both pinned architectures. Full native qualification must also verify
the fixed opaque white RGB surface profile, including actual storage and raster bounds.
The v1 frame carries no distinct per-job freshness value for identical measurements.
The comparison provides no draw grant or production entry point. It introduces no
settings or dependencies, and the original TypeScript and tests are AGPL-3.0-or-later.
[T187 native probe](https://github.com/AmaanDhamaskar/OpenCharterOld/pull/575) ·
[Both native qualification jobs](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52532034767)

## Licences and distribution

Debian identifies the traced files as `GPL-2 or GPL-3`. The Xpdf notice explicitly lets
derivatives use GPLv3 and limits its grant to GPLv2 or GPLv3. Poppler's additions in the
traced core and utilities use GPL-2.0-or-later. The C++, GLib and Qt wrappers also state
GPL-2.0-or-later in their file headers. Debian records a separate Apache-2.0 grant for
`cpp/tests/fuzzing/pdf_fuzzer.cc`, outside the utility's build target.
Select GPLv3 for a future Poppler utility. GPLv3 §13 permits combination with AGPLv3,
subject to its terms. The proposed process boundary keeps direct GPL linkage inside
the utility and lets the AGPL worker interact through bounded input and output formats.
That boundary does not establish the permissibility of anything linked within the utility.
[Debian copyright](https://sources.debian.org/src/poppler/25.03.0-5%2Bdeb13u4/debian/copyright/) ·
[Xpdf notice](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/README-XPDF#L32-L56) ·
[Poppler utility header](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/utils/pdftoppm.cc#L3-L15) ·
[C++ wrapper](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/cpp/poppler-page.cpp#L1-L24) ·
[GLib wrapper](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/glib/poppler-page.cc#L1-L17) ·
[Qt wrapper](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/qt6/src/poppler-page.cc#L33-L47) ·
[GPLv3 §13](https://www.gnu.org/licenses/gpl-3.0.html#section13)

The Debian `pdftoppm` ELF links `libpoppler.so.147`, LCMS2 and the GNU runtime on both
architectures. `pdfinfo` uses the same Poppler library and GNU runtime. The library's
direct links include FreeType, zlib, Fontconfig, JPEG, GnuTLS-flavored curl, GpgME++,
OpenJPEG, LCMS2, PNG, TIFF, NSS/SMIME, NSPR and the GNU runtime. The arm64 utilities
additionally list the dynamic loader in `DT_NEEDED`. The package-level Cairo dependency
covers other programs and is absent from the `pdftoppm`/`pdfinfo`/core link lists.
The snapshot's linked-package notices identify curl's permissive grant with the LGPL
GnuTLS library, GPL and LGPL options in GpgME++, MPL-2.0 in NSS and NSPR, and the
FreeType licence and GPL alternative. The image and compression libraries carry MIT,
BSD, IJG, libpng, zlib and TIFF terms with package-specific variations. The GNU libraries
carry LGPL glibc terms and the GCC runtime exception. Treat these as component grants.
For example, review MPL-2.0 secondary-licence eligibility for NSS and NSPR files in the
linked build. Do not apply an example or tool's licence entry to the library itself.
The check inspected the amd64 notices from the signed snapshot as compatibility evidence.
The final installed package closure and applicable per-file grants on both architectures
remain a release gate.
[Build targets](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/utils/CMakeLists.txt#L4-L23) ·
[Core library links](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/CMakeLists.txt#L507-L573) ·
[Signed package and ELF evidence](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52190406865/job/161388531967)

Before proposing a utility build for distribution, review the changed and included source
files, all ELF and runtime-loaded dependencies, any statically incorporated code, fonts
and auxiliary data against the exact source revisions of both installed images. Pin and
record compiler and linker inputs, library build IDs and the per-file grants and exceptions.
A verified upstream or distribution build using GPLv3-compatible inputs is feasible on
this evidence. An unverified term, a new link or a conflicting grant blocks that build.
Keep the utility independently usable and OpenCharter's AGPL source available with the
required notices and network-source offer. If shipping a utility or image, retain the
copyright and licence texts, upstream redistribution material and modification notices,
and provide complete corresponding source and build or installation scripts under the
applicable GPL conveyance terms. Meet applicable LGPL replacement, reverse-engineering
and relinking requirements, the GCC Runtime Library Exception conditions and any GPLv3
installation-information duties. Carry the T74 font and CMap notices and T82 wheel
and source obligations into every distributed layer.
[GPLv3 source and conveyance](https://www.gnu.org/licenses/gpl-3.0.html#section6) ·
[AGPLv3 source for network users](https://www.gnu.org/licenses/agpl-3.0.html#section13) ·
[Runtime notices](signing-renderer-runtime.md#inputs-and-notices)

## Alternative evidence

The Poppler C++ wrapper has a `rectf` page rectangle and orientation. Its public page API
lacks the leaf `Ref` and its `page_renderer` has its own display arguments. GLib reports
crop and size and Qt reports orientation and `pageSizeF`. Their UI and drawing APIs do
not bind the `pdftoppm` Splash slice. A separate `pdfinfo` fork linked to the same core
could observe Poppler's page attributes. It would still have to attest the geometry the
renderer actually consumes. Prefer a single observer and draw plan using the same binary.
[C++ page geometry](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/cpp/poppler-page.cpp#L98-L169) ·
[C++ renderer](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/cpp/poppler-page-renderer.cpp#L275-L280) ·
[GLib CropBox](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/glib/poppler-page.cc#L2227-L2241) ·
[Qt page size and orientation](https://github.com/tsdgeos/poppler_mirror/blob/7b620e866b6729ceffb5ecb0298e9acc968e1c1f/qt6/src/poppler-page.cc#L831-L865)

PDF.js 6.5.438 under Apache-2.0 exposes `numPages`, the page `ref`, `view`, `rotate` and
`userUnit`, and computes a binary64 viewport transform. The sealed adapter's native worker
protocol provides a starting point. A standard replacement would need a revised renderer
decision and its own qualification of the exact isolated graphics path on both hosts,
crop, font and padding semantics and bundled asset and runtime terms. Avoid relying on
a Node canvas optional dependency without independent review. Apache PDFBox 3.0.7
under Apache-2.0 is qualified as a keyless verifier. Its public rectangle uses `float`,
and stock `PDFRenderer.renderImage` floors size before `BufferedImage` allocation. It
cannot meet the full T48 coordinate and raster contract in that mode. Neither an
alternate renderer's page read nor T75 can attest what Poppler draws.
[PDF.js licence](https://github.com/mozilla/pdf.js/blob/v6.5.438/LICENSE) ·
[PDF.js page properties](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/api.js#L1406-L1459) ·
[PDF.js viewport](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/display/page_viewport.js#L48-L144) ·
[PDFBox rectangle](https://github.com/apache/pdfbox/blob/3.0.7/pdfbox/src/main/java/org/apache/pdfbox/pdmodel/common/PDRectangle.java#L140-L153) ·
[PDFBox allocation](https://github.com/apache/pdfbox/blob/3.0.7/pdfbox/src/main/java/org/apache/pdfbox/rendering/PDFRenderer.java#L278-L324) ·
[PDFBox license and notices](signing-pdfbox.md#licences-and-notices)

## Native acceptance tests

Run these synthetic cases in the exact pinned glibc Linux x86-64 and arm64 environments,
initially in a private offline image and then under the actual [service sandbox](converter-sandbox.md).
Instrument both the bitmap constructor and `startPage` so each denial before grant shows
zero bitmap allocations. Use fixed outcomes with no private intermediate evidence in logs.

| Coverage | Passing and denial cases |
| --- | --- |
| Ordered identities | Nested inherited and overriding boxes across multiple documents, all four rotations and repeated sizes. Swap equal-sized pages or whole documents, change the object number or generation and exercise wrong, missing, duplicate and extra children, ordinals, counts or frame bytes. A failure in the final document prevents allocation for the first. |
| Clipping and origin | Negative and translated origins, missing CropBox, a shifted extent-preserving crop, the passing partial-overlap case above, outsize crops and binary extent ties. Verify different colored corner marks on square rotations and the selected clip instead of only dimensions. Deny the oversized Poppler crop if it expands the reviewed intersection. |
| Exact arithmetic | Exercise six fractional places, trailing zeros, negative zero, both coordinate bounds, half-point boundaries one millionth below and above, cancellation from nearby endpoints, and cases where Poppler's lexer and a decimal conversion differ in their last bits. Reject a forged binary neighbor within the same millionth cell, a one-millionth shift, nonfinite values, a wrong matrix, a binary round-up mismatch or a substituted build/runtime setting. |
| Output and limits | Prove fixed 144 DPI, correct RGB corner and font controls, raster and normalized PDF placement, and exact white fractional padding. Deny extra ink outside the crop, fitting, rescaling, wrong live dimensions, a short or overlong P6, invalid headers, and fallback when even 1×1 was expected. Exercise each boundary and first overflow for dimensions, pixels, bytes and frame size. |
| Binding and cleanup | Substitute source bytes, slot or descriptor after plan acceptance and try a different binary, library or font profile. Deny a later draw mismatch, warnings, late output, cancellation and timeout, including with previously staged output. Verify no released bytes, process-tree reaping and scratch cleanup. Deny any network, key or ambient host mount access. |

The immediate documentation task adds no production configuration and introduces no
runtime or test dependency. A follow-up must implement the utility and verifier, review
its provenance and licences, run the native cases and resolve the separate
[T82 inspector release gate](decisions/0055-signing-inspector-dependency-update.md)
before processing user PDFs.
