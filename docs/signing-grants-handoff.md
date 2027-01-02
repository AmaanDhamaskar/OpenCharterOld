# Two Equity signing handoffs

[ADR 0060](decisions/0060-signing-grant-handoffs.md) specifies two linked
standard signing profiles under [ADR 0027](decisions/0027-signing-boundaries.md).
Completion on a posted grant attaches evidence to its original issuance.
Completion on a pending grant makes one candidate available for an explicit
Equity submission. In both profiles the administrator approves delivery of
the exact immutable signing review. Entry into the Equity ledger requires
the existing separate posting approval.

## Posted grant packet

The existing [packet page](../apps/web/app/(workspace)/equity/grants/packet/[rowId]/page.tsx)
calls `readGrantPacket(companyId, rowId)`. The row ID is `ocf_objects.id`, a
database UUID for the posted issuance. `issuance.record.id` is the OCF
transaction ID and `issuance.record.security_id` is the distinct OCF security
ID. `issuance.record.stakeholder_id` identifies the original holder in OCF.
The server uses `readBoundEquityLedgerWithEvidence` with the verified
non-anonymous user and requires the admin role. It resolves the original
compensation issuance or direct restricted-stock lot as of today in UTC.
A successor, a future issuance and a foreign-company row fail the packet
lookup. A current successor holder can inspect their own authorized
holdings through the existing Equity access paths.

The actual [packet types and operation](../apps/web/lib/equity/grant-packet.ts)
are `GrantPacket`, its internal `ReviewBinding`, and
`GrantSignatureHandoff`. Preserve these source coordinates.

- `GrantPacket` carries `schemaVersion: 1`, `action: "request_grant_signature"`,
  `companyId`, `revision`, `asOf`, issuer and holder IDs and legal names,
  `recipient`, `issuance`, `plan`, `stockClass`, `terms`, `expiresOn`,
  `awardInstallments`, `stockInstallments`, `events` and `restrictedStock`.
  The issuance and linked vesting events carry the exact OCF record with
  `transaction_id`, `transaction_row_id`, `instrument` and `consent`.
  For each evidence kind the existing shape is `{ document_id, document_version_id }`
  or null. Preserve the reviewed versions even when the Vault gains a newer version.
- `ReviewBinding` carries `rowId`, `packetSha256` and `selection`. The selection
  identifies company, actor, membership, exact membership version, role,
  workspace scopes and ledger revision. `packetSha256` is the lowercase
  hexadecimal SHA-256 over the packet's compact UTF-8 JSON with recursively
  sorted object keys and original array order. The packet schema version
  and action are part of that input. Preserve omitted properties and exact
  decimal strings under the existing encoder.
- `considerGrantPacket(binding, form)` requires one valid decision and
  reassembles the packet from a current continuation read at the current
  UTC cutoff. It checks the bound admin grant and digest. Only a complete
  confirmation calls `grantSignatureHandoff` with `action`,
  `idempotencyKey: binding.packetSha256`, `review`, `packet`, `recipient`,
  `document: issuance.instrument` and `corporateConsent: issuance.consent`.
  The [adapter](../apps/web/lib/equity/grant-signature-handoff.ts) currently returns
  `signing_unavailable`. The packet confirmation provides the input for
  signing review. It grants no signing, delivery or posting authority.

Resolve the tenant-local posting, original row and OCF IDs, issuer,
stakeholder row UUID and OCF ID, exact posted revision and source versions
from the current ledger, its company-qualified posting relation and
[posted evidence reader](equity-transaction-sources.md#read-posted-evidence).
The ledger revision and packet cutoff identify the award projection.
The posting reference comes from the authoritative ledger relation.
The M2 handoff itself supplies the issuance row and OCF identities. Reopen
that immutable packet at the frozen cutoff on later uses, check its typed
digest against the original confirmation and require the expected live
ledger revision. Check current authority and source eligibility separately.
The source instrument is the required exact signing PDF. The original
consent is independent corporate evidence. Include it in the reviewed
document set only if explicitly approved and independently releasable.

The M2 recipient has `stakeholderId`, `legalName` and `email` from one
OCF contact. For an individual the name is the original holder's. For an
institution it is the named `primary_contact`. Use these as packet data
and reconcile them against a current authoritative signing binding in that
tenant. Require an independent, administrator-established, versioned
binding of the original stakeholder and named person to one individually
assigned protected mailbox and its authority evidence. A holder account
mapping can corroborate a member's identity. Its [existing grant](holder-mapping.md)
covers holdings access. The contact and authority still require their
own checks. For an institutional grantee, resolve the organization and
the signer's current appointment or specific delegated signing authority
for that organization and instrument. For an issuer signatory, bind the
issuer's authorized person and their current appointment or delegation.
Include the record identity, full version, scope and supporting evidence
version in the review. Reuse the privacy pattern from
[director contacts](signing-contacts.md) with an independently established
grant contact profile. T51 director rows have their own authority scope.
Missing, ambiguous, expired or conflicting bindings leave the grant
review ineligible. Mailbox control, an OCF primary contact and a typed
recipient edit each lack authority to appoint a representative.

After verified standard completion, publish one private append-only
evidence link to the original posted row. Bind its transaction and security
IDs, original posting reference, review and delivery decision, completion
receipt, signed instrument document and version, certificate reference
and trusted journal checkpoint. Keep the existing instrument and consent
links, OCF rows, historical approval, dates and balances as recorded.
Display the signed evidence as a supplemental link in a scoped extension
of the posted evidence view. Leave its existing instrument and consent
fields intact. A historical posting without a signing link continues to
render with its original evidence and missing-evidence states. This path
has zero submissions to `record_equity_proposal`, zero Equity decisions
and zero writes to the OCF ledger.

### Resolve the private posted source

`resolvePostedGrantSigningSource` reopens the confirmed M2 handoff under
a verified non-anonymous user and the exact current administrator
selection. The server caller supplies the original handoff and an
independently retained UTC confirmation cutoff. The frozen UTC day is
the one in the M2 packet. Use the same full cutoff for the independent
source observation. The resolver uses a fresh bound ledger and evidence
read, reassembles the packet at the frozen day and checks both packets
against the original typed digest and idempotency key. The current head
must equal the reviewed revision. The original row can have been posted
at an earlier revision.

Provide the independently resolved posting relation from the private,
company-qualified join of the issuance row and its posting journal
entry. Project the issuance row UUID, its posting foreign key, the
posting journal UUID and revision and the exact OCF transaction and
security IDs. The normal bound ledger projection does not expose the
posting foreign key. Supply the exact Equity instrument and consent
versions from independent authorized Vault reads. Use the pinned
versions even when newer versions exist. The consent remains separate
corporate evidence.

Provide one unambiguous original holder projection retained at private
review preparation and a fresh independent projection for the same
stakeholder row, person, instrument, appointment or delegation, contact
revision, evidence and protected mailbox. Resolve the typed name and
address independently of the OCF contact and compare them exactly to
the M2 packet. The contact revision remains material even when the
address is unchanged. The source result carries opaque holder
coordinates and the posted T237 binding, including the packet digest
and both original source versions. The private service adds the exact
immutable review scope and checks correspondence with the T236 holder,
all required signers and their instrument fields. It separately checks
live appointments, release permission, protected delivery copies and
send approval.

The caller obtains the confirmed handoff, retained cutoff and trusted
observations through the private workflow. Durable confirmation,
posting and contact projection loading and subsequent signing effects
remain service integration work. The packet action continues to return
`signing_unavailable`. The resolver performs authorized reads and
preserves the original posting and evidence. It adds no configuration
or dependencies and uses the existing Node.js SHA-256, MIT-licensed
Zod and pinned [OCF schemas and licence](decisions/0016-ocf-validation.md)
under AGPL-3.0-or-later.

## Pending grant origin and Equity proposal

Create a distinct private pending grant origin after a verified current
Equity proposer explicitly freezes a draft for signing. The origin has
a tenant-scoped stable grant UUID with an immutable revision ID and number,
an exact proposer grant, a source cutoff and an expected ledger revision.
Its issuance OCF transaction ID and security ID are reserved for this
logical grant across its revisions. Its reviewed issuance has no posted row
UUID. For the initial profile use one original option or direct restricted
stock issuance. Require the retained tenant-local issuer, original
stakeholder, class and any plan or vesting references from the bound
ledger. Apply the same holder, issuer and representative checks as for
a posted packet. Bind each party to the exact required signer assignment,
contact revision and protected delivery copy. Only an authorized human
selects recipients and confirms the proposed grant and evidence.

Build this source with [`NativeIssuanceDraft` and `buildNativeIssuanceBytes`](equity-issuance-builders.md)
against the current authorized ledger. Use `kind: "option"` for
`TX_EQUITY_COMPENSATION_ISSUANCE` or `kind: "rsa"` for
`TX_STOCK_ISSUANCE` with `issuance_type: "RSA"`. Preserve its exact source
bytes, OCF transaction and security identifiers, stakeholder, dates, class,
plan, vesting, expiry and consideration or exercise price as applicable.
Amounts remain exact decimal strings or integers. The official OCF
v1.2.1 validators, reference index and `previewEquityPosting` check the
full retained ledger plus batch, deterministic replay, capacity and
authorized evidence. Retain the independent source-byte commitment and
exact ordered pre-sign evidence, including the Vault version pair for
the instrument and the separate consent version. Bind the reviewed
instrument artifact to its source version and the T79 document slot.
Use the draft record for provenance only. Equity continues using the
existing OCF batch and evidence types.

### Prepare the private source

Call `preparePendingGrantSigningSource` from
[the Equity server module](../apps/web/lib/equity/pending-grant-signing-source.ts)
only after a verified human explicitly chooses to prepare the frozen draft.
The request supplies `action: "prepare_pending_grant_signing_source"`, the
company UUID, logical grant UUID and immutable revision UUID and number,
the exact proposer selection, the cutoff, UTF-8 `NativeIssuanceDraft`
bytes, and both Equity evidence links. Supply the instrument first and
the separate consent second, both for the draft's exact transaction ID.
Use the selected Vault versions, including older versions which are still
eligible. An OCF record, a posted row or a projection of grant terms
cannot substitute for the typed native draft.

The trusted server caller supplies the frozen UTC cutoff and two independent
authorized reads. The original read contains the exact Equity selection and
the two independently resolved Vault observations retained at confirmation.
The current read contains a fresh continuation of the same selection, the
complete bound ledger including its posted evidence, and two fresh independent
Vault observations. Use
[`readBoundEquityLedgerWithEvidence`](equity-reading.md#include-authorized-posted-evidence)
and company-qualified, authorized Vault reads under the respective verified
actor and grant. For each evidence kind, resolve the document and exact
version together in that company and project the company, kind, document
and version IDs, Equity scope and nonprivileged state. Build neither
observation from the selected references or from the other observation.
An unavailable or ineligible version leaves the preparation unavailable.
The preparation helper compares these trusted snapshots and does no I/O.

The check requires the same current ledger head, actor, membership,
membership version, role and workspace scopes. An administrator or a
member with Equity scope can prepare one new option or direct RSA. The
existing issuance builder and posting preview check official OCF schemas,
retained references, replay, evidence and capacity. The source includes
the builder's exact bytes, their SHA-256, the ordered pre-sign evidence
and the T237 origin fields. The OCF transaction, security, issuer and
stakeholder IDs preserve their own meanings. The holder's database row UUID
is a separate coordinate. Keep the output private and retain the exact
bytes for later verification. Failures expose only fixed codes.

The workflow that persists or uses this source checks its identities and
eligibility again under the company lock. First verify the exact origin,
current proposer, ledger head and evidence, and check both OCF IDs for
prior proposals, posted issuances and reservations. Bind both IDs to this
logical grant throughout its revisions. T237 supplies the reviewed
instrument slot and party checks. The send decision and the Equity
submission, approval and posting each retain their own transactional checks.

### Complete signing and submit for Equity review

Successful standard completion requires the exact authorized review,
verified signer receipts and the published, independently verified
final instrument. Stage that immutable artifact for an audited,
nonprivileged Equity Vault version under the same company and the live
Vault controls. Resolve the exact version and verify it came from the
standard completion receipt before making the candidate eligible. Retain
the original draft instrument as source provenance. The candidate's
ordered Equity evidence uses the **final signed instrument** version and
the exact reviewed corporate consent version for the same OCF transaction
ID. Retain the review, send decision, signer verification, electronic
consent and signature receipts, completion receipt and trusted journal
checkpoint, certificate, final artifact identity and covered digest in
the private signing link. The M2 evidence array accepts only instrument
and consent links. Carry the signing provenance in a separate immutable
link to that exact proposal and review digest.

#### Prepare the private proposal candidate

`preparePendingGrantEquityCandidate` in
[the Equity server module](../apps/web/lib/equity/pending-grant-equity-candidate.ts)
checks one pending grant from independently authenticated observations.
Supply the retained T273 draft request, the original confirmation reads,
and a fresh, complete bound ledger and authorized Vault reads for the same
Equity proposer. The proposer must still hold the exact membership version
and grant, and the pre-sign instrument and corporate consent versions must
both remain eligible. Retain the T273 origin, native OCF bytes and exact
standard review identity from the frozen grant.

Independently resolve the exact T237 review and its T95 approval to send.
Authenticate the committed signing journal prefix and T249 entries, recheck
the T279 instrument binding and authenticate the T284 manifest digest for
that same attempt, send and prefix. Check the complete reviewed roster
against the live T276 grant contacts, roles, authority and protected delivery
copies. Provide the two scoped roster projections and the UTC time of the
current read. T236 self-authority projects to `authority: null` and requires
a null organization ID. Every institutional representative carries the
exact organization ID and current versioned appointment or delegation,
including its evidence version. The holder role identifies the original
stakeholder and requires an instrument signature. The bound OCF holder row
determines whether self-authority or institutional representation applies.
The issuer role identifies the issuer and requires an authorized
institutional representative. Other roles carry distinct party IDs. The
projection uses
the existing 64-recipient envelope limit and the standard PDF profile's
slots 1 through 8. Replaced contacts or representative authority make the
candidate unavailable. The current roster read can arrive in any order.

Independently authenticate the committed completion, trusted completion
checkpoint and protected certificate. Reopen the complete publication and
match the reviewed instrument slot, committed issuance receipt, protected
artifact and ciphertext version, envelope key version, frame, covered and
file digests. The deposit resolver checks the audited Vault provenance,
current proposer access, Equity scope, nonprivileged PDF media, exact
document and immutable version, completion, issuance receipt, slot, final
protected artifact and verified plaintext file digest. The projection carries
opaque coordinates. Keep decrypted PDFs, addresses and signer receipts in
the existing private custody and verification paths.

Provide the authoritative reservation rows matching the logical grant or
either created OCF identity in the company. Require one active row
for that exact pending revision and both OCF IDs. Check the retained candidate
submission UUID against an independent lookup of the reserved submission
for that candidate and UUID. Require one matching claim linked to the same
completion and proposer. Resolve any prior proposals, postings or duplicate
claims in the authoritative reads before attempting admission. A missing
or ambiguous observation makes the candidate unavailable.

The helper rebuilds the T273 source and matches its bytes and identities
against both the frozen grant and the authenticated completion. Retained
issuer, stakeholder and signing party IDs use the OCF string limit and
preserve their exact values. New transaction and security IDs follow the
native issuance draft constraints. The helper uses the existing OCF
validation and posting preview to reconcile the final signed Vault version
first and the original corporate consent second.
The proposed issuance has a null row ID. The result carries detached native
submission input and separate private provenance. The pre-sign PDF stays
in the provenance. Treat the returned bytes as read-only and use a fresh
candidate check whenever its observations may have changed.

The helper performs no reads or effects. Its inputs come from the private
workflow and its failure code contains no private diagnostics. Production
use requires the authenticated, audited resolvers described above, fresh
checks under the company lock, and the atomic worker and database guards
below. Only the existing isolated submission adapter tests exercise the
candidate's submission. This change uses the existing Node.js, Zod (MIT),
`server-only` (MIT) and pinned OCF v1.2.1 schema licence. Application code
is AGPL-3.0-or-later. There are no new dependencies or configuration.

Show the candidate and exact OCF and evidence changes to a current admin
or Equity-scoped member. Require their explicit submission and a fresh
bound selection at the same reviewed ledger revision. Use
[`submitEquityProposal`](equity-submission.md) with `kind: "native"`,
the exact original OCF bytes, final evidence links and one durable
`submissionId` allocated to this candidate. The authenticated human
selection supplies the submission actor and membership. The signing
service holds its restricted authority and passes the candidate by
opaque internal reference. The signer session stays within its exact signing assignment.

The integration needs an atomic guard in the existing
`record_equity_proposal` transaction for a grant candidate. The guard
resolves the immutable candidate and exact completion independently of the
submitted batch and checks that the reserved submission, company, actor
grant, expected revision, bytes and final evidence agree. Compare the
command's exact source-byte digest at the verified worker boundary and
the resulting batch and evidence again at the database boundary.

Under the same company lock as Equity posting, derive the identities
the batch creates from its exact validated OCF rows. The
[M2 reference index](../packages/equity/src/ocf/reference-index.ts)
registers each new object's `id` (including each transaction ID) and
registers a new security only from the `security_id` on an issuance row
under the [issuance policy](../packages/equity/src/ocf/security-relationships.ts).
Compare those identities with both reserved IDs in that company because
the OCF index disallows collisions between object and security IDs.
On a cancellation or exercise, `security_id` identifies the existing
award. Subject, result and balance references add no created identity.
When a result or balance has a new issuance row in the batch, count the
security ID on that row.

Apply the reservation check to the submitted batch at submission and
to the immutable request batch at approval and posting. Any collision
requires the exact eligible linked candidate, including when a caller
omits a grant reference. Always check a linked request against its
exact candidate, regardless of the reservation check result. A lifecycle
operation that only references a posted award's reserved ID follows the
ordinary native or import path, with normal OCF validation, evidence
review, approval and posting. Bind the proposal's `request_id`, `submission_id`, `expected_revision`,
`batch_sha256` and `review_sha256` to the candidate in the same
transaction as the proposal and audit. A failed comparison, link or
receipt insert rolls back the proposal. This guard and link require a
future implementation. The current Equity API accepts its existing
native submission fields.

Review the committed request at `/equity/review` through
`readBoundPendingEquityProposal` and the exact request and review digest.
Check that the proposal, candidate and evidence reconcile with
[`reconcileTransactionEvidence`](equity-evidence.md), including the null
row ID for the proposed issuance. Require a current administrator's
explicit [`record_equity_decision`](equity-approvals.md#record-a-decision)
for those exact inputs. The review read supplies the display and exact
decision inputs. Approval eligibility is determined again in the
decision transaction.

### Atomic approval

Extend the existing authenticated `record_equity_decision` approval
path. Keep its exact current administrator and proposer grant checks,
active account locks, immutable request and review digest match, single
decision rule and expected ledger revision check. In that same READ
COMMITTED transaction, acquire the existing conflicting company lock
before reading private link state. After lock waits, independently
resolve the tenant-qualified request, reservation, active candidate and
origin revision using the established authority, source and signing lock
order. Require the exact request, submission, batch and review
bindings, a current unretired candidate, reviewed signer contacts and
authority, eligible pinned source and final Vault evidence, and the
verified completion and instrument field evidence. Check live expiry
against fresh database time at the final gate. Resolve all these facts
from authoritative state, including the completion and send decision,
without trusting a candidate projection or eligibility flag from the
browser. Writers that can change eligibility must conflict with these
locks. Hold the locks through the decision, event and audit commit.
If a check fails, leave those three records absent. Apply the guard
whenever the request is linked or creates an identity that collides
with a reserved ID, including direct RPC calls. Preserve the existing rejection checks for requests
at their expected ledger revision.

The worker reads the approved proposal through
`read_approved_equity_proposal`, checks the signed link and reruns the
preview. `commit_equity_posting` remains the only ledger write in this
handoff. Recheck the proposal link, authority, grant origin, final
evidence and expected ledger revision under the existing posting locks.
The posting, approval and evidence must join through the exact request
and review digest. Ordinary legacy proposals and fully posted awards
keep their established read paths.

## Review commitment and live checks

Extend the [T79 strict link discriminator](signing-review-commitment.md#complete-immutable-review)
with `posted-equity-grant` and `pending-equity-grant`. Allocate complete
review encoding version 2 for those two profiles and preserve the
existing `none` and `governance-consent` version 1 encodings and
verification. Keep the T79 domain, key, terms, assignment commitment and
artifact encodings. Select the version and discriminator from the
immutable stored review identity and a complete scoped inventory of link
projections. A linked origin requires its exact kind and row. Reject
absent, mixed, unrecognized or stray links and any grant scope combined
with a Governance link, secure send or sealed mode. A grant leaves
`consentApprovalRevisionId` null. Resolve its corporate consent as
separate Equity source evidence.

Independently load the scoped T04 review, T77 terms, T78 plan and
assignments, T71 artifact set, grant origin and contact and authority
records. Each link binds the same company, envelope, review UUID and
number, purpose and mode as T79. Freeze the strict grant link fields
in this tuple order, using T79's scalar and UTC microsecond conventions.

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

- Encode `sourceReviewer` with the T79 authority tuple. Derive the posted
  fields from the reassembled M2 packet and continued selection. Derive the
  pending fields from the immutable origin, the verified original native
  bytes and their pinned OCF projection. Both use the complete bound
  ledger. Include a source for the reviewed instrument followed by the
  corporate consent. Each contains its kind, document ID, version ID and
  the reviewed document slot or null for evidence only. The exact
  instrument slot must agree with the T79 original, rendition and
  signer-specific grants. If a consent is included in the PDF set,
  apply the same source, artifact and grant checks to its slot.
- Each party tuple carries its reviewed role, issuer or stakeholder
  identity, person identity, organization if applicable, and authority
  kind, record ID, full version and evidence document and version.
  Include the authoritative contact record, revision and evidence version,
  recipient assignment, exact protected delivery contact version and
  the boolean `requiresInstrumentSignature`. Derive that requirement
  from the authoritative party and execution requirements for the
  instrument at review. The holder and each issuer or other signatory
  required to execute the instrument must have it set. It is independent
  of other reviewed PDF grants. Use null only for declared inapplicable fields, such as an organization
  for an individual grantee. Check exact coverage of authoritative
  signatories, unique assignments and mailbox bindings without allowing
  one party's binding to satisfy another party's requirement. Sort
  party tuples by assignment UUID. The T78 commitment separately covers
  routing order, content grants and the protected delivery copies.
  Verify the delivery copy against the authoritative mailbox in the
  qualified private service. Keep the raw address and authority evidence
  in their protected records.
- Require at least one T78 field of kind `signature` for each party
  required to execute the instrument. Join by assignment and the exact
  instrument document ID and version mapped to its reviewed T79 slot.
  Verify that the field belongs to that slot and the party has its
  signer grant. Enforce this before the linked review can be approved
  or sent. A signature placement on a separate consent PDF, a different
  instrument version or another assignment leaves the coverage incomplete.
- Commit the complete v2 projection alongside T04 and verify it against
  fresh reads as in T79. The exact stored T04 commitment also binds the
  [T95 `approve_send` decision](signing-decisions.md) and its T10 event.
  M2 packet confirmation and pending origin review occur before that
  administrator decision. Before the decision, dispatch, code issuance
  and verification, view, consent, signature and finalization, recheck
  the current actor or guest credential, exact grants, selected review,
  source versions, party identities, contacts and authority. Resolve the
  dispatch destination from the approved protected contact version.
  During verification, evidence of mailbox control has the scope of the
  exact assigned role and review.

Require committed verification, electronic consent and signature
receipts bound by company, envelope, review and commitment, assignment,
contact version and principal, with exact journal sequence and consent
reference. Use the [committed history checks](signing-stages.md) and trusted
journal head and count. For each required instrument party, load the
protected field submissions from its exact committed signature receipt
and event. Match the reviewed field IDs and kinds to the assignment,
instrument document ID, version and slot under the same review
commitment. Require a valid committed value for every reviewed
instrument signature placement for that party. An envelope-level
signed stage, a view grant or a signature on another slot leaves the
instrument evidence incomplete. The standard finalizer must use those
verified fields on that slot and bind the result to its issued and
independently verified final artifact. Check the same slot and field
evidence before making either Equity handoff eligible.

Require every signer, the complete verified standard artifact set, its
authorized publication and the independently read completion receipt.
A provider response, browser claim, invitation, agreement to electronic
signing or partial signature set cannot supply completion evidence.
Final artifact and receipt identities bind the completion link and
proposal evidence. The original review stays immutable.

### Validate linked source and party coverage

[M4-T236](tasks/M4/M4-T236-signing-grant-coverage.md) adds the private
`projectGrantSigningCoverage(coverage, assignment)` helper. Supply the
complete T78 assignment input and two independently obtained coverage
projections. Both repeat the company, envelope, immutable review UUID
and number, purpose, mode, cutoff, issuer OCF ID and original
stakeholder OCF ID. The selected projection holds the immutable
review's sources, slot choices and party bindings. The authoritative
projection holds the original two tenant-scoped source references and
the complete tenant-scoped party, execution, contact and delivery
bindings resolved for the exact instrument version at the cutoff.

Map each party to the holder, issuer or another required role. Project
the exact logical party ID, person ID and applicable organization ID.
Use self authority for an individual acting for themselves. Use an
appointment or delegation with its record ID, full UTC version and
evidence document and version for an organizational representative.
Each logical party ID binds one individual or one organization. An
individual has one self binding. Multiple authorized representatives
may sign for the same organization with distinct assignments and
authority records. An issuer signatory requires organizational authority.
The authoritative party projection supplies the instrument reference,
authority expiry when applicable, exact T78 principal and a tenant-unique
opaque mailbox binding identity. Resolve that identity from the protected
records.
The reviewed requirement and authoritative requirement must agree.
Every original holder binding requires an instrument signature.

The helper validates standard signing, exact source/version/slot
correspondence and complete one-to-one party coverage. A required
instrument signer needs both their own grant and their own signature
field on that instrument. The corporate consent stays separate evidence.
It may be evidence-only or explicitly included with the exact version
and a reviewed document grant. Standard grant narrowing remains
available for parties without fields on that document. The helper
rejects privileged or ambiguous source and party projections and
authority expiring at or before the cutoff.

The output consists of frozen source and party tuples. Source order is
instrument followed by corporate consent. Each source tuple contains
kind, document ID, version ID and slot, with null for evidence-only
consent. The party tuple order is role, party ID, person ID,
organization ID, authority kind, authority record ID, authority
version, authority evidence document ID, authority evidence version
ID, contact record ID, contact revision ID, contact evidence version
ID, assignment ID, delivery contact version ID and the instrument
signature requirement. Party tuples sort by assignment UUID. The
output contains opaque identifiers and no mailbox, contact contents,
authority evidence bytes or private diagnostics.

The private service must resolve and verify current source eligibility,
release permission, execution requirements, appointment or delegation,
contact evidence and mailbox control. It must authenticate the
protected delivery copy and check the actual T71 originals and
renditions, the full immutable review commitment, the send decision
and each operation's eligibility. Coverage captures review geometry
and supplies tuples for subsequent v2 encoding. This task adds no
runtime settings or dependencies. It uses the existing MIT-licensed
Zod package under the application’s AGPL-3.0-or-later licence.

### Verify committed instrument fields

Before preparing a standard candidate for either grant profile, verify
the complete [grant receipt prefix](signing-stages.md) against the
independently selected v2 review, link inventory and journal checkpoint.
Use the required parties and instrument slot, document and version from
that same T236 coverage. Read the complete T249 entered-fields rows from
committed, tenant-qualified joins by company, envelope and signature
evidence ID. Project the matching assignment, receipt ID and key version
from the trusted records. Keep the protected wrappers with that exact
frozen prefix.

Check all row identities and sizes before opening any wrapper. Open in
the T218 standard context for the signature evidence ID and validate the
complete submission with T17 for its assignment. Every required party
must have entered each of its reviewed instrument signature fields.
Completing a field on the corporate consent cannot satisfy an instrument
placement. Draw from those exact immutable validated submissions through
the private one-use standard drawing job and the matching reopened
renditions. The private binding covers the review, origin, instrument,
checkpoint, verified receipts and exact committed wrappers. Keep this
binding and the protected material in private signing custody.

### Stage and independently check the grant PDFs

The private grant set path pins the selected origin, v2 review, receipt
history, journal head and ordered PDF slots to the active attempt. For
each slot, it reopens the complete T71 rendition set separately for
writing and readback. Each phase reserves working memory for the review
projection and its encoding, including grant origin and party identifiers,
before authenticating the review. Both phases authenticate the journal
prefix and entered-fields wrappers, then derive the instrument field
binding. A different wrapper changes that binding even when it opens to
the same field values. Standard v1 candidate and set callers continue to
require their original review format.

The established standard writer freezes one blank-seal candidate per
slot. Independent readback checks the PDF profile, exact marks,
coverage and rendered pixels. The set becomes available only after every
slot passes. Its private lease binds the instrument field check and the
ordered candidate evidence to the original attempt, eligible runtime,
deadline and cancellation. The
[version 2 sealing manifest](signing-standard-manifest.md#version-2-grant-encoding)
reloads the authorized attempt and independently checks the origin, exact
source and party coverage, journal, entered fields and ordered candidate
measurements inside that live lease. Resolve the current T276 rows under
the attempt's locks and check the exact reviewed roster in the same lease.
A new contact revision makes the attempt ineligible even if it opens to
the same address. A dedicated digest commits to the complete origin,
source and party tuples within the fixed manifest limit. The posted profile
binds the original issuance and typed packet. The pending profile binds the
frozen grant revision and digest of the original native source bytes.
The service retains an independently verified digest only after the complete
consume succeeds. Keep the later human sealing decision and independent
issuer custody checks separate.

Vault must independently verify the published standard completion and its
exact signed instrument slot before releasing or linking a signed Vault
version. Reauthenticate that version, its tenant, plaintext PDF commitment,
and persistence and publication evidence. Equity must independently reload
the original posted issuance or pending source revision, its exact holder and
consent, and the eligible signed Vault version. Match the frozen source and
instrument field binding before the next authorized handoff. A posted award
adds supplemental evidence to its original issuance. A pending grant still
requires an authorized proposal submission, independent decision and posting.

An independent Equity receipt check must reload and authenticate the same
frozen prefix and T249 rows and recheck them against the binding from the
exact authenticated signing completion. Recheck live ledger, roster,
contact, authority, source eligibility and approval under the applicable
locks. Require the independently verified published standard completion
and the exact eligible signed Vault version before linking evidence or
admitting a candidate. Apply the Vault and Equity authorization checks
under each profile and keep submission, approval and posting separate.

This check uses the existing Node.js runtime and the shared standard
envelope and field validation helpers. It adds no configuration,
dependencies or licence changes.

## Stale inputs, replay and access

- If the ledger revision changes before a new signing effect, completion
  link or Equity submission, stop at the affected boundary. Preserve
  committed signing evidence. A new attempt uses a newly assembled
  posted packet or a new pending origin revision, current evidence and a
  fresh signing review and send decision. Recheck the revision again at
  Equity decision and posting. An already recorded proposal retains
  its original revision and becomes ineligible to post against a new one.
- If a contact is replaced, including by a new version with the same
  address, or if authority or source evidence changes, is withdrawn or
  becomes unavailable, deny the next affected effect. Retire stale
  invitations, challenges and sessions. Require a new review and send
  decision and new signer confirmations if the handoff must restart.
  Another Vault version alone leaves an independently eligible pinned
  version usable. Keep historical receipts without treating them as
  current permission.
- Before pending admission, submission and posting, check the company
  for a posting or prior proposal for the logical grant, or one that
  creates a colliding identity under the reservation rule above.
  Treat a prior proposal as a potential duplicate even if it has a
  different submission UUID.
  Recover only an exact linked proposal with the same signing completion,
  batch, review and evidence. A prior unlinked proposal or different
  signed evidence cannot be adopted or amended. Preserve the original
  proposal and its decision. An undecided predecessor at the current
  ledger revision needs a valid explicit Equity rejection before
  replacement. Use the [stale predecessor transition](#retire-a-stale-predecessor)
  for an undecided linked proposal after ledger drift. Any other
  undecided duplicate keeps blocking if it cannot be rejected. An
  already approved competing request needs manual resolution through
  Equity before a signing-linked submission can proceed. A posted
  transaction ends the pending path.
- Keep either linked Equity profile unavailable in sealed mode. Sealed
  signing receipts can attest to browser-mediated signing of an exact
  protected review. They cannot verify the server-readable final
  instrument required for the Equity Vault and evidence check. Reject
  the linked review before send and reject attempted attachment or
  submission from any sealed completion. Keep ciphertext, passphrases
  and plaintext-derived data in their existing sealed boundaries,
  outside Vault, search, sweeps and Agent history.
- Serialize freshness checks, reservations and effects under the
  [private signing transaction profile](signing-service.md#physical-transaction-profile).
  Acquire the company lock before membership, source and signing rows
  in the established order. Use fresh reads after waits, and share the
  company lock with concurrent grant and evidence changes and Equity
  posting. Keep one completion link per company and original posted
  issuance, one active candidate per company and logical pending grant,
  and one proposal per candidate. Before admitting a replacement,
  require every earlier linked proposal to have an authoritative
  rejection or stale retirement and resolve any other competing
  proposals. Retain each retired candidate and its original proposal
  link as history. Enforce each winner with tenant-qualified uniqueness on the active
  target and completion receipt, plus uniqueness of each candidate's
  submission and request references. Exact retries re-read and match the
  committed result after authorization. Changed identities or evidence
  conflict. Recover an ambiguous outcome before further writes. A
  historical match proves the prior result even after the ledger moves.
  Each new effect still requires current eligibility. Different calls
  can stage artifacts, commit a completion link and submit a proposal
  at different times. Until a stage's authorized durable check succeeds,
  its output stays private and ineligible for the next effect.
- Derive tenant and actor from verified sessions or the private job
  context. Scope every lookup and composite join by company. Use existing
  Equity and Vault authorization for each list, detail and navigation.
  Require applicable signing access for private envelope, certificate
  and signer evidence. Audit sensitive reads and denials with redacted
  references. Browser and guest roles obtain no direct access to the
  signing link store. Require deny-by-default RLS and tests of all four
  operations for every applicable role in any implementing migration.
  Apply strict Zod boundary validation, context-safe output, existing
  hashed expiring credentials, shared encryption helpers and independent
  read authorization at release. Uploaded content supplies data.
  Any Agent effect continues to require its own recorded approval and
  current authority. Keep contact details, source bytes, tokens,
  digests, keys and private diagnostics out of logs and shared URLs.
  [Security checklist](SECURITY.md#5-security-review-checklist-reviewer)

### Retire a stale predecessor

The [M2 decision RPC](../supabase/migrations/20261201003600_active_equity_decisions.sql)
rejects both approval and rejection after the expected ledger revision
changes. A fresh submission must never depend on rejecting that request.
For a linked, undecided predecessor, define an audited retirement of
the active candidate reservation when an authorized Equity proposer
explicitly starts a replacement. Use the same company lock and fresh
tenant-qualified reads as decision and posting. Verify the exact
candidate, proposal, request, review digest and reserved transaction and
security IDs. Require a ledger head strictly greater than the immutable
proposal's expected revision, no decision for that request, and no
posting for the request or creating a colliding identity under the
reservation rule above. Client state, a failed review read, a timeout
or a transient contact or evidence failure cannot establish permanent
revision drift.

Atomically append one retirement keyed by company and predecessor
request, binding the exact candidate and review digest, observed head,
actor and time. Remove only the predecessor's active-candidate claim
and admit the new origin revision in the same transaction. Keep the
company's ID reservation bound to the same logical grant throughout.
Preserve the original proposal, candidate, review and signing evidence
as history and show the prior request as stale in the authorized review
path. A retirement carries no Equity approval or rejection. Decision
and posting must leave the retired request ineligible. A failed check
or audit leaves the claim and histories as they were. Recover an
ambiguous outcome from the committed retirement and replacement
identities before retrying. If a decision or competing posting wins
the lock, reapply the duplicate rules to the observed state.

Use new origin, review, signing completion and submission identities
for the replacement. Rebuild from the fresh ledger, resolve current
evidence and authority, and obtain a new send decision and signatures
before the eligible human submits the replacement. The replacement
retains the logical grant and its originally reserved transaction and
security IDs. It requires its own Equity approval and posting.

## Synthetic verification traces

The following use fictional companies and reserved `.example` mailboxes
with disposable credentials and certificates. The identifiers below are
fixture labels for actual UUIDs and OCF IDs. Exercise independent
database reads after each committed operation. These are acceptance
traces for the future implementation.

1. **Posted award, accepted.** At revision `"12"` of company `A`, post an
   option with OCF transaction `tx-A1`, security `sec-A1` and original
   holder `holder-A1`, with instrument `I/v3` and consent `C/v2`. Use its
   actual issuance row UUID at `/equity/grants/packet/[rowId]` and confirm
   via `considerGrantPacket`. The authoritative binding names the original
   individual and `holder-a@grant.example` at contact revision `7`.
   Independently verify the v1 typed packet digest, the v2 T79 link and
   T95 approval. Drive verification, consent and signature and verify the
   completed standard instrument and receipt. Race two callbacks for
   that receipt and retry once after a lost response. Read the scoped
   posted evidence and reopen the grant packet through
   `readBoundEquityLedgerWithEvidence`. Require one supplemental signed
   link on that row, the original instrument and consent, revision
   `"12"`, the same holdings and zero new proposal or posting rows.
2. **Posted award, denied.** Repeat with the same packet and confirmed
   receipts, then replace authoritative contact revision `7` by
   `8` with the same address before the completion-link transaction
   acquires the lock. Require denial, committed earlier receipts retained
   and zero links. Try a successor row, a corporate primary contact
   without current delegation and the original row UUID under company
   `B`. Require denial in each case. Reopen `/equity/grants` and the authorized
   evidence reader to confirm the original award and both original
   evidence links still resolve for company `A`.
3. **Pending grant, accepted.** At revision `"12"` of company `A`,
   freeze an NSO draft for a different eligible holder with unused IDs
   `tx-A2` and `sec-A2`, exact quantity `"1000"` and USD exercise amount
   `"0.25"`, and existing effective class and plan. Build the exact
   native OCF source and review the original instrument `J/v1` and
   consent `D/v1`. Complete the linked standard envelope under the
   reviewed assignments and obtain the verified signed version `JS/v1`.
   Require one candidate and a ledger still at `"12"`. Have an eligible
   human submit via `submitEquityProposal`. Race two submissions and
   recover through `recoverEquityProposal`. Require one request and the
   same receipt for exact retries. Use `readBoundPendingEquityProposal`
   at `/equity/review` and reconcile the exact transaction evidence.
   Check that `JS/v1` and `D/v1` are present and the transaction has no
   posted row UUID. Confirm the separate Equity approval and execute
   through the existing worker. Read the exact posting receipt, ledger
   revision `"13"` and posted evidence. Require exactly one matching
   issuance, the unchanged exact OCF terms and both reviewed evidence
   links.
4. **Pending grant, denied.** Complete at `"12"`, then post an unrelated
   change advancing the ledger to `"13"` before candidate submission.
   Require the bound read or proposal guard to deny the stale
   submission. The signature history survives, with zero proposals or
   issuance rows for `tx-A2`. Repeat at the original revision with an
   existing unlinked proposal, substitution of `D/v2`, an altered
   exercise price, a missing consent receipt and a sealed completion.
   Require denial in each case and preserve any earlier proposal and
   decision. Race a change that makes an evidence version ineligible
   against submission, then repeat between decision and posting. Require
   the operation to fail when the ineligible change wins. Deny
   cross-tenant proposal access and direct Vault access using the
   signing link by itself.
5. **Two PDFs, instrument coverage denied.** Use the exact instrument
   in slot 1 and optional corporate consent in slot 2. Both the issuer
   and holder must execute the instrument. Give the issuer a signature
   field on slot 1 and the holder a signature field only on slot 2.
   Deny linked review or send even with valid grants to both slots.
   With a valid two-PDF plan, inject a committed-history fixture with
   both signer receipts but only the holder's slot 2 field evidence.
   Also try substituting the holder's field from another assignment
   or instrument version. Require denial at finalization and at the
   independent Equity link check for both origins. Confirm that neither
   a supplemental posted link nor a pending candidate appears.
6. **Approval after the review read, denied.** At revision `"12"`,
   submit a valid linked candidate and read the proposal and evidence
   at `/equity/review`. On a separate connection acquire the company
   lock and supersede the holder contact version. Start the exact
   authenticated `record_equity_decision` approval while it waits.
   Commit the contact update without changing the ledger, admin grant,
   proposal or digest. Require denial after the lock wait and no
   decision, approval event or approval audit. Verify the proposal
   remains and cannot be posted. With the inverse order, allow the
   eligible approval to commit first, then commit the contact update
   and require the posting guard to deny execution.
7. **Undecided stale predecessor, replaced.** Submit a valid linked
   request at revision `"12"` and leave it undecided. Post an unrelated
   change to advance the head to `"13"`. Verify through the existing
   decision entry point that both approval and rejection of the first
   request fail due to revision drift. Start the explicit replacement
   under the company lock. Require one retirement for the original
   request, with its proposal, signing evidence and absent decision
   preserved. Have two connections attempt replacement and require only
   one new active origin revision. After a new review, send approval
   and verified completion at `"13"`, use `submitEquityProposal` with
   a fresh submission ID and the same reserved OCF IDs. Reopen the
   new request through `readBoundPendingEquityProposal`, approve it
   separately and post through the existing worker. Require exactly
   one issuance at revision `"14"`, linked to the fresh instrument and
   consent, and retain the stale request as history. Repeat the
   retirement attempt with an already approved competing predecessor
   and require it to stay blocked for Equity resolution.
8. **Posted option, later cancellation accepted.** Continue trace 3 at
   revision `"13"` with all `"1000"` options still outstanding. Propose
   `TX_EQUITY_COMPENSATION_CANCELLATION` with a fresh transaction ID
   `tx-A3`, a later effective date, `security_id: "sec-A2"`, quantity
   `"1000"`, a fictional reason and the cancellation's own evidence.
   This full cancellation needs no balance issuance. Submit the validated
   native batch through `submitEquityProposal` without a signing link.
   Read it through `readBoundPendingEquityProposal`, record the separate
   administrator approval through `record_equity_decision` and execute
   through the existing worker and `commit_equity_posting`. Require
   revision `"14"`, one cancellation and no remaining options for
   `sec-A2`. Read the original issuance's signed instrument and consent
   through the posted evidence reader and require its signing link and
   original proposal and posting to remain intact.
9. **Reserved identity creation, unlinked batch denied.** At revision
   `"12"` after trace 3 reserves the grant IDs and before it posts,
   attempt an unlinked issuance with transaction ID `tx-A2` and a fresh
   security ID. Repeat with a fresh transaction ID and a new issuance of
   `sec-A2`. Require both submissions to fail, even if the batches
   otherwise pass the M2 preview. In a decision or posting fixture with
   a competing stored request, require the same creation check to deny
   approval or posting without a valid candidate link. Also attempt
   submission using the linked candidate with both reserved IDs changed.
   Require the exact candidate check to deny it even though it avoids
   the reservation collision. Require no new proposal, approval or
   posting from any denied attempt.

Run the existing grant and posting browser tests, T73 evidence and Equity
proposal, decision and posting database tests as regression checks.
Use separate database connections for the two-writer traces, including
commit-response loss and stale-authority ordering. Check authorized and
denied navigation through the existing Equity and Vault routes. Test
that historical T79 version 1 commitments and unsigned historical grants
still verify with their original evidence, and that swapped origins,
wrong versions, swapped or omitted party bindings and a changed reviewed
routing order fail the v2 check. Independent storage row ordering is immaterial.

The private source preparation uses the existing Node.js runtime and
platform SHA-256, Zod and the pinned
[OCF schemas and licence](decisions/0016-ocf-validation.md).
It requires no new configuration or dependencies. Application code uses
the repository's AGPL-3.0-or-later licence. Deployment of the later effects
depends on qualified signing and the existing
[Equity posting configuration](equity-service.md#deployment).
