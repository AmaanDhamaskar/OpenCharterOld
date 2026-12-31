# Prepare one disclosed document command

[Migration 05760](../supabase/migrations/20261201005760_signing_document_preparation.sql)
records a private preparation for a T230 preview or download. It pins the
exact recipient-local ordinal, reviewed slot, document version, permission
and T71 normalized rendition. The immutable audit also pins the complete
reviewed artifact set in slot order, with the source before the rendition
for each slot. The full set is for private verification. Only the selected
normalized rendition is in scope for the requested preview or download.
Preparation produces zero browser bytes and leaves the T10 journal unchanged.

## Short preparation transaction

1. Admit the original [T230 request](signing-disclosed-requests.md). Keep its
   cookie, tab proof and command proof in the credential worker. Allocate a
   fresh UUIDv4 operation on the authenticated workload. Begin on the
   qualified T113 physical connection at Read Committed.
2. Call `prepare_signing_document` with the tenant, HTTPS origin, proof
   generation, flow, active credential key version, authenticated workload
   principal, purpose (`sign` or `view`), verified session, exclusive
   workload and request deadlines in epoch milliseconds, operation ID,
   and the normalized `{ command, ordinal }` selection. T233 locks the
   live authority in company and exact membership order. It resolves the
   current review, committed T224 disclosure and assigned version, then
   enforces the narrower permission for download. Consent and signature
   commands and viewer escalation fail.
3. Check the exact original request with T229 against the projected
   `locked`, `access`, committed `receipt` and normalized selection.
   Verify T231 against the independent checkpoint, the complete ordered
   T10 chain and authoritative T116 receipt pairs. Require the exact
   assignment to be eligible in `individual-signing` or the secure-send
   viewer to be in `viewer-only`. Use the exact checked review, stored
   T04 commitment and receipt projection. The v1 review profile accepts
   explicitly unlinked reviews and the supported T56/T66 Governance
   consent link. Reject an unsupported, missing or changed link.
4. Call `finish_signing_document_preparation` with the original arguments
   and the original `proofCheck` plus `verified: true`, `eligible: true`,
   the independently verified `review`, `journal`, `link`, `recipient`,
   `stageResult`, `selection` and `disclosureOperationId`. The check
   binds the tenant, principal, flow, session, exact original exchange,
   physical backend, authenticated login, execution role, transaction and
   exclusive deadlines. Finish re-resolves the locked T233 scope and
   checkpoint. It validates the independently resolved T71 complete set,
   recomputes each frame digest and pins the actual byte length and
   verified digest, resource and ciphertext version, exact mode-specific
   key or upload binding and the stored page declaration. No frame
   bytes are returned by either call.
5. Validate the tentative `prepared` response against the original
   operation and selection. It carries the opaque preparation ID, exact
   selection, journal checkpoint, exclusive millisecond deadline and
   bounded ordered artifact metadata. Send `COMMIT` as the next SQL command
   on that same connection, or roll back on denial or cancellation. Confirm
   the commit and idle connection through T113 before opening any
   artifact for this request. The T195 guard blocks unfinished
   preparation. Leave the named deadline and scope trigger deferred
   through commit. Apply any early constraint checks inside the fixed
   finish command. The SQL diagnostics use fixed T87 responses.

The preparation is unique for its tenant and operation ID. T233's company
lock serializes preparation for the same disclosure, command and ordinal
while an earlier preparation is within its exclusive deadline. A confirmed
rollback or expiry permits a new request on the same disclosure with a
fresh operation and current proof verdict. The original preparation stays
immutable and tied to its original exchange. Treat a lost acknowledgement
as an unknown outcome. Resolve it through separately qualified, status-only
recovery on a fresh connection. Abandon the original response and discard
transient material on uncertainty. Each later request needs its own
authorization and preparation.

The existing T229 and T231 helpers consume the authenticated T79 review
inputs. The credential worker needs independently authenticated inputs
from the already authorized review or disclosure path for this phase.
The new SQL call grants no access to obtain those inputs. The worker
adapter must qualify this provenance before activation and fail closed
when it cannot establish it. A prior proof or journal verdict cannot be
carried forward as the current verdict.

## Artifact verification after commit

Use [T88's artifact transfer contract](signing-service.md#artifact-transfer-and-verification).
A future qualified private reader must pin the committed preparation
to the original authenticated exchange, obtain its exact manifest, and
read one immutable frame at a time. Enforce the expected length before
allocation and conversion, decode canonical bounded Base64 and verify the
complete frame digest against the preparation. Each metadata projection
is limited to 64 KiB. Apply the T71 payload limits of 8 MiB for originals,
24 MiB for standard renditions and 16 MiB for sealed renditions, plus 33
frame bytes. Enforce 32 MiB per stage across the set. The largest Base64
reply is 33,554,476 ASCII bytes. Enforce the separate process, scratch,
sandbox and concurrency limits in T88. Keep the reads and rendering
outside the preparation's authority transaction.

Independently resolve the T04 envelope and current review, stored review
commitment, full exact UTC microsecond timestamps, mode and key metadata,
T77 terms, reviewer and applicable retention policy and sealed assembler,
T78 reviewed plan, documents in slot order, assignments, grants and fields,
and both real T71 frames for every reviewed slot. For a Governance consent
link, also resolve the exact approval revision, subject, source requirements
and versions, appointed directors and contact versions, and any sealed
source binding in T56/T65/T66. Verify [T79](signing-review-commitment.md)
against the independently read commitment. Verify the authenticated
journal and receipts against [T231](signing-stages.md#authenticated-journal-progress).
Match the full projections, measured lengths and hashes to the saved
audit, including frames for slots outside the requested recipient grant.
For standard mode authenticate the opened sources against the authorized
Vault versions, lengths and digests and independently measure the opened
PDFs and renditions in the isolated processing lane. For sealed mode the
service measures ciphertext frames and the authorized browser separately
authenticates and measures its opened PDFs in the later release flow.
Treat every mismatch as a failed preparation.

## Later accepting transaction

Before a distinct release, take a fresh qualified Read Committed
transaction under T233 locks. Recheck current authenticated workload,
guest session and proof, exact original preparation and live deadlines,
purpose, assignment, disclosure, review, T231 checkpoint and permission.
Independently remeasure all ordered artifact rows and match the verified
preparation and T04 commitment. A future acceptance must consume the
preparation and commit a one-use T10 access audit for the requested
normalized rendition only. Wait for confirmed commit and recheck
cancellation before starting any response. Stop private reads, rendering
or streaming on cancellation, exclusive expiry or known revocation.
Clear private scratch on all outcomes. Ranges, retries and reconnects
require separate live authorization and audit.

The private invoker functions and forced-RLS audit carry no production
grants. This migration adds no browser or worker entry point and no
configuration, dependencies or licences. The existing signing connection,
key and deadline configuration applies. The repository licence is
AGPL-3.0-or-later.

[T87 diagnostic controls](signing-sql-privacy.md#required-write-boundary) ·
[T113 transaction qualification](signing-transaction.md)
