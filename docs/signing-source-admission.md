# Admit the ordered signing source set

Use `admitPdfSourceSet` inside the isolated PDF job with a checked review from
`checkDocumentGrants`, its independent [T29 input projection](signing-limits.md),
and the actual sources in review order. Each source carries its document ID,
document version ID and an in-memory `Blob` snapshot. The trusted adapter selects
and authenticates the exact version, or binds a sealed browser selection to its
reviewed slot. It measures and caps bytes before creating the snapshot from the
selected bytes. Use ordinary in-memory blobs constructed from bounded bytes.
Keep file-backed blobs, paths and caller-supplied byte readers outside this
contract. A source slot's identifiers come from the authenticated version or
reviewed browser selection.

The helper compares identifiers and actual blob sizes with the independent input
projection before materializing bytes. It captures private immutable blob slices
before awaiting any work. For each document it reads a fresh copy into one value
reader, validates the single-revision layout, measures actual page count and
projects the clipped, rotated geometry. It applies the static structure,
resource, decoded stream and operator gates with the same reader and layout.
It discards parse and decode state after each document. Both modes use the same
source limits. The per-document and cumulative page and pixel limits come from
[T29](signing-limits.md) and [T48](signing-pdf-geometry.md). The ordered set also
has twice each document-wide [stream](signing-pdf-streams.md),
[resource](signing-pdf-resources.md) and [operator](signing-pdf-operators.md)
budget. For example, the set permits 4,096 streams, 64 MiB of decoded data
and 200,000 drawing operators. Each document receives the smaller of its own
limit and the remaining set budget. Per-stream ceilings still apply.

Success returns the complete frozen sequence of identities, measured counts
and geometry, with a `copyBytes()` method on each slot. The method reads a new
owned copy from the private immutable snapshot used for admission and observes
job cancellation. Process one slot at a time. Give the next independent
inspector and renderer only that slot's copied bytes, using the same reviewed
identity and order. Keep that copy in trusted job custody. Recheck the actual
page count and order, and compare independently observed page identities,
effective boxes, rotation and render dimensions using
`assertPdfRendererGeometry`. Reject warnings, repair and disagreement before
accepting any raster result. See the [PDF contract](signing-pdf.md#isolation-and-bounds)
for the worker sandbox, browser frame and native worker checks, and the external
deadline that terminates a stalled job.

A later failure or cancellation yields only one fixed failure code for the
whole set. Keep source bytes, content and detailed diagnostics out of logs.
The helper runs inside the isolated job and has no storage, renderer or
authorization integration. The limits add zero deployment settings and
dependencies. Code and tests use AGPL-3.0-or-later and reuse the existing MIT
Zod dependency through T29.
