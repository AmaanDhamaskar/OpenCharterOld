# Pending guest starts and first code entry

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

## Pending hint before invitation authentication

Migration 05600 adds the private invoker function
`read_signing_guest_start(company_id, origin, active_proof_key_generation, flow_id)`.
Use the independently configured company UUID, canonical HTTPS origin and
active proof-key generation, plus the exact flow selector from the admitted
request. Each Read Committed call reads at most one row by the pending
table's company and flow primary key. The origin and proof-key generation
must match exactly. Both stored proof generations must be 1. The database
samples its wall clock after the read and requires
`startedAt <= now < expiresAt` within the stored fifteen-minute binding.

The single JSON result matches the closed [T172 pending-start contract](signing-redeem-admission.md).
It contains the binding, including the stored landing family and the cookie
and tab verifiers, and the generation-one redeem context with its redeem,
continue and logout verifiers. Keep this projection in the credential worker.
Every unavailable start, including a crossed selector, expired retained start,
retired start or assigned flow, returns the fixed `23514` denial. The function
also maps contention to `40001` and unsupported isolation to `25000`.
The disposable T163 harness holds an exclusive relation lock in one session
while a second session calls the function with a bounded lock timeout. It
checks SQLSTATE `40001`, the fixed message `Signing guest start contention`
and empty detail and hint.

The lookup is a read-only check before T155 proof verification and T13
invitation authentication. A conversion in progress can leave the pending
row visible until it commits. Treat every returned hint as provisional.
The later T163 prepare must lock and recheck the exact flow under the ordered
locks. T172 compares its fresh times and verifiers with the original hint
and verifies the same redeem proofs again before the T162 admission. The
disposable T163 fixture exercises a hint read during a conversion and a
later locked denial after the competing conversion commits.

Before activation, expose this helper only through a qualified fixed
[T88 guest entry point](signing-service.md#database-functions-and-physical-sessions).
Bind scope to the authenticated credential-worker login with a
deployment-pinned company and the exact selector. Use a dedicated non-bypass
execution principal with only the needed pending columns and a tenant- and
selector-scoped read policy. The login must have no direct table privileges,
and the entry point must exclude browser, Agent, general worker and service
roles. Use checked extended-protocol binding on the qualified physical
session with a static command and bounded validated arguments. Apply the
[T87 diagnostic profile](signing-sql-privacy.md#required-write-boundary) before
the first private bind, check the one closed result and discard raw driver
errors, including pre-entry bind errors. Keep selectors and verifiers out
of SQL text, logs and replies outside the worker. This migration uses the
existing worker configuration and the repository's AGPL-3.0-or-later licence.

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

## End the exact unassigned start

Migration 05720 adds `prepare_signing_guest_start_logout` and
`finish_signing_guest_start_logout`. This pair accepts the T166 logout shape
with a null challenge selector. Use the independently pinned company, HTTPS
origin, signer or viewer family, active proof-key generation, service
principal and workload deadline. Supply the exact flow selector, T173 hint
and a fresh worker operation UUID. The company lock serializes the request
with redemption. The worker rechecks the current generation-one binding
and proof projection after the wait. A converted flow is unavailable to
this pair.

T216 verifies the original T166 request and checks the fresh cookie,
initiating tab and logout proofs with T155 `verifyCurrent` using the returned
projection and live time. A positive verdict is valid only on the same
qualified Read Committed session, using the same authenticated login,
execution role, operation, transaction and workload. Finish removes only the
exact live start. It returns `{"status":"revoked"}` and clears its private
preparation. An unfinished preparation prevents commit. A rollback restores
the start, and the original bounded expiry cleanup and T162 conversion
retain their lock order and eligibility rules.

Commit the original revocation before expiring the selected flow's cookies.
T216 keeps denied and unconfirmed outcomes generic. A non-null challenge
uses the [assigned code-entry operation](signing-code-entry.md#end-the-exact-pending-code-entry).
T87 protects the SQL boundary. Selectors, proof checks and durable
projections stay inside the credential worker. T215 adds no dependency,
licence change or runtime configuration.

## Independent database sessions

The workspace CI step runs `bash scripts/db/signing_guest_start_races.sh` on the
content-pinned T93 PostgreSQL image with networking disabled. It applies the
real migrations through 05580 and admits synthetic T155-shaped projections.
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
with a writer and waiter still active. A rollback-only cleanup role can lock
one company and retire its expired pending rows without assigned-state,
admission or code-work access.

The same hosted check issues real T155 proofs with a fresh synthetic key in a
bounded Node 24 process. Two signer tabs contend for their company's final
slot while a viewer tab commits for an independent company. At the retained
limit, another worker-issued start waits for retirement and sees the
committed batch. The harness reloads the exact durable projection from the
database while holding the company and start locks. The worker checks the
committed redeem and logout proofs and rejects crossed flows and tabs,
swapped verifiers, stale key generations and the exclusive expiry boundary.
The losing flow has no durable row. The pending continue proof cannot stand
in for redeem, and continuation still requires a committed successor.

The fixture exchanges fixture coordinates, durable projections and fixed
results over bounded local pipes. The key and bearer proofs stay in the helper
process. Both completion and failure close the pipes and wait for the helper
within its existing timeout. A controlled failure after the helper issues a
start checks that it exits after input closure and the runner removes the
disposable container and temporary files. The privileged database connections
verify storage and transaction visibility.
Activation still requires the qualified non-bypass worker role, the direct
driver and session checks, proof-key rotation and binding invalidation, locked
redemption and continuation, and the authenticated browser and broker tests
on both supported deployment paths. The fixture uses the existing worker
configuration in process memory and adds no dependencies. The repository's
AGPL-3.0-or-later licence applies.

## First code-entry assignment

The worker must first enforce the independent
[T109 ingress checks](signing-deployment.md#routing-and-process-boundaries)
and T120 shell proof, explicit intent, Origin, Host, size, rate and concurrency
controls. The company cap is independent of those controls and of the
[T42 assignment meter](signing-guest-storage.md). A storage result alone
cannot choose an invitation, authorize a guest operation, or release a proof.

Migration 05580 adds private admission and assigned storage. Before issuance,
the credential worker uses [T160](signing-guest-redemption.md) on its qualified
Read Committed session, keeps the ordered company, authority, assignment,
invitation and start locks, and authenticates the exact T155 redeem request.
The private invoker helper `admit_initial_signing_guest_code_flow` repeats
read-only T160 under those locks and records the exact locked flow, invitation
issuance, worker-selected operation and issuance command. The private record
carries those opaque coordinates and the T88 backend, top-level transaction and
login identity. Keep direct context writes behind the fixed worker command.
[T163](tasks/M4/M4-T163-signing-first-code.md) will compose this preflight,
meter, credential changes, conversion and audit in one transaction.

Consumption of an initial invitation and creation of its first work require
the protected admission. The invoker helper
`assign_initial_signing_guest_code_flow` requires the exact admitted flow and
[T161](signing-code-work.md) operation issued on that session in the current
top-level transaction. The independently pinned issuance, command, principal,
worker and custody owner must match. It rechecks the live
authorities, prior committed dispatch, consumed invitation, open initial
challenge and selected start under the company lock. It joins their opaque
identities within the company. The supplied input is the complete closed
`issueCodeEntry(...).durable` projection with the configuration and
coordinates pinned separately. The database rebuilds its challenge scope,
invitation verifier and credential timestamps from the locked rows to compare
with the projection. Keep those inputs private to the worker transaction.

Use the database-stamped challenge issuance time, rounded down to UTC epoch
milliseconds, for both the challenge and the first bundle issuance. The
generation-two bundle ends at the earlier of the original binding and live
review authority deadlines. T35 fixes the independent challenge expiry.
The challenge must fit within the bundle, and the retained source expires at
the earliest of those deadlines and the original invitation expiry. The
invitation deadline still governs admission and the retained redemption
proof. The assigned code-entry bundle and challenge have their own deadlines.

The assignment carries the original binding, cookie and initiating-tab
verifiers, and four fresh distinct verify, resend, continue and logout
verifiers. It carries one separate source continue verifier, its retention
deadline and the exact private T161 correlation to the result. The original
source timestamps come from the binding and generation one. The first result
is generation two, and the last accepted continuation sequence starts at zero.
Reconstruct the remaining T155 credential and scope facts from the linked
rows. The assigned row has no raw proofs, addresses, codes, invitation
verifiers or bearer material.

The replacement and removal of the exact admission and start happen in one
write. The admission can only clear against the matching assigned row and
receipt. An unfinished admission rejects commit, rolling back consumption,
the challenge and initial work together. The T156 delete guard permits removal of a live row alongside that exact
same-transaction replacement or the checked T215 logout.
The original expiry retirement command retires batches of unassigned starts
using pending privileges. The company lock covers
both stores and prevents duplicate assignment and proof reuse while the
identities are retained. Each assigned flow has one identity and one
operation key, with seven fixed-size entries in its verifier index. The
16-live and 32-retained limits still govern unassigned starts. Keep ingress
and assignment metering independent, and qualify assigned-state capacity
and a bounded retirement path before admitting production traffic.

## Continuation and activation

Recover only the exact committed operation and its still-current result under
the ordered locks. Validate the retained source, original cookie and tab,
scope, live authority and the increasing sequence under the
[T120 continuation contract](signing-browser-requests.md#explicit-continuation-of-code-issuance).
A successful continuation rotates the current proofs without refreshing the
retained source deadline or the binding. Commit the sequence and new proofs
together. Retire the source on admission of a valid successor command,
invalidation or expiry. Coordinate proof-key rotation by closing admission,
draining work and invalidating affected bindings. A future cleanup command
must preserve the exact assignment history and prevent reuse of an assigned
flow ID. T162 stores only first code-entry state. Updates, assigned removal
and continuation require separately reviewed commands.

The admission and assigned tables enforce forced RLS and four explicit deny
policies. The tables and helpers have no application grants. The isolated
T160 harness checks populated owner controls, ACL and isolated RLS denials,
a coherent second-tab denial before assignment, exact projection and scope,
expiry, early-commit rejection, rollback and verifier reuse across stores.
Apply the T87 session and diagnostic profile before granting access to an
integrating role.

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

These migrations reuse
the documented worker configuration when the lane is eventually qualified.
There are no runtime configuration changes or new dependencies. The repository's
AGPL-3.0-or-later licence applies.
