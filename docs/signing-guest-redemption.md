# Initial guest invitation redemption

Migration 05560 gives the private credential worker a transaction-local
check for the original sign or view invitation. It pairs the exact live
invitation with the selected unassigned [T156 guest start](signing-guest-start.md).
Migration 05590 composes that check with issuance and assignment. The
credential worker authenticates the browser proofs before any credential,
assignment meter or delivery effect.

## Before lookup

Authenticate the guest workload under [T88](signing-service.md) and apply
[T120 ingress admission](signing-browser-requests.md). Select the tenant,
canonical HTTPS origin, landing family and purpose from worker configuration
and the admitted route. Verify the named cookie's flow selector against the
normalized request. Use the worker-selected flow UUID for the locked lookup.

Use [T13](decisions/0034-guest-credentials.md) with trusted server time and
the active invitation key version to authenticate the invitation format,
signature, configured tenant, allowed purpose and exclusive expiry. Pass
only the authenticated company, envelope, review, assignment, purpose,
nullable attempt and expiry together with the derived verifier. Supply the
configured company and origin separately and pin both active key generations.
The initial start has binding and command generation 1. The T13 invitation
key version and the [T155 proof key generation](signing-guest-proofs.md) are
independent; each must match its own row.

## Locked checks

Use Read Committed on one qualified physical connection. The invoker locks
the company before resolving the T124 initial intent in a fresh statement.
[T141 eligibility](signing-invitation-claims.md) locks the exact memberships
in grant ID order, rechecks their full versions and checks the T95 decision,
T77 review, applicable consent and source authority, and the reviewed
assignment. This limits admission to the original parallel or first serial
signer or the reviewed secure-send viewer.

Require the exact issued T142 closure, non-null T118 issuance ID and
matching T147 dispatch from an earlier top-level transaction. Reject a
definite failure for that dispatch. Missing observations, unknown outcomes
and later acceptance can coexist with the original issued credential.
Observations remain historical, and the attempt marker and relay receipt
carry no guest authority. The claim lease and dispatch deadline governed
permission to dispatch. The review terms, invitation and pending proof window
govern the live redemption check.

Upgrade the exact assignment lock to `FOR NO KEY UPDATE` before any
credential lock so the later T42 metering step can retain the same order.
Lock the exact invitation by the authenticated verifier, then re-read its
scope, purpose, issuance, key version and unused state. Lock the selected
unassigned flow last and re-read its configured origin, family, selector
and proof versions. Sample the database clock after the waits and apply
the earliest live deadline. The helper keeps the locks in the caller's
transaction. It returns the issuance UUID, checked time and live deadline
in epoch milliseconds, the original start timestamps and the five
verifiers required for the closed T155 binding and command projection.
The worker supplies the already matched context for that projection and
runs T155 `verifyCurrent` for `redeem` with the exact cookie, tab and redeem
proofs, null challenge and fresh trusted time. A valid lookup alone never
authenticates the tab or its command.

Independently recheck the exact [T79 review commitment](signing-review-commitment.md),
approved mailbox and source, live grants, release policy, stage and applicable
[T117 director roster](signing-roster.md) under the ordered T88 authority and
source locks. Prepare outside the transaction and pin the rechecked identities
before effects. Recheck live deadlines at the final authorization boundary.

## First code transaction

Use the three fixed invoker commands on one qualified Read Committed connection.
Apply the [T88 session and time limits](signing-service.md) and keep the checked
company, grants, authority sources, assignment, invitation and start locked
through the worker's immediate commit.

1. Call `prepare_signing_guest_first_code` with the authenticated T160 tuple,
   worker-selected operation, command and fresh challenge IDs, and the earliest
   additional worker authority deadline. Prepare pins that deadline to the
   exact pending command. Compare the returned projection with that request.
   Verify the T155 current `redeem` command against the locked cookie, tab and
   redeem verifiers with the pinned proof generation,
   null challenge and fresh trusted time. Recheck the exact review, mailbox,
   source, release policy and applicable roster under the ordered authority
   locks described above. Only the credential worker supplies the closed
   confirmation that both checks succeeded. The database continuation selects
   the pending command on that backend and transaction for the same login.
2. Derive the T13 code verifier locally using the reserved challenge expiry.
   Call `issue_signing_guest_first_code` with the continuation, affirmative
   confirmation, verifier and original worker custody coordinates. T162 repeats
   T160 with the same locked identity and exact T118 issuance ID. The T42
   assignment meter must admit one issuance against the new challenge UUID.
   After the meter lock, SQL checks time again, consumes that invitation once
   and inserts the T35 challenge and [T161 work](signing-code-work.md) in one
   statement. Admission ends at the earliest applicable invitation, flow,
   review or worker authority deadline. The challenge expires within ten
   minutes and fits the flow, review and worker authority windows. The work
   dispatch deadline also fits the admission, custody, challenge and 30-second
   windows. SQL returns the challenge issuance and expiry timestamps and the
   T162 bundle expiry to this worker.
3. Use those database stamps and the pinned request to mint the exact T155
   code-entry bundle. Pass the earliest review and worker authority deadline
   as `liveUntil` to `issueCodeEntry` and use the database-stamped challenge
   issuance time for the projection. The original start still bounds the
   bundle. The consumed invitation's expiry caps the retained continuation.
   Give only the durable verifier projection to `finish_signing_guest_first_code`
   on the same connection. T162 checks it against the same pinned authority and
   installs the assigned flow in place of the unassigned start.
   The pending command closes only against the exact assigned flow, immutable
   issuance work and live deadlines. The T161 operation, including its
   tenant-qualified links to the authorized decision, review, assignment,
   challenge and converted flow, is the private issuance audit. ADR 0030 has
   no code issuance event. The T10 journal head advances only on a separate
   operation with a defined journal event.

The worker must roll back on failed confirmation, missing finish, deadline,
cancellation, invalid result or any SQL failure. The database rejects an
unfinished commit. Apply the [T87 diagnostic profile](signing-sql-privacy.md)
to private binds, each reply, rollback and commit. Map stale authority and
rejected input to generic unavailability. Keep plaintext codes, proofs and
pending values in the credential worker. Release the browser result only
after a confirmed commit. Resolve an uncertain commit through a fresh,
qualified exact receipt lookup before any retry.

## Integration and qualification

The fixed commands have no application execute grants. Before activation,
qualify the T88 role and driver permissions, T120 browser admission, proof
verification and recovery, code verification and resend, and the browser
hand-off. Dispatch through the later fenced T98 gate with the committed work
and original live code custody. Initial redemption covers the original
parallel or first serial signer and the reviewed secure-send viewer.
Subsequent serial slots and sealed final confirmation require their own
authority.

The shared database test checks routine metadata and effective privileges.
The T147 network-free harness checks both credential families with prior
dispatch commits and uses rollback-only probes for crossed context,
credential state, expiry, conflicting authority, observations and privileges.
The checks compare credential, flow, journal and metering state before and
after successful and denied lookups. Separate sessions confirm the
assignment lock mode while redemption waits on the invitation, then check
that the wait rejects a committed revocation. A second race holds a live
flow until its deadline and verifies rejection after the lock releases.
First-code probes roll back interrupted effects, test forced RLS and effective
ACLs, and exercise both redemption families and competing transactions. The
first-code probes also check early worker authority, the independent expiry of
a code that outlives its invitation, repeated issue and issuance
command reuse across eligible invitations.

Deployment reuses the existing signing worker keys and configuration. This
migration adds no dependencies and uses the repository's AGPL-3.0-or-later
licence.
