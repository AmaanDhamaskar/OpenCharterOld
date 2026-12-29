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

## One issuance and commit

Configure the original worker's service principal and instance UUIDs with the
existing company, origin and key generations. The worker also selects a fresh
custody owner UUID for the one admitted operation. The adapter verifies that
the configured identity is the actual T88 workload on the original physical
session. It pins the backend PID, full top-level transaction ID and session
login. It owns acquisition and closure of that connection and preserves the
ordered authority, source, assignment and credential locks until transaction
end. The adapter supplies the prepare data row's arrival time on the worker's
monotonic clock, even if the driver reports readiness later.

After locked T155 verification, the adapter independently confirms current
authority, stage, reviewed contact, source and release policy for that exact
scope, flow, issuance and worker. Authority covers the T79 review commitment,
all applicable grants and the T117 roster, with the exact independent review
deadline. The other four checks each carry their own live bounds and a fresh
UTC millisecond sample from under the same ordered locks. Bind those checks
to the supplied identity and original session. Refuse missing evidence,
scope changes, stale clocks or any checked limit narrower than the proposed
bundle. The worker limits the bundle by the review, original binding and
independently pinned worker authority deadlines. The invitation also limits
admission, retained continuation and code custody.

The worker derives one T13 code and verifier for the prepared challenge
expiry. It stages the code in its own volatile process memory. The sole
T163 issue bind uses the pinned continuation ID, affirmative worker
confirmation, verifier and original custody coordinates. The adapter binds
the code verifier only to the fixed T163 issue command. It attests the result
for the original target on the original transaction, with exactly the
three database-stamped millisecond values returned by T163. Keep the
coordinating metadata outside the SQL arguments. The worker matches the
challenge deadline by exact equality and checks the database issuance
sample against the qualified worker UTC samples around issue. It matches
the T162 bundle expiry against the exact pinned live windows.
It gives T155 the database-stamped issuance time, challenge and exact
locked start state. Bind only the T163 finish coordinates and T155 durable
projection at finish. Qualify the fixed statement, reply shape and row
count against the real database. Attest that finish succeeded on the
same target and transaction.

Call each submission guard once immediately before sending its matching
fixed T163 issue, T163 finish or COMMIT statement, after preparing the bind.
A guard throws on cancellation or an expired window. The worker checks
the applicable conditions around awaited replies. The worker maps each known
exclusive UTC deadline to its monotonic clock using the trusted time samples
and shortens the active timer as earlier limits become known. It aborts
pending adapter work at the earliest of those limits and the original
five-second operation cutoff. The separate 500 ms T88 timer starts when the
worker receives the prepare reply, measured from arrival of the prepare
data row. It aborts pending work until the adapter submits finish. The
worker keeps enforcing the active operation deadline through commit
confirmation. Qualified statement, lock and connection timeouts apply
independently. Use T87 diagnostics for every
bind, reply, rollback and transport event. The adapter discards causes,
rejects unexpected, late or duplicate protocol events and rolls back an
incomplete transaction. Close the physical connection on every outcome.
Return the matching private operation and transaction evidence only after
the exact `COMMIT` tag followed by idle ReadyForQuery on that session,
as required by [T113](signing-transaction.md#completion-and-recovery).

## Response and custody

The broker uses one authenticated confidential T109 exchange tied to the
initiating HTTP request. It accepts the closed flow and challenge projection
with four fresh T155 command proofs and a private exclusive millisecond
transport deadline. Cap the entire exchange's reply before parsing at 512
bytes, require strict UTF-8, reject duplicate fields and prohibit replay,
retry and redirects. Abort the worker handle when the broker disconnects,
cancels or times out and discard late replies. Recheck trusted broker UTC
before writing. Use the T167 private no-store, no-referrer and script-free
JSON response headers. The response body carries only the flow UUID,
challenge UUID and the verify, resend, continue and logout proofs. Keep
those proofs in the initiating document's memory. All failures use the
same cookie-free unavailable response. Keep the existing pending cookie.

The worker retains the code at most once after confirmed commit, in the
private custody slot for the exact operation, challenge, original worker
and owner. The exclusive custody deadline is at most 30 seconds from the
locked prepare timestamp and is also bounded by the original admission and
challenge deadlines. Start the monotonic custody timer when the code is
staged. Later trusted UTC samples can only shorten that timer, including
the sample taken at confirmed commit. The timer stays armed after the
transaction ends. Custody expiry also aborts any active work through
commit confirmation.
Cancellation, failure, uncertainty, timeout or explicit disposal drops the reference.
Drain active handles before rotation or shutdown. Strings and adapter-owned
copies require reference disposal in their own components.

After a possibly sent COMMIT, close the connection and recover on a
fresh qualified primary session only under the original worker and its
live authority. Match the exact company, scope, invitation issuance,
assigned flow, operation, issuance command, challenge, principal, worker,
custody owner, expiry and original transaction against the T161 receipt
and current T162 flow. An absent, crossed or stale receipt cannot authorize
retry or any later effect. Recovery supplies durable historical evidence.
Discarded codes cannot be regenerated or transferred. Access to any
retained code requires a separate, exact, confirmed T174 attempt marker,
current locked authority, custody and deadline checks, and the unused
invocation slot under T98. The custody helper has no code-read or dispatch
API in this task.

The private modules reuse the existing signing secrets and Zod and Node
APIs. There are no additions to dependencies or licences. The repository's
AGPL-3.0-or-later licence applies. T87 and T88 adapter qualification and
isolated HTTPS browser integration remain prerequisites for activation.

## Isolated worker exchange

The invitation-claims CI step runs the worker exchange after the existing
SQL-only races on the T93 verified image. The container has no network.
The fixture reuses the T163 synthetic authorization builder and commits
invitation issuance and dispatch in separate transactions. It generates fresh
T13 and T155 keys in memory for each run. The T166 command path and T167
start worker provide the original tab and cookie, and the committed start
is read through the exact T173 pending hint.

The fixture sends the real T172 and T176 worker commands to T163 on one
physical Read Committed transaction. It compares the committed challenge
verifier, issuance charge, assigned proof verifiers and work receipt to the
original authorization. A separate session observes the competing worker
waiting on the winner while the fixture holds the commit gate. The fixture
checks that the redemption response is still pending after the observed
wait and visibility check. When the gate opens, teardown awaits both
responses and drains the database sessions separately. The checks cover
explicit rollback, exact deadline equality, crossed flow and company, and
a committed result whose confirmation is withheld. The signer and viewer
checks verify the code-entry proofs against committed storage.

Only coordinates and durable verifiers cross bounded local database pipes.
The fixture uses the disposable PostgreSQL owner and synthetic authority
windows. It checks the psql COMMIT result and confirms the same backend is
idle as a test observation. Production still requires a qualified T87
driver, T88 login and authority adapter, and real authenticated ingress,
recovery, dispatch and session release. Those paths remain disabled.
The runner closes the fixture sessions and removes the disposable cluster
on success or failure. No new deployment configuration or dependencies are
required. The repository's AGPL-3.0-or-later licence applies.
