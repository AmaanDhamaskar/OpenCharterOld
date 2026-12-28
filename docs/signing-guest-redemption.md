# Initial guest invitation redemption checks

Migration 05560 gives the private credential worker a transaction-local
check for the original sign or view invitation. It pairs the exact live
invitation with the selected unassigned [T156 guest start](signing-guest-start.md).
The worker must authenticate the browser proofs before proceeding to the
separately reviewed code issuance operation.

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

## Integration and qualification

The later issuance transaction must consume the invitation, charge the
[T42 assignment meter](signing-guest-storage.md), create the T35 challenge,
assign the flow, and persist the agreed T98 delivery work and audit atomically.
Release any browser result only after confirmed commit. Dispatch delivery
work through the existing fenced T98 path. This lock only serves initial
delivery; subsequent serial slots, sealed final confirmation and continuation
require their own reviewed authority.

The function is invoker-only with no application execute grants. Keep the
returned projection in the worker transaction and apply the
[T87 diagnostic profile](signing-sql-privacy.md) to private binding, results,
rollback and commit. Map rejected validation and stale authority to the
generic unavailable result. Authentication, transport, timing, RLS and
privileges require qualification of the integrating worker before activation.

The shared database test checks routine metadata and effective privileges.
The T147 network-free harness checks both credential families with prior
dispatch commits and uses rollback-only probes for crossed context,
credential state, expiry, conflicting authority, observations and privileges.
The checks compare credential, flow, journal and metering state before and
after successful and denied lookups. Separate sessions confirm the
assignment lock mode while redemption waits on the invitation, then check
that the wait rejects a committed revocation. A second race holds a live
flow until its deadline and verifies rejection after the lock releases.

Deployment reuses the existing signing worker keys and configuration. This
migration adds no dependencies and uses the repository's AGPL-3.0-or-later
licence.
