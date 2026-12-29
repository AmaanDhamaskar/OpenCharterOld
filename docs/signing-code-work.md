# Initial guest code work

Migration 05570 adds a private generation-one code operation and its issuance
receipt for the first redemption of an original sign or view invitation. The
operation and receipt share one immutable row. A worker resolves authority and
the approved delivery reference through the exact [T124 intent](signing-invitation-intents.md).
This retains the original decision, review, membership, assignment, role, mode
and mailbox version without copying them into code work.

## Stored identity

The receipt binds the tenant, T124 intent, issued T142 closure, opaque T118
invitation issuance ID, matching T147 dispatch ID, T35 challenge, code operation
and internal issuance command. It pins the qualified service principal, original
worker instance, custody owner and expiry, and fence one. It records the database
issuance time and full top-level transaction ID. The row contains opaque
references and timing evidence. Both verifiers remain in the credential tables.

The invitation dispatch must have committed in an earlier transaction. A definite
T148 dispatch failure blocks the operation. The exact invitation must have been
consumed after dispatch and still be live, with no revocation or supersession.
The first challenge must be fresh, unused and open. Its actual invitation parent
must match the issuance even when both invitations belong to the same company.
Under the exact invitation lock, generation one requires the new challenge to
be the only challenge in that invitation's history. Consumed and revoked
unmarked challenges count as history and retain their usual T35 lifecycle.
Immediate reciprocal foreign keys require the newly marked challenge and the
work to be inserted together. One original issuance can only have one first
code operation.

The immutable dispatch deadline is exclusive and at most 30 seconds from
challenge and receipt issuance. It must fit within the invitation, challenge,
current review authority and custody windows. The database checks the clock
after the insert and lock waits. The integrating command must additionally
supply a deadline within the authenticated flow and any shorter release or
authority window. The original invitation's lease and dispatch window govern the
earlier invitation dispatch. This receipt binds independent code custody.

## Integration gates

The eventual first redemption command must authenticate the workload and origin
with [T88 and T120](signing-guest-redemption.md), use the T160 Read Committed lock
order and retain the company, exact live authorities, assignment, invitation
and pending flow locks through commit. Verify the current exact T155 cookie,
tab and redeem command proofs under those locks. Recheck the authoritative
review, approved mailbox version, source, release policy and applicable roster.

Use one transaction to charge the T42 assignment meter against the new
challenge UUID, consume the invitation, insert the T35 challenge and this
receipt as a compound write, assign the current flow, and append the required
audit. Bound the challenge by the flow, live authority and its own T35
ten-minute maximum. Reject incomplete issuance and verify all applicable
deadlines again at the final boundary. The paired command must apply
[T87 diagnostic handling](signing-sql-privacy.md) to trigger, constraint,
transaction and commit failures before returning any result. Keep the exact
database-stamped evidence inside the qualified lane until commit is confirmed.

A [T98 dispatch](signing-delivery.md) needs its own committed attempt,
fresh locked eligibility, the exact receipt, and the original live worker
instance, custody and unused invocation slot. On uncertain issuance commit,
recover the exact receipt in a new qualified session using the same company,
operation, command, principal and pinned bindings under live read authority.
Receipt recovery supplies historical evidence. Dispatch eligibility requires
its independent live checks, including custody and exclusive deadlines.
Only the original live holder of the in-memory code can use a confirmed
receipt to proceed to that gate. There is no custody takeover or reissue.

## Mark and recover the first code dispatch

Migration 05610 adds the private invoker commands
`record_initial_signing_code_dispatch` and
`find_initial_signing_code_dispatch`. The caller pins the tenant, code
operation, issuance command, challenge, assigned flow, authenticated service
principal, original worker instance, custody owner, fence, generation, exact
dispatch deadline and a fresh opaque dispatch UUID. The first command
requires a T161 issuance committed in an earlier top-level transaction and
matches the T162 assigned flow. Issuing within a savepoint still belongs
to the enclosing transaction.

In Read Committed, the command locks the company, then uses T141 to hold the
exact grants in ascending membership order and recheck their versions, Auth
accounts, current review and assignment. It locks the invitation, challenge
and assigned flow and reads their mutable eligibility in fresh statements.
It requires the consumed original invitation with its prior dispatch and
no definite failure. It requires an active, unconsumed and unrevoked code
challenge below its failure limit. The database stamps the attempt time and
top-level transaction ID. The exclusive deadline is bounded by the review,
invitation, challenge, assigned flow and original custody windows, and the
database checks it after the shared identity write and its waits.

The immutable registry reserves each dispatch UUID once per company across
both invitations and codes. Existing invitation dispatches reserve their
identities during migration. The code command rejects duplicate marks.
After uncertain commit, the original workload uses a fresh qualified T88
primary session with exact read authority to look up the original tuple.
The lookup only confirms a prior committed marker and returns its database
time and transaction identity. Lifecycle changes preserve that history.

Before opening the approved mailbox and again before SMTP, the worker uses
independently qualified T88 and T98 authority. Recompute the T79 review
commitment and recheck T117's roster and both delivery copies when applicable.
Check the exact mailbox version, authoritative source, release policy,
authenticated workload, original live instance and custody, exclusive
deadline and still-unused in-memory invocation slot. Do this after a
confirmed marker commit, including confirmation by exact recovery, with the
fresh locked eligibility checks required by T98. Release the database locks
before the one permitted invocation. A restarted worker or successor has
no invocation slot. The marker records an attempted dispatch. Send authority,
relay acceptance, journal success, code verification and session issuance
each require their own evidence and checks.

These migrations add no configuration or dependencies and use the repository's
AGPL-3.0-or-later licence. Both private tables use forced RLS and deny ordinary
API roles. Provisioning a delivery lane requires separate T88 qualification
of the commands, the registry write and the T87 driver and diagnostic
boundary. The network-free PostgreSQL tests use synthetic commits and
independently roll back temporary role grants.

## Record and recover first-code transport evidence

Migration 05620 adds the private invoker commands
`record_initial_signing_code_observation` and
`find_initial_signing_code_observation`. Settle in a separate Read Committed
transaction after the T174 dispatch commits. A savepoint belongs to the
same top-level transaction. The command locks the company first, then
resolves the exact code operation, issuance command, dispatch, original
worker, fence and generation in a fresh statement. The tenant-qualified
dispatch and work links retain the original challenge, assigned flow,
service principal, custody and T95 decision. Invitation outcomes use
their own dispatch and observation commands.
[Invitation settlement](signing-invitation-settlement.md)

The observing service principal and a unique opaque protected-evidence
reference identify one fixed outcome. In the same transaction the command
appends a T10 `delivery_unknown`, `delivery_accepted` or `delivery_failed`
event and binds its T95 review commitment, sequence, digest and
database-stamped time. A shared binding reserves the event for that exact
dispatch and kind. Both settlement commands reserve protected-evidence and
receipt UUIDs through shared unique keys. The binding, event and observation
commit together. One unknown may precede one conclusive outcome.
Only acceptance reserves a local handoff receipt UUID. The observation
stores opaque references, the closed outcome and journal coordinates.
Keep credentials, mailbox data, message content, relay identifiers,
reply text and raw diagnostics in their respective protected lanes.

Late acceptance or refusal belongs to the original attempt even after
the challenge or invitation is revoked or the dispatch deadline passes.
T10 advances the envelope journal head, which also runs the existing
envelope update trigger and refreshes `updated_at`. Credential authority,
mailbox verification, guest-session issuance and any provider or stage
transition require their own current checks and evidence.

Deployment requires a qualified private T88 workload to authenticate the
observer and attest the exact original T98 invocation. Use qualified
protected storage for the evidence and commit it with the observation.
A verified final SMTP DATA 250 for the exact single-recipient invocation
justifies acceptance. Definitive refusal or non-submission requires
qualified positive evidence. Ambiguity remains unknown, including a
lost result without conclusive evidence. Cover transaction, driver and
commit failures at the T87 boundary.
[Delivery protocol](signing-delivery.md#durable-identity-and-authority) ·
[T87 diagnostic handling](signing-sql-privacy.md#required-write-boundary)

Treat the response as tentative until commit. After an uncertain commit,
use a fresh qualified primary session under current scoped read authority.
Pin the same tenant, operation, issuance command, dispatch, worker, fence,
generation, observation command, service principal, outcome, evidence and
receipt. A successful lookup returns the original database time for that
prior committed observation. The T115 provider release path must
independently recover the accepted local handoff receipt for the exact
operation and principal under current read authority. SMTP invocation
requires its own live single-use slot.
[T115 provider](tasks/M4/M4-T115-signing-builtin-provider.md)

The observation and binding tables use forced RLS, append-only guards and
explicit application-role revokes. Apply migration 05620 with signing traffic
idle while it binds existing invitation observations. The network-free T174 suite verifies both
initial families, rejection of invitation journal events on the code path,
cross-kind identity collisions in both orders, independent recovery, rollback,
RLS and competing observations. The migration adds
no settings or dependencies and uses the repository's AGPL-3.0-or-later
licence.
