# Static signing field marks

[ADR 0057](decisions/0057-pdf-mark-profile.md) proposes `static-mark-v1` for standard
and sealed signing. It applies to marks drawn on an authenticated
[normalized rendition](signing-normalized.md#authenticated-review-and-later-candidate-checks).
Use the [T17 completed draft](signing-fields.md) for values and
[T85 mapped fields](signing-field-geometry.md) for identity, geometry and order.
Viewer-only secure send has an empty mark set.

## Font, encoding and layout

Use **Spleen 12×24 2.3.0** from the upstream `spleen-12x24.bdf`.
The stable release tag resolves to `b2d04a6180d44f47396dc530f3b2ca46b87e618b`.
The BDF has Git blob ID `d5ab9db62435b323b252c10d0b7e6fffc4168219`.
Pin that exact source and verify the build's derived glyph table before packaging.
Select by ISO 10646 `ENCODING`. For the allowed glyphs require `DWIDTH 12 0`,
`BBX 12 24 0 -5` and exactly 24 rows of two bytes each. Take the high 12 bits
of each row, most significant bit first, and require zero low padding bits.
The rows are in visual top-to-bottom order. The baseline is 19 pixels below
the top of the cell. Validate that the space glyph is empty and every other
allowed glyph has a distinct, nonempty bitmap.
[Upstream release](https://github.com/fcambus/spleen/releases/tag/2.3.0) ·
[Pinned BDF](https://github.com/fcambus/spleen/blob/b2d04a6180d44f47396dc530f3b2ca46b87e618b/spleen-12x24.bdf)

Apply the following rules after T17 accepts the full draft. Keep the validated
UTF-16 sequence exact and select one glyph per Unicode scalar. The repertoire
is U+0020–U+007E, U+00A1–U+00AC and U+00AE–U+00FF. Reject unsupported
scalars, including combining marks, U+00A0, curly quotes, wider dashes and
emoji, before enabling confirmation. Precomposed `É` is supported and `E` plus
U+0301 fails. Keep literal spaces, case, punctuation and date spelling. Do
not normalize, transliterate, substitute, trim, wrap, resize or truncate.

- **Signature and initials.** Draw the typed value left to right as supplied.
- **Date.** Draw the ten input characters of the exact Gregorian `YYYY-MM-DD`
  value. Locale, time zone and the independently recorded signing instant do
  not change these characters.
- **Text.** Draw the exact single line, with one cell for every space including
  leading and trailing spaces.
- **Checkbox.** Both Booleans draw the same 24×24-pixel square outline, two pixels
  thick. With zero-based local pixel coordinates, paint all pixels where `x`
  or `y` is less than 2 or at least 22. For `true`, also paint the 3×3 blocks
  centered at `(5+i, 10+i)` for `i = 0…4` and `(9+i, 14-i)` for `i = 0…9`.
  For `false`, the interior stays white and the outline is the required mark.

Use the fixed 144 DPI page grid, two pixels per PDF point. The 12×24-pixel
glyph cell measures 6×12 points, with at least 15 ink rows (7.5 points) in
each uppercase ASCII letter and digit. Use a 13-pixel horizontal advance.
There is one entirely blank separator column between cells. For `n` scalars
the mask is `(13 × n − 1)` pixels wide and 24 pixels high. The checkbox mask
is 12×12 points. Measure the whole mask, including empty glyph cells and
internal spacing. Keep the nominal size for punctuation and lowercase.
Require all expected pixels of each glyph and outline or tick. This is the
minimum approved size. A smaller rendering fails even if it can be read.

Use T85's top-left `pixelBounds = [L, T, R, B]` with exclusive right and
bottom. Put the mask's top left at `(L+4, T+4)`. Require its right and bottom
edges to be at most `R−4` and `B−4`. These four whole pixels on every side
provide 2 points of padding and leave the whole footprint strictly within
T85's inward PDF clip. For example, a 32×32-pixel `pixelBounds` fits either
checkbox and a 20×32-pixel region fits a one-character string. At plan review,
require at least 32×32 pixels for a checkbox, 137×32 for a date and 20×32
for each other field. Actual longer values must fit before confirmation.
Use measured
physical page height to convert the mask's position to PDF points at exactly
two pixels per point. T84 already applied source cropping and rotation.

### Glyph table build and redistribution

[M4-T133](tasks/M4/M4-T133-signing-glyph-table.md) vendors the exact Spleen
12×24 BDF and BSD-2-Clause notice from release tag `2.3.0`. The tag resolves
to the pinned commit above and both files have identical contents at the
tag and commit. The upstream notice is Git blob
`6928cd0fc323641bac9f0abc1268ed063d782edb`.
[Pinned notice](https://github.com/fcambus/spleen/blob/b2d04a6180d44f47396dc530f3b2ca46b87e618b/LICENSE)

| Vendored file | SHA-256 |
| --- | --- |
| [`spleen-12x24.bdf`](../packages/signing/third-party/spleen/spleen-12x24.bdf) | `79277299aef20f21d440aa34b989610d6500212f5690abe55dbc692416676a6f` |
| [`LICENSE`](../packages/signing/third-party/spleen/LICENSE) | `f33fe8679d5b2abecc4f1313ce6c6bfa58262964de5f7bca146596a7318047af` |

From the repository root, use Node 24 to regenerate the private
`signing-glyph-table.generated.ts` module. Run the second command to check
the committed bytes. The regular unit suite also regenerates and compares
the table from the two local, digest-checked inputs.

```sh
node packages/signing/scripts/generate-signing-glyph-table.ts
node packages/signing/scripts/generate-signing-glyph-table.ts --check
```

The private lookup accepts one supported scalar and returns an owned
`Uint16Array` of 24 top-down rows. Bit 11 is the left edge and bits 11
through 0 hold the glyph. Unsupported input returns `undefined`. Include
only the lookup and generated data in signing runtime bundles. The source
BDF and generator stay in source distributions and offline build tooling.
There is no font-loading step or new configuration.

The generated source includes the complete upstream BSD-2-Clause notice
and attributes Spleen 2.3.0 to Frederic Cambus. Copy the unmodified
vendored `LICENSE` into the third-party notices accompanying the worker
and packaged browser distributions. Include the same attribution and
notice with the materials accompanying any exported PDF containing derived
stencils. Deliver these materials outside the covered PDF content. Apply
the distribution rules in [ADR 0057](decisions/0057-pdf-mark-profile.md#licence-and-distribution).

## Private stencil preflight and construction

[M4-T134](tasks/M4/M4-T134-signing-mark-stencils.md) adds
`preflightSigningMarkLayout` and `buildSigningMarkStencils` for the private
standard worker and sealed browser. Both take the original checked review
object and its complete measured T84 set. T85 rechecks their binding,
document grants, placement rules and measured page and byte counts. Preflight
checks the minimum footprint of every planned field, including fields assigned
to other signers. Use it during plan review.

When creating the T84 job, supply the independently authenticated company,
envelope and review revision. The job snapshots those IDs before asynchronous
raster work and keeps them with the original checked review and measured set in
private job state. Jobs created without a scope can preflight field geometry.
Stencil construction requires that binding and an independently verified
current signer assignment. It reruns T17 with the bound scope and plan to check
the full draft before packing the canonical stencils for this assignment in
reviewed field order. Reuse the same construction for preview and assembly.
Each stencil carries its zero-based ordinal in the full reviewed plan, exact
slot and page identity, inward clip, top-left pixel position, dimensions and
PDF matrix operands derived from the measured physical height. Each packed
byte buffer is owned by the caller.
Keep the stencils in private job custody and clear them on teardown.

The preflight charges T14's field count, T17's value lengths, the exact fit on
the T85 pixel grid and the padded byte length of every applicable mask before
allocating mask buffers. Packed masks have a 16 MiB slot ceiling and a 32 MiB
set ceiling. A private job can supply a smaller remaining `maxMaskBytes`
budget. Later jobs account for serialized descriptors, streams, simultaneous
copies and the full artifact sizes. A failure or cancellation during construction
discards the projection and clears any staged mask bytes. Failures contain
only fixed codes. The caller invalidates the result on a later input edit,
authorization change or cancellation.

The separate background clearance check applies to every field at plan review.
The qualified renderer and actual displayed-page checks are mandatory before
the applicable confirmation. Hold the Spleen 2.3.0 BSD-2-Clause notice with the
distributions described above.

### Private field clearance before plan approval

[M4-T150](tasks/M4/M4-T150-signing-field-clearance.md) checks every planned
field in both the exact normalized RGB background and the corresponding
checked unmarked render. It uses T85's half-open whole-pixel rectangles and
the T134 minimum layout. Optional fields and all signers' assignments receive
the same check. Every RGB channel within a rectangle must be 255 in both
sources, including in the padding and every corner. All render alpha samples
must be 255 over the full page. Fractional slivers and pixels between abutting
rectangles remain outside the clearance region. Clearance establishes that the
planned regions can receive transparent black stencils without covering terms.

The private standard worker or authorized sealed browser supplies the original
checked review, an independently scoped T84 set or authenticated complete T145
set and the same live job signal. The set holds the exact normalized PDF blobs
and checked image stream spans in memory. The caller enforces current authority
and invalidates the job on any edit, revocation, cancellation or deadline. Use
a fresh authorized job for a retry. Keep all sealed inputs and rendering inside
the authorized browser.

The checked renderer adapter receives one immutable request for the exact
unmarked PDF and page at 144 DPI. It independently verifies the artifact, mode,
document slot and version, page number and object, physical box and raster
dimensions in the qualified runtime. It attests that request with its measured
page identity and transfers one tightly packed, top-down, opaque RGBA8 buffer
owned by the job. Bind observations to the exact request and discard stale,
missing, duplicate or extra observations. Release or clear all other adapter
buffers, including untransferred output on abort. Use the qualification matrix
below before integrating the pinned Poppler worker or restricted PDF.js browser
lane. The renderer and isolation state must remain current for the full job.

Supply the remaining byte, page and cumulative pixel budget from the same
bounded job. Clearance preflights the set, charges both the RGB decode and
render, and processes one page at a time. The bounded exact Flate decoder
checks the normalized stream and clears its input and output buffers. RGBA
custody ends after comparison on each page. The caller accounts for all other
passes and renderer allocations under the job's memory and time ceilings.
Success is a closed result after the complete set. Failures are fixed codes.
Keep the result local to its current review and discard the job's retained
blobs on teardown. This adds no dependencies, deployment settings or persisted
evidence. The code and tests are AGPL-3.0-or-later.

Marked render comparison, displayed-page verification, explicit consent,
separate human decisions and current authority checks are required at their
respective gates. Clearance applies to the plan's unmarked pages. Marked jobs
must independently match the exact background and enforce the complete
marked-pixel comparison below.

## Canonical drawing and evidence

Pack the mark as a top-down one-bit stencil. Each row uses `ceil(width / 8)`
bytes, most significant bit first, with one for ink and zero for transparent
and padding bits. Author each stencil as one unfiltered page-local PDF image
XObject with direct length, `/Type /XObject`, `/Subtype /Image`, `/ImageMask true`,
`/BitsPerComponent 1`, `/Decode [1 0]` and `/Interpolate false`. Allow only
those keys and the exact width and height. It takes its black fill from the
content stream. Its transparent pixels preserve the underlying image. The
per-page resource name is `/M` followed by the field's zero-based reviewed
ordinal in decimal. Resolve it only from that page's resources.

Paint the unchanged T83 background first. For each field in reviewed order
on that page, emit `q`, the exact T85 `re W n` clip, `0 g`, the mask's
matrix, `Do` for the mask and `Q`. The matrix for top-left `(x, y)` and mask
size `(w, h)` in pixels is `w/2 0 0 h/2 x/2 H−(y+h)/2 cm`, where `H` is
T85's measured physical page height in points. Write these six numbers as
exact PDF decimal operands, preserving the page's fractional remainder.
Keep the single-revision T53 writer profile and T54 reservation. Permit only
the background, these marks and the seal profile's explicitly allowed
structures. Deny text operators and font resources, visible widgets, extra
paint, transforms, blends, and optional or alternate appearances.
[Static writer profile](signing-writer.md#apis-and-serialized-output) ·
[PDF stencil masks, ISO 32000-1 §8.9.6.2](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf) ·
[PDF.js mask decoding](https://github.com/mozilla/pdf.js/blob/v6.5.438/src/core/image.js#L444-L476)

1. **Prove the reference.** Independently open the exact authorized T84 blob
   for each reviewed slot. Check artifact identity, the closed background
   profile, page order, boxes and raster dimensions. For the marked PDF,
   compare the page geometry, background resource descriptors, exact encoded
   RGB image bytes and background drawing stream to that blob. Resolve
   through each PDF's actual reachable page objects. Every other object
   and operation must fit the closed mark or reservation profile.
2. **Protect the terms.** At plan review, require the full T85 whole-pixel
   region of every planned field to be opaque white (RGB `255,255,255`) in
   both the exact normalized RGB reference and its checked 144 DPI render.
   Match the background again in every marked job. A term, faint line, shaded
   blank or one nonwhite pixel inside the region denies placement. This
   conservative rule permits black ink only over clear space, at 21:1
   contrast. Fractional slivers outside those whole pixels never receive ink.
   Apply this check to all fields before approval, even when only one signer
   later supplies the marks in a preview.
3. **Prove each appearance and clip.** Recompute T85 geometry from the exact
   binding. Verify the stream grammar, graphics state, clip and matrix
   operands, fixed dimensions, mask bytes and zero pad bits. Compare each
   expected mask to the actual mask in the marked PDF, generated from the
   trusted projection wherever the job has the signer evidence. Require
   precisely one stencil per applicable field, an explicit empty projection
   for slots with no applicable fields, and no unplanned mark. Check all
   stencils against the fixed layout and allowed glyph masks or exact checkbox
   masks. Require at least one ink pixel in every required stencil.
4. **Check actual pixels.** For each page, obtain complete top-down opaque
   8-bit RGBA from the qualified renderer for the exact normalized bytes
   and the exact written marked bytes. Compare all four channels for every
   pixel. At the ink positions derived independently from the checked stencil
   the marked pixel must be `(0,0,0,255)`. At all other positions it must
   equal the corresponding unmarked pixel, including inside fields and at
   abutting edges. Accept zero missing or additional ink, colored or translucent
   ink, and zero background differences. Require the correct renderer and
   unchanged settings for both passes. Compare a rendition only to its own
   background in the same runtime. Qualification also compares the stencil
   pixels to the common expected grid in both runtimes. Use tightly packed
   RGBA with no row padding for T92's rendered page digests. Measure each
   `markSha256` over its checked rectangular mask footprint in that same row
   order, with field identity, placement, dimensions and job already bound
   by the checked projection and slot evidence. Keep the evidence local.

A field that fails stays ineligible. Move a placement to clear space and obtain
a new reviewed plan. For a value that cannot be drawn, the signer must supply
an acceptable exact value or the signing flow stops. Expose only scoped fixed
failure codes under the existing protocols. Keep the page, stencil, field
and digest evidence in the private job and authorized scope.

### Private checked drawing projection

[M4-T188](tasks/M4/M4-T188-signing-mark-drawing.md) prepares the page additions
for one current signer. Create the private owner with
`createPdfDrawingCancellation()` before admitting and normalizing a T84 set
or reopening a T145 set. Pass its exact platform signal through those steps
and into the drawing binding. Call `createSigningMarkDrawingJob` for the
original T84 set or a complete reopened sealed set. Call
`createStandardReopenedSigningMarkDrawingJob` for a complete reopened standard
set. Bind the original review, measured set, independently verified signer
assignment, frozen T17 draft and owned signal as fixed own data properties.
Require fixed data throughout the original review, including every nested
plan and grant record and array. T16 must produce the same checked projection
from that immutable data, including any canonicalized GUIDs. The assignment
coordinates, draft, entries array and entries must also be immutable. The
drawing job holds its own validated signer and ordered draft.

Call `build()` once. Supply the qualified unmarked renderer and remaining
T150 budget if the exact background set still needs complete clearance. The
unmarked check covers every planned field and page. The drawing and the T150
pass it starts share the same owner. T150 keeps the original signal for the
review binding and gives only the trusted renderer adapter a private signal
from the owner. The private signal receives revocation independently of
public signal dispatch. The adapter must settle pending work when revoked
or when the job deadline expires, and clear all untransferred observations
and temporary buffers on teardown. T150 checks the binding and cancellation
before dispatching a page, after asynchronous work and before caching success.

Before staging additions and again at the single-use `read()` handoff, the
drawing checks exact T150 clearance and the owner's cancellation after review
callbacks finish. Fresh and reopened owned jobs use only the owner's private
revocation state from preparation through release. The original signal binds
job identity. Unowned signals use the platform abort check. A reentrant or
later read returns `undefined`. The trusted writer has exclusive custody of
the exact additions and must preserve their bytes through serialization.

The projection contains authorized document slots in reviewed order and
every measured page in those slots. Each page holds the reviewed version
and page binding through its containing slot and its measured page number
and object. In reviewed field order, it supplies exact mask dictionaries,
owned packed bytes and one ASCII sequence of drawing operations.
A page without marks has an empty mask list and empty operation string.
Use the page-local resource names and preserve the normalized background.

Call the owner's `revoke()` or the drawing job's `invalidate()` before every
draft edit, review replacement or authority change. A failed first read or
failed write also revokes the owner. Revocation clears staged or issued masks
with native typed-array operations before aborting the renderer and public
platform signals. Stopped propagation and throwing public dispatch cannot
delay cleanup. Successful writing clears the masks before the final live
check and closes the owner without dispatching abort events. Keep mask views
inside the live writer job and clear any temporary copies at teardown. Use a
fresh owner and measured set for each new drawing job. Validate edited values
through T17 and obtain complete clearance under that new binding.

Before allocating stencils or assembling the page streams, preflight field
count and fit, padded mask bytes, one object per mask plus one drawing stream
object per marked page, eight operators per mark, and exact ASCII stream
lengths. Give the projection the remaining job caps if other work has used part
of the budget. The later writer must include the background and its resources,
object framing, cross-reference data and seal reservation when projecting
complete artifact sizes. Serialize the exact operations after the background,
and independently read the serialized objects, dictionary values, clips and
mask bytes back through each actual page. The marked and displayed pixel checks
above still apply before confirmation. The projection grants no authority.

This adds no deployment settings or dependencies. The code and tests are
AGPL-3.0-or-later and the existing Spleen BSD-2-Clause notice obligations apply.
CI tests the cancellation owner directly with synthetic bytes on Node 24.0.0
and 24.23.0. The complete PDF drawing and reopened-background regressions use
the qualified decoder on the pinned workspace runtime.

### Private single-slot preview writer

[M4-T193](tasks/M4/M4-T193-signing-mark-writer.md) builds one marked PDF inside
the originating normalized background job. Supply the pinned T53 writer,
the exact checked review and complete T84 or T145 set, the independently
verified signer assignment, the complete immutable T17 draft and the original
owned cancellation signal. Use `createSigningMarkPreviewWriter` for a fresh
set or a sealed reopened set. Use
`createStandardReopenedSigningMarkPreviewWriter` for a standard reopened set.
The trusted caller revokes the owner before any review or draft edit, authority
change, cancellation or deadline. It uses a fresh owner and set for a retry.

Call the private `write()` handoff once, with the one-based reviewed document
slot and the remaining byte, page, object, stream, stream-byte, operator and
working-byte allowances. Supply the qualified unmarked renderer and T150
budget when this exact set still needs clearance. The writer consumes its
own T188 drawing projection once, checks the selected grant and copies only
the authoritative encoded RGB and background drawing spans for that slot.
It preserves the fractional page and crop boxes, page order, and exact
background operators. It adds the page-local mask resources and executes
the reviewed mark operations in a separate stream after the background.
A page without the signer's marks keeps its unmarked content stream.

During T188 geometry preflight, the writer checks the selected slot's page,
object, stream, stream-byte and operator counts against the remaining set
allowances. Lengths and PDF dictionary metadata give the exact byte count for
the classic serialization, including object framing, xref and trailer.
The working-byte check includes the selected background and command copies,
the complete T188 staging payload across all granted slots, and room for the
framed output and its immutable copy. These checks run before packing masks
or copying background streams. The writer verifies the predicted byte count
again before allocating the output. Pass the remaining allowances after any
previously charged work.

The job checks the live review and clearance across waits. On success it
clears writer buffers and marks, checks the binding once more, and retires
the owner without abort dispatch before returning its single-use private
handoff and slot identity. The completed owner cannot be reused. The handoff
keeps the serialized PDF private. Revocation clears mutable copies and
invalidates the handoff, including after successful serialization. A failed
write returns a fixed failure code.

### Independently check the serialized preview

[M4-T202](tasks/M4/M4-T202-signing-mark-readback.md) consumes the original
writer handoff once. Create a fresh T188 owner and independently normalize or
reopen the complete reviewed set with its owned signal. Pass the same
immutable review, assignment and draft objects to
`checkSigningMarkPreview`. Supply the remaining byte, page, object,
stream, stream-byte, operator and working-byte allowances and a qualified
unmarked renderer with its remaining T150 budget. Readback obtains new
clearance for every reviewed page and field, checks that the selected
normalized PDF is byte-identical to the original, and regenerates the marks
from the independently checked draft.

The strict reader checks the cross-reference count against the remaining
object allowance before parsing any indirect object. It accounts for the
classic cross-reference table, actual page tree and every object and stream
in the selected slot. It requires the writer's exact framing from each
object header through its value and any stream, between objects, and through
the cross-reference table, trailer and end marker. It checks the physical
media and crop boxes, image dictionaries, exact compressed RGB bytes and
background placement. It also checks resource order, each mask dictionary
and packed byte including padding, and every clipped mark operation and
matrix in field order. The preview profile has
no seal reservation. For an explicitly selected blank T54 profile the same
structural checker admits only the canonical form, field and blank
reservation with its exact file ranges and fixed-width ASCII padding.
A later complete sealed candidate still requires authorized assembly and
an independent covered marker under
the [sealed manifest contract](signing-pdf.md#manifest-and-issuance).

The one-time `readCheckedSigningMarkPreview` handoff gives T203 the exact
preview and the paired authenticated background while the new owner is
live. Either owner's revocation invalidates readback and aborts pending
clearance. Temporary PDF buffers and masks are cleared before handoff.
Keep the pair inside the private renderer job and perform the complete
marked-pixel and display checks before confirmation. Current authority,
consent and signature confirmation retain their own gates.

Readback introduces no settings or dependencies. The implementation and
synthetic tests use AGPL-3.0-or-later and retain the existing writer and Spleen
notices.

The writer adds no dependencies or configuration. The implementation and
synthetic tests use AGPL-3.0-or-later. The existing
[T53 writer notices](signing-writer.md#dependency-and-notices) and Spleen
BSD-2-Clause redistribution requirements apply.

### Check every pixel before preview display

[M4-T203](tasks/M4/M4-T203-signing-mark-pixels.md) consumes the private T202
handoff for one authorized slot. The independent checker takes the original
owner and checked draft binding from that handoff. It uses the measured
unmarked page identity and the strict reader's marked page identity for each
ordered pair. It rebuilds the current signer's T86 stencils from the exact
review, assignment and draft. The selected slot can include pages with no
marks.

Use one approved runtime identity and fixed top-down, tight RGBA8 settings at
144 DPI. The trusted renderer gets one request per page for the exact two
immutable PDFs. For both roles it independently attests the artifact, slot,
page object, physical box, raster dimensions, settings and current runtime.
It hands off two distinct fixed ArrayBuffers of the exact required length.
Settle outstanding requests when the private signal aborts and clear
untransferred output. One page pair can be outstanding. The checker captures
each response descriptor once and uses the same values to validate the
response, take exclusive custody of its buffers and clear them. It clears
bounded buffers captured from a rejected response and clears accepted buffers
as each page settles.

The full unmarked render must remain opaque, with white across every
reviewed field rectangle. Every planned stencil bit requires opaque black
at its independently derived location in the marked page. All four
channels at every other position must agree with the exact unmarked render.
Web Crypto SHA-256 measures both complete tight RGBA surfaces and each
rendered mark's rectangular RGBA footprint, including transparent stencil
positions. Evidence keeps the measured page geometry and reviewed field
order. Only a live, complete slot can yield these private digests under the
same runtime identity.

Supply the outer monotonic deadline and the remaining page, cumulative
raster pixel and working-byte budgets after prior work and other live
allocations. The checker caps the slot pass at 20 seconds, charges both
surfaces to the pixel budget and preflights owned stencils, surfaces,
comparison scratch, footprints and all native digest input copies for the
slot. Digest input lifetimes can overlap across continuations. Count renderer
scratch, pending input copies and any later display bitmap separately in the
same job's remaining allowances. Revoke the original owner before edits,
authority changes or cancellation. Expiry or disagreement clears partial
evidence and owned buffers and invalidates the handoff. Use a fresh authorized
job for another attempt.

Synthetic tests cover this private gate. Qualify actual Poppler and packaged
PDF.js output on the pinned runtimes and verify sealed isolation before
integration. T92 still requires matching the actual displayed bitmap to the
checked marked-page digest, a fresh display after every edit and separate
current consent, authority and signature confirmation. This change adds no
dependencies or configuration. The code and tests use AGPL-3.0-or-later and
retain the existing writer and Spleen notices.

### Private complete standard signer preview

[M4-T238](tasks/M4/M4-T238-signing-standard-preview-set.md) checks the
entire granted set for one eligible standard signer and one T17 draft.
The private service supplies the live authenticated session, exact T79
review and stored commitment, current T231 checkpoint with its full
journal and T116 history, and a qualified renderer identity. Compare the
session's assignment, principal and contact version against the checked
projection. Construct each T17 draft from the authenticated projection's
field plan and assignment. Use the same projection's document order and the
signer's own grants when staging. Every edit replaces the draft identity
and revokes the old preview, even when the edit restores the original values.

Before requesting bytes, the authority adapter independently verifies and
atomically spends each committed T88 release. Bind the receipt to the exact
request, session, assignment, review, checkpoint, write or readback phase,
scope, source slot and ciphertext commitment. Use a monotonic expiry within
the preview deadline. The process remembers spent IDs until they expire and
checks the receipt on both sides of the authenticated open. The byte loader
supplies the encrypted frame and key for the verified receipt. Authenticate
and reopen the entire T145 background set for each T193 write and fresh T202
readback. T150 clears every planned field on each pass. Reopen ungranted
backgrounds only within the trusted clearance lane. T203 compares every page
of each granted slot, including those with no marks. Charge repeated opens,
all clearances, writer and reader work, both rendered surfaces, and staged
and transfer copies against the cumulative limits. Preview and T223
finalization share one T88 artifact-process reservation with a 384 MiB
ceiling that includes the caller's reserved allocations.

Only a complete set becomes available through a one-use private lease
carrying page facts and revocable byte readers. Retirement drops staged
Blobs, clears and detaches owned transfer buffers, and ends caller waits
even if metadata authorization or the display consumer stalls. Each byte
load, clearance render and pixel comparison render receives a unique
resource job. On abort the trusted service supervisor has one second to
stop that job, clear its inputs and surfaces, and confirm that it has
released its runtime resources. Confirmation must affirm release and bind
to the exact shutdown request within its monotonic deadline. After
confirmation the private phase unwinds even if the adapter never settles.
Late adapter results cannot reopen artifacts or publish observations.
Without timely confirmation, normal drain is required before another
preview or T223 finalization can enter. In-process PDF checks and Blob
reads also drain before reuse. Qualify these bounds in the service before
activation.
The service must also verify current authority and commit status in its real
release path, enforce single use across processes, couple edits and revocation
to the private owner, and qualify independent Poppler observations on the
pinned native runtimes. The fixture observations use literal masks.
The display integration still needs to show and acknowledge the exact
checked pages under live authority. Electronic consent and individual
signature confirmation require their separate recorded decisions after
their own checks. Carry the [writer notices](signing-writer.md#dependency-and-notices)
and [Spleen notice](#glyph-table-build-and-redistribution).
This adds no dependencies or deployment configuration.

### Private complete standard drawing

[M4-T218](tasks/M4/M4-T218-signing-standard-drawing.md) prepares one drawing
for a standard candidate. Call the server-side
`createStandardSigningMarkDrawingJob` with the frozen binding and original
checked review, the T145 reopened set, its owned cancellation signal, the
independently loaded T79 review and T04 stored commitment, and the complete
T116 history. The job derives `standard-signatures-committed` itself and
matches the T145 attested commitments, scope, document and version order,
page counts and grants against the same verified review. The standard job
only accepts a reopened standard signing set.

Under the private service's envelope and review locks, resolve the approved
send and exact authority and verify the journal checkpoint and complete
committed prefix. Join each signed receipt to its committed event,
assignment, verified signer, contact version and protected signature
evidence. Join its exact earlier consent receipt and evidence to the
reviewed notice and explicit decision. Verify the recorded individual
confirmation, the exact reviewed and displayed draft, the granted document
versions and any linked director, appointment and contact facts. Supply the
authorized standard envelope key and a frozen `{ signature, draft, fields }`
projection for each receipt. The `signature` descriptor includes its consent
receipt and evidence references. Resolve `fields` from that exact committed
evidence as a frozen `entered-fields` envelope payload containing the
UTF-8 JSON T17 field record. Its resource ID is the signature evidence ID.
Supply the history and submission projections independently, following the
[T116 service checks](signing-stages.md#checks-for-the-integrating-service).

The job authenticates and opens each `fields` payload using the verified
company, envelope, review, key version and committed signature evidence ID.
It validates the opened T17 record and compares every value with the checked
draft for the same assignment. Keep keys, plaintext and projections inside
the trusted job. The job clears its key copy and opened byte buffers. The
caller clears its original key and any plaintext buffers it owns.

T150 clears every field against the same reopened backgrounds, and T134
preflights and packs the complete field set. Mask names, positions and
operations follow reviewed field order regardless of the order in which
signers committed or the order of the submission array. Supply T116 history
rows in ascending signed journal sequence. Each slot includes all measured
pages, even pages without marks. Include each authorized value exactly,
including an unchecked box.
Pass the remaining cumulative mask, object, operator and stream-byte
allowances. The T188 writer preflight callback receives the full geometry,
per-slot drawing counts and retained staging bytes before mask allocation.
Use those facts with the T193 sizing helper and the original backgrounds to
preflight the complete candidate under its artifact, set and working-byte
allowances. The callback must return `true` before the job allocates any
candidate masks. The job fails closed if the callback is absent or denies
the sizing.

Revoke the original owner on an edit, authority change, deadline or
cancellation. The writer reads the projection once and retains exclusive
custody within the live owner. Revocation and failure clear staged masks,
including bytes already handed to the writer. Use fresh authorized inputs
and a fresh reopened set for a retry. This drawing stage does not supply
authorization for candidate reservation, signing or release. Those actions
require their own current checks and recorded decisions.

No dependencies, configuration or persisted evidence are added. The code
and synthetic tests use AGPL-3.0-or-later and retain the existing Spleen
BSD-2-Clause notices and distribution requirements.

### Private standard slot candidate

[M4-T219](tasks/M4/M4-T219-signing-standard-candidate.md) takes the same
authenticated T218 input and cancellation owner. Select a slot by its
one-based position, document ID and document version ID. The job uses the
exact reopened unmarked background and all confirmed drawings for that slot,
including marks from different signers on the same page. It preserves every
page, its fractional boxes, its encoded background streams and any pages
without marks.

Supply the remaining set budgets for bytes, pages, objects, streams, stream
bytes and operators, along with the remaining working-byte budget. The
preflight includes T54's three seal objects, canonical blank token and fixed
ByteRange space in the exact classic PDF size. It counts all staged marks,
the reopened set, the copied background streams and encoded mark commands
for the selected slot. It also reserves five token lengths for the writer
reservation, the reader's token copy, the canonical blank token, the native
token digest input and a read chunk.

The candidate allowance covers seven full-size buffers. It includes the
serialized PDF, both reader snapshots, the shared digest input, the native
inputs for the whole-file and covered-byte digests, and the immutable Blob.
Promise continuations can advance before a native digest job releases its
input. The first layout can retain its reader's allocation after its bytes
are cleared. The writer checks the measured size and object count before
serializing. T40 independently measures the complete file, covered bytes
and blank token.

Each job freezes one slot. Its internal handoff yields the immutable PDF and
coverage once for independent readback, together with the originating
background and retirement signal. Revoke on an edit, authority change,
deadline or cancellation. Revocation clears mutable writer copies and drops
unread results. A consumer that already received a result must also observe
retirement until its own evidence settles. Use a fresh authorized, reopened
job for another slot or a retry.

Finalization still requires ordered whole-set accounting, independent structure
and actual pixel checks, current authority and recorded decisions, and
separate issuance and publication gates. The job uses the existing writer
budgets and pinned workspace packages. The AGPL-3.0-or-later and Spleen
BSD-2-Clause distribution requirements above apply.

### Independent standard candidate readback

[M4-T220](tasks/M4/M4-T220-signing-standard-readback.md) consumes one live
T219 handoff against an independently reopened T145 set and a fresh
cancellation owner. The service supplies the exact ordered slot, independently
loaded review and committed history, and the protected individual submissions
under the same locked authority and receipt checks used by T218. The job
authenticates every submission and derives the complete approved drawing.
A private binding compares the verified review, journal position, signature
and consent receipts, and approved values with those used to freeze the
candidate. Readback compares the originating background byte for byte.

The closed T202 reader checks the exact immutable candidate, all reachable
objects and pages, and the canonical blank T54 reservation. T40 independently
remeasures whole-file, covered-byte and token digests and binds the result
to the exact slot and PDF. The T203 checker compares both full RGBA surfaces
for every page, including pages without marks, and measures their digests
and each mark footprint. Its adapter must attest both PDFs and page identities
under one approved runtime, one renderer job and the fixed 144 DPI settings.
Keep the slot evidence private. The original and independent owners, the
monotonic deadline and the current renderer identity must remain valid
through staging. A failed check discards pending evidence.

Supply the residual set bytes, pages, objects, streams, stream bytes and
operators and one residual working-byte allowance. Supply the remaining
render page visits and pixels after prior work, including repeated visits
to the same PDF page. Each fresh clearance scans
the full authorized set and charges two surfaces per page, one decoded RGB
background and one rendered background. The exact slot pixel check charges
two additional surfaces per page. The preflight reserves the two reopened
background copies used for comparison, the clearance scratch, the staged
drawing, the candidate buffers and digest scratch, then the paired rasters,
pixel-check scratch and every native page and footprint digest input.
Before T17 snapshots or parses a supplied draft, the job checks each
draft's entry count against the reviewed fields for its committed assignment.
Before copying the key or opening any entered-fields payload, the job
reserves working bytes for authentication and the complete approval binding.
The reservation uses the encoded ciphertext lengths and allowances for
key and cipher state, signer receipts and field records. It stays charged
through clearance, structural readback and pixel checks because the drawing
retains authenticated values. Count other retained artifacts, renderer
allocations and input copies against the same outer job before passing
its residual working allowance.

Stage exact checked slots in reviewed order under one cumulative run budget,
using their measured byte, page, object, stream, operator and raster usage.
Retain both owners while each checked slot is staged. Expose a pending set
only after all slots check and stage. Cancellation or any failed slot
discards the full pending set. A retry uses fresh approved inputs and owners.
Qualify the actual isolated Poppler adapter on both supported architectures
before runtime activation. Sealed browser processing, current authority and
recorded human decisions, issuance and publication have separate gates.
This stage adds no dependencies or settings. The AGPL-3.0-or-later code and
tests retain the existing writer and Spleen BSD-2-Clause notices.

### Private checked standard sets

[M4-T223](tasks/M4/M4-T223-signing-standard-set.md) stages the full ordered
standard set for one frozen finalization attempt. The locked service supplies
an immutable attempt identity, owner, monotonic deadline, frozen journal head
and complete T116 history, T79 commitment and ordered source versions. It
loads the independently authorized inputs for writing and readback under that
same fence and reports its current attempt and qualified runtime at each
handoff. Retiring the attempt or runtime invalidates its identity for future
checks. Each slot rechecks the exact review and receipt history and
authenticates its own T218 submission evidence. A private comparison requires
the same approved values across the complete set. T219 freezes each slot
once and T220 independently reads the exact candidate, blank token, coverage
and checked pixels. The set consumes only the private result of that check.

The residual budget charges bytes, pages, objects, streams, encoded stream
bytes and operators for the candidate and each authenticated T145 reopen.
Each candidate scan debits its exact object count before parsing and caps the
xref at that count plus object zero. The writer checks the serialized layout
before filling the range, then T40 scans the updated bytes for coverage.
Independent readback separately checks the candidate profile and runs its
own T40 scan. The same residual object budget covers all four scans and
carries through subsequent slots.
Both loaders must use the supplied reopen operation. It reserves the closed
background profile's work before fetching a frame and caps measured pixels
before inflation. It uses the full encoded PDF length as an upper bound on
encoded stream bytes. Each clearance pass also debits one stream and the
exact encoded image length for every page it decodes. The same pixel
allowance covers reopening, both full-set clearance passes for every slot
and every independent comparison. A marked and unmarked render pair costs
two page visits and both surfaces' pixels. The live attempt and runtime
guard runs between the token, full-file and covered-byte digests in both
writing and readback and continues through the pixel digests. In both phases
the T145 and clearance decoders recheck the live fence after image reads and
between inflater reads, writes, output handling and flush. Retirement stops
further work and clears the owned encoded and decoded buffers as the decoder
settles. After clearance returns, both phases check the live attempt, runtime
and deadline again before constructing stencils.

One active set owns the artifact process and writes or checks one slot at a
time. The reservation also covers T238 standard signer previews. The reopen preflight reserves the closed background PDFs, frame and
parser copies, and a fixed allowance for the inflater before loading a frame.
Each loader callback expires when the loader settles. The phase drains its
reopen and releases the complete T145 background registration when writing
or readback settles. Staged PDFs and evidence remain charged. The reservation
for each staged PDF includes both copies made by the Node Blob reader,
allowing transfers from different slots to overlap. The T29 per-stage limits
and T88 one-frame limits apply to input loads, frame and driver copies, and
renderer transfers. The transfer and verification process ceiling is
384 MiB, including the caller's reserved allocations. Rendering stays inside
its separate qualified sandbox.

A private consumer receives its single-use lease after the complete set
checks. Each slot offers one transfer operation with a revocation-checked
byte reader scoped to the receiver callback. The lease owns the underlying
PDF and read buffer. The attempt owner, either owner of any slot, the live
deadline and the qualified runtime can retire the lease. Retirement drops
pending PDFs, disables the readers, and clears and detaches their buffers.
The process reservation lasts through the consumer and every started
transfer. The locked receiver observes the retirement signal, rechecks
liveness before any authorized downstream use, and reserves and clears its
own transfer copies.

The locked service still authenticates the journal head, resolves complete
review and receipt rows, checks live authority and the finalization fence
under locks, and enforces input and process limits during transfer. The
actual isolated renderer must independently attest the requested PDF bytes,
page and pixel format under the pinned runtime and qualify on both supported
architectures. The approved issuer verifies the current exact attempt, slot,
manifest, covered digest and pinned certificate. Final publication rechecks the
live decision and verifies the complete issuance and artifact set under fresh
locks before atomically recording completion. The stage adds no settings or
dependencies. The AGPL-3.0-or-later code and Spleen BSD-2-Clause notices apply.

## Preview, finalization and export

- **Individual preview.** In standard mode use the isolated qualified authoring
  and renderer path for the exact authorized rendition and current T17 draft.
  In sealed mode follow T92's `preview-fields` contract for the exact committed
  release, assignment, draft version and slot projections. Derive `draft-marks`
  in the trusted parent and send only the field identity, binding, dimensions
  and canonical stencil. Use the same drawing rules as the final candidate.
  Require an exact checked and actually displayed marked page for every
  authorized page and show the same draft's own accessible values. Match every
  displayed page digest to its checked pixels, including after rerender.
  An edit, even an edit back to the old value, invalidates display and
  confirmation eligibility. Require the current draft's new checked display
  before separate signature confirmation. Consent, authority and routing retain
  their own gates.
- **Complete candidate.** Use the complete authenticated set of individual
  receipts and their assigned fields. Standard finalization resolves the
  protected values inside the authorized job. In sealed mode the designated
  assembler's trusted parent opens the signer-private records and supplies
  `approved-marks` to T92 `compose`. Verify every planned field and slot.
  Keep raw values, openings, separate keys and authenticated transport in the
  authorized parent. The job sees only the scoped projections and PDF bytes.
- **Independent sealed confirmation.** Each signer opens the pinned rendition
  and candidate in the live attempt-scoped session. Independently check the
  structure, backgrounds, clipping and actual pixels of all pages. Reproduce
  and compare their exact `own-marks` from their own authenticated prior
  submission and opening. For other signers' fields, verify the layout,
  permitted stencil and visible pixels from the candidate without opening
  those signers' records or treating readable output as proof of their chosen
  values. The proof of exact choice comes from each signer's verification
  and separate confirmation of the same frozen candidate set. Use T92's
  actual display gate for each signer and the administrator before their
  separate approvals.
- **Issuance and authenticated export.** Give T92 `assemble` only the complete
  authorized staged results for the exact accepted candidate set. In both
  modes, the seal token is the only edited byte interval. The covered bytes
  include all page backgrounds, geometry, appearances and masks. In the
  authenticated export flow validate profile, full current-file coverage,
  CMS integrity, exact slot, covered-byte digest, token digest, historical
  leaf and whole-file digest before releasing the same verified bytes.
  T92 `verify` uses the final artifact and the authenticated issuance
  evidence. It obtains the prior mark check through exact coverage binding,
  without reopening private submissions or silently replacing the
  reviewed background. An offline integrity result alone establishes neither
  the reviewed reference nor the authority for a release.

[Current sealed draft display](signing-browser-isolation.md#individual-signature-requires-current-field-display) ·
[Independent evidence](signing-browser-isolation.md#independent-evidence-and-private-marks) ·
[Candidate display](signing-browser-isolation.md#confirmation-requires-candidate-display) ·
[Authenticated export evidence](signing-pdf.md#bind-each-download-to-authorized-issuance)

## Ordering, retries and limits

Use immutable document slot order, measured page order and reviewed field
order, regardless of the sequence of signer arrivals or retries. Bind the
profile to the authorized review and display job and the exact mark bytes
to the appropriate draft, approved set or own evidence. Retries reuse only
the exact eligible frozen inputs and accepted issuance records. A recomputed
preview must recheck live authority and current display. An approved value,
layout, background, profile or candidate change requires new applicable
review, signature or attempt authorization. Never append a second set of
marks onto a previously marked PDF.

Preflight lengths and counters before making copies or serializing. Preserve
the lowest applicable [T29 ceilings](signing-limits.md),
[T61 bounds](signing-source-admission.md) and
[T92 bounds](signing-browser-isolation.md#bounds-and-teardown). Count all
fields, mask row padding, mask objects, streams and operators, metadata,
draft/approved/own projections, reservation and final overhead. Account for
all normalize, unmarked, marked and repeated display render passes against
the applicable job's cumulative pixel and time budgets, even on an unchanged
page. Count bytes per role and the total in-flight copies, including decoded
RGB, both RGBA surfaces, stencil rows and display bitmaps. Process one slot
and page at a time and release buffers as their evidence settles. A failure,
cancellation or exceeded cap discards the full job's pending evidence and
artifacts. A retry starts a new bounded job under current authority and cannot
use partial state to evade ceilings.

## Qualification matrix

Run the same synthetic normalized fixture bytes and literal expected stencil
and geometry vectors on the actual isolated Poppler 25.03.0-5+deb13u4 runtime
on native Linux x86-64 and arm64, and the packaged restricted PDF.js 6.5.438
native workers in pinned Chromium and each supported browser. Include the
Node 24 standard writer and the intended browser writer entry. Verify generated
artifacts with the strict reader, keyless PDFBox 3.0.7 and the independent
browser validator as applicable. Run the same fixtures in the deployed sandbox
and offline packaged browser configuration before activation.
[Pinned standard renderer](signing-renderer-runtime.md#inputs-and-notices) ·
[PDF.js build inputs](signing-pdfjs.md) · [Packaged isolation checks](signing-browser-isolation.md#packaged-qualification-and-implementation-order)

| Fixture                 | Pass and denial                                                                                                                                                                                                                                             |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Five field kinds        | Render `Éva Example`, `EE`, `2032-02-29`, `  A-01  ` and both checkbox values. Check expected pixels and exact mask dimensions. Deny missing outline, an incorrect tick or a different valid glyph in an own mark.                                          |
| Geometry                | Render asymmetric corner markers on cropped, offset pages at 0°, 90°, 180° and 270°, including fractional physical edges and abutting fields. Deny a second rotation, shifted clip, one-pixel spill or a lost descender or tick pixel.                      |
| Background and contrast | Allow pure-white placements. Deny black text, a faint gray pixel and a uniform light gray patch in the field. Deny altered or substituted background bytes, including a one-pixel change outside every clip.                                                |
| Actual renderer output  | Deny omitted, invisible, gray, inverted, fully or partly clipped marks, colored ink and unexpected changes inside a box. A valid structure with a defective rendered bitmap fails.                                                                          |
| Input and exact fit     | Allow precomposed `É` and a value that exactly reaches the padding limit. Deny `E` plus U+0301, emoji, curly quotes and long values that T17 accepts but that exceed the mask bounds. Deny one extra space beyond the fit limit.                            |
| Display and isolation   | Show the checked draft or candidate in each authorized view. Deny confirmation before display, after an edit or with stale or substituted bitmap evidence. Fail on missing native startup or graphics acknowledgement with zero fallback paint.             |
| Ordering and retries    | Exercise two documents with ordered and parallel signers. Deny incomplete or reordered masks or slots, changed pinned mark after retry, exhausted raster or allocation budget, cancellation after an earlier slot, and staged partial results.              |
| Independent release     | Have each signer rederive their own marks, then confirm the same full candidate set. Deny another signer's raw records, a changed own mask, any changed covered byte, missing or mismatched issuance evidence and a substituted otherwise valid final file. |

Implement the pinned table, placement preflight, closed writer and independent
raster checks in focused follow-up tasks before connecting preview or final
release. Use the persisted background checks from
[T130](tasks/M4/M4-T130-pdf-reopen-background.md) and the standard PDF inspection
path selected in [T131](tasks/M4/M4-T131-pdf-inspector-release-path.md).
Integrate standard rendering after
[T114](tasks/M4/M4-T114-poppler-page-evidence.md) and the
[T82 deployment gate](tasks/M4/M4-T82-inspector-dependency-update.md).
Integrate sealed previews and checks through the packaged T92 jobs with
[T96](tasks/M4/M4-T96-sealed-field-commitment.md) for the private evidence.
Follow with isolated browser and database tests of signature, confirmation
and exact export release. This specification adds no runtime, package or
deployment setting. The font notice obligations are in
[ADR 0057](decisions/0057-pdf-mark-profile.md#licence-and-distribution).
