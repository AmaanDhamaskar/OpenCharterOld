# Recipient signing stages

The private signing service can derive individual signature progress with
`deriveRecipientStage`. Supply the complete immutable review projection, the
independently loaded row and commitment for that review, and the committed
history projection from one locked journal snapshot. The helper rechecks the
review commitment with the existing validators. This also checks the plan,
field placements, exact recipient assignments and document-version grants.
Standard signing keeps the reviewed grants for each PDF. Initial sealed
signing requires preview and download for every signer and reviewed PDF.

## Committed history projection

Pass `journalCount` from the locked checkpoint and a `signatures` array in
ascending journal sequence of the `signed` events. Each entry contains two
closed records, `signature` and `consent`. Project only the following fields.

- Both records carry `companyId`, `envelopeId`, `reviewRevisionId`,
  `reviewRevisionNumber`, `mode`, `purpose`, `reviewCommitment`,
  `assignmentId`, `signerPrincipalId`, `contactVersionId`, `receiptId`,
  `evidenceId`, `sequence` and `type`.
- The signature also carries `consentReceiptId` and `consentEvidenceId`.
- The consent also carries `consentVersion`.

Use canonical lowercase UUIDs and a lowercase hex review commitment.
Use `signing` for the purpose and the journal types `signed` and
`consented` for the corresponding records. The reviewed electronic
consent version is currently `1`. Resolve the signer principal and
contact version from the exact receipt assignment. The journal's recipient
principal identifier is the assignment ID. Each signature references a
distinct earlier committed consent receipt and its evidence. Each receipt
and evidence reference appears once in the projection. Journal sequence
numbers can have gaps from other journal events. Parallel consent and
signature sequences can interleave across assignments. Serial consent
and signature sequences follow a contiguous prefix of the explicit routing
order, with each new signer's consent after the preceding signature.
Pending consents for unsigned recipients are outside this projection.
The projection has at most 64 signature and consent pairs.

## Returned stage

- `individual-signing` includes the frozen list of eligible assignment IDs.
  Serial routing yields the first outstanding assignment from the reviewed
  order. Parallel routing yields every outstanding assignment in ID order.
- `standard-signatures-committed` records that all individual signatures
  committed. Standard PDF sealing, certificate verification and publication
  have their own authority and committed completion receipt.
- `sealed-signatures-committed` records the same individual milestone for
  sealed signing. The service still needs separate evidence for the exact
  pinned candidate set, each candidate confirmation, sealing authorization,
  issuance and publication.
- `viewer-only` applies to standard secure send with an empty signature
  projection. Any signature facts in that mode fail validation.

All results are frozen. Invalid input yields `invalid_review` or
`invalid_history`. The helper returns only the stage and any eligible
assignment IDs. Keep it inside the private signing boundary.

## Checks for the integrating service

Hold the company, envelope, exact review and assignment locks in the service
lock order while resolving the active review and approved send. Capture the
trusted journal head and count under those locks and verify the exact prefix
against that checkpoint. Use the complete set of committed individual
signature receipts in scope. Join each authoritative receipt to its exact
committed journal event by company, envelope, review, event kind, recipient
assignment, sequence, source commitment and protected evidence ID. Verify
the signature's precise consent reference against the separately resolved
consent receipt and event. Verify explicit consent, the reviewed notice,
verified signer, exact assigned document versions and field submissions,
and any linked director and contact evidence. Commit signature evidence,
receipt and journal event atomically and recover an ambiguous outcome by the
exact durable receipt. Browser submissions and pending transaction results
supply no committed facts. These checks establish that the supplied
projection is authentic, current and complete for its checkpoint.

Stage progress is a prerequisite for signing, independent of access and
authority. Recheck the live approval, session and guest credentials,
assignment, grants, source versions and eligibility, mode, deadlines,
revocations and applicable linked records at each effect and release.
Check again under the appropriate locks before writing any transition.
The service owns one-winner reconciliation for competing submissions and
publication. Candidate confirmation and actual finalization use their own
transactions and receipts.

This helper adds no configuration, dependencies or licence changes.

[Signing flow](signing.md#review-through-export) ·
[Private service and lock order](signing-service.md#physical-transaction-profile) ·
[Journal checkpoints](signing-journal.md#checkpoints-and-verification) ·
[Sealed candidate review](signing.md#seal-the-exact-browser-prepared-pdf)
