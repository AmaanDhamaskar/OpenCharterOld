# Private guest signing transactions

[M4-T113](tasks/M4/M4-T113-signing-driver-transaction.md) exercises one
guest code operation on the [pinned JavaScript driver](signing-driver.md).
It runs only on a module-owned in-memory transport. The module accepts a
single-use fixture handle with explicit synthetic startup and guest role
qualification. The handle exposes only fixture controls. Each batch is
limited to 2 KiB and the transcript is limited to 8 KiB in each direction.
The runner rejects unowned handles before connecting and checks the
startup response before sending any SQL. This task adds no endpoint,
deployment setting, SQL routine, login, network connection, credential
source or dependency.

## Commands and private data

One operation owns one fresh connection through `BEGIN ISOLATION LEVEL
READ COMMITTED`, the fixed guest code prepare and finish calls, and
`COMMIT` or `ROLLBACK`. The prepare and finish routine names and frame
shapes define the synthetic contract. Each call uses an unnamed
extended-protocol query with one owned binary `bytea` bind, up to 768
bytes, and one canonical Base64 text column containing bounded UTF-8
JSON. The driver reply and protocol sequence must match the prescribed
columns, row count, field type, command tag and transaction state.

The worker creates a fresh operation ID and pins the expected company,
envelope, review, assignment, purpose, attempt, challenge, key version
and expiry before connecting. Prepare must echo those bindings and
provide the locked verifier, checked time, effective deadlines and
one-use continuation. The scope and verifier projection reach only the
trusted synchronous comparison. The worker passes the continuation and
closed comparison verdict directly to finish. The equal path binds the
new session locator, deadline and stored verifier. Raw codes, session
bearers, computed code authenticators and keys stay outside SQL. Only a
completed unequal code comparison can request a metered denial.

The five-second worker limit uses a monotonic clock. Each round trip
has a two-second ceiling, and the worker reserves up to 100 ms for
rollback within the transaction limit. The worker checks the 500 ms
window from the prepare data row's arrival, even when ReadyForQuery
arrives later. It checks that cutoff before comparing and again
immediately before submitting finish, after validation and bind
construction. The finish reply uses the separate statement deadline,
capped by the operation and credential deadlines.
The comparison must execute bounded local work synchronously. An abort
or overrun prevents finish or commit, even if the comparison
subsequently produces a verdict. The runner clears
owned bind buffers after use. The driver and runtime may retain their
own temporary copies.

## Completion and recovery

A finish reply is tentative. Only the exact `COMMIT` tag followed by
idle ReadyForQuery permits the runner to return the matched fixed
outcome. The runner checks the full command tag through the pinned
driver's protocol observer because the driver's result object
normalizes that tag. Missing, duplicate or out-of-order command replies
cannot confirm a commit. A notice supplies no command or readiness
evidence.

A precommit failure at a synchronized boundary attempts a bounded
rollback. The exact `ROLLBACK` tag followed by idle ReadyForQuery
confirms rollback, including that reply to a commit command. Before a
commit can be sent, an unavailable or unconfirmed rollback produces a
fixed refusal and physical closure. When cancellation or loss of the
protocol boundary prevents an explicit rollback, closing the dedicated
connection abandons the uncommitted transaction. The runner opens no
second connection to send a cancellation request. It destroys the
physical transport on every path it owns and discards a teardown failure
without replacing the classified transaction outcome. If the driver
throws while parsing a fixture reply, the transport closes and discards
the cause. The runner classifies the closure according to whether it
may have sent commit.

If commit may have been sent and its outcome remains uncertain, the
runner returns only `commit_unknown`. Each operation handle is
single-use. Recovery requires a separate fresh qualified transaction
that checks the [exact scoped durable receipt](signing-service.md#code-verification-receipts)
before any retry. The caller must retain the original operation ID
and immutable scope in private worker state. A lost session creation
reply never authorizes release of a session. The runner exposes only
fixed statuses and outcomes. It discards notices, raw error causes,
wire results and tentative data under the [T87 rules](signing-sql-privacy.md#required-write-boundary).

## Guest start commit adapter

[M4-T180](tasks/M4/M4-T180-signing-start-driver.md) supplies a single-use
adapter for the [T167 worker](signing-guest-start-response.md). It requires
its own synthetic guest-start qualification and the T123 identity and
session checks before and inside Read Committed on one physical fixture
connection. Its only private command is the [T179 unnamed extended
query](signing-guest-start-response.md#private-postgresql-frame) with one
binary parameter of at most 1,563 bytes. The private operation UUID stays
with the adapter.

The pinned driver must observe the exact parse, bind, outcome column,
single `created` row, `SELECT 1` command tag and in-transaction readiness.
The adapter checks the full wire frames alongside the decoded result.
The exact `COMMIT` tag and idle readiness establish the commit. The
adapter closes the connection before returning the original operation
and flow in the T167 confirmation. The worker and broker then apply
their existing release checks before returning the cookie and tab proof.

Startup, probes, command and commit use the five-second monotonic limit,
two-second round-trip ceilings, a rollback reserve of up to 100 ms and
the earlier guest binding deadline. Cancellation, a changed profile or
a failed statement prevents commit. The adapter rolls back at a safe
protocol boundary and otherwise abandons the transaction by closing its
connection. It clears the owned bind and the fixture clears its
expected writes. Driver and runtime copies follow their own lifetimes.

If commit may have been sent without valid confirmation, the adapter
returns only a fixed unknown classification. An exact `ROLLBACK` with
idle readiness confirms that the commit request rolled back. Neither
path releases a cookie or tab reply. There is no retry or recovery
cookie. Any persisted binding retires under T156. A later start
requires fresh admission.

## Activation gates

The synthetic qualification is only a prerequisite for exercising the
runner. [T123](tasks/M4/M4-T123-signing-session-profile.md) must verify
the exact PostgreSQL login, role, backend, direct writable primary,
isolation, RLS, durability, diagnostics and effective timeout settings
before private binds. The deployment must separately qualify TLS peer
verification, effective role ACLs, forced RLS, least-privilege command
ownership and logging sinks. Server limits must cover locks, statements,
idle transactions and total transaction duration. The pg parser
buffers messages before this runner validates field sizes. Qualify
server projections and transport memory bounds before accepting live
data.

Disposable PostgreSQL tests still need to verify the SQL projections
and protected context, role grants, lock order, expiry, cancellation,
rollback and real commit loss with atomic receipt recovery. The
[service qualification plan](signing-service.md#qualification-before-activation)
covers those gates before serving requests. The worker keeps its
existing `pg` and declaration development pins and licences.

Guest start also requires isolated qualification of the T179 helper
under the execute-only guest login, the protected company and operation
context, forced RLS and the independent origin, family, flow and
generation bindings. Verify real wire projections and all diagnostic
sinks, then test deadline, rollback, cancellation and commit-loss
behavior on disposable PostgreSQL. Exercise cookie attributes and
tab isolation over the admitted HTTPS and authenticated private hop
before activation. The synthetic adapter adds no configuration or
dependency. The existing driver pin and its licence remain in force
and this code uses the repository's AGPL-3.0-or-later licence.
