# Private standard certificate of completion

The private signing service can call `sealStandardCompletionCertificate`
after every required signer has confirmed the reviewed standard envelope
and every final document has passed independent verification. The result
contains an authenticated T07 ciphertext wrapper for the certificate's own
resource and envelope key version. The certificate records the exact T79
review, T231 completion checkpoint, signer evidence, historical seal
identity and completed document set. It has no route or package export.

## Establish the completion snapshot

Resolve the immutable review and stored commitment, the complete T116
receipt pairs, the independently authenticated T10 checkpoint and all
journal rows through that checkpoint. Match the terminal `completed` event
to the separately authenticated completion record, including its sequence,
service principal, review commitment and evidence ID. Use the event's
trusted time. The completed record also supplies the certificate resource
and key version, finalization ID, approved manifest and historically
selected seal identity. Allocate a distinct resource for the certificate.

Load each T43 address attachment by company, envelope, mode, revision,
assignment, signature sequence and evidence ID. Provide exactly one
attachment and the authenticated mailbox verification for each completed
signature. Build the verification projection from the committed T198
finish, its T197 verified flow and its T112 `session_created` receipt for
purpose `sign`, joined by company and operation ID. Include the T198
event sequence and evidence ID, the exact reviewed assignment, principal
and contact version, and the verified mailbox. The certificate checks the
`verified` event against the authenticated prefix using the assignment,
review commitment and evidence reference.

The private `consentReceipt` reader loads the committed T234 receipt by
company and receipt ID from the matched T116 consent and journal event.
Project the selected company, envelope, review, assignment, principal,
contact version, receipt, event sequence and evidence ID from the
authenticated row with its stored `verification_operation_id` as
`verificationOperationId`. The certificate compares that operation with
the T198 operation, including when the assignment and mailbox match more
than one successful verification. The verification operation ID is the
T112 receipt reference within the company.

The helper opens the T79-reviewed delivery copy under the exact T15
contact scope and requires the mailboxes to agree. The address opens
using the T15 signing-evidence scope derived
from the matched signature. Preserve the trusted verification, consent
and signature times, opaque receipt and evidence references, and the
recorded address provenance. A valid `unavailable` observation has a null
address. Missing or unauthentic evidence fails completion.

For linked Governance consent, resolve both protected authoritative
contacts against the exact historical contact revisions, evidence versions
and appointed persons in T79. Supply the protected contact opened by the
existing director-contact helper after the integrating service's T117 live
roster and authority checks. Match each authoritative mailbox to its
reviewed delivery copy and verified mailbox. The certificate retains the
linked approval and the exact director, appointment and contact references.
It also retains the reviewed consent version and evidence retention period
and policy version. Enforce applicable holds and process any disposal
through a separate authorized audit.

## Reconcile the exact documents

Supply the full ordered slot set from the authenticated completion
projection and separately authenticated issuance receipts. Match each
reviewed original and rendition by resource, ciphertext version and
measured frame digest. All slots bind to the same finalization, approved
manifest and historical certificate generation, version, record and leaf.
The T41 comparison requires the exact artifact version and matches the
covered-byte, serialized-token and whole-file SHA-256 measurements.

The private `verifiedPdf` reader supplies the independent observations for
the selected immutable artifact version from the T232 verification path
and the integrating T261 assembly. It must verify the exact retrieved
and authenticated file under the pinned profile, including independent
layout and CMS checks over that same file and a measured leaf fingerprint.
Only verified observations cross this interface. Return unavailable when
the native checks fail or the resulting artifact cannot be matched.
Keep processing under the existing [PDF limits](signing-limits.md).
The comparator verifies the bindings from each trusted source.

## Protect and reopen

The internal v1 encoding uses deterministic UTF-8 JSON, with signer
entries ordered by signature event sequence and document entries by
reviewed slot. The helper bounds the journal at 32,768 events, the slot
and signer sets at the existing signing limits, and the encoded payload
at 256 KiB. It uses the existing `certificate` purpose and the exact
tenant, envelope, immutable review, certificate resource and key version.
The service resolves the authorized envelope key independently. The
helper also borrows the authorized T15 keys or previously opened director
contacts for the exact sensitive resources.

Use `openStandardCompletionCertificate` only in the private certificate
custodian. Supply the same independent historical records and verification
observations to recompute the canonical bytes. The opened ciphertext must
match those bytes exactly. Load the original checkpoint from the committed
completion record and query its prefix even if later export events have
advanced the live head. Both operations return
`invalid_completion_certificate` for malformed, missing, oversized or
mismatched evidence and authentication failures. The helper clears its
temporary plaintext buffers. The caller owns keys and the lifetime of
private strings and projections.

## Publication and scoped export

The integrating publication transaction holds the required authority and
lifecycle locks, rechecks the exact review, human decisions, attempt,
finalization, evidence, live grants and any Governance link, then appends
the completed event. Use the resulting tentative head and count to
construct the certificate in that transaction. Commit the immutable
ordered artifact set, completion record, certificate, checkpoint, required
audits and any authorized exact Governance closure together. Roll back
all staged publication if a check or write fails. Find an uncertain
outcome through the exact durable completion receipt and recheck
authority before recovery. Perform native PDF verification outside the
authority locks and bind its results to the exact staged objects under lock.

Before opening protected contact and address evidence, verify the actor's
current access and commit sensitive-read audits for the exact reviewed
delivery contact, verification record, consent receipt, director contact
and signing evidence resources used for certificate work. Record only opaque
identifiers and the authorized purpose in those audits. Also require the
exact PDF and certificate sensitive-read audits where those resources are
opened. Keep plaintext, wrappers, keys, artifact measurements and parser
errors out of diagnostics. Clear borrowed keys when their owner finishes.

Each later export checks the live actor, role, session, document grant,
purpose, expiry and revocation. For a member export verify the recorded
administrator request for the exact completed versions and permitted
certificate scope. For a recipient export verify the original share and
exact assignment. Verify T41 on the requested artifact, verify the
certificate against its saved completion checkpoint, and commit the scoped
export audit before release. The custodian releases only the permitted
projection through the integrating export, with recipient evidence limited
to the recipient's own assignment. A successful reopen grants no further
access by itself.

This helper adds no configuration, dependencies or licence changes. It
uses the existing Node.js 24 signing helpers and MIT-licensed Zod within
the AGPL-3.0-or-later package. Unit tests reuse the two-director T251
review fixture with synthetic verification records and measured-PDF
projections. The existing T232 native qualification runs the real CMS
and independent PDF checks on both supported Linux architectures.
