# Initial invitation transport observations

[T148](tasks/M4/M4-T148-signing-invitation-settlement.md) records the
[T98 transport outcome](signing-delivery.md#durable-identity-and-authority)
for one committed [T147 dispatch](signing-invitation-claims.md#recording-the-first-dispatch-attempt).
The exact tenant, T124 intent, dispatch UUID, original worker instance,
fence and generation identify the invocation. The immutable T147 and T142
references retain the claim, issuance, reviewed assignment and original
T95 decision. The database stamps each new dispatch with its full
top-level transaction ID. The migration stamps existing markers with
its own top-level ID as a conservative prior-commit witness and retains
their original IDs and timestamps. Settlement rejects a dispatch in the
same transaction, including after release of a savepoint.

## Record the transport fact

The invoker routine requires Read Committed. It locks the company first
and resolves the immutable dispatch in a fresh statement. T10 takes the
envelope lock to append and advance the journal head. A reserved command
UUID, the authenticated service principal, the exact T95 review
commitment and a unique opaque protected-evidence reference bind the
observation to its journal event, including the sequence, digest and
database timestamp. The fixed command appends the T10 event and inserts
one observation in the same transaction. The insert guard checks the
exact event binding and performs no journal writes, so a conflict that
skips a row cannot advance the journal. The command rejects duplicate
identities and conflicting outcomes with fixed T87 diagnostics.

Migration 05620 binds each settlement event to its exact dispatch and kind
and enforces the binding during observation insertion. It reserves
protected-evidence and accepted receipt UUIDs across invitation and first-code
settlement in the same transaction as the append. Existing invitation
observations keep their event coordinates, identities and timestamps.
Apply 05620 with signing traffic idle while it binds those observations.

| Observation | Journal event | Receipt |
| --- | --- | --- |
| `unknown` | `delivery_unknown` | None |
| `failed` | `delivery_failed` | None |
| `accepted` | `delivery_accepted` | One separate, unique, opaque local handoff UUID |

An attempt can have one unknown observation followed by one conclusive
observation. Unknown remains in the journal after late confirmation or
definitive refusal. Once a conclusive observation exists, the routine
rejects every later observation for that attempt. A late fact still
belongs to its original invocation after revocation, expiry or
replacement. Settlement appends historical evidence and advances the journal head.
The existing envelope update trigger also refreshes `updated_at` when T10
moves the head. Credential state, send admission and stage transitions
require their own current authority. The first code has its own dispatch
and transport history. [First-code settlement](signing-code-work.md#record-and-recover-first-code-transport-evidence) Relay acceptance proves only the relay
handoff. Delivery, view and mailbox possession require independent
evidence.

## Attestation and recovery

Before calling the private operation, a future
[T88 workload](signing-service.md#request-and-authority-boundaries) must
authenticate its service principal and separately attest the exact
original invocation and protected outcome evidence. It derives the
principal from the qualified workload identity. The lease UUID and
fence identify the originating invocation and provide no authentication
on their own. The caller must qualify the T98 result for the exact
invocation. Acceptance requires the verified final DATA 250 from the
qualified relay and adapter for the exact single-recipient send.
Definitive failure requires tested positive evidence of non-submission
or exact protocol refusal. Ambiguity, including a lost result, remains
unknown. Conclusive evidence following unknown must be tied to the
original invocation. The bounded observation row stores opaque references
and the closed outcome. Keep addresses, message contents, verifiers,
relay identifiers, reply text and raw diagnostics out of the journal and
observation storage.

Commit the qualified protected evidence with the observation and its
journal event in a short, separate transaction. A database reply is
tentative until commit is confirmed. On uncertain commit, close that
connection and use a fresh qualified primary session under current read
authority. Take the same company lock and match the complete original
command, invocation, service principal, outcome, evidence and receipt
identities. The lookup confirms an exact prior commit and returns its
original timestamp. A missing or mismatched lookup leaves the outcome
unconfirmed. [T115](tasks/M4/M4-T115-signing-builtin-provider.md) must
independently recover the accepted local handoff receipt for the exact
operation under current read authority before projecting provider success.
Receipt recovery provides no SMTP invocation slot.

The table has forced RLS and deny policies for all operations. The
functions remain private and application roles receive no grants.
Deployment still requires protected evidence storage, qualified workload
and invocation attestation, current read authorization and the
[T87 diagnostics profile](signing-sql-privacy.md#required-write-boundary).
Apply the migration with signing traffic idle because the marker stamp
and composite key take a table lock. The change adds no settings or
dependencies and uses the repository's AGPL-3.0-or-later licence.

## Verification

The regular database suite rolls back and verifies forced RLS, effective
table, column and function privileges, and history guard metadata. The
existing network-free invitation race harness runs the populated fixtures
with independent commits. It tests same-transaction denial after savepoint
release, exact recovery, journal rollback, conflict no-ops, late facts and isolated RLS
denials. The concurrent test observes both the lock wait for a dispatch
commit and the second conclusive command's wait before checking that
exactly one acceptance survives.
