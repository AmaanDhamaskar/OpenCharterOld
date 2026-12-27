# Complete PDF seal coverage

The internal seal coverage check implements the single-revision export profile from
[ADR 0028](decisions/0028-signing-pdf-tools.md) and the
[PDF signing contract](signing-pdf.md#verify-a-downloaded-pdf-independently).
Run it inside the isolated job after applying the appropriate document and mode limits.
Keep one bounded `PdfValueReader` for the file so parsing, reservation checks and digests
refer to one snapshot.

## Signature location

The reader first checks the [complete classic xref layout](signing-pdf-layout.md). From the
trailer root it resolves the catalog's AcroForm, its Fields array, the only field and that
field's signature value. The form, array and signature value can be direct or use one
indexed reference. The field is an indirect terminal field with direct `/FT /Sig`.
It can carry a merged `/Subtype /Widget`. Field hierarchies, separate widgets, XFA
and catalog permission signatures fall outside this profile.

The signature dictionary requires `/Type /Sig`, `/Filter /Adobe.PPKLite` and
`/SubFilter /ETSI.CAdES.detached`. The selected keys and name values use their
unescaped spellings. The reader also scans every indexed object's serialized values,
including nested and unreachable dictionaries, for additional form and signature
structures. It skips stream payloads by their validated lengths. Keep independent
PDFBox comparison of the resolved field, signature, ByteRange and Contents as a
separate export check.

The field's `/V` identifies a signature with one directly serialized hex `/Contents`
token and a direct `/ByteRange` array of four canonical unsigned decimal integers.
The reader measures the token span from the original serialized structure. For a token
at `[start, end)` including both delimiters, it requires
`[0, start, end, fileLength - end]`. This covers every other byte of the current file
and rejects shifted holes, incomplete coverage and appended revisions.

## Verify the reservation and measure the file

`verifyCandidatePdfSealCoverage` requires the canonical all-zero authoring reservation.
`verifyIssuedPdfSealCoverage` requires the canonical issued token under `pdf-seal-v1`,
using separately validated DER and the expected token digest from authenticated
issuance evidence. The [reservation helper](signing-reservation.md) checks uppercase
hex, the DER boundary and every padding digit by comparing the original slice to the
canonical serialization. An all-zero placeholder is valid only during candidate checks.

Both operations return the exact signature and reservation spans, the verified byte
range, and three lowercase hex SHA-256 values. `coveredSha256` hashes the bytes before
the token followed by the bytes after it. `tokenSha256` hashes the complete serialized
reservation including the delimiters and padding. `fileSha256` hashes the complete
original file. Changing an issued token can leave the covered digest unchanged. The
issuance check therefore needs an independently authenticated token digest.

DER validation establishes the exact boundary of one canonical CMS object. The padding
check uses that boundary. CMS integrity verification separately checks the detached
signature, its signer and signed attributes against the actual covered bytes. Evaluate
certificate trust under the caller's policy. Authenticate the issuance evidence and match
the covered digest, token digest, leaf, document slot and relevant authority and release
bindings under the [download contract](signing-pdf.md#bind-each-download-to-authorized-issuance).
Compare the complete file hash independently with the completion record.

Coverage failures return fixed codes for verification failure, processing limits and
unavailable processing. Keep PDF bytes, offsets, digests and input details out of
logs, traces and crash reports. Release only the bindings required by an authorized
downstream operation. Web Crypto requires a secure browser context. This change adds zero
settings or dependencies. The implementation and its synthetic tests use the
repository's AGPL-3.0-or-later licence.
