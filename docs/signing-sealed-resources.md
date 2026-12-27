# Sealed shared PDF resources

Use the internal browser helpers `sealSharedPdf` and `openSharedPdf` for the
exact PDF bytes approved for the whole sealed envelope. Supply the common
out-of-band passphrase, public parameters and expected context separately
from the payload. The metadata associated with the selected artifact
determines the reader. The shared PDF reader accepts only profile 2.

## Artifact bindings and limits

Each context contains the company ID, envelope ID, numeric envelope revision,
immutable review revision ID, artifact resource ID, document ID, one-based
document slot (1–8) and exact source version ID. The immutable context also
identifies the purpose and any required attempt or receipt.

- `document` binds the exact original PDF to its reviewed source version.
  The limit is 8 MiB.
- `normalized-pdf` binds the exact rendition shown for review. The limit is
  16 MiB.
- `seal-candidate` binds the frozen PDF with the empty signature reservation
  to its exact finalization attempt (`finalizationId`). The limit is 16 MiB.
- `final-output` binds the released PDF containing the issued token to the
  finalization attempt and exact slot issuance receipt (`issuanceReceiptId`).
  The limit is 16 MiB.

Allocate a fresh `resourceId` with `generateSealedPdfResourceId` for each
artifact, including any replacement. Keep exact retries tied to the same
committed result. The persistence layer must reject reuse of an ID for a
different artifact, version, slot or purpose. The payload authenticates a
particular context even if two resources accidentally receive the same ID.
The helpers enforce the smaller of the per-PDF ceiling and the authenticated
payload ceiling before copying or deriving a key, with the 16-byte GCM tag
allowed in ciphertext. The [PDF contract](signing-pdf.md#isolation-and-bounds)
also requires structural validation and aggregate, page and render limits.

## Authenticated metadata and receipt checks

1. Resolve the caller's live scope and committed audit before release. Resolve
   the expected profile, public parameters, tenant, envelope, immutable review,
   document order and source versions from authorized records. Verify the
   immutable mapping of resource, purpose and exact ciphertext version. The
   frame and the original T20 payload carry the format number, nonce and
   authenticated ciphertext. Resolve the remaining metadata independently.
2. Resolve the candidate's exact attempt and slot before encryption. Pin the
   exact candidate ciphertext version to the committed manifest afterward.
   Use the pinned review, frozen event prefix, original send authorization and
   signer receipts to establish eligibility and confirm the candidate. The
   [finalization contract](signing-pdf.md#manifest-and-issuance) also requires
   checking each signer's earlier signed fields against the visible marks.
3. Resolve the final artifact from the approved complete result set, designated
   assembler authority, exact attempt and slot issuance receipt. Bind the
   committed released version and whole-file digest to that record. After
   opening, validate PDF and CMS integrity and match the covered-byte digest,
   exact serialized issuance token and pinned leaf against the authenticated
   issuance receipt. Evaluate certificate trust separately.
   [Download verification](signing-pdf.md#bind-each-download-to-authorized-issuance)

## Private storage frame

The [profile 2 frame](decisions/0048-sealed-pdf-storage-frame.md) preserves
the nonce and all the ciphertext bytes from `sealSharedPdf`, including its
appended authentication tag. Call `encodeSealedPdfFrame` to obtain the exact
bytes to upload and their `frameSha256`. Read or write only within the
trusted remaining PDF-byte allowance and per-purpose limit, plus the fixed
33-byte overhead. Supply the independently authorized purpose and remaining
plaintext allowance to both frame helpers. The plaintext allowance includes
the full `/Contents` token in a candidate or final PDF.

For a [T65 sealed consent source](signing-consent-requirements.md), the
private signing service resolves current authority and the immutable
tenant-scoped upload, document, source version and ciphertext artifact
version through the authoritative records. Apply `decodeSealedPdfFrame` to
the bytes belonging to that upload and version. Use the SHA-256 digest of the
complete frame, in database byte form, for the private
`sealed_content_binding`. The ciphertext version is a separate, opaque
identifier. Check both against the approved source and trusted upload
metadata before use. Once recorded, a digest must come from that independent
binding when comparing downloaded or staged bytes. A digest presented with
the bytes cannot establish their approved identity. Use separate resource,
version and frame digest bindings for every later artifact.

After checking the exact frame digest, the authorized browser calls
`openSharedPdf` with the decoded payload, separate public parameters and
exact expected T20 context described above. Authenticate the authorized
company, envelope and review revision, artifact purpose and resource,
document and slot, source version and applicable attempt and receipt.
A frame measurement establishes the identity of encrypted bytes. The
private service has no browser key to authenticate the ciphertext or
establish plaintext integrity. Validate the opened PDF and, for final
artifacts, the covered bytes and issuance receipt as described above.
Keep frame digests separate from plaintext PDF, covered-byte and issuance
token digests. Keep ciphertext, frame digests, private identities and
payload inputs out of diagnostics, Agent tools, extraction and search.

The frame uses platform Web Crypto. It adds no dependencies or runtime
settings. The code and documentation are AGPL-3.0-or-later.

Keep private submissions and commitment openings in the independent
signer-and-assembler key scope assigned to
[M4-T30](tasks/M4/M4-T30-private-submissions.md). Use the separate
[metadata key scope](decisions/0035-signing-metadata.md) for private delivery
and signing evidence. Reserve the earlier compatibility primitive for its
existing profile 1 purposes and choose it only from trusted legacy metadata.
The deployment setting, passphrase custody, dependencies and licences follow
[ADR 0032](decisions/0032-sealed-browser-crypto.md).
