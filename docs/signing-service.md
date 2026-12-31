# Private signing service

[Proposed decision 0059](decisions/0059-signing-service-authority.md) sets
the implementation and qualification contract. Signing entry points and
private SQL access remain disabled until qualified. Use only the built-in
provider and leave sealed mode off by default.

## Request and authority boundaries

| Lane | Authenticated request | Allowed authority |
| --- | --- | --- |
| Member | Server-side web broker with a verified Supabase Auth session | Draft and authorized review reads; eligible administrator review, send/share, revoke, seal authorization or export. Each decision is explicit and separately recorded. |
| Guest | Server-side web broker with the exact verified invitation, challenge or session | Only the requested action for the bound recipient, review, purpose and attempt. A viewer has no signing actions. |
| Provider effect | Private delivery/finalizer process with its own workload identity | Claim, reconcile or complete persisted approved work under a lease fence. No authority to choose recipients, approve, sign as a person or post Equity. |
| Certificate | Isolated issuer with its own workload identity and deployment-owner activated key | Issue or recover one exact slot of a currently fenced attempt. Accept only the committed, approved manifest and pinned certificate identity. |

Use closed operation schemas on same-origin browser POSTs, including
protected reads which record an audit. Verify the exact configured public
Origin and Host and a server-issued, purpose-bound CSRF token tied to the
member Auth session, guest session or pre-verification browser nonce.
Keep GETs, prefetch and link scanners inert. Use the signing and viewer
landing shells and scoped cookies in the
[guest contract](signing.md#guest-credentials-and-evidence-privacy).
Credentials travel in cookies or bounded private request bodies, never in
URLs sent to the server. Require TLS, no redirects, no automatic retries,
no shared caching and no credential, request or response capture.
Return fixed failures without confirming whether another tenant's record exists.

The broker forwards member and guest commands on separate private HTTPS
routes. Require mutual TLS using the deployment CA, exact server DNS name
and allowlisted broker certificate identity per route. Use distinct
certificate identities and no browser listener for effect and issuer calls
or completion callbacks. Verify both peers at the service boundary. Give
each endpoint a fixed audience of permitted callers and methods. Strip
browser-supplied identity, forwarding and internal authorization headers.
Treat caller IDs, grants, approval flags, provider reports, PDF counts and
hashes as inputs to check. The worker resolves their authoritative
counterparts before using them. Install no signing routes, database logins,
provider credentials or key access in the general worker or Agent process.

- **Member authentication.** Use the same verified, non-anonymous user
  for the cookie session and the exact forwarded bearer. At the worker,
  verify that bearer via the configured Supabase Auth `getUser` endpoint
  over verified TLS. Require the exact configured Auth issuer, audience
  `authenticated`, role `authenticated`, valid `exp` and any `nbf`, a
  UUID `sub` matching the Auth reply and a matching UUID `session_id`.
  Require an explicitly non-anonymous Auth user and reject malformed or
  conflicting anonymous claims. Obtain issuer configuration from the
  deployment and compare after bearer verification. Never discover an
  issuer from the bearer. Resolve the currently selected company from
  verified workspace state. The database derives the actor from the
  matching live Auth session and finds the exact current membership.
  Never take tenant, user, grant or authority from browser headers or body.
- **Member revocation.** After the company and exact grant locks, lock
  the Auth user and session for share. Recheck account eligibility, session
  owner, deadlines and signing revocation in a fresh statement using the
  [qualified member session profile](#member-session-profile).
  Use user ID order for multiple Auth accounts and session ID order within
  each user. Reject missing, deleted, banned or anonymous users and absent,
  revoked or expired sessions. Wire supported sign-out paths to revoke
  the signing session by its verified UUID before clearing local cookies,
  using the same Auth session lock for the durable revocation. Also
  propagate Supabase logout. If remote revocation cannot be confirmed,
  clear local cookies and report it as unconfirmed. Async work derives
  from the recorded human decision and live authorizer grant and account,
  as required by that operation, rather than an expired browser token.
  A later member action or release always requires a live session.
  [Equity account checks](equity-active-sessions.md) ·
  [Existing sign-out behavior](agent-sign-out.md) ·
  [Supabase Auth session deletion](https://github.com/supabase/auth/blob/v2.200.0/internal/models/sessions.go)
- **Guest authentication.** Use a single-company deployment binding
  initially and choose `sign`, `view` or `final-confirmation` from the
  route and operation. The credential service checks the configured
  company, expected purpose, key version, authenticated scope and expiry
  before accepting an invitation. Use the [guest selector
  preflight](#guest-selector-preflight) to resolve a challenge or session
  inside that company before computing a candidate verifier. The purpose
  and pinned attempt serve as the guest audience. For code and session
  use, accept only after the credential worker compares the verifier
  under the accepting transaction's locks and SQL rechecks the exact
  credential parents, attempt, mailbox, lifecycle, live grant and
  deadlines. Keep the guest HMAC
  key, raw credentials and codes in transient credential handling.
  [Guest credentials](decisions/0034-guest-credentials.md) ·
  [Guest storage and budgets](signing-guest-storage.md)
- **Effects and issuer.** Use a separate database login per lane and a
  separate network identity for each process. Resolve operation, tenant,
  authorization, exact participants and inputs from a committed work
  reservation and an unexpired fenced claim. Never accept a submitted
  mailbox, certificate or content digest as the effect target. The
  deployment owner separately provisions and activates the certificate.
  The issuer alone can open the bundle/key, receives only the approved
  per-slot issuance inputs, and has no guest credential or envelope key.
  Only authenticated standard processing opens standard PDFs. Keep
  sealed plaintext and keys in the authorized browser.
  [Provider contract](signing-provider.md) · [Certificate custody](signing-certificates.md#outputs-and-custody)

### Member session profile

The initial member lane supports Auth v2.200.0 with its global session
timebox, inactivity timeout, low-AAL timeout and single-session enforcement
disabled. It enforces the per-session `auth.sessions.not_after` deadline.
The pinned Auth bearer lookup loads the user and session without running
refresh-time session policy checks. A successful `getUser` and a retained
session row cannot establish an unexpired session.

Before activation, the deployment owner must verify the effective settings
of every Auth instance behind the configured issuer and confirm that they
use the same qualified database. Check that `Sessions.Timebox`,
`Sessions.InactivityTimeout` and `Sessions.AllowLowAAL` are unset and
`Sessions.SinglePerUser` is false. Require a protected activation record
bound to the qualified Auth image, effective policy profile, issuer and
database. Only the deployment provisioner can set it. Check its active
generation at service startup and require that same generation under a
shared lock in each member transaction before locking Auth rows. To change
the Auth release, routing or session policy, close member admission,
disable the activation record under a conflicting lock and drain member
calls first. Reverify the effective settings and requalify before enabling
a new generation. An unverifiable, mixed or incompatible
profile leaves the member lane disabled. Supporting any of those limits
requires its own reviewed enforcement under lock and qualification.

Derive the actor from the exact locked `auth.sessions` row with the verified
`session_id`. Require its `user_id` to match the verified bearer subject and
the locked eligible `auth.users` row. With a fresh `clock_timestamp()`
after lock waits, require the verified token to satisfy `nbf` if present
and require that time to be strictly before the earlier of JWT `exp` and
the locked session's `not_after`, when present. A null `not_after` leaves
the JWT deadline as the bound in this supported profile. Deny invalid or
nonfinite deadlines. Recheck time at the final authorization boundary
while retaining the account, session and activation locks through commit.
Cap any member release by the resulting deadline. Refresh cannot extend
the `exp` of the exact bearer already submitted. Auth account and session
helpers project only the identity, eligibility and deadline columns.
[Supabase session limits](https://supabase.com/docs/guides/auth/sessions#what-are-the-recommended-next-steps) ·
[Pinned bearer lookup](https://github.com/supabase/auth/blob/v2.200.0/internal/api/auth.go#L149-L195) ·
[Pinned settings](https://github.com/supabase/auth/blob/v2.200.0/internal/conf/configuration.go#L267-L287) ·
[Pinned refresh checks](https://github.com/supabase/auth/blob/v2.200.0/internal/tokens/service.go#L242-L267) ·
[Session deadline column](https://github.com/supabase/auth/blob/v2.200.0/migrations/20221114143122_add_session_not_after_column.up.sql)

## Database functions and physical sessions

Provision four execute-only `LOGIN` roles, one per lane above. Grant
`CONNECT` to the target database, `USAGE` on a private command schema
outside Supabase's exposed schemas, and `EXECUTE` on that lane's
operation-specific functions. Revoke default `PUBLIC` execution at
creation. Give call logins no role membership, schema creation, database
temp tables or direct relation privileges. Check effective grants via `PUBLIC` as well
as explicit role grants. Existing browser,
`authenticator`, `service_role` and general worker roles receive no grants.
The deployment provisioner is separate from the four application logins.

Each accepting entry point is a `SECURITY DEFINER` function owned by its
lane's `NOLOGIN`, `NOSUPERUSER`, `NOBYPASSRLS` executor. Give those owners
only the needed column and helper privileges, no ownership of signing
relations, no role assumption and no arbitrary SQL interface. Pin
`search_path` to `pg_catalog, pg_temp` and schema-qualify all application
objects. Give helpers only private execute grants. For locks on shared
Record and Auth rows, isolate the narrowly scoped SQL helpers, including
any UPDATE privilege required by PostgreSQL for a row lock, behind
fixed queries. Give these helpers no generic mutation path.

Establish a protected, transaction-local SQL authorization context through
the fixed entry points. Bootstrap through restricted lookups for the
server-selected company and exact Auth session, exact guest credential
chain, or committed work claim. Use the separately
authenticated call login and checked operation to choose the bootstrap
path and resolve live authority in the database. SQL resolves the actor,
exact grant snapshots and effect scope from authoritative rows. The
bootstrap lookups supply only the row identities and eligibility data
required for the command or guest verifier derivation. Use a private
context record keyed by backend PID and current transaction ID,
created and removed only through internal routines inside the same
transaction. Include the resolved company, operation and allowed resource
scope. Use that verified context in `USING` and `WITH CHECK` predicates.
Reject absence and mismatches. Never derive RLS scope from a writable
session GUC, HTTP claim or unverified payload. Enable and force RLS on
signing tables, including any staging, context, work and receipt tables.
Keep deny policies and append-only guards for existing roles and add
only the executor policies and rights each operation needs. Qualify the
bootstrap and context routines with the same least-privilege checks.
[PostgreSQL 17 function security](https://www.postgresql.org/docs/17/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY) ·
[Row security](https://www.postgresql.org/docs/17/ddl-rowsecurity.html) ·
[Row lock privileges](https://www.postgresql.org/docs/17/sql-select.html#SQL-FOR-UPDATE-SHARE)

### Terminal guest writes

Migration [05776](../supabase/migrations/20261201005776_signing_guest_commit_roles.sql)
keeps consent (T234), document preparation (T240) and release (T241) on
one physical Read Committed transaction per write, following the T255
split-role precedent. During the accepting call the restricted executor
resolves the live authorization, exact links and pending frame, checks
the receipt and journal, and retains the original authority locks.
Finish completes the named T195 pending guard before returning. The
separate deferred invoker checks only the inserted audit row, exclusive
wall-clock deadlines, authenticated login, backend and transaction ID at
commit. It performs no protected relation lookups under the guest login.
Earlier release evidence predates the new commit-context columns and
remains valid historical evidence.

Once finish succeeds, validate its tentative response in memory. Send a
standalone `COMMIT` as the next SQL operation, or send `ROLLBACK`.
Forcing a deadline constraint early fails with the fixed operation
diagnostic. A transaction-scoped advisory lock under key
`(205776, backend PID)` marks a successful finish. Every exposed T88
command entry point must check
`opencharter_private.assert_signing_guest_transaction_open()` inside its
protected executor block before dispatch. The execute-only login cannot
change protected rows directly. Both the marker and the authority locks
end with commit or rollback. Preserve the bounded connection timeouts
and reserve this advisory lock namespace.

Before returning from the fixed private entry points, force the named
integrity guards that query protected rows under the executor. For T163,
complete `signing_guest_first_code_pending_no_commit`. For T184, complete
`signing_code_entry_current_no_pending_commit`. For T215, complete
`signing_guest_start_logout_no_pending_commit` for a start logout, or
`signing_code_entry_current_no_pending_commit` for a code-entry logout.
Keep the existing exact pending and physical session checks inside those
commands.

The disposable PostgreSQL 17 race harness provisions an execute-only
guest login and a separate restricted definer owner for synthetic signer
and viewer tenants. It checks the existing isolated profile and exercises
the real consent, preparation and release calls under the split roles.
The deployment must still qualify its actual role grants, verified request
scope, driver, session profile, timeouts, advisory lock namespace and
T87 diagnostics before activation. The migration adds no production
role memberships, grants, dependencies or licences.

### Guest selector preflight

A `gs1` cookie carries an opaque locator and secret. The credential worker
checks the bounded canonical format and ingress budget, then calls a fixed
guest-only preflight over its qualified database connection. Use a separate
fixed challenge lookup for a code POST that passed the pre-verification
CSRF check. These short transactions precede credential verification.
The guest login has execute access to the fixed commands. Provision the
company binding for that login in private database state and fix the
purpose in the route-specific command. The only supplied lookup value is
the UUID selector.

Give preflight a separate `SECURITY DEFINER` owner with `NOLOGIN`,
`NOSUPERUSER` and `NOBYPASSRLS`, no table ownership or role membership,
and column-level `SELECT` only on the credential tables. Limit the grant
to exact parent join keys, format and key versions, the scope tuple and
the selected credential's expiry. The role may read the invitation's
keyed verifier as a parent join key and code derivation input. Grant
execution only to the guest login and revoke `PUBLIC` execution.

Use a separate protected lookup record keyed by backend PID and current
transaction ID, with the same forced RLS and private fixed routines as
the authorization context. Its own policies bind the preflight owner to
the current backend and transaction and the authenticated guest
`session_user`. Install only the deployment-bound company, fixed
purpose, credential kind and first selector. The record grants no
authorization. Clear it on command return and roll it back on error.
For the preflight owner add a separate `FOR SELECT` RLS policy on each
credential table. Require the following matches:

- `signing_guest_sessions` matches the lookup company and exact session
  locator for a session lookup.
- `signing_guest_challenges` matches the lookup company and either the
  exact code POST challenge selector or the challenge ID read from the
  selected session under the same lookup.
- `signing_guest_invitations` matches the lookup company, route purpose
  and exact invitation key read from that challenge.

Only the fixed routine fills the parent selectors, in that order.
Follow the tenant-qualified foreign keys and require a single complete
chain with the active credential versions before returning a bounded
projection. The session projection contains the exact scope, challenge
ID, expiry and versions. For codes, return the exact scope, challenge
expiry and versions and the invitation verifier that the T13 MAC binds.
Return the same empty result for absent or crossed scope. Deny unrelated
reads and all credential mutations for the preflight owner. Keep the
projection inside the credential worker. It contains no mailbox,
document, grant, lifecycle data, or stored code or session verifier.
Preflight reserves no use and takes no credential row locks.
[Guest storage and tenant-qualified keys](signing-guest-storage.md#sessions) ·
[PostgreSQL 17 policies and locking](https://www.postgresql.org/docs/17/sql-createpolicy.html)

### Locked guest verification

The credential worker alone runs the ADR 0034 code and session comparison.
It authenticates the private request before opening the transaction. Check
the canonical code or cookie shape, active key version, ingress limits and
any required CSRF proof first. Use preflight as a metadata hint. Generate a
fresh random operation UUID in the worker for each admitted request. Bind
only the selector, expected metadata, fixed operation and that UUID to
the first SQL command. Raw codes, session secrets, the guest HMAC key and HMACs computed
from submitted credentials stay in the credential worker. For invitation
redemption verify the tag in the worker before any invitation lookup, as in
ADR 0034.

1. **Prepare.** On the checked direct connection, start a Read Committed
   transaction and call the operation's fixed prepare function. Take the
   company lock first, then the ordered live authority and source locks,
   envelope, review, exact assignment `FOR NO KEY UPDATE`, invitation,
   challenge and, for a session use, session. Include any replacement
   targets in the ordered credential locks. In a fresh statement rejoin
   the exact tenant-qualified chain under lock. Match the preflight
   binding to the locked company, envelope, review, assignment, route
   purpose, attempt, selector, projected challenge ID, active versions
   and canonical expiry. Resolve the exact invitation key and any other
   parent selectors from the locked chain. Match the requested resource
   to that scope. Recheck the live grant, mailbox/contact binding,
   stage, deadlines and parent dispositions. For a code require a
   consumed, unsuperseded and unrevoked invitation, a current unconsumed
   and unrevoked challenge and fewer than five challenge failures. Use
   the restricted context below to call T42 `check_verification` for
   that exact assignment, taking the failure budget lock after the
   credentials. Require `allowed`. For a session use require its own
   current lifetime and earlier consumption of its challenge and
   invitation, with both parents free of invalidation even after their
   redemption windows elapse. Session use does not acquire the code
   budget lock.
2. **Compare.** Immediately before the projection, recheck expiry
   against fresh database time after all lock waits, including the
   budget. Return a bounded private projection of the exact locked
   credential's ADR 0034 inputs, its stored verifier, that database
   time, the earliest effective deadline and a one-use continuation
   UUID generated by SQL. Keep the transaction,
   physical backend and all locks open. The worker checks the reply
   against its pending operation and pins the credential key generation
   across both steps. Use the raw credential in memory and the locked
   inputs in the T13 `verifyCode` or `verifySession` path. Compare
   canonical 32-byte authenticators with Node's `timingSafeEqual`.
   Qualify a typed internal outcome from the T13 helpers before
   activation so only a completed unequal code comparison can request a
   charge. Treat expiry, malformed data and verifier errors as rejections.
   The projection, verifier and continuation stay in the credential worker.
3. **Finish.** Bind the continuation and closed comparison verdict to
   the paired fixed finish command on the same connection and transaction.
   A matching code path also binds the fresh session locator, expiry and
   stored verifier generated by the worker with T13. Keep the new cookie
   transient until commit. Match the pending context's backend PID,
   current top-level transaction ID, authenticated guest `session_user`,
   exact operation, operation UUID, continuation, credential and
   assignment scope. Mark the continuation used and retain the protected
   record through receipt insertion. Recheck the locked tuple, eligibility
   and deadlines with fresh database time and
   require the same active key generation. Retain the locks through
   commit. Only a match installs full scoped guest authorization and
   permits the requested state, audit and authorized receipt writes. Code
   finish uses the [fixed receipt writer](#code-verification-receipts) for
   session creation or metered denial. An unequal session comparison,
   invalid context or failed check requires rollback and a generic denial.

Only the authenticated credential worker holds this guest login. The
broker has no command access and accepts no comparison verdict from the
browser. SQL trusts the worker's local result only for the exact pending
credential and operation in the current transaction. A continuation
selects that pending record and grants no guest access. Use one prepare
and at most one finish per worker transaction. While locks are held,
perform only bounded local credential work and SQL round trips. Finish
Auth calls, mailbox preparation and artifact processing before entry.

On this guest path qualify per-session `lock_timeout = 500ms`,
`statement_timeout = 2s`, `idle_in_transaction_session_timeout = 1s` and
PostgreSQL 17 `transaction_timeout = 5s` before the first private bind.
Apply a worker monotonic deadline of five seconds for the transaction
and at most 500 ms between receiving the projection and submitting
finish, capped by any remaining operation or credential deadline.
On cancellation, timeout, worker error or a lost reply between steps,
roll back and close the physical connection. Discard it on failed
rollback. Database timeouts terminate abandoned sessions. A different
connection cannot resume finish. After a potentially sent commit,
recover only the exact durable receipt as specified below. A new
attempt after known rollback requires fresh locks and eligibility checks.

Trap errors in each function's protected PL/pgSQL block under T87. A
finish failure also requires outer rollback, including all preparation
writes. Use a deferred constraint trigger on the protected pending
record to reject a bare `COMMIT` after prepare. Give its fixed
`SECURITY DEFINER` trigger function a narrowly privileged
`NOLOGIN`, `NOBYPASSRLS` owner. Its only context-table access is
`SELECT` under an exact backend, transaction and `session_user`
policy. It checks the pending row identified by the trigger under
either the finish executor or the guest login and emits only a fixed
failure if that row remains. On an allowed action or metered denial,
finish removes the pending record and clears the auxiliary contexts
in the same protected block as
the effects, then forces deferred checks before returning. A finish
failure restores the pending guard through subtransaction rollback.
An early commit cannot retain an initialized budget row or a usable
context. Treat both command replies as tentative. Discard transient
verifier material and driver results when the operation ends. Apply
T87 to both binds, projections, errors, rollback and commit.
[T13 worker helpers](../packages/signing/src/guest-credentials.ts) ·
[Node 24 constant-time comparison](https://nodejs.org/download/release/v24.23.0/docs/api/crypto.html#cryptotimingsafeequala-b) ·
[PostgreSQL 17 timeouts](https://www.postgresql.org/docs/17/runtime-config-client.html) ·
[Deferred triggers](https://www.postgresql.org/docs/17/sql-createtrigger.html)

### Restricted guest metering and trigger access

Keep the preflight owner read-only. For locked work use fixed functions
with separate `NOLOGIN`, `NOSUPERUSER`, `NOBYPASSRLS` owners for credential
locking and metering. The guest call login remains separate. The internal lookup
resolves selectors as in preflight, then fixes the exact row keys in a
protected context for locked reads. Grant the lock owner `SELECT`
on the columns needed by its exact-key queries, including eligibility
and derivation fields. Grant column-level `UPDATE` on one column per
locked relation to satisfy the lock privilege. Use exact-row `SELECT`
and `UPDATE USING` policies with `WITH CHECK (false)` for this owner.
Return the verifier projection only from prepare after eligibility.

Activate the metering context in a fixed internal routine after locking
and checking the live authority, exact assignment and credential chain.
Bind it to the pending backend, transaction, authenticated call role,
route operation and operation UUID. Store the exact assignment tuple
`(company_id, envelope_id, review_revision_id, assignment_id)`, the
invitation key, the challenge ID and its locked failure count. One
phase authorizes `check_verification` in prepare. The other authorizes
`record_failure` in finish only after the bound unequal verdict and
fresh eligibility checks. Scope the policies by execution role, phase
and every row key from the protected record. Only fixed command paths
can enter the phases or select the budget. Before full guest
authorization the context grants the meter owner only these rights:

| Relation | Column grants and exact policy scope |
| --- | --- |
| `signing_envelope_recipients` | Grant `SELECT` on the four assignment key columns and `UPDATE (assignment_id)` for the meter's repeated `FOR NO KEY UPDATE`. Match all four columns in `SELECT` and `UPDATE USING`. Set `WITH CHECK (false)` to forbid assignment writes. |
| `signing_guest_limits` | Grant `SELECT` on the assignment columns, `budget`, `event_ids` and `event_times`, `INSERT` on the assignment columns and `budget`, and `UPDATE` on the event arrays. `SELECT USING` and `UPDATE USING` match the exact assignment and `failure` budget in both phases, including the lock read. `INSERT WITH CHECK` matches those keys and requires empty arrays in both phases. `UPDATE WITH CHECK` matches the same keys, requires the failure-write phase and binds the appended event to the pending operation UUID. Keep the immutable-key and event bounds guards. |
| `signing_guest_challenges` | Grant `SELECT` on `company_id`, `id`, `invitation_verifier`, `issued_at`, `expires_at`, `failed_attempts`, `consumed_at` and `revoked_at`, and `UPDATE (failed_attempts)`. `SELECT USING` requires the failure-write phase, exact company, challenge and invitation key and keeps the unused row visible after the increment, including at five failures. `UPDATE USING` requires the locked old failure count below five and a live unused challenge. `WITH CHECK` retains the exact row binding and unconsumed, unrevoked state and requires an increment of exactly one. Keep the existing lifecycle trigger. |

The internal meter owner alone executes the invoker-rights T42 function
for these phases. Require `record_failure` to return `allowed` and verify
the exact operation event was appended. Update exactly one challenge
and invoke the fixed denial receipt writer before clearing the pending
context. Commit the shared failure charge, challenge increment and
receipt together before returning the generic denial. A duplicate,
limit, missing expected row or failed write rolls back the operation.
The failure phase grants no credential consumption, revocation,
session issuance, full authorization or artifact access. Neither phase
permits `DELETE`, issuance-budget access or unrelated rows.

`check_verification` can initialize a missing row. Both it and
`record_failure` use `INSERT ... ON CONFLICT (...) DO NOTHING`.
The `SELECT` and `INSERT` policies must accept the proposed empty row
even when the exact budget already exists. The failure-write phase
must first find the same row locked in prepare, including one
initialized by that prepare.

Use distinct rights for successful challenge consumption and session
insertion, and separate scoped issuance rights for `issue`. That
command uses the same assignment and budget grants and policies,
scoped to the `issuance` budget, issuance phase and new challenge UUID
as event ID.
The session writer may only consume the verified challenge and insert
its new session. Bind `INSERT WITH CHECK` to the exact company and
challenge and to the fresh locator, expiry and stored verifier validated
in finish. Bound expiry by ADR 0034's session lifetime and the locked
assignment, envelope and applicable attempt deadlines. Grant only the
transition and insert columns the fixed commands need.

The existing after-insert triggers run with invoker rights. For challenge
insertion give that writer `SELECT` on the exact invitation key,
consumption and invalidation fields and a column `UPDATE` grant for
the trigger's `FOR SHARE` lookup. For session insertion give its
writer the same invitation rights and `SELECT` on the exact challenge
key, parent key, consumption, revocation and expiry, with
`UPDATE (consumed_at)` for its challenge lock and transition. Both
writers need exact-row `SELECT` and `UPDATE USING` policies in their
authorized operation contexts for these trigger reads. Use
`WITH CHECK (false)` for any invitation access used only for a lock.
Keep the session writer's challenge visible to the trigger after
consumption, while the fixed update and history guard permit only one
consumption of the expected previously unused challenge. Require the
exact eligible parent rows to be visible under the real writer's RLS
before insertion. An RLS-filtered parent cannot count as eligible.
[PostgreSQL 17 policy checks](https://www.postgresql.org/docs/17/sql-createpolicy.html) ·
[T42 invoker meter](../supabase/migrations/20261201005340_signing_guest_limits.sql) ·
[Challenge parent trigger](../supabase/migrations/20261201005320_signing_guest_challenge_storage.sql) ·
[Session parent trigger](../supabase/migrations/20261201005330_signing_guest_session_storage.sql)

### Code verification receipts

The code prepare and finish pair uses an append-only receipt table in the
private schema. Its columns are the company, envelope, review revision,
assignment, purpose, attempt, challenge ID, fixed code-verification command,
worker operation UUID, authenticated guest login and closed outcome
(`metered_denial` or `session_created`). Require a unique key on company
and operation UUID and the T13 purpose/attempt shape. The challenge ID pins
the immutable credential input across replacements. The receipt carries
no code-derived value, session locator, bearer, verifier or authorization.

Use fixed `SECURITY DEFINER` insert and recovery functions with distinct
`NOLOGIN`, `NOSUPERUSER`, `NOBYPASSRLS` owners, no table ownership or
role membership and the pinned search path above. Enable and force RLS on
the receipt and its protected context. Revoke `PUBLIC` execution. Give
the guest finish executor alone `EXECUTE` on the insert function and the
guest call login alone `EXECUTE` on the purpose-specific recovery functions.
Give neither caller table grants. Give the insert owner column-level
`INSERT` only on the listed receipt columns and the recovery owner
column-level `SELECT` only on those columns. Grant each owner execution
of its fixed context helpers and the recovery owner execution of the fixed
company-lock helper. Give them no direct context-table grants. Deny receipt
`UPDATE`, `DELETE` and `TRUNCATE` and all credential and release rights to
both owners.

- The insert function uses the protected finish record while the original
  locks are held. Its role-only `FOR INSERT WITH CHECK` requires the exact
  row tuple (including null-safe attempt matching), backend PID, top-level
  transaction, authenticated `session_user`, command and operation UUID.
  It requires the fixed outcome selected by finish after the two failure
  writes or after authorized challenge consumption, session creation and
  evidence writes. Finish alone installs that phase and outcome. Derive
  all receipt fields from the protected record. Use a plain insert without
  `RETURNING` and fail the whole transaction on any conflict or missing
  write.
- The worker pins the exact scope and operation from the locked prepare
  in bounded request state that survives closing the SQL connection.
  Only the worker can correlate an internal retry to that state. Accept
  no operation ID or recovery tuple from the browser and provide no
  recovery endpoint there. Match a retry to the pinned command and
  immutable tuple. Reject any conflict. A retry of an operation with
  a possibly sent commit enters recovery only. Retain the receipt for at
  least as long as an operation can be recovered.
- On recovery use a fresh qualified primary connection. Resolve the
  company from the guest login binding and the command and purpose from
  the fixed recovery entry point. Install a temporary read context for
  the worker's pinned tuple through the fixed internal routine. Scope its
  policies to the recovery principal, backend PID, top-level transaction
  and authenticated `session_user`. Reuse the fixed company-lock helper
  and take the same company lock as finish in its own statement. In a
  fresh Read Committed statement the reader's role-only `FOR SELECT USING`
  matches every receipt identity field, including null-safe attempt,
  challenge, operation UUID and login. Project only the closed outcome
  or an empty result. Clear the context on return and on rollback. Take
  no credential or meter locks and do not check current credential
  eligibility. The fifth failure, expiry or replacement cannot hide the
  original outcome, and the replacement cannot match its receipt.

Only a confirmed recovery transaction with an exact receipt resolves the
previous commit. An absent or crossed receipt returns a fixed unavailable
result. A failure to obtain the serialized read leaves the outcome
unconfirmed. Recovery never re-enters verification or reissues a credential. A lost
reply on session creation discards the transient cookie and reports no
session to the browser, even when recovery confirms the write. Begin
again only through a fresh admissible operation, with an authorized
replacement when needed. Loss of the worker's pinned state also ends
recovery and leaves any committed state subject to the normal lifecycle.
Apply the physical session and T87 rules to both receipt paths.
[PostgreSQL 17 row policies](https://www.postgresql.org/docs/17/sql-createpolicy.html) ·
[Read Committed snapshots](https://www.postgresql.org/docs/17/transaction-iso.html#XACT-READ-COMMITTED)

### Physical transaction profile

For every lane, use a dedicated `pg.Client` on the direct primary
endpoint with hostname and CA verification. Keep one physical connection
through startup checks, `BEGIN ISOLATION LEVEL READ COMMITTED`, the command,
and `COMMIT` or `ROLLBACK`. Bound concurrent connections per lane. Close
the connection after each transaction in the initial rollout. Disallow
PostgREST, Supavisor, PgBouncer and replica reads for this connection.
Before the first private bind, verify the backend identity, effective
login and role, `row_security = on`, writable primary, `fsync = on`,
`synchronous_commit = on` and the DBA-set
[T87 diagnostic profile](signing-sql-privacy.md#required-write-boundary).
Apply finite lock, statement and idle-in-transaction timeouts. A missing
or unqualified setting leaves the lane unavailable. Requalify any future
connection reuse and verify the profile before each private transaction.
[Supabase direct connections](https://supabase.com/docs/guides/database/connecting-to-postgres#direct-connection) ·
[PostgreSQL 17 commit settings](https://www.postgresql.org/docs/17/runtime-config-wal.html#GUC-SYNCHRONOUS-COMMIT)

Use a fixed, unnamed extended-protocol query with a single typed
`bytea` argument. Pass an owned Node Buffer so the driver binds binary
input without SQL literal formatting. Decode, validate and authorize
inside an exception-protected PL/pgSQL subtransaction that includes all
nested DML and immediate integrity checks. Force any future deferred
integrity checks inside that protected block before reporting success.
Keep the dedicated commit-time deadline guards deferred as described in
[Terminal guest writes](#terminal-guest-writes). T87 applies
from Parse and Bind through `COMMIT`. In particular set both parameter
log lengths to zero, `log_statement = none`, `log_duration = off`, both
statement duration thresholds to `-1`, `log_transaction_sample_rate = 0`,
`log_error_verbosity = terse`, `log_min_messages = panic` and
`log_min_error_statement = panic`. Exclude unsafe SQL auditing and
query-plan sinks, proxies, APM, process diagnostics and crash artifacts.
Discard raw errors, notices, causes and result objects in diagnostics.
Keep only fixed outcomes and bounded counters. Preserve the committed
product audit. Check server settings and all enabled sinks rather than
relying on fixed function messages. [PostgreSQL 17 protocol](https://www.postgresql.org/docs/17/protocol-flow.html#PROTOCOL-FLOW-EXT-QUERY) ·
[Logging](https://www.postgresql.org/docs/17/runtime-config-logging.html) ·
[Pinned bind serialization](https://github.com/brianc/node-postgres/blob/pg%408.23.1/packages/pg-protocol/src/serializer.ts#L116)

For accepting commands in Read Committed, take the company row
`FOR UPDATE` in its own statement before protected lookups. Lock the union
of applicable exact memberships
`FOR SHARE OF m` in grant ID order. Include the caller, reviewer,
Governance author and reviewer, send authorizer, designated assembler and
other decision authorizers where relied on. In fresh statements compare
tenant, actor, exact grant ID, full UTC microsecond version, role and
workspace scopes. Resolve Auth, appointments, contact heads, and the
exact source parents and versions through fresh tenant-qualified queries.
Lock relevant live appointment and source parent/eligibility rows in
stable ID order, followed by exact immutable version rows, and recheck
pinned versions and metadata revisions. Qualify their lock compatibility
with the Record, Auth and Vault mutation paths. Then lock envelope,
review, assignment and credential rows using T42's invitation, challenge,
session and budget order. Take trusted wall time after waiting and check
strict expiry again at the last authorization boundary. Use T10's
envelope lock to append the event and advance the head. Hold all locks
through commit of the state, audit and receipt.
[T51 locks](signing-contact-history.md#transaction-contract-for-the-signing-service) ·
[T56 checks](signing-consent-links.md#private-transaction-and-signing-checks) ·
[T77 terms](signing-review-terms.md#current-review-and-grant-checks) ·
[T10 journal](signing-journal.md#private-append)

Treat SQL results as tentative. Require the expected successful
`COMMIT` command tag and completion through ReadyForQuery on the same
connection. A rollback tag, cancellation, timeout, disconnect or suspect
commit acknowledgment cannot grant authority. Return a fixed denial for
a committed code-metering outcome only after confirming commit or
recovering its exact receipt. Roll back authorization or validation
rejections. Retry a known rolled-back transient contention failure with bounded backoff and new locked checks.
For uncertain commits, close the connection and resolve the durable
receipt through a fresh scoped transaction, serialized on the same
company and operation, before considering replay. Expose only an exact
authorized receipt. Its identity binds tenant, operation, actor or
assignment, review, purpose, attempt, idempotency key and immutable
inputs. A changed input under the same key fails. For code verification,
use the [fixed preauthorization recovery](#code-verification-receipts)
and its outcome-only projection.
[PostgreSQL 17 commit](https://www.postgresql.org/docs/17/sql-commit.html) ·
[Pinned driver completion](https://github.com/brianc/node-postgres/blob/pg%408.23.1/packages/pg/lib/client.js#L373)

## Artifact transfer and verification

Reserve opaque artifact identities and an owned staging attempt in a
short transaction. Admit and verify one frame at a time. Use at most
64 KiB of validated command metadata and one bounded frame per SQL
input. Cap the corresponding octet-stream body at 25 MiB on the web
and private HTTPS legs, with a separate 64 KiB cap for metadata-only
commands. Reject compression and enforce caps on chunked input. Enforce T71's 8 MiB original, 24 MiB standard rendition and 16 MiB
sealed rendition caps plus 33 bytes of framing, and 32 MiB of payload
per stage. Never serialize a set of frames into one SQL message.
Retrieve one exact authorized frame as bounded canonical Base64 text
within the service. PostgreSQL Base64 inserts line breaks, so remove
those in the fixed projection and verify canonical encoding, expected
length and digest before use. Qualify the driver with arbitrary binary
values, including zero bytes. Its data-row parser is text-oriented.
[PostgreSQL 17 `bytea` encoding](https://www.postgresql.org/docs/17/functions-binarystring.html) ·
[Pinned data-row parser](https://github.com/brianc/node-postgres/blob/pg%408.23.1/packages/pg-protocol/src/parser.ts#L309) ·
[Frame checks](signing-reviewed-pdfs.md#required-check-before-use)

Enforce inclusive caps while reading, before allocating or encoding.
The largest Base64 frame reply is 33,554,476 ASCII bytes, with small
fixed metadata bounded separately. A full original plus rendition set
holds at most 64 MiB plus 528 bytes of frames. Budget the driver's
buffered message and conversion copies, the synchronous T79 input and
the parser's working set separately. Start with one active full-set job
per artifact process and a 384 MiB process ceiling for the transfer and
verification lane, with rendering inside its separate sandbox. Set DB
connection and stage quotas before accepting work. Measure RSS and
backend peaks for max-size sets and concurrent lanes on the deployment
sizing. Reject excess work, and stop activation if the budgets fail.
The PostgreSQL field size ceiling is much larger than these application
limits. Use bounded private scratch, abort on failure and clean up
abandoned stages. [PostgreSQL 17 limits](https://www.postgresql.org/docs/17/limits.html) ·
[T29 PDF limits](signing-limits.md)

A short audited preparation transaction pins the exact inputs and grants
internal access to immutable staging or protected artifacts. Release no
browser bytes from that transaction. Outside locks, load the complete
independently resolved projection and verify T79 against the independently
read T04 commitment, using actual frame bytes, exact UTC microseconds and
complete T56/T66/T71/T77/T78 inputs. Authenticate opened standard
sources against the authorized Vault version, length and digest, measure
the actual opened and normalized PDFs in the isolated processing lane,
and bind their counts to the exact document rows. For sealed artifacts,
the service measures frames; the authorized browser authenticates and
independently measures the opened PDF. [T79 verification](signing-review-commitment.md#prepare-persist-and-verify)

The accepting transaction re-resolves every ordered scalar and row
identity under lock and measures exact stored frame lengths and hashes
again. Match the complete projection to the trusted preparation, including
the independently stored T04 commitment for an existing review. An
unrecognized link, missing row or mismatched measurement requires new
preparation or a new review. For review creation, calculate T79 from
trusted prepared data, then insert the T04 commitment and rows together.
Reread and verify the complete projection in the same transaction before
acceptance. Copy already staged frames into T71 in SQL. The follow-up
implementation must prove agreement between the transactional projection
and the T79 verifier on the versioned vectors and changed fields. Any
optimization that avoids retaining all frames must do the same work and
agree with the existing verifier.

For a release, prepare and verify the complete authorized projection in
private scratch, then take a fresh lock-protected authorization and commit
a one-use audit receipt for the exact principal, session, version,
artifact, scope and deadline. Mark the authorization used by the exact
request in that transaction. Start the response only after confirming
commit. Stream the verified bytes (or
verified ciphertext in sealed mode) over the authenticated private
channel and same-origin broker with backpressure, a finite deadline and
no buffering by intermediaries. Validate framing and exact scope before
starting the browser response. Stop on cancellation, expiry or known
revocation. A later request, range or reconnect needs fresh authorization
and audit. The audited transition authorizes that request's transfer.
It cannot recall bytes already disclosed. An interrupted response never
becomes a reusable storage URL or proof of display.

## Workflow and ordered verification

1. **Provision and review.** In an isolated project, provision the
   supported immutable T77 policies, contact history and pending
   Governance consent for two synthetic directors with distinct current
   appointments and authoritative contact revisions. Lock and independently
   authorize each source use and take it through the artifact preparation
   path. Authenticate each active T26 contact and separate T15 delivery
   copy, and check exact mailbox equality against the independently
   established Record binding. Bind the proof to the exact wrapper,
   contact, evidence, assignment and delivery versions, re-resolve those
   rows under lock, and repeat the check before subsequent effects.
   Freeze the standard ordered PDFs and assignments with T16 field and
   grant checks. In the review transaction insert the exact T04 revision,
   artifacts and assignments, select the review, then attach the T56 link
   and T77 terms. Re-read the complete set and T79 before review commit.
2. **Decide and deliver.** A live administrator sees that exact review
   and confirms a separate send decision. Recheck sources, roster,
   current grant and commitment. Commit the decision, per-recipient
   outbox reservations and audit. Claim only the eligible serial stage
   in another transaction with a fence. Recheck the exact destination
   and commit the short pre-dispatch claim before calling the configured
   mailer. Settle by verified handoff identity in a new transaction.
   Reconcile uncertain effects by stable delivery ID and transport
   status or deduplication. With neither, require a fresh authorized
   resend. Revocation before the claim stops the dispatch; a racing
   accepted handoff cannot be recalled. Retire affected credentials
   and prevent stale work from advancing state. Hold no locks over a
   provider, Auth network call, rendering, certificate process or stream.
3. **Verify and sign.** The first director's explicit redemption commits
   challenge issuance, the T42 budget and a mail reservation. The credential
   worker may hand off the transient code only after commit, to the exact
   reviewed mailbox. A lost code requires an authorized replacement with
   a fresh challenge under the shared limits. Use [locked guest
   verification](#locked-guest-verification) before permitting a code
   comparison. An eligible incorrect code commits the two counter changes
   and a denial receipt within the [restricted metering
   context](#restricted-guest-metering-and-trigger-access). On a match,
   consume the challenge once and commit the scope-bound session and
   verification evidence before setting its cookie. The verification
   record ties mailbox control to that exact director/contact, delivery,
   assignment, review and challenge. Before a preview or signature,
   recheck those bindings, the live session,
   source, review, role and stage. Commit an audited release for the
   selected PDF. Record explicit electronic consent first and a separate
   own-fields signature and evidence event afterward. Only then advance
   the second director to their eligible stage. Repeat for the second
   director. Supersession invalidates descendant sessions even if their
   invitations were consumed or expired.
4. **Finalize and export.** After both signatures, commit the exact
   T10 frozen head/count, required receipt set and fenced finalization
   inputs. Prepare, issue and independently verify each standard slot
   outside the transaction. Stage per-slot results privately. Under
   fresh locks verify the full artifact set, current pending approval,
   appointments, contact versions, sources and verified signature evidence.
   Commit completed artifacts, certificate of completion, the exact
   Governance closure, audit and receipt together. Keep the completion
   head/count separate from the live head. Export uses a fresh scoped
   audited release and verifies the completion snapshot, exact PDF,
   coverage, issuance token and pinned leaf; trust is checked separately.
5. **Sealed slot.** Bind the browser-encrypted original and normalized
   frames to the exact T65/T71 sealed upload, ciphertext versions, slot
   and measured frame digests. Keep decrypted page checks in the
   authorized browsers. After individual signatures freeze the journal
   prefix and pin the complete browser candidate set. Each signer
   uses fresh attempt-specific mailbox verification and separately checks
   the candidates and their own prior marks. Require the designated
   assembler and separate live administrator sealing authorization.
   The issuer signs only the pinned covered-byte digest and slot for
   that attempt and certificate. Stage privately; expose the complete
   committed issuance set only to the assembler after every slot passes.
   Publish after independent browser sealing verification and current
   authorization. Repeat exact slot verification at export.
   [ADR 0033](decisions/0033-sealed-finalization.md) ·
   [Issuance evidence](signing-issuance-evidence.md)
6. **Viewer release.** Select a standard secure-send review and an exact
   share decision. Verify a `view` guest session and the requested
   document/version and preview or download grant. Show the required
   disclosure and commit the audit before releasing only that eligible
   artifact. Viewer assignments cannot consent, sign or finalize. Optional
   engagement tracking is separate from the required access audit.

## Existing boundaries

Reuse Vault's verified broker identity and authorized, audited exact
version reads. Resolve signing's source access under its own transaction
locks. The Vault service-role RPC cannot write signing tables or attest a
signing release. Follow Equity's strict active Auth and exact-grant checks
and independent durable receipt recovery. Agent's commit-only gateway
and invocation fencing establish the analogous defense for its own
operations. Signing cannot use an Agent approval, run session, job lease
or RPC grant as authority. The two Equity handoffs wait for [T89](tasks/M4/M4-T89-signing-grant-contract.md) and a
versioned extension to T79. The posted award can receive exact linked
evidence; a pending grant can supply an authorized proposal candidate.
Equity's separate human approval and posting transaction own ledger writes.
[Vault transport](decisions/0009-vault-transport.md) ·
[Vault source locks and audit](vault-storage.md#worker-reads) ·
[Equity commit-only RPC](equity-worker-rpc.md#postgrest-transaction-mode) ·
[Agent gateway](agent-invocation-guard.md#verify-the-deployment-gateway)

## Qualification before activation

Use the pinned Node/Supabase toolchain and PostgreSQL 17, and the
[versioned database image provenance](decisions/0064-postgres-race-image-identity.md).
Capture the exact installed PostgreSQL, Auth, driver and TLS/gateway
versions and test only disposable local Supabase, Mailpit or fake mail,
synthetic signers and fixture certificates. Existing self-host setup
allows a private Node worker. Deployments need a direct primary path and
control of the DBA diagnostic settings to enable signing. Qualify the
actual network, Auth and logging profile again after upgrades.

- **Provision and deny.** Apply future command, narrow RLS, context,
  staging, decision/outbox, receipt and session-revocation migrations to
  a disposable database. Check all four table operations across all
  roles, wrong schema, spoofed contexts, cross-tenant joins, role
  assumption, temp-schema shadowing, and altered or retired source
  versions. Verify deny also through PostgREST, browser, general worker
  and Agent paths. Check the supported Auth issuer and audience,
  session deletion and expiry, cookie/bearer mismatch, CSRF, cross-route
  capabilities and wrong workload certificate on the actual routes.
- **Qualify member deadlines.** Prove the compatible Auth profile permits
  an eligible member, including a session with null `not_after`. In isolated
  Auth, retain the row and a still-valid JWT and set a finite `not_after`.
  Prove denial at equality, after expiry and after a lock wait that crosses
  the deadline, even when `getUser` succeeds. Test JWT expiry while the row
  remains live. Race refresh, sign-out, account changes and signing
  revocation. Enable timebox, inactivity, single-session and low-AAL policies
  individually, and test missing, mixed and stale profile attestations.
  Each must keep the lane disabled even for a bearer that passes `getUser`.
  Check that generation changes drain existing authorization transactions
  before Auth policy changes can take effect.
- **Qualify guest bootstrap.** Redeem an invitation and verify a code,
  then use the resulting `gs1` with no prior SQL authorization context.
  Check that preflight returns only the allowed projection and cannot
  authorize a release or inspect an unrelated row. Exercise unknown locators,
  equal UUIDs in other tenants, crossed purpose, review, assignment and
  attempt, and a valid locator with a wrong secret. Cross a deadline or
  revoke or supersede a parent between preflight and the accepting
  transaction's locked recheck. Verify generic denial, no full context and
  no effect.
- **Qualify locked guest comparison.** Use fixed test markers to prove
  the worker uses `timingSafeEqual` on the exact locked canonical
  verifier for both code and session. Assert no code comparison at the
  shared limit, after five challenge failures, at deadline equality,
  after a lock wait crosses expiry, or for a stale challenge, parent,
  assignment, version or purpose. Race resend, revocation and competing
  verification between prepare and finish. Verify the competing
  transaction waits on the prescribed locks and observes the committed
  result. Exercise mismatched continuation, operation, caller and
  credential tuple, a repeat finish and finish in a new transaction
  on the same backend or on another connection. Cross the credential
  and worker deadlines between steps. A comparator error cannot spend
  a failure slot or grant authorization.
- **Qualify exact guest grants and atomic metering.** Use the real
  non-bypass execution principals with no full guest context. Exercise
  eligible code mismatches against both a missing and a populated budget
  row. Verify the actual invoker meter can lock in both cases and only
  the exact challenge and scoped failure budget change. Check that the
  lock grant cannot mutate the assignment. Run the issuance and
  session-insert triggers under actual writer RLS, including exact
  parent visibility, crossed or ineligible parents and the
  post-consumption challenge lock. Deny issuance, consumption,
  session creation, release and crossed metering with the
  verification-only context. Inject failure after the shared meter update,
  after the challenge increment, after receipt insertion and during
  deferred checks. Verify rollback removes both counter changes, the
  receipt and any newly initialized budget row. A matched code spends no
  failure slot.
- **Qualify exact receipt recovery.** Test the real insert and read owners
  without full guest context. Deny raw relation access, direct writer
  calls, forged context and cross-role, tenant, assignment, review,
  purpose, attempt, challenge and operation lookups, including a conflicting
  tuple under the original UUID. Drop the acknowledgment after the fifth
  failure commits. Recover on a fresh connection while normal verification
  is closed. Repeat with expiry and challenge replacement before recovery,
  using only the original pinned operation. Exact retries return the same
  outcome. Verify one budget event, one increment and one receipt. Race recovery
  against an unresolved commit and prove the reader waits for settlement.
  Repeat with a successful session commit and lost reply. Check for one
  session and no cookie, bearer, release or second effect. After forced
  rollback, the serialized lookup returns empty. Unknown operations and
  missing worker state permit no lookup of another operation or replay.
  Check each recovery outcome and rejection against T87 sinks.
- **Prove cleanup between guest steps.** With a missing and an existing
  budget row, interrupt before the prepare reply, after receiving it,
  during comparison and before finish returns. Exercise a dropped
  client, idle and total transaction timeouts and an attempted early
  commit. Verify bounded lock release, no residual pending context or
  partial effects, and no verifier, cookie or protected result in
  external replies. Lose the commit acknowledgment after a successful
  commit and recover only the authorized fixed outcome. Include both
  SQL binds and the intermediate reply in T87 sink qualification.
- **Prove physical boundaries.** Inspect the driver on PostgreSQL 17
  using bounded synthetic markers. Exercise binary binds, malformed
  inputs before entry, RLS/native constraints and T71/T77 failures,
  deferrable integrity failures, cancellations and network loss before
  and after server commit. Assert no private marker in any enabled
  sink, including structured logs, notices and crash handling. Verify
  role, read/write profile and the exact commit tag, reject a
  rollback response, and exercise a second transaction in the same
  physical session to test context cleanup and profile drift. Check
  hard byte and process budgets with boundary-size sets and one-byte
  overflow. Verify transient retries and recovery by a fresh exact
  receipt, and no state transitions on a rejected or rolled-back path.
- **Race the workflow.** Use competing transactions for session
  revocation, same-scope grant version edits, appointment/contact
  changes, source eligibility, credential replacement, guest limits,
  competing outbox claims and expiry while waiting on a lock. Pause
  dispatch or issuer work and race lease takeover, revocation and
  missing commit acknowledgments. Verify exact receipt replay and no
  duplicate delivery, signature, closure or T10 append. Verify a
  committed frozen prefix after further events and reject a tampered
  or truncated copy. Inject one bad final slot or late closure
  failure and inspect for zero partial browser release or approval
  closure. Verify browser stream cancellation and stale-release refusal.
- **Run the journeys.** Run both isolated database and Playwright
  suites for the ordered two-director, viewer and sealed cases above.
  Include a scanner that takes no explicit action, keyboard and
  mobile signing, cross-recipient access, an isolated sealed browser
  and database-plus-master-key access without a sealed key. Exercise
  wrong slot, stale attempt, certificate-only replacement and single
  slot staging. Test certificate duplication and verify exact ordered
  sources, covered bytes, token and pinned certificate with independent
  readers. A lost release response may leave its audit without delivery.
  [Existing qualification workflow](../.github/workflows/verify.yml)

Before enabling each lane, implement its runtime and migration grants,
qualify the driver and topology, and verify the dependent lifecycle.
T64 owns certificate activation, T95 exact send/share decisions, T98
delivery recovery, and T89 the Equity handoffs. Standard PDF preparation
requires the reviewed inspection, rendering and normalization pipeline.
Sealed mode also requires qualified browser tooling, isolation, signer-private
submissions and complete-set issuance and publication. Keep unqualified
operations disabled. This specification adds no code, dependency,
configuration entry or licence change.
