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

A later [T98 dispatch](signing-delivery.md) needs its own committed attempt,
fresh locked eligibility, the exact receipt, and the original live worker
instance, custody and unused invocation slot. On uncertain issuance commit,
recover the exact receipt in a new qualified session using the same company,
operation, command, principal and pinned bindings under live read authority.
Receipt recovery supplies historical evidence. Dispatch eligibility requires
its independent live checks, including custody and exclusive deadlines.
Only the original live holder of the in-memory code can use a confirmed
receipt to proceed to that gate. There is no custody takeover or reissue.

This migration adds storage only. It requires no configuration or additional
dependencies and uses the repository's AGPL-3.0-or-later licence. The
network-free PostgreSQL fixture uses synthetic invitation commits and rolls
back the code work, challenge and temporary role grants.
