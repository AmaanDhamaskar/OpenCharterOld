# Standard signing payloads

The Node signing package protects the private bytes of a standard envelope with
the per-envelope key from [decision 0029](decisions/0029-standard-envelope-keys.md).
The same protection applies to standard viewer-only secure send. Use the
[signing authorization and release rules](signing.md) to decide which recipient
may access each resource.

## Scope and byte limits

Obtain the key and the expected context from the authorized envelope, immutable
review and resource records. The context has exactly seven own enumerable data
fields: `mode`, `companyId`, `envelopeId`, `reviewRevisionId`, `resourceId`,
`purpose` and `keyVersion`. The mode must be `standard`. IDs are hyphenated GUIDs
canonicalized to lowercase. Use the immutable review GUID and the separate
positive safe integer key version. Never use the revision number as the key
version or allow serialized ciphertext to supply the expected context.

Use the GUID of the exact resource being protected. The bound purpose determines
the meanings and inclusive byte limits below.

- `input-pdf` protects one reviewed source PDF resource up to 8 MiB.
- `normalized-pdf` protects the exact normalized PDF used for review up to 24 MiB.
- `seal-candidate` protects one frozen candidate PDF up to 24 MiB, including the
  full blank signature reservation.
- `sealed-pdf` protects one completed PDF artifact up to 24 MiB, including the
  digital signature. The name refers to the instance seal on a standard PDF.
- `entered-fields` protects one private field value record up to 64 KiB.
- `certificate` protects one completion certificate artifact up to 256 KiB,
  including private signer and evidence details.
- `private-metadata` protects one private metadata record up to 64 KiB,
  such as a restricted identity or audit projection for a standard envelope.

The cipher accepts byte strings from zero through the stated limit. The caller
validates content, serialization, aggregate document limits and the authorized
resource type. Size checks precede encryption output allocation and ciphertext
decoding. Ingress must also limit request and file sizes before buffering or
parsing them. All four PDF purposes use the matching per-artifact ceilings
from [M4-T29](signing-limits.md). Independently measure bytes and pages in the
isolated worker and enforce the 32 MiB aggregate cap for each ordered set of
sources, normalized PDFs, candidates and completed PDFs. Count the full
`/Contents` token for candidates and completed PDFs. The
[PDF processing profile](signing-pdf.md#isolation-and-bounds) sets additional
page, rendering and sandbox limits.

Protect entered fields, certificates and metadata in their respective contexts.
Authorization to read a PDF does not confer access to these records. Sealed mode
content uses a browser-derived key, and routing metadata for sealed delivery
uses a separate server key boundary.

## Authorized artifact mapping

Allocate a fresh resource GUID for each PDF artifact version, including any
replacement. Keep an independently trusted mapping from that GUID and purpose
to the exact company, envelope, immutable review, document ID, source version,
ordered slot and ciphertext version. Resolve the matching wrapped envelope key
and key version from authorized records. Check the mapping and operation before
opening or sealing bytes. Reuse a resource only to recover the same committed
artifact on an exact retry.

Bind a normalized artifact to the rendition shown in the immutable review.
Before encrypting a candidate, check its exact finalization attempt, slot and
approved review. Pin the ciphertext version to the attempt's manifest. For a
completed PDF, also verify the exact issuance receipt and the committed
completion record for that attempt and slot. Independently check the whole-file
digest, covered-byte digest, serialized issuance token and pinned leaf against
the authenticated evidence for that artifact.
[PDF artifact contexts](signing-pdf.md#authenticated-artifact-contexts) ·
[Issuance verification](signing-pdf.md#bind-each-download-to-authorized-issuance)

Recheck live authority, review and source eligibility, assigned document scope,
stage, expiry and revocation before access. Keep candidate bytes and partial
results inside private finalization. Commit the required release audit before
delivering any authorized preview or download. Preview-only grants permit
rendered pages. Download grants permit the bytes selected by the approved
release for that stage. Viewer-only secure send ends at audited delivery.
[Recipient and export rules](signing.md)

## Private PDF storage frame

Use `encodeStandardPdfFrame` in the Node signing package to serialize the
existing wrapper for an original, normalized preview, frozen candidate or final
standard PDF. Both frame operations require the independently selected PDF
purpose and the remaining byte allowance for that stage's ordered document set.
They enforce the shared payload and T29 ceilings before decoding or copying.
The candidate and final allowances count the complete signature reservation.
At ingress, bound the encrypted bytes to the allowed PDF byte length plus
33 bytes of overhead before buffering. The frame codec accepts nonempty
ciphertext and returns a fixed error for invalid inputs.

The private storage identity combines an independently allocated ciphertext
version identifier and the SHA-256 digest of the complete binary frame. Store
both with the immutable artifact reference. Recompute the digest in PostgreSQL
over the stored bytes. See [proposed decision 0049](decisions/0049-standard-pdf-storage-frame.md)
for the layout and a fixed interoperability vector.

Resolve the company, envelope, standard mode, review, document, source version,
slot, artifact resource and ciphertext version from authorized records. Check
the selected operation and any applicable candidate attempt or exact slot
issuance receipt before decoding. Resolve the authorized key revision and
remaining byte allowance independently of the stored frame. After
`decodeStandardPdfFrame`, match its `frameSha256` with the trusted ciphertext
version record and call `openEnvelopePayload` with the authorized envelope key
and original expected context. Frame validation and measurement establish the
storage representation. The authenticated open establishes the original wrapper
binding. The immutable mapping establishes the document, source, slot, attempt
and issuance associations.

Keep the encrypted frame digest distinct from the plaintext whole-file PDF
digest, the seal's covered-byte digest and the digest of the exact issued
signature token. Check each in its own scope. Use the authorized artifact mapping,
current-access checks and audited release path described above. Clear the
returned plaintext and key after use. Keep wrappers, frames, digests and
identifiers out of diagnostics. The returned frame is an owned byte buffer.
Keep its bytes intact through persistence and verify its digest on retrieval.

## Format and memory handling

The shared cipher stores exactly `formatVersion`, `nonce`, `ciphertext` and `tag`.
Format version is `1`. The last three fields use canonical, unpadded Base64url.
Each seal uses a fresh 12-byte nonce and a 16-byte tag. Ciphertext has the same
decoded byte length as the input, with a maximum encoded length of
`ceil(4 × limit / 3)` characters. The domain and exact associated data are
specified in [decision 0031](decisions/0031-standard-envelope-payloads.md).
[Decision 0037](decisions/0037-standard-pdf-artifacts.md) adds the two
purpose values to format 1. The existing five purposes retain their original
authentication and recovery rules.

The caller owns the input 32-byte envelope key and plaintext views. Keep them in
private process memory, avoid concurrent mutation and clear them with
`fill(0)` in `finally` blocks after use. Open returns a fresh buffer only after
authentication. The caller must similarly clear that buffer. The shared cipher
clears its temporary derived key and provisional plaintext. Keep private inputs,
raw errors and plaintext out of diagnostics. The helper returns a fixed failure
message per operation. Keep generated display bitmaps transient. Release
render surfaces promptly, clear temporary plaintext buffers and remove bounded
isolated scratch and partial output on success, failure, cancellation or timeout.
Keep plaintext out of persistent storage and routine backups.

Keep ciphertext with the independently trusted record identifiers and matching
wrapped key revision. The caller enforces current authority and prevents stale
releases. Binding to a review revision prevents cross-revision replay.
Authentication permits re-opening an unchanged ciphertext within its exact
context. The persistence layer governs which resource and key revisions are
current. This change adds no configuration or dependencies. The code uses
Node.js 24 and the existing Zod 4.6.7 dependency under the MIT licence.
