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
  certificate service controls the instance signing key.

## Review through export

Each effect begins with checked inputs and returns its committed receipt.
Use explicit, accessible confirmations with the exact action and its scope.
Show a pending state until the authoritative receipt confirms an effect.
See the [interaction guide](DESIGN.md#5-interaction).

1. **Draft and review.** Select the precise authorized PDF versions and
   link any approval, instrument or grant proposal and its version. Validate
   the ordered document list, distinct recipient assignments, scope,
   sequence and the recipient's fields on each document. Allow signature,
   initials, date, text and checkbox fields for signing. Show the exact PDF
   previews, field positions, purpose, recipients, expiry, disclosure and
   download policy. Freeze an immutable review that binds these inputs,
   mode, commitments and source versions with a versioned digest. Record
   the reviewer, current grant, review revision and digest. Edits make a
   new review.
2. **Authorize delivery.** The current authenticated administrator
   confirms the exact immutable review and its send or share effect.
   The RPC checks the live session, company, exact grant version,
   source access and expected linked record state. It records the
   administrator, decision, trusted time and exact review digest with
   an audit and an idempotent receipt. Rejection, expiry and changed
   inputs leave delivery unauthorized. A prior Vault, agent, corporate
   or ledger approval cannot authorize this send.
3. **Dispatch.** A scoped worker claims a durable delivery job for a
   specific recipient and approved revision. Immediately before the
   external effect, serialize the state transition and recheck the
   original administrator grant version, exact unexpired decision,
   live source eligibility, mode settings, recipient stage, reservation
   and revocation state. Record the attempt and the authoritative
   handoff outcome by recipient. Delivery acceptance means the configured
   mailer accepted the message. Record mailbox verification separately.
   Email contains a scoped invitation or code and the minimum necessary
   context. Omit attachments and private contents.
4. **Verify guest and audit access.** Redeem a valid invitation and
   verify an independent one-time code sent to the approved address.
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
   recipient session, eligible stage, committed consent and valid field
   assignment. Bind the reviewed inputs, field values or their
   commitments, signer identity, trusted time and IP provenance.
   Finalize all that signer's assigned PDFs as one confirmation.
   A declined or expired consent, a changed review or missing required
   field prevents that signature.
6. **Finalize and certify.** After the required confirmations commit,
   a private, narrowly authorized finalizer uses only their exact approved
   revision and document set. Check current approval, linked source state,
   revocation and mode again before issuing the seal and committing
   completion. In standard mode build the final PDFs using the approved
   sources and accepted fields, seal each with the instance certificate
   and verify each sealed artifact. Commit the completed artifact set,
   finalization and certificate references together. The certificate of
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

Use random invitation credentials of at least 128 bits. Store only
verifiers. Bind them to company, exact envelope revision, recipient,
purpose, expiry and revocation. Use a short-lived, single-use code
bound to that invitation and challenge, with a keyed verifier kept
separate from a database dump, attempt and issuance limits, and
single atomic consumption. Invalidate the old code on replacement.
The server sends a code only to the destination in the approved review.
Respond generically to invalid or unavailable credentials. Replaying
an invitation or code cannot recover a session. Use secure, HTTP-only,
same-site session cookies with a narrow lifetime and CSRF protection
for state changes. Apply equivalent checks to member mutations.
[Guest safeguards](SECURITY.md#3-threats-and-required-controls)

Use a neutral guest landing route with the invitation in a URL fragment
that the browser immediately removes with history replacement before
redeeming it in a private POST. Email link scanning and GET requests have
no effects. A code, session value, recipient address, document identifier
or title never appears in paths, query strings, page titles or resource
URLs. Keep fragments and secret request data out of client errors and
history state. Revalidate and clear sensitive views on browser history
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
previews, finalized PDFs and private completion artifacts encrypted.
Upload only authenticated ciphertext and necessary commitments and
technical metadata. Never send the passphrase, decryption key or decrypted
bytes to the server or include a server-wrapped copy of the key. Share a
high-entropy passphrase out of band with the approved recipients. Where
recipients have distinct document access, keep ciphertext retrieval and
decryption material confined to each approved scope. Refuse a sealed plan
if its key distribution or artifact layout would reveal another
recipient's restricted material.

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

1. After all required signature receipts commit, the authorized
   browser retrieves the exact encrypted inputs, checks the artifact
   bindings locally, assembles the candidate PDFs and prepares each
   PDF's signature container. It computes the digest of each candidate's
   covered PDF byte ranges locally. The administrator reviews the
   rendered candidate against the originally approved inputs and the
   recorded signer confirmations in the trusted browser and explicitly
   confirms that exact set of digests. The server records this sealing
   authorization against the original review and receipt set.
2. A private certificate operation verifies the live administrator
   grant, approved revision, exact authenticated confirmations, artifact
   slots and committed sealing authorization. For each document, it
   accepts only the pinned digest and permitted PDF signing profile
   under a single finalization fence. It constructs the fixed
   signature attributes for that operation from the committed state.
   It rejects arbitrary bytes, digests outside the authorized set,
   alternate attributes, cross-envelope substitutions and attempts to
   select the key or algorithm. Scope the certificate and its use
   policy to the signing service, isolate sealed issuance from other
   key uses, and audit and rate-limit certificate operations. Store
   one recoverable result per document and attempt. Keep sealed issuance
   off until this restriction is verified.
3. The browser inserts the returned certificate signature into the
   reserved PDF container, verifies the PDF locally and encrypts the
   final artifacts before uploading them. It binds the encrypted
   finalized artifacts and reported final file commitments to the
   finalization receipt. Keep the signed byte-range digest, the full
   file digest and the stored ciphertext commitment distinct. The
   recipient verifies the signature, coverage and intended certificate
   trust after decrypting an authorized export.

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
and its exact subject and revision. The administrator reviews the
current director records and two distinct intended director identities
and mailboxes. A verified guest may confirm only the assigned
director's signature. Recheck both recorded identities, assignments
and live source state at completion. A transaction closes only the
bound approval after both valid confirmations and successful sealing.
Commit the closure, envelope and certificate links and completion
receipt together. A duplicate signer, stale roster, changed proposal,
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

1. **Two director confirmations.** Authorize one consent envelope with
   two demo director assignments and drive link and code verification,
   view, explicit electronic consent and signature separately for each.
   After the first receipt the approval stays pending. The second
   completes the envelope and closes only the bound approval. Replay
   each request and check one signature per director and one closure.
   Repeat with a duplicate director, stale roster, revoked session and
   a wrong-company approval and require zero closure.
2. **Verifiable export.** Complete a standard multi-document envelope
   and export its sealed copies and evidence through an audited current
   administrator request. Verify every PDF independently against the
   intended certificate and expected covered content. Change a covered
   byte and require verification failure. Exercise a wrong certificate
   trust anchor, a revoked export grant and a failure sealing one
   document before the full set commits.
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
   Try a digest from another document, changed digest on retry, and
   issuance before confirmations or without the explicit sealing
   approval. Require denial without a certificate operation.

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
- **SIG-8**, **REC-10**, **GOV-3**, **EQ-7** One exact Governance closure,
  linked signing evidence and a separate Equity posting boundary.
  [Linked records](#linked-governance-and-equity-records)
- **SIG-9** Encrypted viewer-only delivery with audited release and
  approved download rights. [Secure send](#multiple-documents-and-secure-send)
- **SIG-10** Built-in provider boundary with external providers disabled
  in M4. [Configuration](#configuration-and-verification)
- **ROLE-3**, **ROLE-4**, **ROLE-5** Company-scoped RPCs and RLS, restricted
  privileged records and committed access and authority evidence.
  [Principals](#principals-and-stored-information) · [Evidence](#guest-credentials-and-evidence-privacy)
