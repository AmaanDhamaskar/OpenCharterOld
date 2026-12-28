# Signing provider contract

[M4-T12](tasks/M4/M4-T12-provider-interface.md) defines the internal
`packages/signing/src/provider.ts` contract for signing and viewer-only secure send.
The interface supplies the operations a private signing service can call.
[M4-T115](tasks/M4/M4-T115-signing-builtin-provider.md) adds the private adapter at
`packages/signing/src/provider/builtin.ts`. The private host passes the explicit
`builtin` selection. A missing or unapproved selection returns no provider before
the adapter accesses its private bindings. The adapter introduces no environment
variable or service entry point.

## Operations and authority

| Operation | Recorded scope and result |
| --- | --- |
| `deliver` | One eligible recipient assignment from an exact administrator-reviewed `send` or `share`. Results describe its handoff and local delivery receipt. |
| `getStatus` | Read the current state of exactly one operation under a current grant. A lookup can supply evidence for reconciliation. |
| `revoke` | Apply and audit an explicit administrator revocation of the recorded recipient or envelope access. Stop outstanding work, credentials and release reservations in that scope. |
| `finalize` | Prepare and verify the complete artifact set for one signing revision after the required local confirmations. Commit the set and completion evidence together. |
| `recoverReceipt` | Read an existing local receipt for the exact operation under a current grant. Recovery can return only a committed reference or an unavailable result. |

A reference carries a company ID, opaque operation ID and operation kind. The private
service binds the authenticated principal and live grant to the reference when resolving
the persisted operation. Resolve the exact envelope revision, assignment or artifact
set, purpose, actor and approval from that store. The receipt ID is a separate opaque
reference. The common contract accepts no document bytes, private recipient material,
keys, passphrases, credentials, addresses or outbound destinations. Delivery targets
come from the exact reviewed assignment and are opened only by the authorized
delivery service. Inputs and results use closed schemas for decoded data.

Check the recorded decision, exact reviewed source, live authority, recipient stage,
expiry, revocation and required contact bindings at the effect boundary and again on
each retry. Revocation requires its own current recorded administrator decision on
first invocation and on replay. Status and recovery recheck current read authority.
Caller flags, model output and provider assertions confer no permission. Treat
provider-reported outcome data as advisory. Pass the invoked method and trusted
operation reference to `parseProviderResult` to validate the response. Status lookup
can report a pending handoff. Receipt recovery accepts only `committed` or
`unavailable`. Before exposing a successful transition, independently resolve the
exact committed receipt in the local store by tenant, operation, kind and receipt
ID. A mismatched or missing receipt leaves the transition unconfirmed.

## Built-in command and receipt bindings

The private host authenticates the T88 provider-effect lane and binds a company,
workload principal and access ID for that exact access grant version. The adapter
snapshots this binding when created. Each method separately parses the request as
a closed data-only operation reference. It snapshots and checks the reference before
dispatching to the fixed command for send, share, revocation, finalization, status
or receipt recovery. Read commands resolve current access and leave work and
credentials untouched.

An independent receipt reader resolves committed local evidence in a fresh scoped
read under that principal's current access. Only its exact binding and committed
receipt projection are compared. The receipt must match the company, operation,
kind and any nominated receipt ID. An `accepted` reply has no receipt ID, so the
reader must find the committed handoff receipt by exact operation identity before
the adapter can return acceptance. Handler failures, malformed replies and
unverified success produce `unknown` with `reconcile-first` for an invoked effect,
or `unavailable` for a read. A command can return fixed `unavailable` for a definite
denial. The adapter makes one command call and never repeats it.

The T88 effect command must atomically verify the persisted decision, exact inputs,
live grants, eligibility and current fence under the required locks. This includes
the distinct decision for revocation, even on effect replay. The command must
persist any irreversible delivery marker before dispatch and use the durable
[T98 reconciliation rules](signing-delivery.md#handoff-revocation-and-reconciliation)
on re-entry. Finalization must verify all confirmations and commit the entire set,
audit and receipt together. After an uncertain commit, the receipt reader checks
the full persisted operation identity and current read grant in a separate scoped
transaction. The adapter's checks bind returned evidence to its input and do not
replace these transactional requirements. Both bindings are exercised with
synthetic persisted records. SQL, transport and issuance remain disabled here.

Serial signing advances after the preceding stage's required local confirmations.
Parallel assignments advance independently. Both require the full set of local
signing confirmations before finalization. Secure send uses the `share` operation
with viewer assignments and audited access. It has no signing or finalization stage.
Guest verification, electronic consent and signature confirmation are separate
local records. The signing service checks the prerequisites and records any linked
Governance consent completion in its own authorized transaction. A signed pending
grant can supply a local candidate for separate Equity review and approval. An
already posted grant can receive linked signing evidence for that exact award. The
provider has no action to close an approval, propose a transaction or post to the
ledger. See [linked records](signing.md#linked-governance-and-equity-records).

## Outcomes and retry behavior

| State | Meaning | Retry directive |
| --- | --- | --- |
| `attempted` | Processing began and acceptance or completion has yet to be established. | `lookup-only`. Read the stored operation and recover an existing receipt when available. |
| `accepted` | The delivery transport accepted the message. Mailbox verification, signature and artifact completion have separate evidence. | `lookup-only`. Read the local delivery state or receipt. |
| `unknown` | A response is missing or the outcome remains ambiguous. | `reconcile-first`. Use authoritative status or a reliable transport deduplication guarantee for the exact durable identity before any further effect. If neither is available, keep the original pending and require a freshly authorized resend. |
| `committed` | The response names a purported local receipt for this operation. A verified send or share receipt attests to delivery handoff, a revocation receipt to the scope revoked, and a finalization receipt to the committed artifact set. | `recover-only`. Resolve the original receipt under current authority and avoid repeating the effect. |
| `unavailable` | The requested operation or receipt is unavailable to the current scope. | `stop`. The result carries no operation identifiers or denial detail. |

The initial invocation and any repeat address the same immutable persisted operation.
The trusted store binds the operation to its tenant, revision, actor, purpose,
idempotency key and exact inputs. A changed input with the same key fails. An
already-started effect is reconciled by status or receipt recovery. A malformed or
mismatched result calls for checking the authoritative operation, and never justifies
another send. A new authorized resend uses a fresh operation and retires any
superseded credentials. Store per-recipient handoffs separately. Readers with current
historical access can recover an older committed receipt even after revocation prevents
further effects or releases.

## Integration tests required with the service

The test-only fake exercises the contract using in-memory reviewed operations. Verify
these guarantees against the database and effect boundaries when wiring the service:

- Tenant-scoped storage and RLS for operations and receipts, exact immutable input
  binding, scoped recovery, and generic unavailable results across principals.
- Rechecks of live approval, grant, source, expiry, revocation, role, recipient stage
  and authoritative director contact bindings at dispatch, issuance and commit.
- A durable outbox and stable delivery identity across workers, lease fencing,
  idempotency under concurrency, transport reconciliation and no blind resend.
- Atomic state transitions, evidence and receipts, including races with revocation,
  contact or review changes, response loss and expiry. Exercise private artifact
  staging, recovery and all-or-nothing finalization across the complete set.
- Separate local consent and signature records, one linked Governance closure for
  the exact approved consent, and an eligible grant handoff that preserves the
  separate Equity approval and posting boundary. Browser tests cover pending states,
  viewer-only access, guest consent and signature, and revocation during release.

The adapter adds no user configuration, provider registration or dependencies.
It uses the package's existing MIT-licensed Zod dependency under the repository's
AGPL-3.0-or-later code license.
