# Document grants for signing and secure send

[M4-T16](tasks/M4/M4-T16-document-grants.md) adds `checkDocumentGrants` in
`packages/signing/src/document-grants.ts`. Pass decoded JSON data for one proposed immutable
review. The check runs the [envelope plan](signing-plan.md) and
[field placement](signing-placement.md) validators.

## Review inputs

- `mode` selects `standard` or `sealed`. `plan` supplies the exact purpose, ordered document
  slots, recipient assignments, routing and fields.
- `reviewedDocuments` provides one record per plan document with `documentId`, the opaque
  `documentVersionId` of the exact source and its `privileged` classification. Derive the
  version and classification from authoritative source records. Privileged versions cannot
  enter a guest review. Counsel clearance requires a separately authorized nonprivileged version.
- `grants` explicitly lists each allowed recipient and document pair. Each row gives
  `recipientId`, `documentId`, the matching `documentVersionId`, and an `access` value of
  `preview-only` or `preview-and-download`.

Every recipient needs at least one grant, and every document needs at least one recipient.
Every field requires its own signer's grant on that document. Document access and field
assignment are separate decisions. For example, two signers can each have a field on a different
PDF and receive both PDFs through four explicit grants. Neither signer gains control over the
other's field. Standard serial and parallel signing allow narrower scopes if every field remains
covered. Standard secure send uses viewer recipients with no fields. For preview-only delivery,
serve authorized rendered previews and keep downloadable document bytes private.

The validator bounds the matrix to 64 recipients × 32 documents, canonicalizes 36-character GUIDs
to lowercase and rejects duplicates, unknown references and mismatched source versions. Success
returns a detached copy in the input array order. Failures return only a fixed code, including
codes from plan and placement validation. The inputs have no fields for contacts, identity
evidence, document bytes or unrelated certificate details.

## Shared-key sealed signing

The initial sealed profile requires a `preview-and-download` grant for every recipient on every
reviewed PDF. The browser can retain files after decrypting them. Disclose that to participants
before review. Disjoint scopes, preview-only restrictions and viewer-only secure send cannot use
this profile. Keep unrelated evidence and other recipients' contact information outside the
shared document set and outside its key scope.

## Live checks

Treat the result as a review input. Bind the exact review and grants to the immutable revision.
A changed document, version, grant or recipient requires a fresh review and send decision.

Before sealed upload, independently verify the current administrator's authority for the complete
reviewed source and candidate set. Verify the exact source versions, current source permissions and
full participant grants before upload and again on the service before accepting ciphertext. At
dispatch, issuance and each artifact release, independently recheck the recorded decision, live
administrator authority, source eligibility, approved grant versions and the recipient's current
eligibility. The service must enforce tenant scope, revocation, expiry, eligible signing stage and
committed access audits at the corresponding operation. See
[signing and secure send](signing.md#review-through-export) and [sealed mode](signing.md#sealed-mode).

The validator works in the browser with fixed limits. It uses the existing MIT-licensed Zod
dependency. The module and tests are AGPL-3.0-or-later. There are no new dependencies or deployment
settings.
