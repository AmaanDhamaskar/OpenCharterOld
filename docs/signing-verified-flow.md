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

## Verify a subsequent request

Select the command on the worker route. Before calling `verify`, match
the dedicated session cookie name to the flow and validate the admitted
HTTPS request using the [T120 broker rules](signing-browser-requests.md).
The `gs1` locator guides a company-scoped lookup. Supply the independently
loaded current verified flow state, exact session row and live parent states
from the ordered locks. Use the original private slot, verification time and
verified generation and the T36 database-stamped issuance time. Convert a
fractional database issuance time to the first whole epoch millisecond at or
after that timestamp. The issuance must fit the original verification
window. The verified flow, redeemed invitation, consumed challenge and live
session must all remain eligible.

The helper checks the exact flow, session credential, tab and command proofs
and the current exclusive session and live authority deadlines. A session
can remain usable beyond the original invitation, challenge and pending flow
deadlines. Use never extends its lifetime. A true proof check is one input
to the caller's independent authorization, live grant and resource checks.
Commit the required audit or exact logout revocation before responding.
Qualify the live worker, database, ingress and browser paths before enabling
session use.

Provision `APP_SIGNING_GUEST_PROOF_KEY` and `APP_SIGNING_GUEST_KEY` as
separate canonical base64 secrets with 32 random bytes each. Coordinate
active generations and retire affected flows if a key or version changes.
This AGPL-3.0-or-later module uses Node platform crypto and existing Zod
validation. Dependency and licence requirements are unchanged.
