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
receipt projection to the paired finish. The deferred guard requires
immutable finish evidence even after all denial effects. A writer error
requires rollback of the original transaction.

## Paired finish

[Migration 05690](../supabase/migrations/20261201005690_signing_code_verification_finish.sql)
adds the private invoker `finish_signing_code_verification`. On the
original Read Committed transaction, pass the configured company, T196
continuation, exact T194 transaction object, admitted T195 hint and
closed T194 comparison result. The credential worker runs T110 once
under the T196 locks and submits only a completed comparison. It checks
the exact physical backend, top-level transaction and authenticated
login, the locked proof and credential projection, and the command's
exclusive deadline at submission. For equality, it authenticates the
fresh session candidate and prepares the three T189 verifiers. Its code,
presented proofs, cookie and tab secrets remain in worker custody.

The finish matches the original preparation, rechecks the committed
admission and its locked authority and scope, and checks live versions,
the original challenge count, the rolling T42 count and current database
time. T212 increments and meters an unequal result once and inserts
the plain denial receipt. A retry is installed only with both limits
still open. Use the shorter T212 expiry in the independently observed
T155 generation and keep the retained source retired.

For equality, consume the challenge, add the database-stamped T36
session, insert the plain T112 receipt and install the T197 binding.
The retained source and admitted generation stay retired. Append one
T10 `verified` event under the same locks, using the exact recipient
assignment and immutable review commitment. The opaque evidence UUID
selects the finish row, which binds the T196 preparation, T112 receipt
and journal sequence in the same tenant. The preparation identifies the
original challenge, invitation and assignment. Follow the T161 issuance
and immutable invitation intent to the approval and delivery history.
The original reviewed recipient retains the contact version, which
allows later certificate qualification to match the exact contact
without storing a contact or credential in the event.

The finish records its immutable pairing and forces deferred checks
before returning the bounded T194 transaction, continuation and receipt
projection. The preparation stays immutable and cannot be reused. An
unpaired T196 prepare, T197 insertion or complete T212 denial cannot
commit. Receipt insertion uses plain `INSERT` without `RETURNING`.
A conflict or other finish error requires rollback and closure of the
original transaction. The protected write maps errors to fixed
`42501` unavailable and `40001` contention diagnostics under
[T87](signing-sql-privacy.md#required-write-boundary). Qualify pre-entry
errors, constraint checks, commit and logging under the same boundary.

Before activating a restricted writer, qualify its authority, locks,
meter, session, journal, marker and deferred-guard reads under the actual
T88 execution roles. Qualify an internal T112 evidence guard with
separately scoped parent reads and no callable credential projection so
the receipt writer retains the insert rights prescribed in
[ADR 0059](decisions/0059-signing-service-authority.md).
Confirm the actual T113 commit on the original connection and
independently observe the committed state before any original response.
The migration uses forced RLS, deny policies for all four table operations
and append-only history protections. It adds no runtime grants, settings
or dependencies. The repository's AGPL-3.0-or-later licence applies.

## Qualified insert and recovery

Recover only from the worker's pinned tuple on a fresh qualified primary
connection. The fixed reader resolves company, command, purpose and
login from the authenticated lane, takes the same company lock in its
own statement, and matches the entire protected tuple in a fresh Read
Committed statement. Return only the outcome or the fixed unavailable
result. Recovery takes no credential or budget locks and replays no
effect. If success committed and its response was lost, discard the
transient cookie even after recovery finds the receipt.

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
