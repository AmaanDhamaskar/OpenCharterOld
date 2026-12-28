# Private signing guest credential storage

## Invitations

The `opencharter_private.signing_guest_invitations` table holds the stored-invitation
verifier from [ADR 0034](decisions/0034-guest-credentials.md) and the scope, version,
expiry and lifecycle metadata needed to redeem or invalidate it. The verifier is a
unique canonical 32-byte Base64url value. Keep bearer links, nonce and tag material,
codes, contact addresses, IP evidence, event payloads and document content outside
this table. The browser, PostgREST roles and `service_role` have no direct access.
This migration adds no endpoint.

The database also generates a random UUID, `issuance_id`, for each new invitation.
The UUID and company identify one exact credential row throughout its lifecycle.
Only issuance can set the ID. Consumption, supersession and revocation preserve
it. Rows that predate this migration retain a null ID and cannot supply new
delivery work. Their existing redemption and retirement rules still apply.

A future delivery operation must bind the company and non-null issuance ID to
the exact envelope, immutable review and assignment. Match the credential
purpose explicitly and use `invitation.attempt_id IS NOT DISTINCT FROM work.attempt_id`
to match an exact sealed attempt or the absence of an attempt. Recheck the
authorization and eligibility under the delivery protocol's locks before use.
Persist only the opaque reference in delivery work. Raw credentials and values
derived from them, including the stored verifier, stay in the credential lane.
The issuance ID grants no access to the credential or to content. The
[private SQL failure boundary](signing-sql-privacy.md) still applies to writes.

The tenant-qualified foreign key requires the assignment in the exact immutable
envelope review, with matching envelope purpose, mode and recipient role. The
credential purposes are:

| Purpose | Eligible assignment | Attempt |
| --- | --- | --- |
| `sign` | Standard or sealed signing signer | None |
| `view` | Standard secure-send viewer | None |
| `final-confirmation` | Sealed signing signer | Required |

The scope tuple and verifier are immutable. The database stamps issuance with its
clock. Expiry represents the authenticated token's integer UTC milliseconds and
must be strictly later than issuance. Expiry is exclusive. A new row starts
unconsumed and valid until expiry, consumption or invalidation. Consumption can
occur once and before expiry. Supersession and revocation are mutually exclusive,
terminal dispositions. Both can apply to an already consumed invitation, including
after expiry, and preserve its original consumption timestamp. Stored times cannot
predate the preceding lifecycle event or lie in the future. The table retains
invalidated rows.

## Challenges

The private `opencharter_private.signing_guest_challenges` table stores a
challenge UUID, its scoped code verifier and the timestamps and count needed to
enforce single use. The tenant-qualified invitation reference fixes the exact
envelope, immutable review, assignment, purpose, attempt and credential
versions for the lifetime of the challenge. Insertion requires a consumed
invitation that has neither been superseded nor revoked. The invitation expiry
applies to its redemption. The challenge has its own expiry.

The database stamps issuance. The exclusive expiration must be a whole UTC
millisecond, strictly after issuance and at most ten minutes later. The verifier
is a unique canonical 32-byte Base64url value. Derive it with the existing ADR 0034
helper using the exact invitation verifier, scope, challenge UUID and expiry.
Keep the code in the transient delivery and verification paths.

A challenge starts with zero failures. Each failed verification adds one,
through five. Expiry or the fifth failure ends verification eligibility. A valid
challenge can be consumed once. Revocation can also retire an expired, exhausted
or consumed challenge and preserves its count and original consumption time.
Retained rows keep their original UUID and verifier. The database reserves one
open slot per invitation until consumption or revocation. This includes expired
or exhausted rows so resends must retire the prior challenge explicitly.
The challenge table has the same private access boundary as the invitation table.

## Sessions

The private `opencharter_private.signing_guest_sessions` table stores the
opaque UUID locator from the `gs1` credential, its separate keyed verifier
and the minimum control metadata. Select by the locator and the independently
configured company. Verify the credential with the ADR 0034 helper against
the exact scope, challenge UUID, locator and expiry. Store only the unique
canonical 32-byte Base64url verifier. The session carries no bearer secret,
email address, IP, event payload or document content.

The tenant-qualified challenge reference binds the locator permanently to
one exact successful challenge and its immutable invitation scope, including
the review, assignment, purpose, attempt and credential versions. At issue,
the invitation must have been consumed and still be free of supersession or
revocation. The challenge must have been consumed, remain unrevoked and still
be within its verification lifetime. An issued session has its own exclusive
expiry, which may extend beyond those earlier redemption windows. Expiry is
an integer UTC millisecond strictly after database-stamped issuance and at
most fifteen minutes later. The authorized service further bounds it by the
current assignment, envelope and applicable attempt deadlines.

Each challenge reserves a single session for its entire history. The locator,
challenge, verifier and issuance and expiry times are immutable. Revocation
can apply before or after expiry and is irreversible. Revoked rows and their
consumed challenges are retained. Browser and worker roles have no direct
table access.

## Shared challenge limits

The private `opencharter_private.signing_guest_limits` table uses the exact
company, envelope, immutable review and recipient assignment for both budgets.
It stores up to three issuance timestamps and ten failed verification timestamps,
with their opaque operation UUIDs. Resends, replacement invitations, credential
versions, purposes and sealed candidate attempts use the same budget for a given
assignment. [ADR 0042](decisions/0042-guest-limits.md) defines the policy.

An owner transaction calls
`opencharter_private.meter_signing_guest_limit(company, envelope, review, assignment, operation, event_id)`.
The operations and outcomes are:

| Operation | Event UUID | Effect of `allowed` |
| --- | --- | --- |
| `issue` | New challenge UUID | Records one issuance |
| `check_verification` | Omit | Permits a code comparison under the same locks |
| `record_failure` | Stable internal UUID for this one eligible failed check | Records one failure |

`limited` denies the operation. `duplicate` means its UUID is already recorded
in the current window. `invalid` covers malformed arguments or a missing exact
assignment. Only `allowed` permits the corresponding transition. Keep the meter
result internal and return the generic guest response for failures. A successful
verification spends no failure slot. A verification preflight may initialize the
empty failure meter and holds the assignment lock until the transaction ends.

## Concurrent verification

The [hosted verify workflow](../.github/workflows/verify.yml) runs
`bash scripts/db/signing_guest_limit_races.sh` with the prepared, pinned
Supabase PostgreSQL image. The driver starts a disposable cluster with a private
Unix socket and no network. Independent transactions use distinct synthetic
invitations, sealed attempts and key versions for the same reviewed assignment.
The observer checks the assignment lock and PostgreSQL's reported blocker before
releasing the writer. The waiting issuance rechecks both the three-event window
and the one-minute cooldown in separate races. The window fixture ages its third
issue timestamp past the cooldown before releasing the waiter. The cooldown
race has an open slot in the rolling window. The waiting verification rechecks
the shared ten-failure window while its own challenge can still accept a failure.

The observer checks the exact stored event UUIDs and timestamps against the
seeded state and private transaction receipts. It also checks invitation and
challenge state before release and after commit or rollback. An
independent tenant commits its own issuance and failed verification during
contention with the same assignment and operation IDs. On rollback, the waiter
preserves the earlier charges and records its own charge using a database clock
reading after the writer's release marker.

The race and its controlled-failure teardown took about 4 seconds in
[hosted verification](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52044442658/job/160920605886).
The step has a four-minute deadline and each database operation has a bounded
timeout. The controlled failure pauses the writer and blocks the waiter before
teardown. The driver verifies that both runs remove their own container and
temporary files. The suite uses the existing Docker and PostgreSQL configuration
and AGPL-3.0-or-later repository licence.

The authorized service still needs integration tests for live authority and
attempt rechecks, resend and downstream invalidation, code comparison, ingress
limits, generic responses, mail and session delivery after commit, and recovery
from ambiguous commits and serialization failures.

## Issuance, redemption and replacement contract

The later authorized service must use the same lock order for issuance,
redemption and replacement. Lock the live authorization and envelope/review,
then the exact assignment with `FOR NO KEY UPDATE`, then any affected invitation,
challenge and session rows in that order. Acquire the budget row through the
meter after the relevant credential rows have been locked. The meter takes the
same assignment lock before the budget row and reads `clock_timestamp()` after
locking. Recheck the current reviewed revision, administrator authorization, recipient and
approved grant, mailbox/contact version, eligible stage and deadline under those
locks. In initial signing, include any applicable serial signer eligibility. For
`final-confirmation`, require the exact live pinned attempt, frozen signing
prefix, candidate manifest and certificate assignment, and confirm that individual
signing finished and final confirmation is still eligible. Replacing a candidate
or certificate creates a fresh attempt and requires fresh credentials. The
invitation's attempt UUID records scope. The service verifies the actual pin
and the stage against live state. See [ADR 0033](decisions/0033-sealed-finalization.md).

Before looking up a redemption, validate the credential with the configured
company, expected purpose, active key version and trusted time as specified by
ADR 0034. Look up the row by that company and the derived stored verifier.
Under lock, match all authenticated scope fields, including the exact attempt
or its absence, authenticated expiry and configured versions to the row. Read
trusted time after locking and require `issued_at <= now < expires_at` with every
lifecycle field empty. Call `issue` with the new challenge UUID before consuming
the invitation and creating its challenge. Commit the meter charge, invitation
consumption and challenge creation together. A replay cannot create a second
challenge. Use a newly generated UUID and code for an authorized resend and
charge `issue` before revoking the current challenge and inserting its replacement
in the same transaction. Allow resends while that invitation's verification is
incomplete. Obtaining another session after a successful verification requires
fresh authorization and new verification credentials. Count each request against
the separate deployment ingress limits.

Follow the [locked guest verification protocol](signing-service.md#locked-guest-verification)
for code verification. Under the ordered locks, recheck live authority, the
exact reviewed assignment and mailbox version, stage, and applicable deadlines.
Match the pending operation to the exact locked scope and active credential
versions. Require a consumed invitation free of supersession and revocation,
and an unconsumed, unrevoked challenge with fewer than five failures. Require
`check_verification` to return `allowed`. Read trusted database time after the
lock waits, including the budget lock, and confirm the challenge and every
applicable deadline remain current. Keep the same transaction, physical
connection, locks and active key generation through finish.

The private credential worker calls `compareCode` with the exact locked scope,
challenge UUID, invitation verifier, expiry, stored code verifier and trusted
time. The helper validates the T13 context once and uses that snapshot for
one `timingSafeEqual` call over two 32-byte values. It returns `equal` or
`unequal` when the comparison completes, and `rejected` for missing,
malformed or expired inputs or an internal verification error. The raw code,
verifiers, key and derived MAC stay in the credential worker. The T13
`verifyCode` wrapper returns true only on `equal`. Configure
`APP_SIGNING_GUEST_KEY` and the active key version according to ADR 0034. The
AGPL-3.0-or-later helper uses Node's built-in cryptography and the existing
Zod dependency.

The result alone grants no authority to meter, consume a challenge or issue a
session. A well-formed verifier for a different row can compare unequal, so
bind the verifier and context to the exact locked row before comparing. Roll
back on `rejected` and return the generic failure. Only `unequal` can request
`record_failure` through the paired T88 finish. Recheck the exact pending
operation, live rows, key generation, budget and deadlines in that transaction.
On `allowed`, commit the shared charge and one increment to the challenge before
returning the generic failure. Roll back the meter charge if the credential
transition fails.

On `equal`, consume the challenge and create one fresh session bound to that
exact successful challenge and scope through the same paired finish protocol.
A failed session write rolls back consumption. Concurrent verification and
resend requests must
observe the committed prior result under the same locks. At stronger isolation,
retry the entire transaction on a serialization failure using the same operation
UUID and fresh eligibility checks. A duplicate result never permits a second
transition. Send mail or a session cookie only after the corresponding commit. Replacement requires fresh authorization
and verification with a new invitation and code. When the new session commits,
ensure that the prior session is revoked in the same transaction if it was
still active. A replayed invitation or challenge cannot recover or replace a
session.

A stored session proves no current entitlement on its own. At each protected
use, take the same scope locks, followed by the invitation, challenge and
session locks in that order. Verify the credential under the current key and
check `issued_at <= now < expires_at` using trusted time read under lock.
Check session and challenge revocation, invitation supersession and revocation,
the live grant, contact revision, stage, deadlines and the pinned attempt where
applicable. Commit the required audit before protected release. Collect explicit
electronic consent and a separate signature confirmation for signing actions.

Keep the bearer credential in a dedicated Secure, HttpOnly, SameSite cookie
with scope limited to the guest flow and a lifetime bounded by session expiry.
Clear it when verification or authorization is lost. Use explicit POSTs and
verify the expected origin and a session-bound CSRF token for state changes.
Maintain guest session scope separately from Supabase Auth, workspace
membership and room credentials.

When reissuing, hold the same scope locks and perform replacement in one
transaction. Supersede affected live invitations, invalidate every affected
challenge and session, and install a fresh verifier. Invalidate downstream
credentials even when their parent invitation has been consumed or has expired.
Apply the same downstream invalidation on revocation or loss of eligibility and
recheck the live grant at each subsequent protected use. Keep lookup and
mutation behind the authorized private service.
Return a generic unavailable response and omit credentials, verifiers,
identities and underlying database errors from logs and traces.

This storage adds no configuration or dependencies. The later service uses
the existing dedicated worker key `APP_SIGNING_GUEST_KEY` and coordinated key
version from ADR 0034. It requires reissue under fresh authorization after key
rotation. Repository licensing remains AGPL-3.0-or-later.
