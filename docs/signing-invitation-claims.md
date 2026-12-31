# Initial invitation preparation claims

T129 records an append-only lease history for the generation-one
[invitation intents](signing-invitation-intents.md). Each row belongs to
one exact tenant and intent operation. That reference binds the immutable
T95 decision and exact reviewed recipient, with the T77 terms and any
applicable T56 consent link. A claim stores its unique command UUID, exact
worker instance UUID, fence and database timestamps. The table stores
opaque references and lease metadata. It carries no protected inputs.

## Lease admission

The owner-only insert boundary calls T141's private invoker function
`opencharter_private.lock_initial_signing_invitation_eligibility`. The
function requires Read Committed and locks the company in a separate
statement before reading protected state. It locks the union of the
decision authorizer, reviewer, assembler and applicable consent grants in
membership ID order through commit. Fresh reads recheck the exact
identities, administrator roles and full grant versions. Same-role and
same-scope membership updates invalidate the stored evidence. The function
also locks the applicable Auth accounts in user ID order. Every required
account must remain present, active and non-anonymous.

The function binds the exact generation-one intent to the T95 positive
decision and corresponding authorization journal event. The T77 lookup
checks the selected review and expiry and reuses T56's pinned consent,
appointment, contact and source checks when applicable. After the envelope
and review locks, the function locks the exact recipient assignment and
rechecks the assignment, role and reviewed contact version against the
current `reviewed` selection. An approved signing review admits parallel
signer assignments or the first serial signer slot. An approved secure-send
review admits parallel viewer assignments. A later serial slot requires
committed signature receipts for every earlier required slot.

Claim admission supplies the claim command and fence so the shared
function checks command reuse and reads the newest lease before sampling
wall time and rechecking the live accounts. The existing statement-end
trigger still checks the resulting deadline after all blocking insert
checks.

After the locks and the history lookup, trusted database wall time sets
`claimed_at` and a deadline no later than five seconds later or the
authorization expiry, whichever comes first. A claim requires strictly
positive remaining time. The insert rechecks the deadline after its
blocking checks, including the global command uniqueness check. If the
lease has expired, the insert fails with the fixed invalid-claim error
and leaves no history row or command reservation. The first fence is one.
A successor needs the
exact next fence and a fresh command, and may start at or after the current
lease's expiry. A lease is live only while database time is strictly before
its deadline. Each claim uses an immutable worker instance and fence.
Takeover preserves all earlier rows, and an earlier fence cannot be
renewed.

[Private service lock order](signing-service.md) · [Review terms](signing-review-terms.md)

## Recovery and activation gates

A command UUID is reserved across all tenants after commit. A repeated
insert fails, including an exact replay. An uncertain commit requires
a fresh qualified T88 transaction serialized on the same company and
operation. Reauthorize the request and compare the original company,
intent, command, worker instance and fence. An exact committed match
recovers the original timestamps as history. Changed inputs fail closed.
If the row is absent after the original transaction has resolved, repeat
the same command only after fresh eligibility checks. A recovered claim
can support a later operation only when the same worker instance still
owns the newest fence, the lease is live and authoritative eligibility
is rechecked under the locks.

This migration installs inert storage with forced deny RLS and explicit
revokes for browser, shared worker and authenticator roles. Activation
requires the qualified T88 workload identity, per-operation SQL context
and exact live authority checks. A qualified writer must independently
reconstruct the T79 review commitment, verify live source versions and
T16 access grants, deployment state, current stage and any required
protected mailbox binding. A lease row by itself conveys no right to
prepare, issue, dispatch or release anything.

## Closing the initial claim

T142 records one immutable result per generation-one intent. The result
binds the exact tenant, intent, claim command, worker instance and fence.
A separate closure command UUID is globally unique. Trusted database
time stamps the receipt. Only the current worker with the latest live
lease can record either an issued result or a terminal pre-issuance
outcome. The terminal outcomes are `cancelled`, `ineligible` and
`preparation_failed`. They carry no credential or dispatch deadline.

The private invoker issuer receives the prepared credential scope and
verifier from the future qualified issuer. T141 takes the T88 locks and
rechecks the positive decision, exact grant versions, active accounts,
current review terms and eligible assignment. The expiry must be within
24 hours of issuance and no later than the exclusive review deadline.
PostgreSQL inserts a fresh T34 invitation and the closure in one
statement. The closure identifies the credential only by its opaque T118
issuance UUID. Reciprocal tenant-qualified references require the
credential to carry the same initial intent and closure command from its
creation. Existing invitations keep their original shape.

The company lock serializes closure and claim admission. Each write
checks closure after obtaining the lock. Statement-end validation checks
the latest fence, worker and lease after the inserts and blocking
constraints. Issuance and the optional dispatch deadline must still be
live at that check. The deadline is at most 30 seconds from issuance and
is also bounded by the credential, review and current lease deadlines.
A late or conflicting write rolls back both inserts and returns fixed
T87 diagnostics. A committed closure permanently prevents new claims,
including after loss of credential custody, lease expiry or credential
expiry. Any replacement requires a separately authorized operation.

After an uncertain commit, use a fresh qualified T88 session and
reauthorize outcome recovery. Serialize on the same company and compare
the original tenant, intent, claim command, worker, fence, closure
command and intended result. Match the recorded issuance reference and
deadline for the issued outcome. Return only the exact confirmed receipt
under that authority. An absent or mismatched receipt stops the effect
until the original transaction outcome is known. A confirmed rollback
permits a retry only with fresh eligibility and the live exact claim.

The new storage uses forced deny RLS and all application identities lack
execution access. Activation still requires the qualified T88 workload
and per-operation authorization, independently reconstructed T79 review
commitment, current source and T16 document access checks, deployment
state and protected mailbox provenance. The live transaction must also
commit required audit and custody evidence. T98 dispatch requires fresh
locked authority, stage, recipient, credential and lease checks, exact
confirmed outcome, original live custody and a separately authorized
single-use dispatch marker before any network effect.

The pinned, network-free PostgreSQL race test observes one tenant waiting
on another tenant's uncommitted command. It holds that transaction through
the full lease window, rolls it back and verifies that the waiter rejects
the expired claim and can retry the same command with a fresh lease.

## Ordered signature progression

T250 applies the same serial eligibility check to initial claim admission,
credential issuance and dispatch. Under the existing T51 and T141 locks, it
selects the current reviewed assignment and matches the complete predecessor
prefix. Each predecessor supplies a T249 signature, its earlier T234 consent,
the linked T10 events and the exact evidence and assignment. The receipt
sequence must follow the reviewed T116 order, and the consent and signature
must come from earlier transactions. The first signer has an empty prefix.
The next signer becomes eligible only after every preceding signature commits.

The T88 entry point first authenticates the workload and authorizes the exact
operation. The writable setting carries no authority. Ignore any caller-supplied
setting and clear it before each serial claim, issuance, dispatch, redemption
or pending-code effect that uses T141. On the qualified private connection,
lock the company before independently
authenticating the T79 review, T10 checkpoint and T116 receipts. Run T231 on
that snapshot. Only an individual-signing result that selects the intent's
assignment may proceed. Bind the closed result to the same physical
transaction with `set_config('opencharter.signing_invitation_progress', …, true)`.
Supply the `operationId`, `assignmentId`, `stage`, `review`, `journal` and
`signatures` from the verified scope and result. The `transaction` object
contains the current `xid` as text, `backendPid`, `loginRole` and
`executionRole`. The private executor owns this transient frame. T141
compares it with the locked database facts and rejects missing, stale or
partial progress. Each effect checks current authority and runs a fresh
verification, including issuance in the same transaction as the claim.

Keep the separate checks for preparation, dispatch recovery, live custody
and the first SMTP call. Each guest command separately checks its current
authorization, original notice, account or credential state, expiry, review
and document grant as applicable. The T206 verified-session check validates
the same receipt prefix and the exact original session. It permits T249's
terminal recheck of that session's tentative receipt without making the
receipt eligible for invitation admission. Revocation or supersession stops
further effects. After signing, recovery under current T206 authority returns
the exact retained T249 receipt and its original checkpoint even after later
signatures advance the stage. Completion, sealed candidates, approval
closure and ledger effects each require their own authorized transaction.

The disposable PostgreSQL exchange uses synthetic data and the T266 split
guest roles. Both signers use invitations, codes, verified notices, separate
consent and signature commands. It observes the next claim waiting on an
uncommitted signature, rolls back the signature and verifies denial. After
separate commits, it verifies the exact two signed receipt pairs, one
invitation lifecycle per assignment and recovery of the earlier receipt.

The migration adds no deployment settings or dependencies. The existing
AGPL-3.0-or-later licence applies.

## Recording the first dispatch attempt

T147 records one immutable T98 `attempted` marker per tenant and initial
invitation intent. The globally unique dispatch UUID identifies one
prospective invocation. The tenant-qualified T142 reference pins the exact
closure command and T118 issuance ID. That immutable chain carries the
generation-one intent, custody worker, claim command, fence and dispatch
deadline. The marker stores opaque identifiers and a database timestamp.
Its sole meaning is that the database committed an attempt marker.

The private invoker operation matches the caller's complete tuple after
locking the company in a separate Read Committed statement. T141 holds the
exact authority rows, Auth accounts, review and assignment through commit.
The insert requires a matching issued closure from an earlier committed
transaction. At issuance, the database stamps the immutable closure with the
full top-level transaction ID. The insert rejects evidence from its own
transaction, including any released savepoint, and older closures that lack
a stamp. The insert also verifies the newest claim and takes a conflicting
lock on the exact T34 invitation. A separate read checks the current scope and
requires an unconsumed, unsuperseded and unrevoked invitation. Trusted
database time must be strictly before the finite deadline, which is bounded
by the credential, review and lease deadlines and at most 30 seconds from
issuance. The statement checks the deadline again after blocking uniqueness
and foreign-key checks. A late insert rolls back with fixed T87 diagnostics.

Every replay of the insert is rejected. Following an uncertain commit, a
separately authorized lookup on a fresh qualified T88 primary session locks
the same company and matches the original tuple, including generation and
deadline. It returns the timestamp of the exact committed marker even after
later invalidation. An absent or mismatched result stops the effect until
the original outcome is resolved. A confirmed rollback permits an insert
retry only after fresh authorization and eligibility checks.

Before the first SMTP call, the service must independently authorize the
workload and the exact operation under T88, qualify its T87 connection
and diagnostic profile, and verify that the deployment and pinned T98 SMTP
profile permit the effect. It must confirm the exact T142 issuance and T147
commit, reconstruct the T79 review commitment, recheck current source
versions and T16 document grants, and verify required T117 director mailbox
provenance. Check the live assignment, stage, credential, claim, fence and
authority again under the appropriate locks after uncertain-commit recovery.
Only the original live worker with the exact in-memory custody and its
unused one-time invocation slot can continue. Derive a conservative
remaining window from trusted database time and the worker's monotonic
clock, abort on expiry or loss of eligibility and release all database
locks before invoking SMTP.

The original invocation can provide a fixed T98 transport observation
bound to its dispatch ID, generation and originating fence. Commit the
observation, any substantiated relay acceptance receipt and the applicable
journal event atomically in a separate authorized transaction. Unknown
handoffs require reconciliation without another invocation. A verified SMTP
acceptance attests relay acceptance only. Any current-state transition
requires fresh live authority, and a successful provider result requires
independent recovery of the committed acceptance receipt.

The disposable PostgreSQL fixture exercises dispatch before and after
issuance commits for signing and secure send, including nested
subtransactions and role checks against populated tenants. The races
confirm the contender's actual wait before releasing the blocker. One
outlasts the dispatch deadline on a cross-company dispatch ID conflict.
The other observes committed revocation after the invitation row lock
releases.

Both dispatch operations and the forced-RLS table remain private.
This change adds no settings or dependencies and uses the repository's
AGPL-3.0-or-later licence.

[Delivery protocol](signing-delivery.md) · [SQL diagnostics](signing-sql-privacy.md)
