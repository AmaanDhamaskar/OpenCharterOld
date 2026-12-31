# Standard signing manifest

A private manifest commits to one complete set of checked standard PDF
candidates and the committed signature history used to build them. It gives the
sealing decision and private issuer a common digest for the exact inputs.
The manifest accepts T79 v1 reviews with an explicit no-link or a checked
Governance consent. Sealed signing, secure send and Equity-linked signing
require separate supported checks. T79 review bytes and T232's synthetic export
proof retain their existing contracts.

## Preparing and checking the commitment

Open the original [T223](tasks/M4/M4-T223-signing-standard-set.md) consumer
with the same attempt and qualified runtime. Compute the manifest while that
lease is current. The helper recognizes the original checked projection and
verifies its frozen attempt and complete history. Finish the consumer
successfully before retaining a digest. An incomplete or retired consume
discards any tentative result.

Independently authenticate and load the immutable T79 review and T04 row, the
T95 send decision, the exact authority rows, the T231 checkpoint and full
journal prefix, the T116 history, the authorized freeze and service identity,
the ordered protected candidate records, the qualified certificate checkpoint,
and that selection's retained qualification record and checked report. Tie the
runtime handle to the approved private service version and supply a trusted
clock. Candidate records come from authenticated `seal-candidate` storage,
with the scope, resource, immutable ciphertext revision, frame digest, actual
plaintext PDF size and whole-file hash established during preparation or
authenticated reopen. The
helper checks the slot identities and plaintext binding against T223's
independently measured T40 coverage and checked page evidence. Every candidate
resource and ciphertext version must be distinct from all reviewed document,
source version, original input and normalized artifact identities, and from
the other candidate identities. The service authenticates the ciphertext and
its association with the exact stored revision before supplying those records.

The freeze pins the original send operation and journal count and head. T231
checks the complete prefix and each committed signature and prior consent.
The manifest requires the supplied journal as an own data property and passes
the same bounded array to T231. The manifest also matches the send row to the
exact T10 authorization event and requires it to precede those consents.
Any later journal activity stays outside this prefix. Each applicable T77, T95
and Governance authority is matched to the exact user, membership and full
microsecond version. Qualification binds
the same deployment and company as the freeze and matches the active
checkpoint's leaf and key to the checked report. Load the retained
`certificateQualification` record from independent custody for that exact
scope, checkpoint generation, checkpoint record digest and selected
certificate version. The helper matches all four fields and compares the
checked report's certificate set and report digests to that record. Derive
these expected digests from authenticated selection evidence before loading
the report. Standard preparation uses the approved private service. The
designated browser assembler belongs to sealed signing.

Generate a fresh 32-byte nonce with the platform CSPRNG in the service that
reserves the attempt. Its purpose is `standard-document-seal`. Set a deadline
within 15 minutes of reservation and within the reviewed and qualified
certificate windows. The helper checks the supplied clock before and after
computing. Durable replay prevention, nonce allocation, clock qualification
and lease management belong to the integrating service. Verification
recomputes the SHA-256 from the independently authenticated records and the
original live T223 projection, then compares it with the independently loaded
stored commitment.

## Version 1 encoding

Hash compact UTF-8 JSON with platform SHA-256. The value consists of ordered
arrays and scalars with no object keys, whitespace or terminal newline.
The first two elements are the literal `opencharter.signing.standard-manifest`
and integer `1`. JSON frames each value, including nested arrays and their
ordering. IDs are lowercase hyphenated UUIDs, digests and the nonce are exactly
64 lowercase hex digits, and numeric fields use base-10 integers. Certificate
generation and version use canonical decimal strings to preserve signed
64-bit ranges. T95 and grant instants use six fractional UTC digits. T10 event
instants keep their existing three digits.

The remaining top-level elements appear in this order.

1. Review tuple containing company, envelope, review revision ID, review
   number, T79 digest, mode, purpose and routing kind.
2. Link tuple containing `none`, or `governance-consent` followed by approval
   ID, subject ID, approval revision ID and approval revision number.
3. Send tuple containing action, operation ID, evidence ID, decision instant,
   event sequence and event digest.
4. Authority tuples in reviewer, sender, Governance reviewer and Governance
   author order. Each contains user, membership and version. The last two are
   JSON null for an unlinked review.
5. Checkpoint tuple containing count, head and pairs in signature event order.
   Each pair contains assignment, signer principal and contact version IDs,
   consent version, consent event reference and signature event reference.
   Each reference contains sequence, receipt ID, evidence ID and event instant.
6. Attempt tuple containing attempt ID, freeze operation ID, finalization
   purpose, nonce, issue time and expiry time in Unix milliseconds, and the
   service tuple `[private-service, deployment ID, service ID, service version ID]`.
7. Certificate tuple containing checkpoint generation and record digest,
   selected certificate version, leaf fingerprint, key identity digest, seal
   profile, certificate set digest and qualification report digest.
8. Slot tuples in ascending reviewed slot order. Each contains slot number,
   document ID, source version ID, normalized artifact tuple, candidate
   artifact tuple, T40 coverage tuple and ordered page tuples. A normalized
   artifact contains resource, ciphertext version and frame digest. The
   candidate adds its measured PDF byte length. Coverage contains catalog,
   field and signature object numbers, the signature and reservation spans as
   start and end pairs, the four ByteRange values, covered digest, blank
   token digest and whole-file digest. Each page contains page number, PDF
   object number, media, crop and view boxes in millionths of a point,
   rotation, pixel width and height, background and marked full-page digests
   and the sorted checked field IDs.

The helper caps the prefix at 32,768 events and the encoding at 128 KiB,
reuses T29 and T79 limits and bounds the lease to the source attempt. It
returns only the lowercase digest or a fixed denial. Keys, raw PDFs and frames,
mailboxes, IPs, field values, mark-footprint hashes and T218's internal approval
hash stay outside the encoding. Full-page and PDF digests are private evidence
and are never logged or returned from this module individually.

## Authority and qualification

The administrator's later exact sealing approval, the durable authorization
for each slot, and the issuer's live certificate, grant, expiry and supervisor
checks are separate operations. A service must recheck those operations under
their own fences before accessing an issuer key, delivering assembly data or
publishing. The tests exercise synthetic service records, real T223
candidates, independent fixture render observations, checked synthetic
certificate evidence and an independently assembled encoding. The existing
T232 export proof exercises the native issuer and PDF verifier separately.

No settings or dependencies are added. AGPL-3.0-or-later applies. See the
existing [Spleen notices](signing-marks.md) and
[signing runtime notices](signing-runtime.md#update-and-redistribution).
