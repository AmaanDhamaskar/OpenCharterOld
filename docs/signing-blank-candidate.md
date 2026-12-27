# Freeze one PDF seal candidate

[M4-T54](tasks/M4/M4-T54-pdf-blank-candidate.md) adds the internal
`freezePdfBlankCandidate` step for the standard worker and sealed browser paths
described in [ADR 0028](decisions/0028-signing-pdf-tools.md). Give the step a newly
created, exclusively owned writer document built from admitted static page data.
Keep source bytes and source parsing in their separate isolated path. The
writer's caller supplies one slot from its checked review and the remaining
ordered set byte and page allowance. Keep set admission, source version
matching, order, cumulative resource accounting and authority checks at the
caller. In particular, run the full measured
[`matchReviewedPdfSet` check](signing-limits.md#project-and-measure-each-stage)
before any confirmation.

The new static document has a flat page tree whose root omits `/Parent`.
The writer consumes its context on the first attempt, including failures. The
caller transfers exclusive ownership before the call and discards every alias and
pending reference to the document, page objects and context. Build a fresh
document for a new attempt. Set fixed or omitted metadata while building the
source of the candidate. In sealed mode, the caller adds an inert marker with
at least 128 bits of independent randomness to each candidate's covered bytes
before transferring ownership to the freeze helper. Follow the
[sealed manifest contract](signing-pdf.md#manifest-and-issuance).

The writer adds one terminal signature field named `OpenCharterSeal` with one
reachable `/Type /Sig` dictionary using `/Filter /Adobe.PPKLite` and
`/SubFilter /ETSI.CAdES.detached`. It reserves the exact
[T19 blank token](signing-reservation.md) and fixed spaces for a direct
four-integer `/ByteRange`. It uses the pinned writer's classic serializer and
checks the exact measured size before that serializer allocates the PDF. The
measurement covers the full token, signature and form dictionaries, field,
object offsets, xref and trailer. The
[T29 caps](signing-limits.md) apply to both modes and to the remaining set
allowance. Keep render and resource admission before any page surfaces or
writer streams are allocated.

The strict layout and T40 structure reader locate the exact serialized
reservation and array through the catalog and the only field. The candidate
step checks the expected object identities, the single reference to each new
seal object, the actual written pages and the provisional range bytes. It
overwrites the provisional array in place with unsigned decimal integers and
space padding. Every other byte keeps its position and value. It then freezes
an immutable PDF Blob and reopens that Blob through
[T40](signing-pdf-coverage.md). The returned page count and coverage describe
that snapshot, including the exact reservation and signature spans, range,
whole-file digest, covered digest and blank-token digest. Retain the Blob
under its attempt and document slot, and use that same Blob for later
confirmation and handoff. Each extraction from the Blob is a separate copy.

Keep the writer and verification in a bounded, offline job. Set writer input,
object count, stream, embedder, compression, temporary memory, work,
concurrency and wall-clock limits for the deployed runtime. The exact final
size gate runs after document resources are flushed and therefore still needs
those prior limits. Budget for the bounded immutable snapshot, the strict
reader snapshots, and digest and handoff buffers. Discard partial output and
terminate or release the isolated job on failure, expiry or cancellation.
The helper clears its mutable output buffers when it finishes. Keep remaining
writer resources and temporary parser copies confined to the job and release
them with its lifetime. Report fixed codes only.

Authenticate the actual issuance receipt when one exists. Compare the
authorized attempt and document slot, the selected profile and certificate,
the candidate's covered digest, and the issued token digest measured from the
actual final file. Check the full file hash against the completion record.
Check CMS integrity and certificate trust separately under the
[download contract](signing-pdf.md#bind-each-download-to-authorized-issuance).
Before enabling either production path, qualify independent PDFBox comparison
on the exact frozen and completed bytes, including the sole reachable field and
signature, `ByteRange`, and complete `/Contents` token boundaries.

There are no new settings or dependencies. The AGPL-3.0-or-later internal
helper accepts the trusted, runtime-selected writer module. Node fixtures
use the T53 qualified CommonJS entry of `@cantoo/pdf-lib@2.11.0`, MIT, and the
existing [licences and notices](signing-writer.md#dependency-and-notices) apply.
The browser runtime and the deployed worker remain qualification steps.
