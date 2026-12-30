# Verified guest flow proofs

The private signing credential worker prepares a new tab proof and two new
command proofs for the one session created by a successful code verification.
The initial commands are `open-notice` and `logout`. Each uses the same
`gt1` and `gc1` encodings as the pending flow and a separate session-stage
MAC context. The browser's session cookie still carries the existing T13
`gs1` credential. This worker module has no database, broker or browser entry
point.

## Prepare under the original verification locks

Use `loadGuestProofs` with the configured HTTPS origin, company and proof key
generation. Call its internal `verifiedFlow` with the active T13 credential
key version. Pass `prepare` the current T155 binding, code-entry bundle and
original normalized verify proof set. Supply a separate `locked` projection of
the authenticated verification operation, original binding metadata, exact
current challenge and T13 assignment scope. The projection must come from the
trusted worker and locked rows. Use the worker-generated verification
operation ID. Resolve the redeemed invitation and pending challenge and
check the current flow, authority and earliest live deadline under the
[T88 locks](signing-service.md#locked-guest-verification).

The helper requires the exact pending verify proof set and independently
matching projections. The caller separately checks the successful T110
comparison under the same locks and confirms the live decision, contact,
assignment, review, purpose and applicable attempt. Pass the T13 session
credential and its candidate T36 identity from worker custody, with the
trusted verification time. T13 authenticates the credential and verifier for
the exact challenge, assignment, purpose, attempt and exclusive session
expiry. Use the active credential key version from the exact locked
invitation chain. The candidate expiry must be within fifteen minutes of
verification and no later than the verified live authority limit. The
result is tentative. Any invalid input or mismatch returns no result.

The durable result carries the verified generation, verification timestamp
and three keyed proof verifiers. Use the pending command generation plus
one, without wrapping. Keep the immutable flow-to-operation-to-session
correlation and original slot metadata in the worker's private flow state.
Keep the T36 verifier with the session record. The session-stage MACs bind
the original configured origin, tenant, family, flow, binding and source
generation, exact invitation and challenge tuple, verification operation and
time, and T13 session identity, version, verifier and expiry. The fresh tab
and command secrets are independent 32-byte random values. Command MACs
also bind the fresh tab verifier and the exact command. MAC inputs reuse
the T120 proof key and separate tab and command domains with canonical
positional encoding and fixed-size constant-time comparison.

## Commit and transient custody

The integrating transaction must consume the challenge, record exactly one
T36 session and the verified flow state, retire every pending verifier
including any retained continuation, and insert the exact T112
`session_created` receipt. Apply the fixed T88 and T113 connection, lock
and commit checks. A separately qualified receipt from the confirmed
original transaction is required before taking the tab result. Independently
load the committed proof verifier projection and current verified state for
that operation and session. Pass both to `takeTransient` with the trusted
time before the original verification slot deadline. The one-use holder
authenticates its tab proof and both command proofs against the committed
verifiers. A mismatched or expired take consumes the held material. Keep
the separate T13 bearer in credential custody until the original committed
response. Send the session cookie through the dedicated HttpOnly cookie path
and give only the tab result to the initiating document. Discard the pending
browser proof material. Never serialize the complete worker result.

Call `discard` when the operation ends without handing off the result,
including cancellation, expiry, rollback, uncertainty and lost correlation.
Keep the held result only within the original operation's bounded lifetime.
[T112 recovery](signing-code-receipts.md#qualified-insert-and-recovery)
resolves the historical outcome. The caller discards the transient tab
proofs and session bearer on uncertain commit even when recovery later
finds a session. There is no replacement cookie or proof reply.

## Verified flow storage

[Migration 05680](../supabase/migrations/20261201005680_signing_verified_guest_flows.sql)
keeps one immutable binding per company and flow. Its exact T195 admission
supplies the original operation, authenticated login, challenge, source
generation and slot expiry. Follow the original T162 flow and its T161 work
to reconstruct the anchor and invitation. Use the saved source issue time
and the T212 retry deadline when present. Otherwise use the original T162
bundle deadline. Read the challenge times from the exact T35 row and the
session verifier and timestamps from T36. The binding retains
the finish transaction ID, original authority ceiling, verified generation,
verification time and three distinct T189 verifiers. Session expiration
and revocation preserve the binding and its parent history.

In the T198 equal branch, keep the T196 preparation and its locks open.
Recheck authority, both budgets, the completed comparison and the finish
deadline. Consume the exact challenge, insert its T36 session, complete
the required evidence and retire pending authority. The committed T195
admission already fences the original pending generation and retained
continuation. Keep the original T184 source available as history. Insert
the plain T112 `session_created` receipt, then insert the T197 binding
with that operation, session and exact authenticated login. This order lets
the T112 guard see the new session and the T197 guard see the receipt.
The T197 guard rechecks the live parent chain and the exact T196 preparation
on the same backend and full top-level transaction. The preparation's
independent authority ceiling and the live review deadline cap the session.
The earlier verification deadlines govern both verification and issuance.
Round the precise T36 database issuance time **up** to the first whole
epoch millisecond, then check that it precedes those exclusive deadlines.
Keep the session expiry within fifteen minutes of trusted verification time.

Only after the binding succeeds may T198 close the preparation and force
the deferred checks. Roll back the entire finish on any failure. Use the
fixed T87 write boundary for native insert and constraint diagnostics as
well as protected failures. The storage guard reports fixed contention
and unavailable diagnostics. Until T198 supplies the finish, the existing
T196 guard still prevents an incomplete commit.

For the original response, load the exact receipt and binding on the
qualified primary after T113 confirms commit. Match the company, flow,
operation, login, transaction, scope, source and session to the original
exchange. Independently read the T36 state and validate the T189 holder as
specified below. For subsequent commands, resolve the historical binding
by company and flow, then recheck live keys, session, authority and request
scope under the ordered locks. The live session has its own exclusive
lifetime, even when the original verification slot has elapsed. An
expired or revoked session remains available as historical evidence.

The new table uses forced RLS, explicit role revokes and append-only
history guards. This migration adds no runtime grants, settings or
dependencies. The repository's AGPL-3.0-or-later licence applies.

## Project the original verification response

The broker accepts the one private T166 `verify` handoff for the original
admitted POST and gives the injected verification worker an independent
request UUID. Supply the trusted request clock, ingress deadline and
request cancellation signal. The worker pins its distinct verification
operation on that same exchange before comparison. Pin the exact origin,
flow, challenge and T112 tuple. Include the qualified physical connection's
backend PID, full top-level transaction ID and authenticated database login
from that checked transaction. Pin the earliest live deadline from the
checked binding, slot, challenge and authority. Keep the clock and
cancellation checks active across prepare, comparison, finish, commit and
projection. The request deadline and 30-second response budget cap the
exchange. A subsequent live deadline may shorten it. The broker uses
elapsed monotonic time to avoid extending the budget as it observes the
clock. A canceled or
elapsed exchange aborts worker custody, drops its transient result and
closes its only response. The adapter must release its code, cookie and
proof references on abort or completion, including buffers it owns.

The worker must hold the T88 locks while checking the original proof set,
admitting a single slot, and applying the exact T112 finish effects. Close
duplicates and conflicting submissions under those locks, including
independently admitted copies. Complete and validate the exact receipt
insert on the checked physical connection. Require T113's actual
`COMMIT` tag and idle `ReadyForQuery` for that same backend and transaction.
The adapter calls the one-use private confirmation after validating the
receipt outcome, actual commit and complete presentation against
independently observed committed state. It supplies the original request
correlation, transaction, receipt tuple, outcome and a transient SHA-256
fingerprint computed from the exact checked presentation using the internal
digest helper. The broker matches the confirmation to the original pin
and checks the independently returned presentation against that fingerprint.
The fingerprint covers the outcome, expiry and every field of the
applicable cookie and browser proof bundle. Keep it in the private
exchange and discard it when that exchange closes. Keep credential keys
and durable verifiers in worker custody. Abort on malformed, duplicate,
crossed or late frames. A timeout or lost acknowledgment closes the
original exchange. Keep any separately qualified T112 recovery private
and historical, with no replay or replacement cookie.

For a committed session, recheck the current verified flow and the exact
T36 session in credential custody. Use the committed session ID and expiry
for this operation. Authenticate the held T13 bearer against that session's
verifier and scope. Take the T189 tab bundle once against the independently
loaded committed session and proof verifiers. Confirm only that checked
bearer, expiry and complete bundle together. The HTTP 200 JSON body has
`flowId`, `proof` and `commands` with exactly `open-notice` and `logout`.
Send two separate `Set-Cookie` fields. Set
`__Secure-oc-guest-session-<flowId>` to the exact T13 `gs1` credential,
and clear `__Secure-oc-guest-pre-<flowId>` with an empty value and
`Max-Age=0`. Both are host-only with `Secure; HttpOnly; SameSite=Strict;
Path=/signing/guest/`. Compute the positive session `Max-Age` by rounding
remaining whole seconds down from the exclusive committed session
expiry. The worker still enforces that expiry on every later operation.

For a committed metered denial, the worker must establish that the same
challenge remains current and eligible, including both attempt limits and
live authority. Rotate and commit the code-entry generation under the
same verification locks. Retain the T176 presentation together with its
issuance state in worker custody. Match that state to the independently
observed committed rotation for the exact operation and challenge. Check
the generation, response deadline and all four command verifiers before
confirming the held bundle. An eligible HTTP 200 denial uses the existing
T176 JSON body with `flowId`, `challengeId` and `commands` with exactly
`verify`, `resend`, `continue` and `logout`. It sets no cookies.
In all other cases send HTTP 400 with exactly
`{"error":"Unable to continue."}` and no cookies. Every response uses
the bounded JSON shape, `Cache-Control: private, no-store`,
`Referrer-Policy: no-referrer`, the T167 restrictive CSP and
`X-Content-Type-Options: nosniff`. Keep the private receipt, operation,
code, session locator and bearer out of the JSON and diagnostics.

Before deployment, qualify the real verify adapter and receipt writer on
isolated PostgreSQL with the T113 role, connection and timeout
checks. Exercise locked duplicate admission, conflicting receipt,
exhaustion, replacement, rollback, and lost commit or response. Qualify
single dispatch and the original HTTPS response's cookie installation,
clearing, expiry and tab handling in the T120 browser and ingress tests
for both deployment profiles. Include crossed backend and transaction
confirmations, crossed session bearers and mixed proof generations in
adapter qualification. This response helper uses the existing T120 and
T189 configuration and dependencies under AGPL-3.0-or-later.

## Verify a subsequent request

Select the command on the worker route. Before calling `verify`, match
the dedicated session cookie name to the flow and validate the admitted
HTTPS request using the [T120 broker rules](signing-browser-requests.md).

[Migration 05700](../supabase/migrations/20261201005700_signing_verified_guest_session_lock.sql)
adds the private invoker `lock_verified_signing_guest_session`. On the
qualified Read Committed connection, bind the configured company and HTTPS
origin, the active proof generation and credential key version, the
authenticated workload principal and current exclusive authority deadline,
the original sign or view purpose, and the T192 command. Use the exact flow ID
and T36 session locator parsed in the worker. The SQL commands are
`open-notice` and `session-logout`. Pass `logout` to the T189 helper for the
latter. Cookies, codes and presented tab and command proof secrets stay in
worker custody.

The company lock comes first. T141 and T77 acquire the exact membership
versions, accounts, sources, envelope and review in the T51 order. The
function then locks the assignment, invitation, challenge, T36 session and
flow rows. A fresh statement checks the committed T197 binding and T198
finish against the exact T112 success receipt under the authenticated
database login. It requires the original reviewed stage, the redeemed
invitation, the consumed challenge and the unrevoked session. The exact
T195 admission remains part of the binding after the pending-source
retirement command invalidates it. Challenge consumption can trigger
that retirement. Session lookup still rechecks live authority, invitation
supersession and revocation of the invitation, challenge and session.
The result contains the fresh database `checkedAt` and the T189 `state` and
`durable` projections. The original private slot includes the historical
T162 or shorter T212 source deadline. The T36 database issuance time
rounds up to the first whole epoch millisecond and must fit the original
verification window. Current eligibility uses the earliest live session,
review, saved authority and current workload deadline, checked after all
lock waits. A lookup makes no changes to credentials or signing history.

The helper checks the exact flow, session credential, tab and command proofs
and the current exclusive session and live authority deadlines. A session
can remain usable beyond the original invitation, challenge and pending flow
deadlines. Use never extends its lifetime. A true proof check is one input
to the caller's independent authorization, live grant and resource checks.
Keep the locks through that decision and commit the required audit or exact
logout revocation before responding. Honor the exclusive deadline at
submission. The lookup remains private with no runtime grants. Qualify the
T88 least-privilege roles and exact row access, the T87 fixed diagnostic,
bind and output protections, the T113 physical transaction and the ingress
and browser paths before enabling session use.

Provision `APP_SIGNING_GUEST_PROOF_KEY` and `APP_SIGNING_GUEST_KEY` as
separate canonical base64 secrets with 32 random bytes each. Coordinate
active generations and retire affected flows if a key or version changes.
This AGPL-3.0-or-later module uses Node platform crypto and existing Zod
validation. Dependency and licence requirements are unchanged.

## Revoke the verified session

[Migration 05710](../supabase/migrations/20261201005710_signing_verified_guest_session_logout.sql)
adds the private invoker pair `prepare_verified_signing_guest_session_logout`
and `finish_verified_signing_guest_session_logout`. On the original
authenticated verification login, start a qualified Read Committed
transaction for the admitted T192 `session-logout` command. Generate a fresh
worker operation ID. Prepare using the exact T206 selectors and live workload
deadline. The returned `checkedAt`, `state` and `durable` supply the locked
T189 input. Keep the transaction and all locks open during proof verification.
Use T189's `logout` command with the original admitted request and verify
the exact T13 session cookie, tab proof and logout proof before returning
the positive verdict. These credentials and the proof check itself stay in
worker memory.

Echo the exact private `proofCheck` plus JSON `"verified":true` to finish,
using the same selectors, operation ID, backend, top-level transaction and
roles. The preparation in the retired T184 overlay binds the database
clock sample and a digest of the entire T206 state and durable projection,
including the original workload and its supplied deadline. The existing
deferred overlay constraint bars a prepare-only commit. Finish consumes that
preparation and reacquires the T206 projection under the original locks.
It compares the projection and rechecks current authority and expiry before
revoking the exact T36 row. A rejected or canceled operation rolls back the
whole transaction. The qualified worker enforces cancellation and the
exclusive deadline through submission.

The T195 admission is irreversibly invalidated in the same transaction.
Verification already retired the pending and retained proofs and consumed
the challenge. The existing T184 and T174 fences deny new code authority and
dispatch. The invitation, challenge, T112 receipt, T197 binding and existing
journal retain their original history. Logout changes session authority
only. The worker receives a tentative private `{"status":"revoked"}` result.
Subsequent T206 lookups reject the revoked session after commit. Continue to
use the T87 fixed diagnostic boundary and T88 role and ingress qualification.

The broker keeps one logout dispatch correlated to the initiating HTTPS
exchange. Require T113's actual commit tag and idle readiness on the same
qualified physical connection before confirming logout. A rollback,
timeout, lost commit acknowledgment, crossed response or replay produces no
cookie change. Discard the held result on uncertainty. A fresh lookup can
deny a revoked session without confirming the original exchange. After a
confirmed logout the broker expires only that flow's host-only guest session
and pending cookies, using separate `Set-Cookie` fields with an empty value
and `Max-Age=0; Secure; HttpOnly; SameSite=Strict; Path=/signing/guest/`.
The initiating document follows the T205 local exit on either outcome and
discards its private state.

This migration adds no dependencies or runtime configuration. The existing
T120 and T189 keys, T87 diagnostics and T88 and T113 qualification still
apply. The repository's AGPL-3.0-or-later licence applies.

## Commit the guest notice receipt

[Migration 05730](../supabase/migrations/20261201005730_signing_guest_notice_audit.sql)
adds the private invoker pair `prepare_verified_signing_guest_notice` and
`finish_verified_signing_guest_notice`. Use the original T192 open-notice
request and the authenticated T113 Read Committed connection. Supply the
T206 selectors, the current workload deadline, the original exclusive
response deadline in epoch milliseconds and a fresh worker UUIDv4 for the
T229 notice operation. Keep the T206 company, grant, envelope, review and
session locks through commit. The envelope lock also holds the T10
checkpoint. Preparation returns the locked proof inputs, a bounded
`noticeScope` snapshot and a `proofCheck` for that physical transaction.
Use the full UTC database time in `proofCheck.checkedAt` for the T222
access input. Keep every presented credential, proof and notice in worker
memory.

Independently authenticate the original T13 and T189 inputs. Verify the
complete T79 review against the independently loaded T04 row, including the
review GUID and number, commitment, exact expiry, policy versions and
assigned documents and permissions. Use T231 to verify the complete
committed journal against an independently loaded checkpoint and reconcile
the scoped T116 signature and consent evidence at that exact head and
count. Match that authenticated checkpoint to `noticeScope.journal`.
Require the eligible individual signer or viewer-only stage for the same
assignment and approved scope. The worker constructs the positive verdict
from both verified results. Echo `proofCheck` with `verified: true`, a
`review` projection matching `noticeScope` without its journal, and a
`progress` projection carrying that independently checked `scope`, exact
`journal`, `stage` and `eligible: true`. Attach only the exact holder's
`verifiers` produced by T229 on that operation. The database validates
agreement and permitted verifier positions. The authenticated worker checks
the proof and verifies the keyed binding with the T229 helper.

Finish rechecks the same session, live authority, review, policy references,
ordered grants and journal after any waits. The retired T184 overlay
prevents a preparation from committing unfinished. A rejected operation
requires rollback. The immutable receipt has one row per session, flow and
tenant-qualified notice operation. It records a fresh database time before
the review, live authority, session and response deadlines. It adds no
document access events. SQL returns only the tentative
`{"status":"recorded"}` outcome. Keep the T87 protected diagnostic boundary
and enforce cancellation and the deadlines through commit submission.

Confirm the actual commit tag and idle readiness on the same T113
connection. Independently load the exact committed audit using the
original tenant, flow, session, operation, assignment, review, workload,
backend, transaction and role correlation. Recheck the current private
authorization and response deadline. Pass only the qualified
`{ operationId, verifiers }` projection to the original
[T229 holder](signing-guest-notice.md#next-command-proofs) once. Discard the
held presentation if commit, correlation or the original exchange fails.
The newly confirmed response is the only release path. Historical recovery
can establish audit status. Each document access, consent and signing
operation requires separate authorization and its own committed effect.

The network-free T199 runner also commits complete standard signer and
viewer reviews before issuing invitations. It rereads the review rows and
T10 history under the notice locks and checks both through T79 and T231.
After commit it reads the matching receipt on an independent connection
and exercises the original T229 holder and its document and consent proofs
in memory. The SQL race tests additionally cover rollback, expiry, replay,
logout contention and tenant isolation.

The migration adds no runtime grants, configuration or dependencies. T87,
T88, T113 and the existing T120 and T189 worker configuration still apply.
The repository's AGPL-3.0-or-later licence applies.
