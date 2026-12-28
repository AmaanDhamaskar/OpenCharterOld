# Sealed private fields and commitment openings

Each signer can check their own completed field values and the openings for
their private commitments. The assembler designated in the approved review
can open the same records to verify the evidence and render the reviewed
marks. Shared document access grants access to the PDF pages, including the
marks visible to everyone on those pages. Raw submissions, opening bytes,
routing details, and private signing evidence stay separate from the PDF and
its key. [Sealed finalization](signing.md#seal-the-exact-browser-prepared-pdf)

## Browser use and key custody

1. Resolve the exact approved sealed signing review, signer assignment and
   assembler independently of the draft, receipt and encrypted records.
   Use the immutable plan for both review identities after verifying the
   full [T79 commitment](signing-review-commitment.md#complete-immutable-review)
   against the independent T04 row. Resolve the designated T77 assembler
   user and the signing assignment from their authorized bindings.
   Generate 32 random bytes per signer and approved review with
   `generateSealedSignerSecret()` in the trusted OpenCharter browser.
   Independently authenticate the assembler and transfer the secret
   through a separate authenticated, confidential out-of-band channel.
   Use the common passphrase exclusively for
   [shared PDFs](signing-sealed-resources.md).
2. Allocate a fresh submission GUID, opening GUID and two resource GUIDs
   using `crypto.randomUUID()`. After reviewing the displayed marks, pass
   the secret, trusted review, allocated identities and the complete
   [field draft](signing-fields.md) to `sealFieldCommitment()`. The helper
   validates and orders the entries under T17, generates a fresh hidden
   T30 opening, commits to the complete field set and protects both
   records with the existing T30 profile 3. It returns a version, blinded
   digest and two protected records. The signature operation binds the
   exact commitment, identities and records to its authenticated receipt
   after consent and explicit confirmation.
3. Authenticate the signature receipt independently of the retrieved
   records. In the trusted signer or assembler browser, call
   `openFieldCommitment()` with the independently resolved reviewed
   scope, plan, allocated identities, exact receipt and both protected
   records. The helper checks the receipt's scope and T79 digest, opens
   both records under their exact T30 contexts and verifies the blinded
   commitment before returning the frozen field values. When confirming
   a candidate, check the actual visible marks against those values.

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

## Commitment inputs and encoding

The trusted review projection has `mode: "sealed"`, `plan`,
`reviewCommitment` (32 bytes), `companyId`, `envelopeId`,
`reviewRevisionId`, `reviewRevisionNumber`, `recipientId` and
`assemblerId`. The independent identity projection has `submissionId`,
`submissionResourceId`, `openingId` and `openingResourceId`. The T96
receipt projection has those ten scope and identity fields,
`reviewCommitment`, `version: 1` and `digest` (32 bytes). Pass the T30
records as `{ submission, opening }`. These are decoded projections.
Authentication of the receipt, verification of T79 against T04, and
provenance of the review, plan and identities are caller obligations.
The browser checks correspondence and revalidates the plan and draft.
Its inputs and outputs do not grant authority.

Version 1 uses platform SHA-256 over these bytes in order.

1. UTF-8 of `opencharter.signing.sealed-field-submission:1` followed by
   one zero byte.
2. The 32 raw bytes of the T30 opening.
3. The UTF-8 encoding of the compact JSON array below, using
   `JSON.stringify` with no BOM, final newline or whitespace outside strings.

```text
[
  [companyId, envelopeId, reviewRevisionId, reviewRevisionNumber, "sealed",
    recipientId, assemblerId, reviewCommitmentHex,
    submissionId, submissionResourceId, openingId, openingResourceId],
  [
    [[documentId, pageCount], ...],
    [signerAssignmentId, ...],
    ["parallel"] or ["serial", [assignmentId, ...]],
    [[fieldId, kind, recipientId, documentId, page, x, y, width, height], ...]
  ],
  [[fieldId, kind, value], ...]
]
```

Use lowercase hyphenated GUIDs, four distinct private identities and
lowercase hexadecimal for the 32-byte T79 commitment. Review numbers run
from 1 to 2,147,483,647. The plan has signing purpose and signer
assignments. Encode its documents and fields in review order and its
signer assignment set in ascending ASCII GUID order. Serial routing
preserves the explicit reviewed route. T17 orders the complete entry set
for the assigned signer across the reviewed documents. Preserve strings
exactly and encode checkbox values as JSON Booleans. The fixed prefix and
opening length, positional arrays and JSON escaping separate values
unambiguously.

The commitment input is bounded to 4 MiB, including its prefix and
opening. T17 and placement validation bound the decoded plan and values.
T30 independently limits the canonical draft plaintext to 4 MiB and the
opening plaintext to 32 bytes. The helper snapshots independently
resolved inputs and caller-owned bytes before asynchronous use and
clears its owned signer secret, opening and commitment input bytes on
success and failure. Web Crypto and the JavaScript runtime control their
own copies. The caller clears its own copies and keeps verified values
short-lived. Failures expose one fixed message per operation without
returning the opening, an unblinded digest or intermediate values.

## Retries, loss and replacement

Every new commitment creates a fresh random opening and two T30 seals.
Keep the originally prepared records for an exact retry. After an
ambiguous result or on recovery, resolve the committed receipt and the
identical stored records through the authorized service operation. Use
the recovered pair for verification. Any edit or ciphertext replacement
requires fresh identities, a fresh opening and a new confirmation. The
service enforces unique, immutable mappings and checks the exact stored
records and versions against the authenticated receipt before each
delivery. A new review, assignment or designated assembler requires a
new secret. Follow the new review and send procedure, including fresh
consent and confirmation, when the approved bindings change.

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

The service may bind, store and release the opaque records and the
blinded commitment within the authorized private purpose. Its storage
checks cover the exact ciphertext versions. The browser verifies the
authenticated decryptions and their commitment to the reviewed values.
The service has no signer secret or opening and cannot validate field
values or marks. Keep this evidence separate from general document
access and logging.

The helpers run in a secure browser context with Web Crypto. They use
the existing MIT-licensed Zod dependency and add no dependencies or
deployment settings. The internal source, tests and docs are
AGPL-3.0-or-later.
[T30 encryption profile](decisions/0038-sealed-private-submissions.md) ·
[T96 commitment decision](decisions/0066-sealed-field-commitment.md)
