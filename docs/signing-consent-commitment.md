# Verify the exact Governance consent commitment

The internal Node helper `computeConsentCommitment` computes the 32-byte
SHA-256 commitment stored with a [pending Governance revision](signing-consent-storage.md).
`verifyConsentCommitment` compares a newly computed commitment with
independently loaded bytes from that revision. Verification returns
`{ success: true }` or a fixed `invalid_input` or `commitment_mismatch` code.
Keep the commitment, its input projection and verification result private.
Use the service's fixed failure response if the caller lacks authorization
or verification fails.

## Resolve the exact approved content

| Projection | Source |
| --- | --- |
| `companyId`, `approvalId`, `subjectId`, `approvalRevisionId`, `approvalRevisionNumber` | The tenant and exact T52 pending revision. |
| `sourceMode`, `sourceCount`, `requiredDirectors` | The T55 declaration for that revision. Project exactly two records with `appointmentId`, `appointmentUpdatedAt` and `personId`. Each appointment and person is distinct. |
| `sources` | Every T65 source of that declaration. Project `sourceMode`, `documentId` and `documentVersionId` for each source. The length must equal the declared count of one through eight. |
| Sealed source fields | Project `sealedUploadId`, `sealedArtifactVersionId` and `sealedContentBinding` in addition to the source identity above. The binding is the 32-byte digest from the authoritative private upload binding. |

The [immutable source set](signing-consent-requirements.md#exact-source-bindings)
represents the full approved consent content, including every attachment.
For standard consent, the exact tenant-qualified Vault document and
immutable version identify the approved bytes. A newer version of the same
Vault document does not replace the pinned version. Resolve the pinned
version through the authorized Vault path and enforce its integrity and
current access controls when opening it.
[Vault storage](vault-storage.md)

For sealed consent, resolve the binding of the exact serialized randomized
authenticated ciphertext, including its nonce and tag, through the authorized
private upload and ciphertext artifact version. Validate that binding against
the exact stored payload and its authorized metadata. Require the browser to
authenticate the exact original artifact in the reviewed context. The helper
takes only the protected ciphertext binding and version identities. Sealed
plaintext and plaintext digests stay in the browser.
[Sealed resources](signing-sealed-resources.md#artifact-bindings-and-limits)

Project the fields explicitly. Use distinct IDs for the approval, subject and
approval revision. Use canonical lowercase UUID text, positive PostgreSQL
integer revision numbers, and UTC appointment versions in
`YYYY-MM-DDTHH:MM:SS[.fraction]Z` form or with `+00:00` in place of `Z`.
Supply zero through six fractional digits, omitting the decimal point when
there is no fraction. Preserve the full database precision during projection.
Use `Uint8Array` views, including Node buffers, for the 32-byte database
values. The helper snapshots inputs and rejects shared, detached or
out-of-bounds views. Source document and version IDs must each be unique
within the projection. Sealed upload IDs, artifact version IDs and bindings
must each be unique there, and the four IDs of one sealed source must be
distinct. Resolve tenant ownership and the historical sealed uniqueness
constraints through storage.

## Version 1 encoding

Encode the following lines as ASCII, with exactly one LF after each line,
including the final line. The format has no additional whitespace or BOM.

1. The literal domain `opencharter.governance.consent-revision` and the
   literal encoding version `1`, each on its own line.
2. The company ID, approval ID, subject ID, approval revision ID, revision
   number in decimal, source mode (`standard` or `sealed`) and source count
   in decimal, each on its own line.
3. Exactly two director records in ascending ASCII appointment ID order.
   Each contributes three lines in order. Use the appointment ID, UTC
   appointment version and person ID. Encode the appointment version as
   `YYYY-MM-DDTHH:MM:SS.ffffffZ`, right-padding the fraction with zeroes.
4. Exactly the declared number of source records in ascending ASCII document
   ID order. Each contributes its document ID and document version ID on
   separate lines. In sealed mode append three more lines to each source
   record for the upload ID, ciphertext artifact version ID and lowercase
   hex encoding of the 32-byte ciphertext binding.

The fixed fields, alphabets and line counts identify every boundary. Source
mode fixes the source record layout and count fixes its repetition. Director
and source sets follow the [T27 projection](signing-roster.md). Director
declaration positions and T65 source slots have no approval order.
The immutable signing review independently preserves the document order and
serial recipient routing, as well as the reviewed assignments, document
grants and fields. Check its exact order and mode with the separate review
and grant checks. [Review links](signing-consent-links.md)

## Authorization and rechecks under lock

1. The private Governance service accepts the original recorded decision
   from a current administrator with the exact live grant and workspace and
   source access applicable to the action. Derive the identities from verified
   authority and independently resolve the exact directors and all approved
   immutable source versions. Check the decision covers that exact set.
   Under the [T51 locking contract](signing-contact-history.md#transaction-contract-for-the-signing-service),
   acquire the company row lock in Read Committed, then acquire every
   applicable exact membership row lock in grant ID order. In fresh
   statements after the locks, check tenant, actor, membership ID, full
   version, role and scopes. Check the expected previous head or the
   absence of an existing approval for creation. Compute the commitment
   for the new identity and append the T52 revision, T55 declaration, all
   T65 bindings and restricted audit in one transaction. Resolve the full
   set again against that revision before commit.
2. An authorized private signing service resolves the original authorization
   and the independently stored commitment from the exact pending T52 head.
   It acquires the same locks, including the original author's and all
   other grants applicable to the action, and reads in fresh statements.
   Independently resolve the complete T55/T65 requirements by company,
   approval, subject, revision ID and number, including source eligibility
   and the artifact bindings. Verify that projection against the commitment
   loaded from T52. The signing draft, reviewed sources and caller-supplied
   digests carry no authority to supply either input. Hold the locks through
   the protected operation and audit commit. A retry starts with fresh
   locked checks. Record scoped access audits before disclosure.
3. On a missing, partial, withdrawn or superseded head, invalid projection
   or digest mismatch, stop use of the affected approval and review. Resolve
   the highest numbered revision before checking pending state or the
   requested revision. Earlier revisions and their receipts remain available
   through authorized history. Changing a required appointment or any approved
   source requires a fresh human decision and pending revision. Withdrawal
   ends eligibility. Renewal uses a fresh pending revision, fresh source
   bindings as required, and a fresh review and send decision.
4. Repeat these checks before every protected effect. Independently verify
   the live director terms, contact heads, assignments and source grants
   through T27, the immutable review and its lifecycle, the separate exact
   send decision and its live grant, and expiry and revocation for the action.
   Retire stale invitations and sessions as required. Each director must
   verify their own mailbox, consent and confirm their own signature.
   Closure needs both exact verified receipts and successful finalization
   and commits the completion links atomically against the same pending
   revision. [Signing lifecycle](signing.md#linked-governance-and-equity-records)

The helper adds no deployment setting, dependency, database change or service
entry point. The existing AGPL-3.0-or-later licence applies to the code and tests.
The Node crypto implementation is built in, and validation uses the existing
MIT-licensed Zod dependency. Synthetic compatibility vectors in
[the unit tests](../packages/signing/src/consent-commitment.test.ts) pin both
encodings against independently calculated SHA-256 digests.
