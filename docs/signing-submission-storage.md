# Sealed signer-private storage

A sealed signer submission produces two separate opaque [T30 profile 3 records](decisions/0038-sealed-private-submissions.md).
The version 1 [storage format](decisions/0067-sealed-submission-storage-frame.md)
gives each record one exact binary representation and a SHA-256 digest of
the complete stored bytes. Use separate kinds for the private field
submission and its commitment opening.

## Upload and commit

1. Resolve the approved sealed review, company, envelope, signer assignment
   and designated assembler through authorized records. Allocate the
   submission, opening and two distinct resource identities for this
   confirmation. The browser prepares the records using
   [T96](signing-private-fields.md#browser-use-and-key-custody).
2. Use `encodeSealedSubmissionFrame` with the T30 payload and its
   independently selected kind. Receive the frame and its full digest in
   lowercase hexadecimal. The signing service bounds upload reads before
   buffering and checks the exact bytes of each immutable upload. It
   binds the upload and opaque ciphertext version to their tenant,
   envelope, review, signer assignment, submission or opening, purpose
   and resource. Keep storage references opaque.
3. Once the signer gives explicit confirmation, the signing operation
   commits the T96 blinded commitment and pins the independently verified
   kind, resource ID, byte length, digest and immutable upload version for
   each record in the authorized signature receipt. Validate the complete
   set before publishing either binding. The service measures ciphertext
   identity. The signer or assembler browser authenticates the contained
   T30 records in their exact cryptographic context.

## Verify and release

Resolve live private access for the confirmed signer or the approved
assembler. Check expiry, revocation, current purpose, exact signer
assignment, approved review, receipt and finalization authority where
applicable. Resolve the two resource IDs independently of the retrieved
frames and authenticate the committed receipt. Match the exact authorized
upload, immutable ciphertext version and resource mapping. Shared PDF
access grants no access to these records.

Use `verifySealedSubmissionFrames` with these three separate projections.

- Retrieved pair with `submission` and `opening`, both containing
  `{ resourceId, kind, frame }` from the resolved storage records.
- Authorized identities `{ submissionResourceId, openingResourceId }`,
  using distinct lowercase hyphenated GUIDs.
- Independently committed receipt facts with `submission` and `opening`,
  both containing `{ resourceId, kind, frameByteLength, frameSha256 }`.

A ciphertext digest received with bytes is an upload claim. A committed
receipt supplies the independent digest for delivery and replay. The
verifier checks identities, purposes, bounds, exact lengths and both
whole-frame digests before returning the two owned T30 wrappers together.
Allow at most 4,194,359 bytes for the submission and exactly 87 bytes
for the opening. Enforce the committed length and global cap at the
upload and download boundaries as well. Commit a private-access audit
before release or retry.

The authorized browser uses the verified pair with
`openFieldCommitment`, the independently approved review and plan, the
exact identities and the authenticated T96 receipt. Keep the browser
signer secret, the decrypted opening and the private values in approved
browser custody. The T96 checks establish authenticated ciphertext
context and the commitment to the reviewed values. Compare the visible
candidate marks separately. The frame helper has no runtime dependency on
T30/T96 plaintext processing or key handling.

On retry, recover the exact committed receipt, immutable versions and
frames and recheck current access. Reuse the exact original bytes for an
ambiguous upload. For any edits or replaced ciphertext, require fresh
identities, a fresh T96 commitment and new confirmation. Keep receipts,
private identities, frames and digests out of diagnostics, Agent tools,
general search and document access.

The internal helpers use platform Web Crypto SHA-256, add no dependencies
or settings, and are AGPL-3.0-or-later. Service, storage, authorization
and browser wiring remain integration work.
