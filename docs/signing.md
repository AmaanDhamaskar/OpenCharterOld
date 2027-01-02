# Signing and secure send

M4 proposes built-in signing and viewer-only secure send. A send or share
requires a recorded administrator decision. Signing requires a verified
recipient's own consent and signature confirmation. The built-in provider
carries out those decisions. External adapters remain disabled, and Agent
tools, jobs and history have no authority to approve, send, share, sign,
finalize or export signing material. See [decision 0027](decisions/0027-signing-boundaries.md),
[proposed sealed finalization decision 0033](decisions/0033-sealed-finalization.md),
[private service and transaction boundary](signing-service.md),
[product requirements](PRODUCT.md#8-signing-and-sending),
[security controls](SECURITY.md#3-threats-and-required-controls) and
[Agent grants](agent-grants.md).

## Principals and stored information

- **Company members.** A live member grant and workspace scope permit
  drafting or reading within the existing source access rules. A current
  administrator approves sends and shares, revokes access and authorizes
  exports. Counsel and administrators retain exclusive access to privileged
  sources. A guest envelope must exclude privileged versions. Where counsel
  clears material for distribution, review the exact separately authorized
  nonprivileged version. Drafting, previews and source reads remain subject
  to the corresponding grants and committed sensitive-read audits.
- **Recipients.** Use a distinct recipient assignment and verified mailbox
  for each signer or viewer. Verification establishes control of the
  designated mailbox. A corporate capacity such as director requires a
  separate authoritative record. A recipient can access only the assigned
  documents and perform the assigned action in the currently eligible stage.
  A guest has no company membership, database credentials or workspace grant.
- **Trusted services.** Private web and worker code use narrowly scoped
  RPCs and storage operations with least privilege. Every call derives its
  actor, purpose and company from an authenticated session or verified
  capability and matches tenant-qualified envelope, recipient and source
  IDs. Browser parameters and uploaded data supply input within that scope.
  Each signing table carries `company_id`, has RLS covering all four
  operations and denies direct access to private tables and objects.
  Reuse the [shared access helpers](ARCHITECTURE.md#4-access-control).
- **Protected data.** PDFs, field values, visible signatures, initials,
  text, filled dates, recipient email addresses and certificate detail
  are private. Standard content and generated artifacts use authenticated
  encryption with a fresh per-envelope key wrapped by the company key.
  The application master key wraps the company key. Store ciphertext,
  wrapped keys and scoped key references. Authorized standard processing
  can hold plaintext and a data key in bounded private process memory and
  deliver released bytes over TLS to the authorized browser. Any isolated
  scratch space must be bounded, access-restricted and cleaned on success
  and failure. Keep originals, intermediates and final artifacts off
  public storage and out of routine backups in plaintext.
  The [standard payload helper](signing-payloads.md) binds sources, field
  records, completed PDFs, certificates and permitted private metadata
  to immutable resources and purposes. See [envelope encryption](ARCHITECTURE.md#5-encryption).
- **Private metadata.** Store only the metadata needed for scoping,
  processing and evidence, including document and actor references,
  commitments, stages, expiry, receipt IDs and event order. Preserve
  protected identity, address and IP evidence in a restricted encrypted
  projection. Use opaque IDs in infrastructure diagnostics. Keep
  credentials, signer content and certificate private keys out of
  receipts, audit identifiers and diagnostics. The delivery service
  sees the destination address needed to send a message. The isolated
  certificate service controls the instance signing key. The internal
  worker metadata helper protects the reviewed recipient mailbox and
  signing-event address evidence under a separate company-key domain in
  both modes. Use that helper for authoritative mailbox and IP
  projections. The standard payload helper's `private-metadata` purpose
  covers other authorized standard records. See
  [decision 0035](decisions/0035-signing-metadata.md).

## Review through export

Each effect begins with checked inputs and returns its committed receipt.
Use explicit, accessible confirmations with the exact action and its scope.
Show a pending state until the authoritative receipt confirms an effect.
See the [interaction guide](DESIGN.md#5-interaction).

1. **Draft and review.** Select the precise authorized PDF versions and
   link any approval, instrument or grant proposal and its version. For a
   Governance consent, include the approval revision's authoritative signer
   requirements and each director's exact assignment and current contact
   revision in the immutable review. Validate document order, distinct
   recipient assignments, sequence, exact version and recipient grants,
   and each signer's own fields. Run the [draft validator](signing-plan.md)
   and [placement check](signing-placement.md) before freezing the review.
   Apply the [PDF limits](signing-pdf.md#isolation-and-bounds) to actual
   files and output. Allow signature, initials, date, text and checkbox fields
   for signing. Show the exact PDF previews, field positions, purpose,
   recipients, expiry, disclosure and download policy. Freeze an immutable
   review that binds these inputs, mode, commitments and source versions
   with a versioned digest. Record the reviewer, current grant, review
   revision and digest. Edits make a new review.
   [Director contact binding](#linked-governance-and-equity-records)
2. **Authorize delivery.** The current authenticated administrator
   confirms the exact immutable review and its send or share effect.
   The RPC checks the live session, company, exact grant version,
   source access, expected linked record state and any required director
   contact bindings. It records the administrator, decision, trusted time
   and exact review digest with an audit and an idempotent receipt.
   Rejection, expiry and changed inputs leave delivery unauthorized.
   A prior Vault, agent, corporate or ledger approval cannot authorize
   this send.
3. **Dispatch.** A scoped worker claims a durable delivery job for a
   specific recipient and approved revision. Immediately before the
   external effect, serialize the state transition and recheck the
   original administrator grant version, exact unexpired decision,
   live source eligibility, mode settings, recipient stage, reservation,
   revocation state and any required director contact binding. Record
   the attempt and the authoritative handoff outcome by recipient.
   Delivery acceptance means the configured mailer accepted the
   message. Record mailbox verification separately.
   Email contains a scoped invitation or code and the minimum necessary
   context. Omit attachments and private contents.
4. **Verify guest and audit access.** After the guest explicitly requests
   a code, validate and redeem the invitation in a private request. Verify
   the independent one-time code sent to the approved address. For a
   Governance signer, recheck the director contact binding before
   issuing or redeeming the code and bind the verified session to it.
   Issue a short-lived, purpose-bound guest session through a mobile-friendly,
   keyboard-accessible flow. For every document
   access, verify the live session and exact assignment, document version,
   stage, source eligibility, expiry and revocation state. Record a
   committed view authorization before releasing any bytes or ciphertext.
   Read receipts bind recipient, document, revision and release scope.
   A committed release records authorization and can precede an
   interrupted transfer. Optional viewing telemetry can report displayed
   pages separately.
5. **Capture consent and signature.** Display the electronic consent
   notice before any signature confirmation and bind its version,
   explicit acceptance, verified recipient, envelope revision and
   assigned document set in the consent receipt. Obtain a separate
   explicit confirmation of the exact completed fields and reviewed
   content. In the signature transaction, require the current
   recipient session, eligible stage, committed consent, valid field
   assignment and any required director contact binding. Bind the
   reviewed inputs, field values or their commitments, signer identity,
   trusted time and IP provenance.
   Record one signature confirmation covering that signer's assigned PDFs
   and own fields. In sealed mode this precedes separate candidate review.
   A declined or expired consent, a changed review or missing required
   field prevents that signature.
6. **Finalize and certify.** After the required confirmations commit,
   a private, narrowly authorized finalizer uses only their exact approved
   revision and document set. Check current approval, linked source state,
   revocation, mode and any required director contact bindings before
   issuing the seal and committing completion. In standard mode build
   the final PDFs using the approved sources and accepted fields, seal
   each with the instance certificate and verify each sealed artifact.
   Sealed mode requires [additional candidate and issuance steps](#seal-the-exact-browser-prepared-pdf).
   Commit the completed artifact set, finalization and certificate
   references together. The private certificate of completion binds
   the envelope and all reviewed and finished document
   commitments to the verified recipients, consent and signature
   receipts, recorded timestamps and IP provenance, instance certificate
   identity and expected event head and count at completion. A later
   access event extends the trail and leaves the completion snapshot
   unchanged. In standard mode use the scoped `certificate` payload.
   In sealed mode the service may project completion metadata from
   committed receipts and digests. Store it in a separate company-protected
   certificate scope whose schema and access checks require implementation.
   ADR 0035's narrow projections protect only the mailbox and IP records.
7. **Export and revoke.** A current administrator explicitly requests
   the exact completed version and certificate for export. Require a
   live session, exact current grant and document scope, and commit the
   export audit before releasing the requested artifacts. A verified
   recipient can download only their assigned completed artifacts and
   permitted evidence under the original share and current state.
   Release a scoped certificate projection to avoid exposing unrelated
   recipients' information. An administrator can revoke an invitation,
   recipient grant or envelope access by a separate confirmed, audited
   decision. Revocation and expiry block subsequent checks, retries
   and releases, including unused sessions and download reservations.
   Previously disclosed artifacts and committed historical evidence
   remain outside that prospective access control.

### Multiple documents and secure send

A recipient sees only their assigned documents and controls only their
assigned fields. In ordered mode, make the next signing stage available
only after the preceding stage's required confirmations commit. An early
link, code or replay cannot bypass that gate. In parallel mode each
signer has an independent eligible assignment. Concurrent submissions
reconcile to one receipt per signer and one finalization. Completion in
either mode requires all required signatures across the whole reviewed
set. A missing or declined signer leaves the envelope incomplete.
Replacing one recipient, file or field requires a new review and approval.
Keep already committed evidence on its original version.

Standard ordered and parallel signing allow narrower grants when each
recipient has at least one exact document-version grant, each document
has a reviewed recipient and each field has its signer's grant.
Document access grants no control over another signer's fields and no
access to their private submissions or evidence.

Standard secure send reviews the exact documents, access and expiry with
viewer assignments and zero signature fields. Require administrator share
approval, verified guest sessions and audited access. Offer permitted
views and downloads and a delivery record. For `preview-only`, serve
authorized rendered previews and keep original bytes private. Viewer-only
delivery has no consent, signing, sealing or Governance completion stage.
Reject viewer-only delivery in the initial sealed profile.
[Rendering and viewer policy](ARCHITECTURE.md#9-documents-rooms-and-analytics)

### Provider boundary

The replaceable adapter carries out the built-in signing or secure-send
operations for an already reviewed and authorized envelope. Its operations
cover delivery handoff, status lookup, revocation, artifact finalization
and recovery of operation receipts. It acts on opaque, tenant-bound
references to recorded operations. The signing service owns the
approval and authority checks for each effect and retry, guest verification,
audited access, consent and signature confirmations, state transitions
and evidence. Adapter outcomes inform reconciliation. A handoff or status
response cannot authorize an effect, establish a signature or approve
Governance closure or ledger posting. The adapter contract excludes raw
credentials, keys, passphrases, document bytes and caller-selected delivery
targets. The built-in adapter is the only enabled implementation in M4.
The typed interface is defined by [M4-T12](tasks/M4/M4-T12-provider-interface.md).

### Retry, revocation and partial outcomes

Serialize competing effects by exact envelope revision and recipient,
and check eligibility again at the transaction or release boundary. Use a
lease or equivalent fence for asynchronous work. A stale worker cannot
record a successful transition. Bind idempotency to tenant, revision,
actor, purpose, operation key and immutable input. An exact authorized
retry recovers the stored result through a scoped status read. A changed
payload with the same key fails. Commit each transition, its audit and
receipt atomically. Fail closed if evidence cannot commit.

Use a durable outbox and a stable per-recipient delivery identity.
Deduplicate retries through the transport when supported. Resolve an
ambiguous handoff against the transport's receipt or authoritative
status before any resend. If no reliable status or deduplication is
available, leave it pending reconciliation and require a freshly
authorized resend. Retire superseded invitations and challenges.
Keep successful recipients separate from failed ones and do not
advance their stages from an ambiguous delivery or response.

Prepare generated artifacts privately under the active finalization
attempt. Expose the complete verified set only after its committed
receipt. A failed document, certificate or linked approval transition
keeps completion unconfirmed. Recovery reuses the same committed
evidence and any already issued exact seal, discarding abandoned staged
artifacts. Check the governing approval state in the same transaction as
its completion link. A competing revocation, source change or expiry
can stop remaining effects. The UI reads per-recipient and completion
receipts before suggesting another action.

### Guest credentials and evidence privacy

Use independent random invitation and session credentials of at least
128 bits. Persist only hashed verifiers for both and restrict them to
the company, exact envelope revision, recipient assignment, purpose,
expiry and revocation state. Verify the signed invitation's scope before
looking up its persisted verifier. Store a keyed verifier for each
short-lived, single-use code, with its key kept outside the database
dump and the verifier bound to the invitation and challenge. Enforce
attempt and issuance limits and atomic code consumption. Invalidate
the old code on replacement. Send a code only to the destination in
the approved review. Respond generically to invalid or unavailable
credentials. Replaying an invitation or code cannot recover a session.
Use secure, HTTP-only, same-site session cookies with a narrow lifetime
and CSRF protection for state changes. Apply equivalent checks to
member mutations.
[Guest safeguards](SECURITY.md#3-threats-and-required-controls)

Use neutral `/s` and `/v` landing routes for signing and secure send.
Put the invitation only in a URL fragment. The browser holds it in transient memory and
immediately removes the fragment with history replacement. After an
explicit guest action such as **Send verification code**, use a private
POST to consume the invitation and record its challenge together.
Page load, script initialization, prefetch and GET requests leave the
invitation and challenge state untouched. A code, session value, recipient address,
document identifier or title never appears in paths, query strings,
page titles or resource URLs. Keep fragments and secret request data
out of client errors and history state.
[URI fragments](https://www.rfc-editor.org/rfc/rfc3986.html#section-3.5) ·
[History replacement](https://html.spec.whatwg.org/multipage/nav-history-apis.html#dom-history-replacestate-dev)

Revalidate and clear sensitive views on browser history
restoration, revoked sessions and session changes. Disable service-worker
storage, CDN or proxy caching and prefetch of sensitive routes. Use
`Cache-Control: no-store`, a no-referrer policy, a strict content security
policy and a guest shell without third-party analytics, scripts or assets.
Disable body and credential capture at the application, proxy and
diagnostic layers. Keep credentials, identifiers, PDF and field contents
and personal evidence out of routine logging, tracing and error reports.

Append send, verification, view, consent, signature, candidate confirmation,
issuance, completion, export and permission events to the tenant-scoped
evidence trail. A database constraint or trigger prevents alteration and
deletion by application principals. Versioned canonical encoding binds
event type, sequence, company, envelope, review, principal, trusted UTC
time, exact evidence reference and previous digest. Verify against an
independently trusted expected head and count.
[Event-chain task](tasks/M4/M4-T06-event-chain.md)

Use one authoritative projection per action. At dispatch and code
issuance resolve the single reviewed delivery contact for the assignment
and recheck any required live authoritative contact revision. Source
recipient identity in consent, confirmation and certificate evidence
from that same reviewed contact and its committed mailbox verification.
For a signing event that requires IP evidence, store a single
`signing-evidence` resource with the bare address observed at direct
ingress or by a configured trusted proxy that replaces incoming
forwarding headers. Record provenance as `direct`, `trusted-proxy` or
`unavailable` with a null address. Resolve the committed event's exact
reference when producing a certificate. Guest input, viewer telemetry
and other events supply no fallback. Resolve, open and disclose only the
permitted projection after a committed sensitive-read audit.
[Private metadata decision](decisions/0035-signing-metadata.md)

Always show **Document access is logged.** before shared-link document
release. Before electronic consent, also show **We record your verified
signing identity, the time and the address observed by the service, when
available, as private signing evidence.** State who may receive the
evidence and its retention period or retention rule. Signing evidence
applies with optional viewer tracking off. Secure send commits delivery
and access audits. Heartbeats and engagement reports follow separately
configured tracking. Truncate analytics IP addresses before storing them
and purge analytics on their own retention schedule.

Retain private signing evidence and certificate projections according to
the company's disclosed signing records retention policy and applicable
holds. Expire guest credentials independently. Purge operational delivery
copies, such as transient routing and mail-job copies of the address,
after their delivery purpose ends. Retain the immutable reviewed contact
snapshot, committed mailbox verification and exact signing-event address
and provenance in the private evidence boundary for the disclosed
retention period and any holds. When the retention policy permits disposal, audit
authorized removal of the private projection, preserve the chain's opaque
references and checkpoints, and report an expired projection as unavailable.
Analytics purges never remove signed-action evidence.
[Security and viewer privacy](SECURITY.md#3-threats-and-required-controls)

## Sealed mode

The private signing server reads `SIGNING_SEALED_INTAKE_ENABLED`. Only the
exact value `1` opts in. The setting defaults to off and stays on the server.
Admission also requires current, independently verified release, browser
isolation, custody and administrator facts for the same deployment,
company, envelope, review revision and single intake attempt. Production release
qualification is still required. The current admission path opens only in
the isolated synthetic confidentiality suite.

A current administrator must explicitly choose sealed mode for a fresh,
empty, unlinked signing draft and acknowledge the sealed-intake warnings
before accepting content. The warning revision `sealed-intake-v1` covers
the common download rights and local retention after revocation, separate
passphrase custody and recovery, browser trust, deployment-visible routing
and evidence metadata, and the absence of automatic Vault, extraction,
search and Agent access. Use native PDFs and the exact T16 shared document
set. The selection records the exact draft revision, validated review and
artifact plan before the first admission. Both sides compare the live draft to
that selection and verify the original and normalized artifact scopes against
the reviewed document slots and source versions. Each slot needs its own
source version. Artifact resource IDs, ciphertext version IDs and original
upload IDs must be unique within their respective sets after UUID
normalization. On each row, the resource and ciphertext version must differ
from each other, the document and its source version. The original upload ID
must differ from all four.

The broker binds the administrator's choice to the initiating page and
admits one content preflight. The page binding lives in memory. The browser
reserves the attempt before preflight and can invoke its content reader once.
The broker requires the same page and attempt before reading the upload body
and rechecks the authorization before passing ciphertext to private storage.
A denial, edit, scope change, expiry, cancellation, navigation or reload
requires a fresh administrator choice with current observations. Committed
attempts reject further uploads before reading their bodies.

Take PDFs and any additional content directly into the trusted browser surface. Encrypt shared document artifacts before
upload using the browser-derived envelope key and bind each to its exact
artifact context. This scope includes original, normalized, candidate and
final PDFs and any persisted shared previews. Upload only authenticated
ciphertext, necessary commitments and technical metadata. Keep the
passphrase, decryption keys and decrypted bytes in authorized browsers.
Share a high-entropy passphrase out of band with the approved recipients.

The initial sealed signing profile has one common document access set.
The current administrator needs live access to all reviewed sources and
the complete candidate set. Every required signer needs an explicit
`preview-and-download` grant for every exact reviewed document version,
regardless of their field assignments. Apply the [document grant validator](https://github.com/AmaanDhamaskar/OpenCharterOld/blob/ead20adafba547de4c2c62598bad0963210c4ff8/docs/signing-grants.md)
and independently check live administrator, source and grant versions in
the browser workflow before upload and on the server before accepting
ciphertext. Reject disjoint or narrower grants, preview-only grants and
viewer-only delivery before upload, invitation or passphrase sharing.
Any later profile with narrower scopes needs separately isolated
artifacts and decryption material. Recheck the common scope on
distribution, issuance, publication, export and retry.

The common scope covers the approved PDFs and visible marks intended
for their recipients. Keep private completion certificate details,
other recipients' contact and routing information and restricted
evidence outside the candidate and its shared key. Release a scoped
private certificate projection under an independently authorized audit.
Exclude raw field submissions, commitment openings and other signer-private
content from shared-key encryption. Restrict each submission to its
signer and the assembler browser designated in the approved review.
Check the designated assembler's live authority before granting access.
Use separate browser-held key material for that signer and assembler,
independent of the shared passphrase, with a distinct authenticated
submission context. Implement and qualify this key scope, context and
authorized key access before enabling sealed finalization. The
`field-submission` purpose available in [ADR 0032](decisions/0032-sealed-browser-crypto.md)
alone does not isolate a submission under the shared passphrase.

Admission must assign sealed handling before any bytes meet a Vault
upload or background ingestion surface. Reject mixed standard and
sealed content and conversion in place. Block all sealed content,
including previews, field values and exported evidence, from automatic
Vault registration, extraction, OCR, conversion services, indexing,
search, embeddings, sweeps, model tools, citations and Agent history.
Enforce the boundary where data is admitted and where jobs, storage
objects and sources are selected. Ordinary readers and workers must
have no sealed artifact access. A linked record may keep opaque
envelope and completion references subject to its own access control.
[Sealed encryption](ARCHITECTURE.md#5-encryption) ·
[M3 evidence restrictions](reviews/M3.md#known-gaps-and-follow-ups)

Authorized delivery services still see routing metadata such as tenant,
envelope and recipient references, destination email, timing, counts,
status, size, key derivation parameters and commitments. Minimize it.
Avoid descriptive names and plaintext fields in storage keys and
diagnostics. Use protected ciphertext commitments for admission and
protect the PDF digests needed by the certificate operation as
sensitive metadata. Visible digest commitments can be compared against
known candidates. The deployment maintains access control, and the
owner separately preserves the passphrase and encrypted files needed
for recovery. Keep an authorized local copy and verify that it opens
with the retained passphrase before relying on archived ciphertext.
Loss of that passphrase can make content unrecoverable. Revocation
cuts off server-mediated access and cannot undo earlier disclosure.

### Seal the exact browser-prepared PDF

1. **Freeze the signature evidence.** After all required individual
   signatures commit, freeze the event prefix by trusted head and count.
   Bind the exact send decision, consent and signature receipts and their
   reviewed source, normalized rendition and field commitments. The
   authorized browser checks these bindings, renders the completed
   documents and prepares the fixed signature reservations. Require
   placement, readability and size checks for every candidate. Blind
   commitments to guessable private inputs and add a fresh random marker
   to each candidate's covered bytes. Pin one immutable manifest for the
   ordered set under the [PDF binding rules](signing-pdf.md#sealed-mode).
2. **Obtain separate confirmations.** Open final review for every
   required signer only after the complete set is pinned. Earlier ordered
   signers return with their exact assignment after the original signing
   stage closes. Issue a fresh attempt-scoped invitation and email code
   through the authorized delivery flow. Replace lost or stale sessions
   through the same flow, checking the bound contact and grant. Retire
   superseded credentials. A signature-stage session cannot enter final
   review. Each signer, in their own verified session, decrypts the
   complete set and independently validates the candidate profile,
   manifest and covered-byte digests. Compare the rendered candidates
   with the pinned normalized review and approved placement plan. Check
   each of the signer's marks against the exact field values bound to
   their earlier committed signature receipt, using only their own
   private submission or retained evidence. Require every signer to
   pass these checks and explicitly confirm the rendered pages. The current
   administrator independently validates and reviews the same set and
   records a separate sealing authorization. Bind each receipt to the
   exact manifest and committed candidate view authorizations. A view,
   earlier signature, verified mailbox or send decision cannot serve as
   a final confirmation.
3. **Authorize issuance.** Append authorized candidate view, verification
   and confirmation events after the frozen prefix. The finalization
   fence checks the immutable prefix and exact referenced receipts. Later
   authorized events extend the chain and preserve that prefix. Require
   valid scoped sessions when recording confirmations. At issuance and
   publication recheck live authority and receipt bindings. Normal
   session expiry after confirmation requires re-verification for later
   access and leaves the committed receipt intact. A revoked assignment
   or invalidated verification stops pending authorization. The
   [private issuer](signing-pdf.md#sealed-mode) accepts only the recorded
   slots and pinned digests.
4. **Recover or replace.** Use one fenced attempt and one durable result
   per slot. Only the private issuer recovers individual staged results and
   receipts on an exact retry. Reject changed inputs and cross-context
   replay. Partial issuance releases no result or receipt to any browser
   and closes no linked approval. While current, resume the same attempt
   and finish its missing slots. Otherwise retire it, retain audited
   history and deny pending results. A changed candidate or certificate
   requires a fresh attempt, fresh candidate confirmations and new sealing
   authorization. Reuse prior signatures only while the reviewed plan
   and consent, source, field, identity and authority bindings still hold.
   Changes to reviewed sources, grants, assignments, linked records or
   required signature inputs need a new review, send decision and
   signatures. Enforce expiry and revocation at the next checked boundary.
5. **Publish and verify.** After every slot is durably staged, the
   service authorizes only the designated assembler browser to retrieve
   the complete result and receipt set under the
   [scoped assembly authorization](signing-pdf.md#manifest-and-issuance).
   That browser embeds the exact issued tokens, verifies each finished
   PDF and encrypts it under its final resource context. Publish the
   full set, issuance references and separately protected completion
   certificate in one transaction after live checks. Recipients receive
   only the committed artifacts and authorized verification evidence.
   Preserve a distinct trusted completion head and count. At export the
   browser matches the covered-byte digest, exact serialized
   `/Contents` token digest and pinned leaf fingerprint to the
   authenticated receipt for the authorized slot. Evaluate whole-file
   match and certificate trust separately under the
   [download contract](signing-pdf.md#bind-each-download-to-authorized-issuance).

Show these warnings before enabling sealed mode and in candidate review.
The server can attest recorded authorization, event order and token
issuance for a browser-reported digest.

- **OpenCharter seals the digest your browser reports. Use your
  deployment's trusted OpenCharter origin. The browser code it delivers
  handles your passphrase and sealed documents. Use a browser you trust
  and review every page and signature field before confirming.** The server
  cannot see the sealed pages, verify what was displayed or establish
  that the supplied digest comes from a PDF or matches the encrypted
  upload.
- **Email verification proves control of the assigned mailbox. Confirm
  only after you have reviewed the complete set.** It establishes neither
  the physical identity of the user nor informed intent.
- **Approved signers can save every document. Keep the passphrase and
  encrypted files for recovery.** Revocation stops future service access.
  Previously saved copies remain available, and the deployment cannot
  recover the passphrase.
- **Verify the downloaded PDF and its issuance receipt before relying on
  the seal. Check certificate trust separately.** The deployment cannot
  compare the downloaded plaintext to the issued token and digest.

## Linked Governance and Equity records

Bind the consent envelope to one pending company Governance approval
and its exact subject, revision and authoritative signer requirements.
For the M4 consent, take the two distinct required director identities
from the Governance approval revision and resolve their current
appointments and person IDs in the [company record](company-record.md#appointment-persistence).
For each person, resolve the active mailbox from a protected,
versioned contact record in the same company that Governance recognizes
as authoritative for signing. An authorized administrator establishes
that binding with independent company evidence before envelope review.
Record the actor, source and contact revision in an access-restricted
audit. Recipient input and draft mailbox edits carry no authority to
establish a contact.
Require a distinct, individually assigned mailbox for each director.

The immutable review binds the company, approval revision, director
appointment and person IDs, contact record and version, exact
recipient assignment and approved mailbox. Protect the address and
contact evidence under the same controls as other signing identity data.
Resolve the mail destination from the bound contact revision at
dispatch and code issuance. Code verification demonstrates control of
that mailbox. The verification, consent and signature receipts bind the
same director, contact revision and recipient assignment to the exact
envelope review. Each director can confirm only their own assignment.

Recheck that binding during send approval, dispatch, guest verification
and subsequent signing access and confirmation, including any sealed
candidate review. The closure transaction re-reads the pending approval,
live source state, required appointments and active contact revisions.
Require the same approval revision and signer requirements. Serialize
these checks with concurrent changes to authority and contact records.
Require both verified signature receipts to match their exact current
bindings and the approved envelope review. Commit closure, envelope and
certificate links and completion receipt together after successful sealing. A contact mismatch, missing or inactive binding,
or any changed contact revision stops the affected pending actions and
leaves the approval open. Retire stale invitations, challenges and
sessions. A replacement contact requires a new review and send decision.
Verify recipients again and collect consent and signatures for that review.
Preserve prior receipts as history. Two current directors outside the approval's
requirements, a duplicate signer, stale roster, changed proposal,
wrong approval or wrong tenant cannot close it. A revoked or expired
incomplete envelope leaves the approval open.

A completed pending grant envelope can produce one linked candidate
transaction proposal against the reviewed grant and expected ledger
revision. Carry its original terms, authorized parties, instrument and
consent commitments and signing receipts. Treat this as evidence for
an eligible human's separate Equity submission. If an immutable Equity
proposal already exists, preserve its inputs and prior decision. Submit
a fresh review when signing changes the evidence used for posting.
A current administrator must separately approve the exact posting,
and the existing authorized posting service validates the batch and
rechecks the ledger revision and evidence at execution.

The M2 handoff instead prepares a packet for the original **already
posted** award. M4 rechecks the handoff's exact authorized award
revision, original holder, recipient, instrument and consent, then
records the separate signing send decision. Completion links the signed
packet as evidence on that exact award. It creates no new issuance
candidate. Idempotent completion prevents duplicate links or candidates
for either flow. Signing has no direct ledger write. Preserve the
company-scoped document → transaction or candidate → approval →
envelope evidence links. Recheck access on every navigation.
[M2 packet](grants.md#draft-grant-packets) ·
[Equity decision and posting handoff](equity-approvals.md#posting-handoff)

## Configuration and verification

The proposal uses the built-in provider with a configured mail transport
and deployment-managed certificate. The instance may use its setup
certificate or a replacement that only the deployment owner can
install and activate. The envelope administrator separately authorizes
sealing the exact candidate set using the pinned active certificate.
Preserve the pinned certificate identity and verification evidence for
historical exports and audit certificate changes. A self-signed setup certificate
requires a separately established trust anchor. Keep sealed mode off
by default and external providers disabled. Keep signing audits on
regardless of optional viewer tracking. The private sealed intake setting and its policy add no dependencies or
licence changes. The PDF tooling task reviews concrete tools, versions,
certificate handling and licences.

Test the four [M4 exit assertions](ROADMAP.md#m4-signing-owner-review)
with synthetic users, disposable certificates and isolated mail and
database services.

1. **Two director confirmations.** Create one pending approval that
   requires two named demo directors with current authoritative contact
   records and authorize their exact consent envelope. Drive link and
   code verification, view, explicit consent
   and signature separately for each. After the first receipt the
   approval stays pending. After the second receipt and successful
   sealing, completion closes only the bound approval. Replay each
   request and check one signature per director and one closure.
   Substitute two other current directors with otherwise valid
   verified assignments and confirmations. Require the closure check
   to reject them and leave the approval pending. Swap the two
   directors' mailboxes in a draft and require rejection before send.
   Check that otherwise valid verification and signature receipts
   bound to the other director's contact cannot close the approval.
   Replace a contact after send approval and require denial at dispatch.
   Test a contact change after invitation dispatch and another after code
   issuance. Require denial at the next verification step in each case.
   Repeat after both signatures and race the contact update with closure.
   If the contact change commits first, require closure to fail, including
   when the mailbox value stays the same in a newer contact revision. In each denied case, assert that the approval
   stays pending and no completion links commit. Also require zero
   closure for a duplicate director, stale roster, changed approval
   signer requirements, revoked session or wrong-company approval.
2. **Verifiable export.** Complete a standard multi-document envelope
   and export its sealed copies and evidence through an audited current
   administrator request. Verify every PDF independently against the
   intended certificate and expected covered content. Change a covered
   byte and require verification failure. Exercise a wrong certificate
   trust anchor, a revoked export grant and a failure sealing one
   document before the full set commits. For a sealed export, substitute
   a cryptographically valid PDF sealed by the same instance for another
   slot of the same envelope, then for a slot of another envelope.
   Require the recipient browser to reject each against the authorized
   issuance evidence.
3. **Detect altered evidence.** Export the ordered evidence after sending,
   viewing, consenting and signing. Verify it against the captured
   trusted head and count. Verify the live append-only protections,
   then change one copied view or consent event and require failure.
   Repeat with a truncated tail and a cross-tenant event.
4. **Sealed confidentiality.** Use a synthetic PDF with a content marker,
   a high-entropy passphrase and two isolated browser sessions. Inspect
   the upload, database and artifact store using the database and
   deployment master key and require no plaintext marker or recoverable
   envelope key. Check Vault, extraction, search, embeddings and Agent
   history for zero sealed results. Verify the approved export in the
   recipient browser with the correct passphrase and deny a wrong one.
   Try a digest from another document, a changed digest on retry, and
   issuance without the separate administrator authorization or any
   required signer's final candidate confirmation. Require denial
   before a certificate operation. Follow the
   [two-signer test](decisions/0033-sealed-finalization.md#two-signer-acceptance-case)
   for the ordered return, partial issuance and denied alternatives.

Load the guest link in a JavaScript-enabled scanner that executes the
landing page without taking the explicit action. Verify that the
invitation remains unused, no challenge or code is issued and no mail
is queued. Continue in a recipient browser and verify that the explicit
action starts one redemption and challenge.

Also exercise ordered early access, parallel completion races, viewer-only
denials, single-use code and receipt replay, expiry during release,
revocation during dispatch, lost mail and worker responses, private
browser history restoration and unauthorized role or tenant access to
every RPC and storage path. Test that signing evidence persists when
viewer analytics are disabled. Seed no real signers or company data,
and keep live models outside hosted verification.
[Testing strategy](ARCHITECTURE.md#13-testing-strategy) ·
[Security review checklist](SECURITY.md#5-security-review-checklist-reviewer)

### Hosted invitation and guest database checks

The `verify` workspace runs `bash scripts/db/agent_run_authority_race.sh --signing-invitation-claims`
on the network-free disposable PostgreSQL instance. The suite tests the
cross-company invitation lease and rollback, redemption and first-code delivery,
dispatch and settlement, code rotation and verification, guest logout and
receipt recovery, the post-verification notice audit and worker exchange,
and the director signing and standard finalization journey.

The workflow runs the complete step once with a 14-minute limit within the
35-minute workspace job. The cross-company case still holds the competing
transaction for five seconds to cross the invitation lease boundary. The
suite retains its clock controls, PostgreSQL limits, per-operation timeouts,
assertions and cleanup. This CI configuration requires no runtime settings,
dependencies or licence changes.

Earlier measurements cover the invitation and post-verification notice cases.

| Verify run | Workspace attempt | Invitation step | Elapsed |
| --- | --- | --- | --- |
| [T225](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52860937376) | 1 | Failed at the three-minute step cap | 185 s |
| [T225](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52860937376) | 2 | Passed | 172 s |
| [T225](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52860937376) | 3, independent review rerun | Failed at the three-minute step cap | 185 s |
| [T225](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52860937376) | 4 | Passed | 168 s |
| [T238](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52863937651) | 1 | Failed at the three-minute step cap | 185 s |
| [T238](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52863937651) | 2 | Passed | 168 s |
| [T238](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52863937651) | 3 | Passed | 170 s |

The completed T225 attempts left under 15 seconds of margin at the
three-minute cap. The subsequent six-minute cap gave the slowest completed
attempt in that table 188 seconds of margin.

The expanded director and publication checks produced these hosted timings.

| Verify run | Workspace attempt | Invitation step | Elapsed |
| --- | --- | --- | --- |
| [T253](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/53175854462/job/164668174560) | 1 | Passed with the committed director journey | 339 s |
| [T253](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/53175854462/job/164678690913) | 2 | Passed with the committed director journey | 314 s |
| [T262](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/53284945250/job/165025142148) | 2 | Failed at the nine-minute step cap | 553 s |
| [T262](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/53284945250/job/165030674378) | 3 | Failed at the nine-minute step cap | 553 s |

Elapsed times are rounded from GitHub Actions timestamps and include runner
cancellation on timeout. Both T262 attempts skipped the subsequent database
and browser checks. The table records elapsed time to cancellation for those
attempts.

The budget projects from the slower completed T253 step (339 seconds). It
allows 195 seconds for T262's committed publication process and 70 seconds
for the separate post-publication SQL invocation, using their existing hard
limits. Another 150 seconds is reserved for additional committed cases,
including unlinked publication and administrator export. That projects to
754 seconds and leaves 86 seconds within the 14-minute step for teardown and
runner variation. In the slower T253 attempt the rest of the workspace job
took 1,130 seconds. That duration plus the full 14-minute step leaves 130
seconds of margin in the 35-minute job.

### Fourteen-minute verification

PR #686's first three attempts exercised the baseline director journey.
The T262 publication cases were outside this PR's test scope.

| Workspace attempt | Invitation step | Database and browser step |
| --- | --- | --- |
| [1](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/53291846055/attempts/1) | Passed in 385 s | Passed in 530 s |
| [2](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/53291846055/job/165046124194) | Passed in 421 s | Failed in 598 s |
| [3](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/53291846055/job/165054406995) | Failed in 387 s | Skipped |

The first workspace attempt passed in 1,406 seconds. The two reruns
failed at separate assertions.

- Attempt 2 reached the isolated database and browser step. After submitting
  the closure proposal, the five-second Playwright visibility assertion
  for `Proposal pending approval.` at
  `apps/web/e2e/closure-proposal.vault-worker.spec.ts:353` found no matching
  element. The assertion identifies the missing confirmation on the page.
  [Workspace attempt 2](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/53291846055/job/165046124194)
- Attempt 3 stopped during the signed-director replay setup at
  `packages/signing/src/guest-verification/isolated-exchange.ts:774`. Setup
  recomputed `authorityExpiresAt` as `Date.now() + 60_000` while reusing the
  original fixture bundle. The guard at line 502 requires that the new
  authority expiry precede the original bundle expiry. It failed before the
  replay assertion, after 387 of the 840 seconds available to the step.
  [Workspace attempt 3](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/53291846055/job/165054406995)

Using the measured 421-second baseline in the same projection adds
415 seconds for T262 (195 + 70 + 150), for a projected 836 seconds and
four seconds of step margin. The first workspace attempt spent 1,021
seconds outside the invitation step. Holding that time constant and
allowing the full 840 seconds would leave 239 seconds of workspace
margin. These projections use timings from different attempts.
Measure the integrated invitation and workspace times on PR #683.
[T262 integration](https://github.com/AmaanDhamaskar/OpenCharterOld/pull/683)

The `workspace source and manifests respect the agent import boundary` test
exceeded Vitest's five-second default on two hosted runs. The full scan now
has a 15-second per-test timeout to allow for hosted runner load. Run the
scan and its boundary fixtures with `pnpm test scripts/agent-import-boundary.test.ts`.
[5,317 ms timeout](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/53152638352/job/164603538318) ·
[5,444 ms timeout](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/53154816831/job/164601943481)

## Requirement trace

- **SIG-1** Immutable multi-PDF review, five assigned field types and
  ordered or parallel completion. [Review through export](#review-through-export)
- **SIG-2** Account-free mobile guest session with an emailed invitation,
  separate one-time code and per-access rechecks. [Guest credentials](#guest-credentials-and-evidence-privacy)
- **SIG-3** Versioned electronic consent receipt before a separate exact
  signature confirmation. [Review through export](#review-through-export)
- **SIG-4** Authenticated at-rest encryption with a fresh wrapped key
  per standard envelope. [Principals and stored information](#principals-and-stored-information)
- **SIG-5** Direct browser encryption, scoped ciphertext and separately
  distributed passphrase. [Sealed mode](#sealed-mode)
- **SIG-6** Instance digital seal per PDF and independent export
  verification. [Finalization](#review-through-export) · [Sealed PDF](#seal-the-exact-browser-prepared-pdf)
- **SIG-7** Committed, hash-chained evidence with trusted actor, time and
  IP provenance, and a scoped completion certificate. [Evidence privacy](#guest-credentials-and-evidence-privacy)
- **SIG-8**, **REC-10**, **GOV-3**, **EQ-7** One exact Governance closure
  bound to the required directors and their current verified contacts,
  linked signing evidence and a separate Equity posting boundary.
  [Linked records](#linked-governance-and-equity-records)
- **SIG-9** Encrypted viewer-only delivery with audited release and
  approved download rights. [Secure send](#multiple-documents-and-secure-send)
- **SIG-10** Replaceable adapter for authorized delivery, status,
  revocation, finalization and receipt recovery. The service retains
  authority and evidence. External providers stay disabled in M4.
  [Provider boundary](#provider-boundary)
- **ROLE-3**, **ROLE-4**, **ROLE-5** Company-scoped RPCs and RLS, restricted
  privileged records and committed access and authority evidence.
  [Principals](#principals-and-stored-information) · [Evidence](#guest-credentials-and-evidence-privacy)
- **FR-20** Mandatory shared-link notice, configurable optional tracking
  and truncated IP storage for analytics.
  [Evidence and analytics](#guest-credentials-and-evidence-privacy)
