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
   immutable mapping of resource, purpose and exact ciphertext version. A
   payload carries its format number, nonce and authenticated ciphertext only.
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

Keep private submissions and commitment openings in the independent
signer-and-assembler key scope assigned to
[M4-T30](tasks/M4/M4-T30-private-submissions.md). Use the separate
[metadata key scope](decisions/0035-signing-metadata.md) for private delivery
and signing evidence. Reserve the earlier compatibility primitive for its
existing profile 1 purposes and choose it only from trusted legacy metadata.
The deployment setting, passphrase custody, dependencies and licences follow
[ADR 0032](decisions/0032-sealed-browser-crypto.md).
