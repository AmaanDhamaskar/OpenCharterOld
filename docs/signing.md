# Signing and secure send

M4 proposes built-in signing and viewer-only secure send. A send or share
requires a recorded administrator decision. Signing requires a verified
recipient's own consent and signature confirmation. The built-in provider
carries out those decisions. External adapters remain disabled, and Agent
tools, jobs and history have no authority to approve, send, share, sign,
finalize or export signing material. See [decision 0027](decisions/0027-signing-boundaries.md),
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
  public storage and out of routine backups in plaintext. See
  [envelope encryption](ARCHITECTURE.md#5-encryption).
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
  both modes. See [decision 0035](decisions/0035-signing-metadata.md).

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
   recipient assignments, scope, sequence and the recipient's fields on
   each document. Allow signature, initials, date, text and checkbox fields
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
   Finalize all that signer's assigned PDFs as one confirmation.
   A declined or expired consent, a changed review or missing required
   field prevents that signature.
6. **Finalize and certify.** After the required confirmations commit,
   a private, narrowly authorized finalizer uses only their exact approved
   revision and document set. Check current approval, linked source state,
   revocation, mode and any required director contact bindings before
   issuing the seal and committing completion. In standard mode build
   the final PDFs using the approved sources and accepted fields, seal
   each with the instance certificate and verify each sealed artifact.
   Commit the completed artifact set, finalization and certificate
   references together. The certificate of
   completion binds the envelope and all reviewed and finished document
   commitments to the verified recipients, consent and signature
   receipts, recorded timestamps and IP provenance, instance certificate
   identity and expected event head and count at completion. A later
   access event extends the trail and leaves the completion snapshot
   unchanged.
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

A secure send reviews the same exact document, access and expiry inputs
with viewer assignments and no signature fields. Require the same
administrator share approval, verified guest session and audited access.
It supports permitted views and downloads and a delivery record. It
cannot enter the consent, signing, sealing or Governance completion
paths. For standard viewer-only delivery without download permission,
serve allowed rendered previews and keep original bytes private.
Sealed viewing gives the authorized recipient browser the ability to
decrypt its assigned artifacts. Disclose that a recipient can save
decrypted content. Reject sealed configurations requiring the recipient
never to receive decryptable document bytes.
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

Use neutral signing and secure-send landing routes. Put the invitation
only in a URL fragment. The browser holds it in transient memory and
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

Append send, verification, view, consent, signature, completion, export
and permission changes to the tenant-scoped evidence trail. A database
constraint or trigger prevents alteration and deletion by application
principals. Each event binds event type, sequence, tenant, envelope,
review, principal, trusted UTC time, precise evidence reference and
previous event digest using versioned canonical encoding. Use the
server-observed address at a trusted ingress. Accept forwarded address
information only from configured trusted proxies that replace incoming
forwarding headers. Record provenance and record an unavailable address
as such. Treat browser timestamps and self-reported addresses as inputs.
Keep detailed identity and IP evidence access-controlled and disclose
its purpose and retention. Verify the chain against a trusted expected
head and count preserved with completion evidence. A chain alone cannot
provide an independent anchor for detecting wholesale replacement.
[Event-chain task](tasks/M4/M4-T06-event-chain.md)

Signing evidence applies even when optional viewer analytics are off.
Secure send records operational delivery and audited access under the
same controls. Optional viewer heartbeats, page analytics and engagement
reports follow separately configured notice, tracking, IP truncation and
retention. An analytics purge leaves audit and completion evidence intact.
[Security and viewer privacy](SECURITY.md#3-threats-and-required-controls)

## Sealed mode

An administrator must enable sealed mode and select it for the envelope
before adding content. Take PDFs and any additional content directly into
the trusted browser surface. Encrypt every artifact before upload using
the browser-derived envelope key and bind ciphertext to the intended
artifact and envelope context. Keep original PDFs, field data, rendered
previews and finalized PDFs encrypted. Upload only authenticated
ciphertext, necessary commitments and technical metadata. Never send the passphrase, decryption key or decrypted
bytes to the server or include a server-wrapped copy of the key. Share a
high-entropy passphrase out of band with the approved recipients.

The initial sealed signing profile has one common document access set.
The current administrator and every required signer must be authorized
for the entire source and candidate PDF set. Check the exact plan and
grant versions in the browser before upload and on the server before
accepting ciphertext. Reject disjoint assignments or any narrower
signer grant before inviting anyone or sharing the passphrase. Recheck
the common grants before issuance and each artifact release.
A common document scope grants only the PDFs. Keep private completion
certificate details, other recipients' contact and routing information
and restricted evidence outside the candidate set and its shared key
scope. Keep viewer-only delivery on its own share path and require its
ciphertext and decryption material to respect the reviewed viewer grants.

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

1. After all required signature receipts commit, freeze their evidence
   prefix, including the recorded send decision, consent and the individual
   signature confirmations. The authorized browser checks the encrypted
   input bindings locally, builds the candidate PDFs and prepares their
   signature containers. Add a fresh random marker to each candidate's
   covered bytes and keep it encrypted before export. Pin one immutable
   finalization manifest with version, seal purpose, company, envelope,
   exact review revision and commitment, frozen event head, approved grant
   versions, ordered document slots, covered-byte digests, encrypted
   candidate versions, seal profile, certificate fingerprint and an
   expiring finalization nonce.
2. The current administrator separately authorizes sealing and every
   required signer separately confirms the same exact manifest. Each
   person uses their own authenticated browser session to decrypt and
   check the bindings, recompute the covered-byte digests, and review
   the rendered candidates before explicitly confirming. For ordered
   signing, earlier signers return after the last signature. If their
   prior verification is stale, require a fresh scoped invitation and
   code through the authorized delivery flow. Check finalization
   eligibility and document scope before each release.
   Append the authorized candidate views and confirmations after the
   frozen prefix. A changed candidate, approval, recipient, required
   evidence or certificate requires a fresh finalization with new
   applicable confirmations. A changed reviewed plan also requires a
   fresh send approval.
3. A private certificate operation rechecks the live administrator
   grant, approved revision, exact authenticated confirmations, artifact
   slots and committed sealing authorization under a single finalization
   fence. For each slot, the operation uses only the pinned digest and
   approved PDF signing profile. It constructs the fixed signature
   attributes from committed state. It rejects arbitrary bytes, digests
   outside the authorized set, alternate attributes, cross-envelope
   substitutions and attempts to select the key or algorithm. Scope
   the certificate to the signing service, isolate sealed issuance
   from other key uses, and audit and rate-limit certificate operations.
   Store a recoverable issuance receipt per document and attempt. Keep
   sealed issuance off until this restriction is verified.
4. The browser checks the issuance receipts against the manifest, inserts
   each returned seal into its reserved PDF container, verifies the PDF
   locally and encrypts the final artifacts before uploading them. Bind
   each encrypted final version and reported full-file digest to the
   corresponding issuance receipt. Keep the covered-byte digest, full-file
   digest and ciphertext commitment distinct. Recheck current authority
   and the common grants in the transaction that publishes the complete set.
5. For a sealed export, the recipient browser obtains authenticated
   issuance evidence through the signing service's audited, authorized
   export. It checks that the evidence binds the expected company,
   envelope, exact review revision, finalization and requested document
   slot. After decryption it verifies the PDF signature, coverage and
   certificate trust. Recompute the covered-byte digest and require it
   and the seal certificate fingerprint to match that slot's issuance
   evidence. Use the historically pinned certificate identity after
   certificate replacement. A missing or mismatched binding prevents a
   verified export even when the PDF has a valid instance seal.

The server can attest that a scoped certificate operation signed a
specific browser-reported digest after the intended authorizations.
Only the trusted browser sees the covered bytes. The controls cannot
establish that a compromised browser rendered the right input, showed the
true fields or submitted a digest of the displayed PDF. Protect the
origin and delivered browser code, verify artifact bindings locally,
require human review and disclose this trust assumption before enabling
the feature. Keep sealed tooling and concrete PDF profile choices with
the [PDF tooling task](tasks/M4/M4-T03-pdf-toolchain.md).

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
certificate or an administrator-installed replacement. Preserve the
pinned certificate identity and verification evidence for historical
exports and audit certificate changes. A self-signed setup certificate
requires a separately established trust anchor. Keep sealed mode off
by default and external providers disabled. Keep signing audits on
regardless of optional viewer tracking. This task adds no runtime
configuration, code, dependencies or licence changes. The PDF tooling
task reviews concrete tools, versions, certificate handling and licences.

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
   before a certificate operation. Give two ordered signers grants
   covering both PDFs and assign fields on separate PDFs. Require both
   to review both candidates. Require fresh verification when an earlier
   signer's session expires. Revoke that signer's grant before candidate
   release and require denial. Give those signers disjoint document
   grants in a second plan and require rejection before upload.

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
