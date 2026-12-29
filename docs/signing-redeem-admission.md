# Initial guest redemption admission

The private Node worker consumes one closed [T166 redeem handoff](signing-browser-requests.md#broker-and-browser-proofs).
The adapter reads only pending [T156 start metadata](signing-guest-start.md)
by the configured company and the cookie's exact flow selector. The stored
start supplies the landing family. The worker checks the [T155 proof set](signing-guest-proofs.md)
against that start before authenticating the invitation. The signer family
requires exactly one [T13](decisions/0034-guest-credentials.md) authentication
among sign and final confirmation, then accepts only sign for this initial
operation. The viewer family accepts only view. Both require a null attempt.
An expired, unauthenticated or crossed request reaches no invitation lookup.

## Transaction adapter

Configure the worker with a company UUID, canonical HTTPS origin and independent
active invitation key version and proof key generation. It loads the existing
`APP_SIGNING_GUEST_KEY` and `APP_SIGNING_GUEST_PROOF_KEY` through T13 and T155.
The trusted worker state supplies UTC epoch milliseconds, the active versions
and the earliest additional worker authority deadline. Pin the deadline and both
versions for one operation. Coordinate key rotation by draining old work and
reloading the worker. The qualified clocks must support conservatively bracketing
the database check with the worker UTC samples around prepare. An earlier
deadline always wins and equality is expired.

Under the original Read Committed transaction and locks, the adapter runs
[T163 prepare](signing-guest-redemption.md#first-code-transaction) with the
authenticated scope and invitation verifier, configured coordinates and freshly
worker-generated operation, issuance command and challenge UUIDs. Normalize
only the one exact prepare reply to the closed worker record. The worker checks
its database sample and both independent time bounds and matches every returned
start timestamp and verifier against the owned start. It verifies the original
cookie, tab and redeem proof set again at fresh trusted time against that exact
locked state. Keep the invitation token and raw cookie and proofs in transient
credential worker memory.

Only one in-transaction continuation receives the immutable prepare arguments,
returned issuance and continuation IDs, database time bounds and durable start
projection. The T163 continuation ID selects the prepared row for the exact
operation on that transaction, backend and login. The adapter must keep that
correlation from the fixed prepare result through T162 admission, T163 issue and
finish. Keep verifiers and continuation coordinates in the private worker and
fixed command lanes. Use T87 diagnostics for binds, replies and transaction
teardown. The handle reports fixed outcomes and discards callback errors.

## Before effects

The continuation needs the T88 workload, connection and ordered lock checks,
the exact live T79 review commitment, approved mailbox and source, live grants,
release policy and stage, and any applicable T117 director roster. Recheck all
authority and deadlines immediately before confirming T155 and live authority to
the T163 issue command. T162 repeats the exact T160 match under the same locks.
Derive the T13 code verifier locally and use the T163 database stamps to build
and install the T155 code-entry projection. The worker admission check alone
grants no authority to consume the invitation, issue a code, release browser
proofs or deliver mail.

The worker's five-second monotonic lifetime begins when it accepts the handoff.
Expiry discards the snapshot and aborts any in-flight work. The worker checks
the same deadline before any lookup even if the timer callback is delayed.
The transaction also observes the qualified T88 database limits. The
continuation observes the monotonic submission cutoff and the earlier T88
cutoff from arrival of the prepare data row. Abort on cancellation, stale time,
mismatched state, contention, failed continuation or incomplete finish. The
adapter rolls back incomplete transactions and closes the physical connection
on cancellation or uncertain rollback. The adapter must confirm the exact
commit before release, and recover an uncertain commit through the exact
durable receipt before retry. The original database session and all locks
remain held through confirmation of finish and the immediate commit.

This module adds no transport, database driver, executable grants or activation.
The deployment still needs qualified T88 and T87 integration, T120 browser
isolation, T98 fenced delivery and isolated end-to-end qualification. There are
no new dependencies or licences. The module uses the repository's
AGPL-3.0-or-later licence.
