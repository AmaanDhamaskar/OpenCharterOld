# Guest code verification worker

[M4-T194](tasks/M4/M4-T194-signing-verify-worker.md) connects the private
[T190 response](signing-verified-flow.md#project-the-original-verification-response)
to the T155 proofs, T110 comparison and T13 and T189 session helpers. The
broker supplies the authenticated T166 handoff and owns its clock,
cancellation and original response. The worker accepts the initial signer
and viewer lanes with a null attempt. It has no listener or runtime database
bindings.

## Adapter sequence

1. Read the pending binding and code-entry generation for the configured
   company, HTTPS origin, flow and challenge. Independently resolve live
   authority and the exact reviewed assignment, redeemed invitation and
   its committed issuance identity, pending challenge, active key versions,
   and T42 eligibility. Match these against the T155 binding and command
   proof. The scope of the preflight read is the selector only.
2. Pin a fresh worker operation UUID. Commit exclusive admission for the
   same flow and command generation under the company and flow locks.
   The admission retires the retained source independently of the eventual
   verification outcome. Duplicate admissions of the generation are
   unavailable. Require the worker's deadline guard before committing.
3. Use a dedicated qualified guest connection with the
   [T88 lock order](signing-service.md#locked-guest-verification). After
   acquiring the locks, prepare once in a fresh statement. Take the
   [T42](signing-guest-storage.md) assignment budget lock and confirm both
   limits. Return the exact current proof projection, independent scope and
   challenge rows, locked verifier coordinates, fresh database time, the
   short finish cutoff, and one continuation. The worker compares the
   backend PID, authenticated login and full top-level transaction ID
   against the physical transaction presented to the callback. It matches
   the admission, pending proof projection and independent live state
   before pinning the checked original transaction in T190. The T113
   projected-row arrival and submission limits remain adapter obligations.
4. The worker runs T110 once under lock. A rejected comparison closes the
   operation. Only unequal can charge the individual challenge and shared
   assignment budget, each once. The worker prepares a candidate T155 command
   generation for the same challenge while the challenge budget permits a
   retry. Finish installs it only if both budgets remain eligible after the
   charge. Read T42 at fresh database time because older failures can age out
   after prepare. An equal comparison prepares a T13 session and T189
   verifiers. The independent live session deadline and the fifteen-minute
   T13 maximum bound the exclusive session expiry. The pending proof and
   challenge deadlines govern the original verification exchange.
5. Call the finish guard at the actual submission boundary. In the same
   transaction, consume the continuation once and recheck current authority,
   scope, key versions and both limits at fresh database time. Apply the
   applicable effects, evidence and exact T112 receipt atomically. Call the
   commit guard immediately before submission and require T113's actual
   protocol `COMMIT` followed by idle `ReadyForQuery` on the original
   physical connection. A tentative finish result or a history lookup
   conveys no release evidence. Close the dedicated connection on every
   path. Roll back and close on precommit failure.
6. Independently observe the committed receipt and current result on the
   qualified primary. Source this projection from the committed rows and
   contemporaneous authority checks. Match the original operation and
   transaction and the receipt's complete scope and outcome. For a
   denial, use the exact committed T112 receipt as evidence of the charge.
   Check current T42 eligibility independently of the locked count because
   older failures can age out before observation. Match the binding, exact
   new generation, dates and all four command verifiers for the same
   challenge. Bound the private reply expiry to the T190 30-second custody
   window and the live deadlines. The installed T155 generation keeps its
   own lifetime. For a session, match the session ID, expiry, key version and
   verifier, and all three installed T189 proof verifiers. Reauthenticate the held
   bearer against the committed session and consume the T189 holder once.
   Confirm the precise presentation through the original T190 callbacks.

The adapter receives durable metadata and verifiers only. Codes, presented
authenticators, cookie bearers, commands and tab secrets remain in worker
custody. Cancel or release each pending adapter operation promptly on abort.
The worker drops its transient references and discards its T189 holder on
every terminal path. A lost receipt, incomplete commit, changed projection
or expired or canceled response gives the generic unavailable response.
[M4-T214](tasks/M4/M4-T214-signing-verification-recovery.md) keeps only the
matched receipt tuple, original physical identity and exchange deadline
after a possible commit. The original adapter must close the connection
before returning T113's `commit_unknown` status. The worker drops pending
proofs and discards its session holder before starting recovery. Missing
correlation or a confirmed rollback leaves the original exchange unavailable.

The worker makes at most one historical read on a fresh qualified primary
session under the original guest login. The trusted workload supplies the
company and selects the T213 sign or view command. The binary frame carries
only the five pinned UUIDs. Recovery uses a two-second ceiling and the
earlier exchange deadline. It needs the exact original tuple, a different
physical backend and T113's exact `COMMIT` followed by idle
`ReadyForQuery`. A missing or crossed history row, expiration, cancellation
or uncertain commit leaves the result unresolved. The worker returns the
same generic unavailable response for every historical outcome. A
confirmed receipt never invokes the T190 response confirmation, repeats
the comparison or changes the challenge, budget or session.

## Locked SQL prepare

[M4-T196](tasks/M4/M4-T196-signing-verify-prepare.md) implements the private
`prepare_signing_code_verification` command. It accepts the exact T195
admission and T183/T184 projection on a Read Committed connection under
the admission's authenticated `session_user`. It locks the company and
applicable membership versions before locking the credential rows, then
takes the exact T42 failure budget lock. It rechecks authority, credential
state, both failure limits and independent deadlines after the waits. An
existing T112 receipt for the exact operation prevents another prepare.
The reply matches T194's prepared contract. The worker receives the locked
binding, current generation, independently resolved live scope, stored
challenge verifier and database time. The finish cutoff is exclusive and
at most 500 ms after the database check. An earlier binding, workload,
admission or challenge deadline shortens it. Session eligibility uses
the live review and workload deadline independently of the challenge.

The continuation binds one operation to the authenticated login, backend,
top-level transaction and locked credential scope. Until T198 adds the
paired finish, the deferred guard rejects a bare commit with a fixed
diagnostic. Tests roll back successful prepares. A failed prepare, an
incomplete commit and a rollback leave the earlier admission consumed.
T42 can initialize an empty failure budget inside the transaction. No
failure charge, verification receipt, session or browser response is
produced. SQL receives stored verifiers only. The credential worker keeps
the presented code and proofs in memory and checks the live projection
before comparison.

## Configuration and qualification

Configure the canonical HTTPS origin, company, qualified guest login and
active credential and proof key versions. Use independent canonical
32-byte base64 secrets from the existing `APP_SIGNING_GUEST_KEY` and
`APP_SIGNING_GUEST_PROOF_KEY` settings. Coordinate key rotations with
admission shutdown and proof retirement. The worker uses Node platform
crypto and utilities and the existing MIT-licensed Zod dependency.
AGPL-3.0-or-later applies and there are no new dependencies. T196 adds no
configuration or runtime grants. Before activation, qualify the T88
non-bypass lock, meter, finish and guard roles and their exact row access,
including a receipt existence check scoped to the exact operation.
Require the paired finish and the authenticated worker connection with
T87 logging protections, and test the deferred guard under the final roles.

## Hosted isolated exchange

The hosted signing invitation suite runs the T177 first-code worker and
the T194 verification worker against the pinned PostgreSQL image with
networking disabled. The fixture commits an invitation dispatch and
first-code issuance before admitting the original T166 verification
request. It observes the synthetic code draw in memory for that issuance.
Fresh per-run fixture keys are independent of developer settings and no
presented code, cookie or command proof crosses the SQL pipe.

The harness commits T195 admission separately from T196 prepare and
T198 finish. The latter two share one pinned backend, authenticated
login and top-level transaction. A separate connection reads the durable
receipt and live proof projection before the original T190 reply can
release it. The signer first gets a metered denial and a T212 retry
deadline shorter than the original T162 bundle. The retry and the
viewer's first verification each get a confirmed session. The test uses
the installed cookie and fresh tab to admit both T192 commands and checks
their T189 proofs against the committed binding. It checks the T10 event
against the exact assignment and receipt and verifies the chain against
the stored head, including changed and missing event denials. The suite
also checks exhaustion, duplicate admission, a changed membership version,
a rolled-back finish and loss of original commit confirmation for each
finish outcome. The T214 cases run the real T213 sign and view lookups on
separate primary sessions. They check loss of the entire original
acknowledgement or just readiness, loss of the recovery acknowledgement, a
crossed tuple and expiration during recovery. Each case counts one T110
comparison and verifies exactly one durable result. The original browser
exchange receives only its fixed error and no cookie or tab proofs.

The isolated harness uses an owner fixture and local socket `psql`
sessions under `postgres`. The SQL observer reads only synthetic rows.
The harness observes the original `COMMIT` command tag and an idle backend
with no transaction. It does not read the driver's actual
`ReadyForQuery` protocol frame. A separate synthetic wire exchange runs
the T194 worker through T190. It supplies the locked SQL projections in
memory, then loses the T113 original connection after a `COMMIT` tag
without readiness. The worker's pinned request reaches the T113 recovery
adapter, which checks the exact T213 binary bind on a fresh connection.
Confirmed recovery, lost readiness and rollback all leave the original
browser response unavailable. The hosted
fixture provisions the disposable owner login for one synthetic company
at a time. The separate T213 ACL suite qualifies the restricted recovery
logins. The driver recovery entry remains synthetic-only. No application
settings, runtime grants or dependencies are added. AGPL-3.0-or-later
applies.

Before activation, qualify the deployed PostgreSQL adapter and
physical transport on isolated PostgreSQL under
[T88](signing-service.md#qualification-before-activation),
[T112](signing-code-receipts.md#qualification-still-required) and
[T113](signing-transaction.md#activation-gates). Cover locked duplicate
admissions, retained-source retirement, crossed continuations, budget and
authority races, exact receipt writes, rollback, commit loss and observed
projection changes. Qualify the original T120 browser and HTTPS ingress
response under both supported deployment profiles.
