# Initial invitation preparation claims

T129 records an append-only lease history for the generation-one
[invitation intents](signing-invitation-intents.md). Each row belongs to
one exact tenant and intent operation. That reference binds the immutable
T95 decision and exact reviewed recipient, with the T77 terms and any
applicable T56 consent link. A claim stores its unique command UUID, exact
worker instance UUID, fence and database timestamps. The table stores
opaque references and lease metadata. It carries no protected inputs.

## Lease admission

The owner-only insert boundary requires Read Committed and takes the
company row lock before reading any protected state. It locks the union
of the decision authorizer, reviewer, assembler and applicable consent
grants in membership ID order through commit. Fresh statements recheck
the exact identities, administrator roles and full grant versions.
Same-role and same-scope membership updates invalidate old evidence.
The referenced Auth accounts are locked in user ID order and must remain
present, active and non-anonymous. This asynchronous check derives its
authority from the recorded decision and live accounts and grants.

The T77 lookup checks the selected review and expiry and reuses T56's
pinned consent, appointment, contact and source checks when applicable.
An initial claim requires the current `reviewed` selection, the matching
positive decision and journal evidence, and the exact T124 assignment,
role and reviewed contact version. After the envelope and review locks,
lock the exact recipient assignment and recheck its binding before reading
lease history. An approved signing review admits its
parallel signer assignments or the first serial signer slot. An approved
secure-send review admits its parallel viewer assignments. Later serial
slots require a future stage check against the committed signature
receipts of every earlier required slot.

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

Before activating issuance or disposition, add immutable operation-bound
evidence for both transitions and check it during claim admission under
the same company and assignment locks. Issuance must verify the current
worker and fence and commit its evidence in the same transaction as the
credential. A committed issuance or terminal disposition permanently
closes that intent to takeover, even after lease expiry, credential
expiry or loss of custody. A subsequent generation requires its own
authorized operation. The active path must also qualify T87 diagnostic
controls and commit recovery across the driver and deployment before
serving requests.

The pinned, network-free PostgreSQL race test observes one tenant waiting
on another tenant's uncommitted command. It holds that transaction through
the full lease window, rolls it back and verifies that the waiter rejects
the expired claim and can retry the same command with a fresh lease.

This change adds no settings or dependencies and uses the repository's
AGPL-3.0-or-later licence.

[Delivery protocol](signing-delivery.md) · [SQL diagnostics](signing-sql-privacy.md)
