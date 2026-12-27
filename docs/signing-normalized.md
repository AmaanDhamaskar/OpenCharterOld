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

## Authenticated review and later candidate checks

Show the returned Blobs for review and authenticate those exact bytes
under the `normalized-pdf` context for each immutable review and
document version. Keep each slot pinned to its authenticated artifact
version. A later candidate verifier must open the normalized artifact
using that expected context and use its authenticated bytes as the
reference for the candidate's ordered pages, static background and
geometry. A fresh rasterization or regenerated PDF can produce different
bytes and is insufficient as review evidence. The later candidate checks
also cover the allowed marks and reservation. This helper performs the
normalized check before persistence, review, dispatch or approval.

In sealed mode, keep the Blobs and any plaintext commitments local to the
authorized browser boundary and store or transmit the authenticated
ciphertext. See the
[authenticated artifact contexts](signing-pdf.md#authenticated-artifact-contexts).
The task adds no deployment settings or dependencies. The new code uses
AGPL-3.0-or-later. The existing pinned writer and its dependency notices
are documented in the [writer qualification](signing-writer.md#dependency-and-notices).

[Classic writer at the pinned release](https://github.com/cantoo-scribe/pdf-lib/blob/v2.11.0/src/core/writers/PDFWriter.ts)
