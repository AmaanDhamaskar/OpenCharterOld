# Private initial invitation worker

The private issuer starts with an authenticated operation reference for a
committed [T124 initial intent](signing-invitation-intents.md). It supports
generation-one signer and secure-send viewer invitations. The configured
workload authenticator resolves the reference to the exact company, intent,
claim command, closure command, deployment, principal and worker instance.
The scheduler receives a fixed `retained` or `unavailable` status.

The claim and issuance use separate physical transactions. Inside each one,
the adapter independently resolves the positive T95 decision and its
`send_authorized` evidence, locks live authority and reads the exact T141
assignment. The issuer compares these records to the intent and pins the
current review, source, grants, mailbox provenance, deployment, and T231
stage bindings across the transactions. The claim write and commit gates
enforce the earlier of the locked eligibility and credential cutoffs. The
issuer generates a T13 invitation after confirming the claim commit and
before taking issuance locks. Its lifetime fits the applicable credential
and review deadlines and is at most 24 hours from the claim. The T142
invocation receives the verifier and the
required issuance coordinates. The owner identifier is separate evidence
for the adapter's T98 custody and audit writes.

The committed receipt must match the staged T118 issuance, closure, original
worker, latest fence, lease, dispatch deadline, custody owner and audit.
Expiry equality, cancellation, clock discontinuity, mismatch and uncertain
outcomes stop the operation and drop the process's reference to the
invitation. An ambiguous outcome is discarded without inline recovery or
retry. A confirmed claim can remain in the database when later issuance
fails. An issued closure still prevents another initial claim after custody
is lost. A restart cannot recover the bearer. JavaScript strings remain
subject to the runtime's memory management.

The retained owner is scoped to the original process and worker until its
first handoff attempt or dispatch deadline. The configured private T147 port
must confirm the committed dispatch and current authority before the issuer
consumes that owner. The subsequent synchronous in-process handoff is bound
to the exact dispatch ID and accepts the invitation once. The issuer checks
the deadline and cancellation immediately before handoff and keeps the slot
reserved through the synchronous call. The worker owns the cancellation
state for issuance, retained custody and dispatch. Disposal clears the
bearer, removes the exact owner and settles pending work before notifying
adapters. Each async adapter receives a private `onCancel` function for
one-time cleanup notifications from the window. Registration returns an
unsubscribe function. Adapters should unsubscribe when their work ends.
Up to 16 registrations can be active per window. Registration after disposal
or at capacity throws the fixed unavailable error. Callbacks receive no
arguments. The worker contains synchronous throws and rejected promises
from each callback and proceeds immediately to the next subscriber. The
return status conveys only local consumption. T147 marker creation,
protected mailbox opening, transport, relay acceptance and settlement are
separate tasks.

## Authoritative adapter checks

The adapter is a trusted private component. Its projections and receipt
confirmations come from authenticated, scoped observations under the locks.

- Authenticate the exact T88 workload, commands and deployment, then use
  T87 fixed statements and bound typed arguments on qualified T113 physical
  sessions. Use Read Committed and the T141 company, membership, account,
  review and assignment lock order. Observe fresh state after waits. Invoke
  the write and commit gates at actual submission. Abort or roll back on a
  rejected gate and expose only a confirmed complete commit receipt. The
  connection and transaction identities distinguish the two physical uses.
- Independently resolve the original T95 decision, current administrator and
  exact full membership version, and match its T10 evidence and T124 intent.
  Recompute T79, verify the live source set and T16 grants, and verify the
  reviewed T15 mailbox version. For applicable director reviews, verify the
  T56 link and current T117 roster and mailbox provenance in the authorized
  lane. Supply only opaque bindings here. Verify the committed T231 stage
  and use the T250 proof for the precise locked command and argument tuple.
  Recheck expiry, revocation and deployment qualification through commit.
- At issuance, re-read the newest T129 claim and run the T142 issuer. Validate
  the new T34 row and T118 ID, including equality to the submitted verifier,
  and the independently read T142 closure. Commit the matching T98 custody
  and audit evidence atomically. Bind each returned projection to the same
  operation and issuance. Keep the verifier and all protected data inside
  the authorized credential lane and out of diagnostics.
- Supply exact database timestamps as epoch microseconds within JavaScript's
  safe integer range. Round T13 expiry down to whole milliseconds. The
  qualified clock supplies a current conservative primary-time upper bound
  and continuity identity, including clock comparison error and elapsed
  time. The worker also uses the monotonic counter with one percent headroom
  and shortens its deadlines on subsequent observations. Qualification must
  cover counter rate, primary-time uncertainty, suspend and discontinuity.
- The private dispatch adapter independently confirms the committed T147
  marker under freshly locked eligibility, the original live worker and
  custody, and the binding to the exact credential and deadline. It releases
  all locks before handoff. Later transport admission separately applies the
  qualified T98 gates and its own deadline checks.

The tests use synthetic checked adapters and the real T13 generator. Live
SQL, deployment and dispatch adapter qualification remains necessary before
activation. This task adds no settings or dependencies and uses the project's
AGPL-3.0-or-later licence.
