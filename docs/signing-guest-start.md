# Pending guest start storage

Migration 05550 stores the initial unassigned redemption state for the
[T120 browser flow](signing-browser-requests.md) and the
[T155 pending proofs](signing-guest-proofs.md). An admitted start binds one
browser tab to a pre-verification flow. It grants no invitation or signing
authority.

## Durable projection

The qualified worker supplies its configured company UUID, exact canonical
HTTPS origin, and active unsigned 32-bit key generation independently of the
projection. It takes the landing family from the admitted signer or viewer
route. It pins the freshly issued UUIDv4 selected by the worker for that
request. The private input is only the closed `issueStart(...).durable`
projection. Database checks require both flow IDs to match, the two initial
generations to be 1, the stage to be `redeem`, and the timestamps in the
binding and command context to agree.

The row stores the company, flow, origin, family, key and proof generations,
issuance and expiry in UTC epoch milliseconds, and five distinct keyed
verifiers. The verifiers cover the pending cookie, initiating tab and
`redeem`, `continue` and `logout` commands. Each uses 43 ASCII characters
with canonical unpadded base64url encoding for 32 bytes. The row has no
assignment, invitation, challenge, session, address, raw proof, cookie, code,
nonce or key fields. The unassigned table represents the `redeem` stage.
The worker validates the configured origin with the T155 canonical URL check
before binding and the database pins it by exact equality.

Issue the T155 projection with trusted server time. The database samples its
clock after the company lock and requires `startedAt <= now < expiresAt`
and an exact fifteen-minute binding window. Waiting consumes that window.
Refresh the worker's trusted time before releasing any response and withhold
expired material. Deliver only the pending cookie to the component setting the
HttpOnly cookie and only the tab projection to the initiating document after
commit. A lookup selector carries no authority.

## Bounds and retirement

The fixed invoker commands `create_signing_guest_start` and
`retire_expired_signing_guest_starts` run at Read Committed. They serialize
on the existing row for the independently configured company. The post-lock
clock and fresh statements govern all start-state decisions. Each lookup and
delete uses the company coordinate. The parent foreign key references that same
company. The storage guard rejects a duplicate flow or reuse of any of the five
verifiers across retained rows for that company, including reuse in a different
proof slot. Updates to a start are rejected.

Per company, creation permits at most 16 live starts and at most 32 retained
starts. Expired rows count only toward retention. At either limit the database
returns a fixed capacity error without evicting live starts or changing
deadlines. An explicit retirement call removes at most eight expired starts
from that company, ordered by expiry and flow UUID. It uses the same company
lock and returns only a count. A caller at the live limit waits for expiry
before fresh admission can succeed. At the retained limit, retire a bounded
batch and admit a fresh request through the independent ingress controls. There
is no implicit retry, timer, or background job installed by the migration.

The table and commands have no application grants, including for the browser,
Agent and service role. Forced RLS provides four explicit deny policies.
The fixed operations translate failures into data-free diagnostics. Activation
requires the [T87 transport and diagnostic profile](signing-sql-privacy.md)
for parameter binding, session configuration, error mapping and commit
handling. The role permitted to activate this lane still needs independent
qualification. Keep selectors, proof metadata and database diagnostics out of
browser errors and operational logs.

## Independent database sessions

The workspace CI step runs `bash scripts/db/signing_guest_start_races.sh` on the
content-pinned T93 PostgreSQL image with networking disabled. It applies the
real migrations through T156 and admits synthetic T155-shaped projections.
The harness waits for PostgreSQL to report the writer in the contender's
`pg_blocking_pids` result before releasing it. The expiry case verifies that
the candidate is still live after that wait is observed, then waits for the
candidate's actual database-clock deadline with the blocker still in place.

The tests verify the final live slot after commit and rollback and commit a
separate company's start during the wait. They check that expiry during the
wait produces the exact denial and leaves no row. At the retained limit they
verify admission after committed retirement and the fixed capacity denial
after rolled-back retirement. Two queued retirements check the batch size,
expiry and flow ordering, preservation of live starts and company scope. The
runner verifies teardown both after success and after a controlled failure
with a writer and waiter still active.

These privileged connections exercise the storage commands, clock and
transaction visibility. The authenticated broker, T155 worker proofs, and
non-bypass database role still require qualification before activation.

## Future conversion and activation

The worker must first enforce the independent
[T109 ingress checks](signing-deployment.md#routing-and-process-boundaries)
and T120 shell proof, explicit intent, Origin, Host, size, rate and concurrency
controls. The company cap is independent of those controls and of the
[T42 assignment meter](signing-guest-storage.md). A storage result alone
cannot choose an invitation, authorize a guest operation, or release a proof.

A later redemption transaction must resolve and lock authority and
credential rows in the [T120 order](signing-browser-requests.md#authority-issuance-and-replay)
under the company lock before locking the exact live flow and generation.
Recheck the configured origin, family, timestamps, cookie, tab and command
with T155 and compare the supplied invitation under the existing T13/T88
boundary. On admission, atomically move this unassigned representation to the
separately protected assigned state along with the approved invitation and
challenge changes. The conversion will require its own reviewed write
boundary for consuming a live start. The expired-start operation only
addresses the unassigned relation and cannot retire assigned state. A
continuation will require separately committed issuance correlation. This
migration installs neither conversion nor credential or delivery effects.

Before activation, use disposable fixtures on both supported hosting paths to
check same-origin admission, duplicate and crossed headers, cookie attributes
and tab isolation, scanner and prefetch behavior, worker restart and lost
responses. Repeat the database races through the authenticated broker with
worker-issued T155 proofs and the qualified non-bypass database role. During
conversion qualification, race retirement against assignment and check that
the winner preserves its authority and metering outcome. Verify fresh snapshots
after commit and rollback. Confirm fixed pre-entry, SQL and commit diagnostics
and effective privilege denials on the physical worker session. Exercise all of
these checks through the broker and real isolated browser before enabling the
guest lane.

No runtime configuration changes are required by this migration. It reuses
the documented worker configuration when the lane is eventually qualified.
There are no dependency or licence changes.
