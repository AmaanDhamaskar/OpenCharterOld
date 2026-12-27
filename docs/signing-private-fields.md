# Sealed private fields and commitment openings

Each signer can check their own completed field values and the openings for
their private commitments. The assembler designated in the approved review
can open the same records to verify the evidence and render the reviewed
marks. Shared document access grants access to the PDF pages, including the
marks visible to everyone on those pages. Raw submissions, opening bytes,
routing details, and private signing evidence stay separate from the PDF and
its key. [Sealed finalization](signing.md#seal-the-exact-browser-prepared-pdf)

## Browser use and key custody

1. Resolve the exact approved review, signer assignment, and assembler
   principal before creating the private records. Use
   `generateSealedSignerSecret()` in the trusted OpenCharter browser to
   generate 32 random bytes for that signer in the approved review.
   Independently authenticate the assembler and transfer the secret through
   a separate authenticated, confidential out-of-band channel. Give each
   signer a distinct secret. Use the common passphrase exclusively for
   [shared PDFs](signing-sealed-resources.md).
2. Allocate an opaque immutable submission GUID and a fresh resource GUID
   using `crypto.randomUUID()`. Resolve the reviewed plan and supply it to
   `sealPrivateFieldSubmission(secret, context, plan, draft)`. The draft
   has the [completed fields format](signing-fields.md). Validation requires
   every assigned field exactly once, preserves accepted values, and puts
   entries in reviewed order. The primitive checks the draft independently
   of the consent, confirmation, and rendering checks.
3. Independently generate 32 random bytes with
   `generatePrivateCommitmentOpening()` for each private commitment. Give
   its record a fresh resource GUID and a distinct opening GUID that the
   signature receipt binds to the immutable submission and that commitment.
   Use `sealPrivateCommitmentOpening(secret, context, opening)`. Commit
   the exact submission and opening mappings together with the signature
   receipt. The commitment format and receipt processing are signing
   integration work. The opening bytes supply secret blinding material
   for a commitment to the private inputs.
4. In a trusted browser call `openPrivateFieldSubmission(secret, context,
   plan, payload)` or `openPrivateCommitmentOpening(secret, context,
   payload)` with scope resolved independently from the authorized
   receipt. Supply the exact tenant, envelope and revision, review,
   recipient assignment, approved assembler, submission and resource IDs.
   Include the exact opening ID when opening a commitment opening.
   Authenticate the receipt and verify its commitments against the
   recovered values and openings. When confirming a candidate, check
   the actual visible marks against the signer's own verified values.

Keep secrets, openings and plaintext in authorized browser memory during use.
Clear caller-owned secret, opening and plaintext byte buffers as soon as
possible. JavaScript strings and returned field values have runtime-managed
lifetimes, so keep them short-lived. The primitive clears its temporary
secret, opening and serialized plaintext bytes. Use the trusted origin and
delivered browser code and keep secrets and private values out of persistent
browser storage, URLs, deployment configuration, payload metadata and logs.
An authorized signer and assembler may retain protected offline custody if
they need later verification. Keep any authorized offline copy separate from
the server and the shared passphrase.

## Retries, loss and replacement

Every encryption uses fresh parameters. An exact retry of a committed upload
reuses the committed bytes and identifiers. Treat edited values, a different
opening or any ciphertext replacement as a new artifact with fresh resource
IDs. Require a new submission ID and signature confirmation when a
submission changes. Enforce unique immutable mappings in the service before
release. A new review, assignment or designated assembler requires a new
secret. Follow the new review and send procedure, including fresh consent
and confirmation, when the approved bindings change.

Recover a lost secret only from an existing authorized copy. The deployment
has ciphertext and public parameters. When no authorized copy survives,
restart the affected signing flow under a new approved review with fresh
secrets. Preserve prior committed evidence for the applicable retention
period. If custody was compromised, revoke the affected access and replace
the review and its private records. Replacement cannot retract data already
decrypted by a former holder.

## Scoped access and deployment

A future release operation must independently resolve current private
purpose, exact ciphertext version, tenant, envelope, review, assignment,
receipt and immutable submission or opening. Require either the verified
submitting signer or the approved assembler with live scoped authority.
Check expiry and revocation, validate the receipt and any applicable
finalization authorization, and commit a private-access audit before each
delivery or retry. Scope requests to the exact authorized resource. Shared
document grants and the shared passphrase confer PDF access only. Use
opaque IDs in storage references and protect receipts and private evidence.
[Private delivery and evidence metadata](decisions/0035-signing-metadata.md)

The helpers run in a secure browser context with Web Crypto. They use the
existing MIT-licensed Zod dependency and add no dependencies or deployment
settings. They are internal to the signing package. Encryption and opening
return fixed failures. [Profile and byte encoding](decisions/0038-sealed-private-submissions.md)
