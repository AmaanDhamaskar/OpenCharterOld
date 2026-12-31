# Signing review commitments

## Assignment component

[M4-T78](tasks/M4/M4-T78-review-assignment-commitment.md) adds the internal
Node helper `computeReviewAssignmentCommitment(input)`. It returns a
32-byte assignment commitment for one exact review. This value supplies
the assignment component of the [complete review commitment](tasks/M4/M4-T79-envelope-review-commitment.md).

## Inputs and correspondence

Supply a decoded record with these keys.

| Key           | Source                                                                                                                                                                              |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context`     | Independently resolved `companyId`, `envelopeId`, `reviewRevisionId`, `reviewRevisionNumber`, `purpose` and `mode`.                                                                 |
| `review`      | The complete [T16 document grant review](signing-grants.md), with `plan`, `mode`, `reviewedDocuments` and `grants`. The helper reruns T02 plan, T14 placement and T16 grant checks. |
| `assignments` | [T09 recipient rows](signing-resources.md) with `purpose`, `assignmentId`, `principalId`, `contactVersionId`, `role`, `routing`, `serialSlot` and `wrappedDeliveryContact`.         |
| `documents`   | T21 document rows with `purpose`, `documentId`, `documentVersionId`, `documentSlot` and `pageCount`.                                                                                |
| `grants`      | T21 grant rows with `assignmentId`, `documentId`, `documentVersionId` and `access`.                                                                                                 |
| `fields`      | T22 field rows with `fieldId`, `fieldSlot`, `assignmentId`, `documentId`, `documentVersionId`, `recipientRole`, `kind`, `pageCount`, `pageNumber`, `x`, `y`, `width` and `height`.  |

Each row also supplies all context keys except `purpose`, which is
explicit only on the recipient and document rows. Use the camel-case
projection of the listed database columns. The storage timestamp on
T09 rows is outside this projection. The plan's recipient IDs are T09
assignment IDs. Resolve the complete row sets independently of the
proposed plan. During creation use the independently frozen facts and
the preallocated identities for the pending review. During verification,
resolve the complete immutable row sets in the same review context.
The caller supplies both sides of the correspondence.

The helper requires exact coverage, matching identifiers, versions,
routing, access flags and geometry. Document and field slots are
one-based and contiguous in the plan array order. Serial slots follow
the explicit plan routing order. Parallel slots are null. Reordering
stored rows, reviewed document facts, plan recipient records or grant
sets preserves the digest. Changing a slot, serial route, access grant
or protected delivery binding changes the digest or fails validation.

Standard signing permits serial or parallel routing and narrowing
document access within the T16 rules. Standard secure send uses viewers
and has an empty field set. Sealed signing requires every signer to
receive preview and download access for every document, in either
routing profile.

The projection accepts decoded plain data with bounded arrays, records
and scalars. It requires lowercase hyphenated GUIDs in the context and
row projections. T02 and T16 normalize plan and grant GUIDs before
comparison. T29 bounds this projection to eight documents, 128 pages
per document and 200 total pages. Document version IDs are distinct.
There are at most 64 recipients, 512 grant pairs and 1,024 fields.
The helper takes an owned snapshot and computes the digest synchronously.
Malformed, absent, duplicate, conflicting and additional records return
only `{ success: false, code: "invalid_input" }`.

## Version 1 wire representation

Compute SHA-256 over the UTF-8 encoding of this JSON array. Use compact
JSON with no whitespace outside strings, a BOM or a final newline.
Numbers are exact base-10 integers in their shortest representation.
Identifiers, enums and wrapper strings are ASCII and need no escapes.
All arrays below have fixed positional meaning.

```text
[
  "opencharter.signing.review-assignments",
  1,
  [companyId, envelopeId, reviewRevisionId, reviewRevisionNumber, purpose, mode],
  routing,
  [[documentSlot, documentId, documentVersionId, pageCount], ...],
  [[serialSlot, assignmentId, role, principalId, contactVersionId,
    [formatVersion, nonce, ciphertext, tag]], ...],
  [[assignmentId, documentId, documentVersionId, access], ...],
  [[fieldSlot, fieldId, assignmentId, documentId, documentVersionId, recipientRole,
    kind, pageCount, pageNumber, x, y, width, height], ...]
]
```

Sort documents and fields by ascending numeric slot. Sort serial
assignments by ascending serial slot and parallel assignments by
ascending ASCII assignment ID. Sort grants by ASCII assignment ID,
then document ID. Common row context and fields fixed by validation
are represented by the outer context and the validated tuples. The
[T15 wrapper](decisions/0035-signing-metadata.md) uses version 1, a
12-byte nonce, 1–384 ciphertext bytes and a 16-byte tag in canonical
unpadded base64url. Commit to this exact randomized wrapper with the
opaque contact version. The encoding contains no mailbox or unsalted
mailbox hash.

## Required service checks

Before accepting the review and where applicable at an authorized
operation, resolve the current authoritative contact and key independently,
authenticate the exact T15 wrapper for its assignment, review, mode and
contact version, and check the contact against the authorized delivery
binding. The private service handles any authorized disclosure and its
audit. This helper checks wrapper structure and binds its identity.

Verify full current source eligibility and permissions for the complete
source set and recipient matrix. T16 requires an authoritative
classification for each source and rejects privileged sources. Perform
the live checks in the [grant contract](signing-grants.md#live-checks).
Validate the real PDF bytes and measured ordered set against T29 byte,
page and render limits. Apply all applicable parser agreement,
normalization, physical page, placement fit, and output checks from the
[PDF contract](signing-pdf.md).

Verify the complete review against its independently stored commitment. Enforce the recorded decision and current authority,
lifecycle, expiry, revocation, recipient verification and audit
requirements at the relevant operation. A change to any bound delivery
fact requires a fresh review and decision.

The internal module uses platform `node:crypto` and the existing
MIT-licensed Zod dependency. The code and docs are AGPL-3.0-or-later.
There are no new configuration settings or dependencies.


## Complete immutable review

[M4-T79](tasks/M4/M4-T79-envelope-review-commitment.md) adds the internal
Node helpers `computeReviewCommitment(input)` and
`verifyReviewCommitment(input, storedReview)`. These helpers bind one
frozen review to its protected artifacts, delivery terms and linked
records. Resolve each projection independently through the private
service. Always project the listed fields explicitly.

- `envelope` comes from the immutable T04 header. Supply `companyId`,
  `envelopeId`, `purpose`, `mode`, `keyVersion` and `wrappedEnvelopeKey`.
  In sealed mode both standard key fields are null.
- `review` comes from the exact T04 review identity and carries
  `companyId`, `envelopeId`, `reviewRevisionId`, `reviewRevisionNumber`,
  `mode` and `sealedKeyParameters`. The parameters are null in standard
  mode. Combine those five identity fields with `purpose` for the
  review scope used below.
- `assignment` is the complete T78 input described above. The helper
  recomputes T78 and joins its checked document and assignment rows to
  the other projections.
- `terms` comes from [T77](signing-review-terms.md). Supply the full
  review scope, `reviewer`, `expiresAt`, `disclosureVersion`,
  `accessLoggingVersion`, `electronicConsentVersion`,
  `privateEvidenceRetentionVersion`, `assembler` and
  `consentApprovalRevisionId`. Map a reviewer, assembler or other
  administrator binding to `userId`, `membershipId` and
  `membershipUpdatedAt`. Use null for absent consent, retention,
  assembler and consent link terms. Read the immutable policy versions in
  their exact scope. For signing, `retentionPolicy` projects the private
  evidence policy's `companyId`, `purpose`, `mode`, `version` and
  `retentionDays`. For secure send, it is null.
- `artifacts` supplies every [T71 original and rendition](signing-reviewed-pdfs.md)
  row. Include the full review scope, `documentId`, `documentVersionId`,
  `documentSlot`, `artifactPurpose`, `resourceId`, `ciphertextVersionId`,
  `keyVersion`, `sealedUploadId`, `frame` and `frameSha256`. Use null
  for key or upload fields where T71 does. Supply the exact frame bytes
  and independently stored frame digest. The helper checks the frame
  marker and version, per-frame and aggregate budgets, and hashes every
  frame byte. It binds the measured frame length and the T21 declared
  page count. The service measures physical pages and checks PDF
  integrity in its authorized processing lane.
- `linkInventory` carries the full review scope and `links`, the complete
  result of a scoped historical read across the supported link profiles.
  Supply an empty list for an unlinked review or one entry with `kind`
  and `originId`. Use the Governance approval revision UUID, posted
  issuance row UUID or pending grant revision UUID for `originId`.
  A missing inventory, duplicate or mixed entries, a scope mismatch
  or a link outside the inventory fails verification.
- `link` is `{ kind: "none" }`, the Governance consent projection
  below or a linked Equity grant projection. Reconcile the chosen link
  and T77 terms with the independent inventory. A complete read must
  establish the absence of a link for an unlinked review.

### Governance consent projection

For `kind: "governance-consent"`, independently resolve these records.
The approval identity consists of `companyId`, `approvalId`, `subjectId`,
`approvalRevisionId` and `approvalRevisionNumber`.

- `binding` is the exact [T56 link](signing-consent-links.md). Include
  the review scope, approval identity, T56 `reviewer` and `directors`
  in declaration order. Each director contains `personId`,
  `contactRecordId`, `contactRevisionId`, `evidenceVersionId`,
  `assignmentId` and `deliveryContactVersionId`.
- `approval` comes from the linked historical T52 row. Include the
  approval identity, `state` of `pending`, `author` and
  `contentCommitment`. `requirements` comes from the exact T55 row.
  Include the approval identity, `sourceMode`, `sourceCount` and the two
  `requiredDirectors` in declaration order, each with `personId`,
  `appointmentId` and `appointmentUpdatedAt`.
- `sources` supplies every T65 source with `companyId`,
  `approvalRevisionId`, `sourceMode`, `documentId` and
  `documentVersionId`. Sealed sources also supply `sealedUploadId`,
  `sealedArtifactVersionId` and `sealedContentBinding`. Use the exact
  protected frame binding for each sealed original. Omit sealed-only
  properties on standard sources.
- `contacts` supplies the two referenced historical T51 rows with
  `companyId`, `personId`, `contactRecordId`, `contactRevisionId`,
  `evidenceVersionId` and the original `state` of `active`.
  The exact protected delivery copies come from T78.

The helper verifies T66 against the independent T52 commitment, requires
the exact source set, and reconciles each director's declaration position,
contact, assignment and delivery version. The T56 reviewer, T77 reviewer
and T52 author have independent authority bindings. A sealed commitment
uses the ciphertext frame and its digest. Sealed plaintext and any digest
of that plaintext stay in the authorized browser.

### Complete version 1 encoding

Hash the UTF-8 bytes of compact JSON with the same scalar rules as the
T78 assignment component. Byte digests use lowercase hexadecimal text.
UTC instants use `YYYY-MM-DDTHH:MM:SS.ffffffZ`, right-padded to six
fractional digits. Project timestamps from the database without a
JavaScript `Date` conversion. The helper accepts UTC `Z` and `+00:00`
representations with zero through six fractional digits.

```text
[
  "opencharter.signing.review", 1,
  [companyId, envelopeId, reviewRevisionId, reviewRevisionNumber, purpose, mode],
  key,
  [reviewer, expiresAt, disclosureVersion, accessLoggingVersion,
    electronicConsentVersion, privateEvidenceRetentionVersion, retentionDays,
    assembler],
  assignmentCommitmentHex,
  [[documentSlot, documentId, documentVersionId, pageCount, original, rendition], ...],
  link
]
```

- Key is `["standard", keyVersion, formatVersion, nonce, ciphertext, tag]`
  with canonical wrap strings, or `["sealed", version, iterations, salt]`.
- Each authority is `[userId, membershipId, membershipUpdatedAt]`.
  Absent terms and an absent assembler use JSON null.
- Each artifact is `[artifactPurpose, resourceId, ciphertextVersionId, keyVersion, sealedUploadId, frameByteLength, frameSha256Hex]`.
  Encode document slots in ascending order, with original before
  rendition in each slot. The frame length includes its 33-byte overhead.
- Link is `["none"]` or
  `["governance-consent", approvalId, subjectId, approvalRevisionId, approvalRevisionNumber, reviewer, author, contentCommitmentHex, directors]`.
  Each director is `[personId, appointmentId, appointmentUpdatedAt, contactRecordId, contactRevisionId, evidenceVersionId, assignmentId, deliveryContactVersionId]`.
  Encode directors in declaration order. T66 binds the full source set
  independently of document order. T79 preserves the review's document
  order. Storage row order is immaterial.

Only bounded plain decoded records and arrays, exact integers, validated
text and native byte views are accepted. The computation is synchronous.
The helper snapshots scalar and record data, checks bounded non-shared
byte spans and returns an owned digest. Keep frames, commitments and
verification details private. Verification returns only success or
`invalid_input` or `commitment_mismatch`. Use the service's fixed failure
response on any failure.

### Complete version 2 encoding for Equity grants

[M4-T237](tasks/M4/M4-T237-signing-grant-commitment.md) implements the
two profiles in [ADR 0060](decisions/0060-signing-grant-handoffs.md) and
the [Equity handoff contract](signing-grants-handoff.md#review-commitment-and-live-checks).
Grant reviews use `purpose: "signing"`, `mode: "standard"` and a null
T77 `consentApprovalRevisionId`. The version 1 bytes and their domain
are preserved for unlinked and Governance reviews.

For a grant, the private input's `link` has `kind`, `binding` and
`coverage`. Pass the independently selected origin as a second
argument to `computeReviewCommitment` or as a third argument to
`verifyReviewCommitment`. That origin has `kind` and `binding`.
Resolve it from the authoritative posted packet and continued ledger
selection or from the frozen pending origin and verified native bytes.
The caller resolves those records and computes their trusted source
digest in the qualified private lane. The commitment helper compares
that typed digest and provenance with the exact reviewed link.

- `binding.scope` is the full review scope. `binding` carries
  `ledgerRevision` as an exact nonnegative PostgreSQL bigint decimal
  string, `cutoff` as a UTC instant with full microsecond precision,
  `sourceReviewer` as a T79 authority and the exact `transactionId`,
  `securityId`, `issuerId`, `stakeholderRowId` and `stakeholderId`.
  Preserve OCF IDs as opaque, nonempty strings up to the M2 OCF
  validation limit of 16,384 UTF-16 code units. The same limit applies
  to the OCF identities in T236 coverage. The four OCF IDs must be
  distinct under the M2 index. The posted issuance and holder must
  reference distinct rows in `ocf_objects`. OCF IDs can share text
  with database UUIDs. UUIDs from separate tables can also share
  text. The tuple binds each identity in its own field.
- `posted-equity-grant` adds `issuanceRowId`, `postingId` and
  `packet` with `schemaVersion: 1`,
  `action: "request_grant_signature"` and the exact `sha256` from
  the reassembled M2 packet. `pending-equity-grant` adds `grantId`,
  `grantRevisionId`, `grantRevisionNumber` and `nativeSourceSha256`
  from the verified original native bytes. Both digests use 64
  lowercase hexadecimal characters.
- Each binding's `sources` has `instrument` and `corporateConsent`,
  each with the exact `documentId` and `documentVersionId`.
  `coverage` is the [T236 selected and authoritative source and
  party projection](signing-grants-handoff.md#validate-linked-source-and-party-coverage).
  It must agree with the independent origin's cutoff, issuer,
  stakeholder and both source references. T236 checks each required
  party's own assignment, signer grant and signature field on the
  exact reviewed instrument version and slot. T79 matches both T71
  artifact rows to that reviewed slot and hashes both frames.

Use version 2 in the same T79 domain and retain the v1 context, key,
terms, assignment commitment and artifact positions. The complete
link tuple is:

```text
Posted:
[kind, ledgerRevision, cutoff, sourceReviewer, issuanceRowId, postingId,
 transactionId, securityId, issuerId, stakeholderRowId, stakeholderId,
 [packetSchemaVersion, packetAction, packetSha256], sources, parties]

Pending:
[kind, ledgerRevision, cutoff, sourceReviewer, grantId, grantRevisionId,
 grantRevisionNumber, transactionId, securityId, issuerId, stakeholderRowId,
 stakeholderId, nativeSourceSha256, sources, parties]
```

`sourceReviewer` is the T79 authority tuple. `sources` and `parties`
are the T236 tuples in instrument-then-consent and assignment UUID
order. Compare the recomputed digest with the independently resolved
T04 row for the same immutable review. The private operation projection
reader accepts only version 1 profiles. Grant verification requires
explicit origin selection and establishes immutable correspondence.
Existing recipient, Governance and preview operation paths deny linked
grants until their authority checks are implemented.

At the live boundary independently check ledger freshness, source
eligibility and release permission, current authority and contact
versions, the authenticated protected mailbox and frame bindings,
the exact human send decision and current signer credentials. Require
the committed verification, consent and signature receipts for each
assignment and the signed fields for the exact instrument version and
slot. Check the independently verified final artifact and authorized
completion receipt before either Equity handoff. Pending candidates
require separate human submission and Equity posting approval. The
posted profile attaches supplemental evidence to its original issuance.

### Prepare, persist and verify

1. In the private Read Committed transaction acquire the company lock and
   applicable membership locks in the established order. Resolve trusted
   authority independently. Freeze the reviewed plan, exact source
   versions, recipient rows, delivery terms and link evidence. Preallocate
   the review GUID and number and all new resource and ciphertext
   identities before preparing frames and protected delivery copies.
2. Compute the commitment before inserting the T04 review. Persist it
   with that review and insert the full immutable resources in the same
   transaction. Follow the T56 and T77 ordering requirements for selecting
   the review and inserting link and terms rows. Resolve the complete
   projections again in fresh statements under the locks. Read the T04
   stored commitment with all five review identity fields into
   `storedReview` as `reviewCommitment`. Verify against the newly
   resolved projections and roll back on failure before publishing the
   review for an administrator's decision.
3. Before every decision and protected effect, resolve the exact review
   independently and repeat full verification against the independently
   read T04 row. Hold the applicable locks through the decision or
   effect, its audit and any idempotency receipt. Missing or changed
   evidence ends use of the review. Create a new review and decision for
   a change to a bound fact. Keep identities and protected frames frozen
   for exact retries and repeat the locked checks.
4. Historical verification uses immutable original evidence and is
   separate from operational eligibility. Require the exact approved
   decision and current actor, reviewer, assembler and linked grants as
   applicable. Check the current review pointer, lifecycle, expiry,
   revocation, source access, contact and appointment eligibility,
   authenticated frame and wrapper opening, and required signer receipts
   at the actual operation. The T77 and T56 current-state lookups, T71
   checks and authorized PDF validation remain required.

T79 uses the Node platform SHA-256 and constant-time digest comparison
and the existing MIT-licensed Zod dependency. The code and docs are
AGPL-3.0-or-later. No configuration settings or dependencies are added.
