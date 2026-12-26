# PDF seal reservation

The internal PDF reservation module implements the fixed `pdf-seal-v1` token from
[ADR 0028](decisions/0028-signing-pdf-tools.md) and the
[PDF signing contract](signing-pdf.md#seal-the-reviewed-bytes). Standard workers and sealed
browsers use the same format. The PDF writer reserves 65,538 bytes by calling
`createBlankSealReservation()`. The token is an ASCII opening angle bracket, 65,536 uppercase
hex digit positions, and an ASCII closing angle bracket. The authoring placeholder fills every
digit position with ASCII zero.

The issuer validates the nonempty DER CMS result and calls `encodeIssuedSealReservation`
with the authorized profile and the exact DER bytes. The DER may occupy up to 32,768 bytes.
The helper pads to that capacity with zero bytes, encodes the padded bytes in uppercase hex
and returns the token and a lowercase hexadecimal SHA-256 digest of all 65,538 bytes,
including the delimiters and padding. The issuer commits the digest in the private receipt
for the authorized slot. The assembler embeds the returned token at the validated
reservation offsets of the frozen candidate.

The verifier first validates the file layout, the sole reachable signature dictionary and
the complete current-file `/ByteRange`, including the exact boundaries of its `/Contents`
token. It checks the single canonical DER CMS object and its detached signature over the covered
bytes with the expected historical certificate. It passes the raw file slice and the independently
validated DER bytes to `verifyIssuedSealReservation`, along with the authorized profile and
token digest from the authenticated issuance evidence. The DER bytes give the exact end
of the CMS object, so the helper can check every padding digit even when the object
contains trailing zero bytes. It compares the canonical representation to the original
slice and hashes that slice without normalization. It rejects the all-zero placeholder.

The caller must use a stable snapshot of the candidate or final file across its own layout,
CMS and evidence checks. Verify current authority and match the authenticated issuance and release
records to the exact company, envelope, reviewed revision, finalization, ordered document slot,
artifact version, covered-byte digest and pinned certificate. Evaluate certificate trust and the
whole-file hash separately. An uploader's digest, matching covered bytes or the same signing
certificate cannot establish that the token came from the authorized issuance. See the
[download contract](signing-pdf.md#bind-each-download-to-authorized-issuance) for these checks.

The helper copies bounded views backed by ordinary ArrayBuffers before hashing.
Empty, oversize, detached, shared and malformed views fail validation, as do unsupported
profiles and malformed receipt digests. Both runtimes use the platform Web Crypto SHA-256
implementation. Browser use requires a secure context. A platform digest failure rejects
the operation. The module and its synthetic tests use the repository's AGPL-3.0-or-later
licence. This change adds zero dependencies or configuration settings. Real PDF and CMS
qualification accompanies the integrations specified in the
[verification matrix](signing-pdf.md#verification-matrix).
