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

## Authenticated journal progress

Use `verifyRecipientJournalProgress` in the private service before using
the stage for disclosure, signing or completion. Supply the same T79 review
and independent stored row and commitment, a separately authenticated
checkpoint, the full ordered T10 prefix and the independently authenticated
T116 projection. The checkpoint has `companyId`, `envelopeId`, `count`
and lowercase hex `head`. For an empty journal project the stored null
head pair as count zero and the T06 genesis digest. Project each row as
`{ event, digest }`, with the exact T06 v1 event fields and the stored
lowercase hex event digest. Read rows from sequence one through the
checkpoint count. The helper checks every stored digest and link with T06.
Historical reviews and unrelated events stay in the prefix.

Every `signed` event on the selected review must match exactly one T116
pair, including its earlier `consented` event. Both events use the exact
review commitment as source commitment, `recipient` as principal kind
and the assignment ID as principal. The service authenticates the receipts
and their evidence separately. The journal binds event references, and the
authenticated signature receipt binds the precise consent receipt. The
helper derives the T116 stage using the same checked review and receipt
snapshot. For an unsigned signer it returns the latest selected-review
consent event, if any, as a pending reference. The service still needs the
exact authenticated receipt for that consent before using it. Pending
consent leaves routing and signature progress as they were.

The frozen result contains the checkpoint, review revision and commitment,
mode, purpose, T116 stage, and at most one signature pair or pending consent
reference per reviewed assignment. Each reference carries the sequence,
evidence ID and T10 timestamp. Matched consent and signature references
also carry the receipt ID. Sequence determines order even if the clock
moves backward. All invalid inputs return the same
`invalid_journal_progress` code. Keep the result and sources private.

### Standard Equity grant progress

Use the private `verifyGrantRecipientJournalProgress` helper for both
posted and pending Equity grant reviews. Supply the T276 verified v2 review
inputs, including the independently selected complete origin and scoped
link inventory. The helper verifies that projection and applies T116 and
T231 to the same snapshot. Unlinked, Governance, sealed, and secure-send
reviews fail on this path. Use the v1 readers for their original review
profiles.

From one authenticated committed snapshot, supply the T10 checkpoint and
prefix and a history with `journalCount` and up to 64 `signatures` groups
in signed-event order. Each group carries these independently loaded facts.

- `verification` projects the joined T198 successful finish, T112 code
  receipt and T197 verified flow. Include `outcome: "session_created"`,
  its `operationId`, `flowId` and `sessionId`, and the common T116 scope,
  signer, selected delivery contact, sequence and evidence ID. Resolve the
  scope and contact from the original committed verification and reviewed
  recipient association.
- `consent` and `signature` use the T116 shapes above, sourced from the
  exact committed T234 and T249 receipts. Resolve the signature's consent
  evidence ID through the T249 consent receipt reference.
- `consentBinding` and `signatureBinding` carry each receipt's
  `operationId`, `flowId`, `sessionId`, `verificationOperationId`,
  `disclosureOperationId` and stored lowercase hex `eventDigest`.
  `consentBinding` also carries the recorded `accepted: true` choice.

The `verified` event must precede the exact `consented` event, which
must precede the `signed` event. The verified operation, flow, session,
signer principal and selected contact must agree across the three
records. The journal binds all three events to the review commitment and
assignment. Every signed event on the selected review needs its own
complete group. For serial routing, verification and consent events are
eligible for the first outstanding assignment. The preceding signature
must already be in the prefix when a later signer verifies. Earlier
attempts and pending consents can be present for the eligible assignment.
Only the exact matched receipt group counts towards signed progress.

The frozen private result includes the checked grant origin kind and
identity and each signed assignment's T198 operation and event reference
alongside its T234 and T249 references. An incomplete prefix gives the
T116 eligible assignment IDs. A complete prefix gives
`standard-signatures-committed`. The exact checkpoint binds both results.
Invalid inputs return `invalid_journal_progress`. Live roster, delivery,
authority, instrument fields, finalization and publication each require
their separate checks. This helper uses the existing signing configuration,
MIT-licensed Zod dependency and AGPL-3.0-or-later package licence.

### Checkpoints at disclosure and completion

T225 should authenticate the T79 review, T10 checkpoint and T116 receipts
from the authorized service reads, then verify them together with this
helper on the original locked open-notice transaction. Keep the same
captured review and receipt inputs for T222 and T229. At T224 prepare and
finish, bind the worker verdict to the exact locked checkpoint, review,
operation, session and assignment. Recheck current authority and checkpoint
after waits. Commit the disclosure audit on the original exchange before
T225 releases the notice and its separate command proofs. The progress
check and the disclosure receipt serve different purposes. Each later
document, consent or signature command needs its own live authority checks
and effect-specific committed receipt.

At completion record the authenticated head and count in the completion
certificate's protected evidence alongside the exact review and checked
signature receipts. Later exports append to the live journal. To verify the
certificate, independently authenticate the certificate checkpoint and read
the prefix through its saved count, even after the live head advances.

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

These helpers add no configuration or dependencies. The existing MIT-licensed
Zod dependency and AGPL-3.0-or-later package licence apply.

[Signing flow](signing.md#review-through-export) ·
[Private service and lock order](signing-service.md#physical-transaction-profile) ·
[Journal checkpoints](signing-journal.md#checkpoints-and-verification) ·
[Sealed candidate review](signing.md#seal-the-exact-browser-prepared-pdf)
