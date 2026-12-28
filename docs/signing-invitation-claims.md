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

A future T142 caller supplies only the locked tenant and intent IDs. It
receives the exact envelope, review revision and number, assignment,
purpose, mode, recipient role, database check time and exclusive review
expiry. The result is valid within the transaction holding the locks.
The helper uses fixed T87 errors and exposes no protected content or
authority records. It has no application execution grants.

T142 must verify the exact current worker, fence and lease under the
company lock. It must recheck eligibility and the exclusive time bounds
at the last authorization boundary after blocking operations. Issuance
must bind immutable operation evidence to the new credential in the same
transaction. It must enforce the review expiry and 24-hour invitation
ceiling and bound any dispatch deadline by the current lease and T98.
Claim admission and T142 must each check committed closure under the
same company and assignment locks. A committed issuance or terminal
disposition permanently closes that intent to takeover, even after lease
expiry, credential expiry or loss of custody. A subsequent generation
requires its own authorized operation. The active path must also qualify
diagnostic controls and commit recovery across the driver and deployment
before serving requests.

The pinned, network-free PostgreSQL race test observes one tenant waiting
on another tenant's uncommitted command. It holds that transaction through
the full lease window, rolls it back and verifies that the waiter rejects
the expired claim and can retry the same command with a fresh lease.

This change adds no settings or dependencies and uses the repository's
AGPL-3.0-or-later licence.

[Delivery protocol](signing-delivery.md) · [SQL diagnostics](signing-sql-privacy.md)
