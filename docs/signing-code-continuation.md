# Initial guest code-entry continuation

[M4-T185](tasks/M4/M4-T185-signing-code-continue.md) lets the initiating
[T181 document](tasks/M4/M4-T181-signing-guest-continuation-ui.md) recover
after losing an initial redemption reply. The explicit Continue action
reuses its pending cookie, original tab and original redemption-stage
continue proof. The closed T166 handoff uses a null source challenge and
a positive, nonwrapping uint32 sequence. A higher sequence can recover
again after a lost continuation reply. Resend-stage recovery belongs to
a different operation.

## Worker and transaction contract

The credential worker uses the configured company, canonical HTTPS
origin, sign or view lane, workload principal, SQL login and effective
role, and active T13 invitation and T155 proof key versions. The
authenticated broker supplies the T166 handoff. The worker reads the
T183 metadata hint by the configured coordinates and flow. It separately
resolves the original authenticated issuance from the committed
invitation, assignment, T161 work and current T184 state. This evidence
includes the immutable scope, invitation identity and verifier, challenge,
original binding and retained source, issuance transaction and command
correlation, current generation and last continuation sequence. The
adapter must source it independently of the hint and request. The
original invitation bearer has already left custody. The worker matches
the independent evidence and uses T155 to authenticate the original
cookie, tab and retained proof before requesting any transition.

Use the exact private invokers in
[T183 and T184](signing-code-entry.md#continue-after-a-lost-redemption-response).
The adapter owns one qualified Read Committed connection. It sends T184
prepare with the exact hint and a new worker operation identifier. The
worker binds the returned proof check to the full top-level transaction
ID, backend PID, SQL login and role, operation, requested sequence,
current generation, proof/source correlation and database stamps. It
matches the locked T183 entry to the hint. Under those same locks the
adapter supplies fresh independent evidence of the original issuance
and the current T79 review, required grants and T117 roster, stage,
reviewed contact, source and release checks. It must hold those checks
stable through commit. The worker uses the original retained proof again
against the locked projection at both the prepared database stamp and
fresh trusted worker time.

Use T155 to issue exactly one next generation for the same immutable
challenge, with the prepared checked-at millisecond and the current
bundle's original durable expiry. T184 finish receives only the prepare
coordinates, the exact proof-check record with a positive verdict, and
the durable verifier projection. Match its full returned entry to the
candidate and the unchanged binding, retained source and issuance
correlation. Use the guarded finish and COMMIT submission boundaries
on the original connection. Only an exact successful finish and T113's
observed COMMIT tag followed by idle ReadyForQuery on that connection
permit a response. The adapter cancels pending operations on abort,
rolls back where the protocol permits and closes the connection on
every path. Apply T87 fixed diagnostics and clear owned binds and
private adapter evidence after use.

The worker limits the operation to five seconds on a monotonic clock
and shortens that window at every known exclusive deadline. The
separate 500 ms cutoff starts at actual prepare row arrival and ends
at finish submission. The qualified adapter enforces independent T113
round-trip and rollback limits. Sample the qualified worker UTC clock
before and after database checks and around each awaited operation.
Active key versions and the pinned worker authority must remain current.
Release the reply under the earlier of the remaining operation, live
authority and T176 response-custody bounds. Neither the original T176
code custody nor a durable verification window extends this response
lifetime. The durable generation retains its original expiry.

## Original response

The authenticated broker consumes the result once on the original
exchange, enforces the T176 bounded response and deadline rules, and
returns the fixed private no-store, no-referrer and script-free JSON
response containing only flow, challenge and four fresh command proofs.
The existing pending cookie remains in the browser. Cancellation,
changed eligibility, rollback and uncertain commit produce the same
cookie-free unavailable response. The worker clears transient proof
references when they are used or the operation ends. Recovery after
uncertainty requires a fresh explicit command with a larger sequence
and an independently resolved current generation. A valid successor's
committed admission retires the original retained source permanently.

The rotation changes the four command verifiers and the continuation
sequence for the existing challenge. Code issuance, charge accounting,
mail dispatch, sessions and protected document access have separate
commands and authorities.

## Qualification and dependencies

The worker uses the existing T155 `APP_SIGNING_GUEST_PROOF_KEY` and
authenticated T13 issuance evidence under the active credential key
version. Coordinate key rotation with admission shutdown and proof
retirement. The code uses Node platform APIs and the existing
MIT-licensed Zod dependency. The repository's AGPL-3.0-or-later licence
applies and there are no dependency additions.

[The T204 integration](tasks/M4/M4-T204-signing-continue-integration.md)
runs through `bash scripts/db/agent_run_authority_race.sh --signing-invitation-claims`.
It uses the T177 network-free disposable PostgreSQL fixture and ephemeral
per-run keys for both signer and viewer. The fixture discards the committed
redemption and first continuation response bodies, then checks all four
proofs from the next higher sequence against the current SQL verifiers.
A second physical worker waits on the winner's database lock and is
denied with its stale projection. Crossed tabs and proofs, repeated and
lower sequences, the exact retained expiry, uncommitted issuance and
a rolled-back transition all yield the same unavailable reply. A separate
T195 admission commits source retirement before the verification test
rolls back its downstream work. The fixture compares challenge, metering,
mail, receipt and journal counts and full row fingerprints.

The psql fixture uses the isolated PostgreSQL administrator role. It
observes an actual COMMIT command tag and an idle backend on the same
connection. Before activation, qualify the production SQL login,
effective role and T88 workload restrictions, T87 diagnostics and the
physical transport's T113 ReadyForQuery, cancellation and rollback
behavior. The existing browser suite covers the document's continuation
contract. Exercise the admitted HTTPS broker and initiating document end
to end through both lost replies, crossed tabs, navigation and bounded
response custody under both deployment profiles before release.
