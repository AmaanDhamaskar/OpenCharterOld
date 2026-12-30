# Guest code verification receipts

[`05450`](../supabase/migrations/20261201005450_signing_guest_code_receipts.sql)
retains one immutable `verify_code` outcome per company and internal
operation UUID. The row binds the envelope, review revision, assignment,
purpose, attempt, challenge ID and authenticated database login.
The permitted outcomes are `metered_denial` and `session_created`.
The challenge ID identifies the verification input across replacements.
The row carries no credential, verifier, bearer, session locator,
code-derived value or delivery address. It conveys no authorization.

## Storage checks

Tenant-qualified foreign keys pin the exact assignment and challenge.
At insert, the private guard follows that challenge to its immutable
invitation and matches the full scope, including a null-safe attempt.
It checks `session_user` and requires the redeemed invitation and
unrevoked challenge to be eligible for recording. A denial requires an
unused challenge with an incremented failure count, including five,
and the exact operation as the latest failure event for that assignment
in T42. Its timestamp must be in the active window and at or after
challenge issuance and transaction start. A success requires current
challenge consumption and an unrevoked session for that exact challenge,
with consumption at or after transaction start. A charged operation
cannot have a success outcome, and a challenge can have only one
success receipt. A plain duplicate insert fails even for identical fields.

These evidence checks do not establish the worker's comparison, the
locked pre-increment count, the freshness of the exact write relative
to the paired finish command, the active authority or the completion
of audit writes. Transaction-start times bound the age of evidence.
The qualified [T88 finish context](signing-service.md#locked-guest-verification)
must establish those checks under the prescribed locks and hold them
through commit. It must bind the exact challenge increment and T42
append, or the exact consumption and new session, to the same operation.
The immutable receipt survives aging, supersession and revocation.

## Private denial writer

[M4-T212](tasks/M4/M4-T212-signing-verify-denial.md) adds
`opencharter_private.apply_signing_code_verification_denial`. Pass the
configured company, the T196 continuation UUID, T194's transaction
object, the exact admitted T195 hint retained by the adapter, and the
closed T194 result `{verdict: "unequal", rotation}`. The hint and
candidate carry durable metadata and stored verifiers. The worker keeps
the presented code, commands, cookie and tab secret in its own memory.
SQL trusts the authenticated worker's completed T110 result for the
exact continuation. The writer rechecks the backend, top-level
transaction, login, committed admission, live authority versions,
pending challenge and independent deadlines under the T196 locks.

The private writer increments T35 once, charges the exact T42 operation
once and issues one plain T112 denial insert. The fifth challenge failure
requires a null rotation. Earlier failures require the exact next T155
candidate for the same challenge, with four distinct fresh verifiers.
Install it only with attempts remaining in both budgets after the
charge. Current database time governs the rolling T42 window, including
failures that age out between prepare and the charge. Exhaustion leaves
the admitted generation spent.

A retry keeps the immutable flow binding and original source retirement.
Its generation advances by one and its T184 sequence high-water mark
stays at least as high as before and at least the new generation minus
two. The context keeps the earlier source or live authority expiry.
All ordinary T195 reads and locks resolve the latest bundle and its
expiry; previous command proofs bind to their older context. The
admission lock rejects the earlier generation, and T195 requires a
separate transaction for the new admission.

The writer returns the tentative T194 transaction, continuation and
receipt projection. The unchanged T196 deferred guard rejects commit
even after all denial effects. Errors abort the writer and require
outer rollback. T198 must complete the paired finish, record its
required evidence and force the deferred checks before any committed
result can be observed. T88 still requires qualified restricted roles
with exact read and write permissions, and T87 covers arguments,
diagnostics, rollback and commit logging. There are no new runtime
grants, settings or dependencies. The repository's AGPL-3.0-or-later
licence applies.

## Qualified insert and recovery

Finish will derive every insert field from the protected, same-backend
record for the matched continuation and authenticated guest login.
After the two failure writes, or after consumption, session creation
and required evidence writes, the fixed writer must issue one plain
insert without `RETURNING`. A conflict or rejected insert aborts the
transaction with its effects. The evidence trigger currently uses
invoker rights. Before activating a restricted writer, qualify an
internal evidence guard with separately scoped parent reads and no
callable credential projection so the insert owner retains only the
receipt insert rights prescribed in
[ADR 0059](decisions/0059-signing-service-authority.md).
Map native constraint errors and protected transaction failures at the
[T87 write boundary](signing-sql-privacy.md#required-write-boundary).
The guard uses fixed `42501` unavailable and `40001` contention
diagnostics. Qualify pre-entry errors, deferred checks, commit and
logging under T87 as well.

Recover only from the worker's pinned tuple on a fresh qualified primary
connection. The fixed reader resolves company, command, purpose and
login from the authenticated lane, takes the same company lock in its
own statement, and matches the entire protected tuple in a fresh Read
Committed statement. Return only the outcome or the fixed unavailable
result. Recovery takes no credential or budget locks and replays no
effect. If success committed and its response was lost, discard the
transient cookie even after recovery finds the receipt.

This migration uses forced RLS with deny policies for all four table
operations. It adds no runtime grants, recovery functions, browser
lookup or service activation. There are no new settings or dependencies.
The repository's AGPL-3.0-or-later licence applies.

## Qualification still required

On isolated Supabase, test the real finish and recovery roles with
fresh connections. Cover interrupted prepare and finish, forced
rollback after each state write, and a reader waiting for an
unresolved commit. Recover the fifth failure after normal verification
closes, after aging, and after challenge replacement. Repeat for a
committed session with a lost reply and subsequent revocation. Verify
that the original exact operation recovers one outcome, while absent
and changed tenant, login, command, assignment, review, purpose,
attempt, challenge and operation bindings return unavailable. Verify
one charge or one session, with no second effect or released cookie,
bearer, verifier, locator, audit payload or document.
