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

This change adds no settings or dependencies and uses the repository's
AGPL-3.0-or-later licence.

[Delivery protocol](signing-delivery.md) · [SQL diagnostics](signing-sql-privacy.md)
