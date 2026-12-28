# Freeze the complete normalized PDF set

[M4-T84](tasks/M4/M4-T84-pdf-normalized-freeze.md) freezes the exact PDF
bytes for administrator review in standard and sealed mode. It also
supports standard secure send. Run `freezeNormalizedPdfSet` inside
the bounded, private PDF job with the original checked review, its
[T61 admission](signing-source-admission.md), the same abort signal,
the trusted raster adapter and the [qualified writer](signing-writer.md).
Admission binds the original review object and its checked contents.
An equivalent replacement object or an edit to its checked plan or grants
requires fresh admission.

The adapter opens each exact admitted source snapshot through its private
`copyBytes()` operation. It renders each page in source order and observes
the actual source, page identity and geometry independently, as required
by the [T83 background contract](signing-background.md). The writer
receives the detached RGB pixels and creates fresh objects from them.
The job consumes each new T83 context once, in document order.
It emits only the static backgrounds, before field marks or any seal
reservation.

## Limits and verification

The helper charges the smaller of the 24 MiB standard or 16 MiB sealed
artifact ceiling and the remaining 32 MiB set ceiling. It also carries
forward remaining page and raster work. The pinned classic writer computes
the exact serialized size, including its offsets, cross-reference table
and trailer, before allocating the output. The helper checks page and
object bounds before serialization and checks the actual output size
afterward.

The T39 layout reader reopens the private bytes. The T47 page tree and T48
geometry checks establish actual page order and exact upright boxes.
The normalized profile accounts for every object and reference. It
requires the flat tree, fixed catalog and trailer, one RGB image and one
fixed drawing stream per page, and the same page and stream identities
and exact encoded stream bytes that T83 produced. It checks the
fractional physical page size and raster dimensions against each admitted
source page. The [T29 matcher](signing-limits.md) checks the measured
lengths and page counts against the reviewed document and version slots.

Only after every slot passes does the job return detached read-only review
facts and local immutable PDF Blobs. A mismatch, limit, adapter failure or
cancellation discards the set, including completed earlier slots. Retained
stream comparisons, the writer output, the layout reader snapshot and the
immutable Blobs consume additional bounded memory. Keep the existing
isolation, disposal and deadline controls for the private worker or
sealed browser job.

## Reopen a persisted normalized PDF

[M4-T130](tasks/M4/M4-T130-pdf-reopen-background.md) adds the internal
`reopenNormalizedPdf` reader for one persisted rendition. The reader takes
the exact opened PDF byte view, mode, remaining set byte, page and pixel
allowances, and the job's abort signal. It takes an owned snapshot before
yielding, then applies T39, T47 and T48 to account for every object and
reference. It checks the flat, upright T83 page tree, the fresh ordered
object roles and direct stream lengths. It reconstructs the canonical
clip and image matrix from the measured physical page size. The top
and left edges align with the raster, and the clip removes any fractional
excess at the right and bottom.

Apply [T29](signing-limits.md) to each artifact and carry the remaining
allowances across the complete ordered set. If the allowances are omitted,
the reader starts from the full set ceilings. It checks encoded length
before taking the snapshot and accounts for all page and pixel work before
starting any decoder. Each page has exactly three decoded bytes per T48
pixel, up to 48,000,000 bytes. The reader shares
[T50's exact zlib framing checks](signing-pdf-streams.md), 1 KiB input
chunks and native output chunk bound. It processes one image at a time,
checks the exact decoded size and complete input, and clears each counted
output chunk. Compressed input copies for one image stay live until both
decoder pipes settle, then the reader clears them. The source stream
budgets still apply to source admission. Keep these bounded input copies,
the native decoder's transient buffers, one owned PDF snapshot, the
immutable result and external job deadline in the worker or browser
resource budget. Qualify the packaged isolated decoder on each supported
runtime before use.

On complete success the reader returns immutable measured page facts,
the exact PDF Blob and immutable slices for each encoded background and
drawing stream. Reject errors and cancellation with fixed codes and
discard provisional results. The result establishes structural
compliance. It has no T84 job registration and grants no T85 field
mapping authority.

## Authenticated review and later candidate checks

Show the returned Blobs for review and authenticate those exact bytes
under the `normalized-pdf` context for each immutable review and
document version. Keep each slot pinned to its authenticated artifact
version. A later candidate verifier must open the normalized artifact
using that expected context and use its authenticated bytes as the
reference for the candidate's ordered pages, static background and
geometry. A fresh rasterization or regenerated PDF can produce different
bytes and is insufficient as review evidence. The later candidate checks
also cover the allowed marks and reservation. T84 performs its original
writer, source and ordered-set comparisons before persistence.

Before using any reopened rendition, independently verify
[T71's complete ordered artifact set](signing-reviewed-pdfs.md#required-check-before-use)
and [T79's immutable review commitment](signing-review-commitment.md#complete-immutable-review).
Resolve the exact resource, source and ciphertext version, check the
complete frame digest, and authenticate and open the frame in its exact
`normalized-pdf` context. Match the measured lengths, page counts and
document order to the independently verified review. Use exact byte
comparisons against the authenticated snapshot for subsequent evidence
and against its background streams for later candidate checks where
the profile calls for equality. Matching geometry or successful
decompression alone cannot establish the reviewed artifact's identity.

### Open one pinned rendition

[M4-T144](tasks/M4/M4-T144-signing-open-rendition.md) provides
`openStandardReviewRendition` for the private worker and
`openSealedReviewRendition` for the authorized browser. Standard signing
and standard secure send use T70 and T28. Sealed signing uses T69 and
T20. Each opener compares a pinned expected slot with the independently
observed T71 slot, including the T79 reviewed page count, before it
checks the exact frame length and full SHA-256. It authenticates in the
expected `normalized-pdf` context, then passes the opened bytes and
remaining set budgets to T130. The measured bytes and page count must
match the pin. Metadata validation rejects array buffer views before
enumerating fields.

The private service verifies the complete T71 original and rendition
pairs and recomputes T79 against the independently loaded review
commitment. It projects the expectation from the same checked snapshots,
using the ordered reviewed document's ID, source version and page count,
the rendition row's resource and ciphertext version IDs, measured frame
length and lowercase hex digest, and the review's mode, purpose, tenant,
envelope, revision GUID and number. Use the exact standard key version
or the sealed review's key parameters. T71 reserves sealed upload IDs for
originals. Verify the original's upload binding in the complete sealed
review and require null on the normalized slot. Resolve the observed
projection from the independently fetched slot and its review metadata.
Read the exact ciphertext version. Keep both projections and the
ciphertext in the private processing lane.

Before opening, require the current authorized human decision, eligible
source and review, applicable workspace and recipient grants, and live
revocation and expiry checks. Obtain the exact authorized envelope key
in the standard worker after its custody checks. Deliver the sealed
parameters, pinned ciphertext identity and ciphertext through the
authorized service flow. Keep the passphrase, derivation, authenticated
PDF and immutable background slices local to the isolated browser.
Apply the audited access and release rules for the operation.

Create one `createReviewRenditionJob` per processing job and carry its
abort signal and the remaining T29 and T48 byte, page and pixel budgets
through the ordered set. The corresponding `readStandardReviewRendition`
or `readSealedReviewRendition` returns the checked immutable slot only
for the exact result in that job while its signal is active. Preserve its
exact company, envelope and revision GUID for the T134 mark scope.
Subsequent set processing must still enforce the complete order, grants
and cumulative budget and retain results privately until the whole set
passes. Field mapping authority requires a separately checked complete
set. Use the authenticated background streams for candidate checks.

The openers add no settings or dependencies. The code uses
AGPL-3.0-or-later. The existing pinned writer and its dependency notices
are documented in the [writer qualification](signing-writer.md#dependency-and-notices).

[Classic writer at the pinned release](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/core/writers/PDFWriter.ts)
