# Private signing mail dispatch

The worker can bind one private invitation or first verification code to its
original invocation. The receiving closure is created by the original live
worker with the exact in-memory custody slot. A receive consumes that slot
even on cancellation or denial. Create the slot when credentials enter
original custody and use the same object across local wrappers. A restarted
worker or replacement worker can recover durable records for reconciliation.
This isolated qualification installs no listener and leaves mail disabled.

## Admission and clock bounds

Keep the receiver behind the dedicated authenticated T98 hop. The trusted
authentication adapter derives the service principal, target audience and
original invocation from the channel. Guests and providers supply only
operation references. Require exact agreement with the original company,
envelope, review, assignment, recipient version, purpose, worker, invocation,
custody owner, claim, fence, generation, credential, issuance command,
issuance and dispatch coordinates.

Supply independently observed T147 or T174 prior commit evidence, live
issuance, original custody, fresh recipient and authority, and qualified
deployment. Confirm the original committed marker and issuance on a qualified
primary session. An unresolved commit or a recovered marker alone cannot
supply current authority. Authority includes the live T79 review, source and
release checks, T16 grants where applicable, the exact T15 mailbox and any
required T117 contact provenance. Keep the current authority and deployment
versions and the qualified transport callable stable across the initial and
final reads. Close every database transaction before transport.

For a first code, T282 must resolve the exact T174 marker with the T161 work
and the current T162 assigned flow. Project T161's `operation_id` as
`operationId` and as the code work's `claimId`. Use its
`issuance_command_id` as `issuanceCommandId`, its linked original T118
`issuance_id` as `issuanceId`, and its `challenge_id` as `credentialId`.
Use the marker's exact `flow_id` as `assignedFlowId` and verify that this
flow is still assigned to the same operation and challenge. Invitations
use a null `assignedFlowId`. Bind the worker, principal, custody owner,
fence and generation from the original code work and the audience and
invocation from the original authenticated channel.

Project T174's `attempted_at` as `markedAt` and the pinned T161
`dispatch_deadline` as `sendBy`. Project the original code work's
`custody_expires_at` as the shared issuance `leaseEndsAt` and require
the T176 slot's independent custody cutoff in the current custody
observation's `expiresAt`. Use the T35 challenge's own expiry for the
issuance `expiresAt`. Keep T176's original monotonic cutoff live through
invalidation. The earlier invitation's lease and dispatch deadline govern
that invitation alone.

Derive the exclusive monotonic cutoff using the earliest local point in the
database read bracket, the database check time, the exact dispatch deadline
and the qualified uncertainty. Compute the remaining database duration before
adding it to the fractional local timestamp. The receiver also checks the
independently qualified upper bound on current database time at admission and
observation.
The configured transport budget must fit strictly inside both windows. A
fresh read can shorten the cutoff. Keep T105 continuity and trusted
invalidation live through closure, including on revocation, profile change,
custody loss and suspend or clock uncertainty.

After awaiting the repeated authority and issuance observations, the
receiver rechecks the live invocation, cancellation, original custody,
qualified deployment and full remaining transport budget immediately before
taking private material. If this check denies admission, the receiver
consumes the invocation and discards the slot without taking any bytes.
The credential adapter transfers one transient buffer with the provenance
bound to those bytes in original custody. Preserve the independently
authenticated issuance and custody coordinates when attaching the committed
dispatch. The receiver rechecks provenance and the full budget before using
T119 and zeroes the buffer on every exit, including cancellation during
transfer. A malformed original wrapper consumes the slot and discards its
custody immediately.
The transport rechecks pinned configuration, custody, the clock and
cancellation immediately before opening its one connection and again before
the message send. The full budget must still fit strictly at the final
connection sample. Connection admission shares the earlier of the transport's
existing absolute cutoff and the receiver's cutoff with the transport.
Check that shared cutoff again after admission callbacks, at transport use
and when classifying the final reply. Either gate denial ends the invocation
and discards remaining custody. Close the connection on completion, expiry,
cancellation or failure and abandon delayed work. A local deadline can
prevent later writes while previously buffered data may still reach the
relay.

## Relay observations and settlement

The private result contains only the exact bounded invocation coordinates
and the fixed `accepted` or `unknown` status, or a fixed `denied` before
connection admission. Only the original qualified transport callback after
admitted submission can supply the exact result T119 classifies as accepted.
A lost, ambiguous or unqualified reply leaves the invocation terminal. Use a
separate bounded historical observation if this exact result arrives after the
current window closes. The receiver accepts that callback once, retaining its
classifier for at most five seconds after a terminal unknown. It keeps only
the bounded late evidence for the private handoff.

For a terminal `unknown`, the original worker sends its fixed status and
binding to the independent settler. T148 or T175 attests and commits the
unknown observation, evidence and journal event. Pass the settler's opaque
confirmation to the private `takeLateAcceptance` handoff. Its trusted verifier
authenticates the confirmation and projects the committed unknown and its
exact invocation binding from independent T148 or T175 evidence. Use exact
historical recovery if the commit acknowledgement was lost. The receiver
matches the settlement command and the full binding before releasing any
later acceptance. The handoff releases at most one bounded historical
acceptance, which the settler attests and commits separately against the same
dispatch after the unknown. A qualified reply arriving synchronously with
cancellation follows the same ordering. The private handoff stays in the
original worker.

Current authorization and exact receipt recovery are required for any
subsequent live result. Relay acceptance supplies evidence of the handoff
only. Delivery, verification, guest access and durable settlement all
require separate evidence. Reconciliation provides no send slot.

## Qualification and retention

The isolated T126 tests use an ephemeral TLS listener on loopback and
synthetic mail. They exercise both mail kinds, implicit TLS and STARTTLS,
one connection and message, terminal gate failures, strict final budget
equality including fractional monotonic anchors, transport expiry during
admission and before observation, cancellation and deadline changes after
final inspection, cancellation during custody transfer and after DATA,
crossed identities, material and settlement confirmations, malformed
wrappers, custody replacement and replay, configuration changes,
unknown-before-acceptance handoff for a late qualified reply, ambiguous
replies and closure. These observations qualify the test
fixture only.

Before activating a live lane, qualify the actual broker and mutual workload
identity, audience and invocation binding, exact committed recovery,
locked authority, custody destruction, clock read bracket and uncertainty,
configuration pinning, revocation propagation and protected settlement. The
live adapter must prove one unpooled verified TLS connection with the exact
qualified T153 authentication gate, reliable deadline and abort disposal,
and a same-invocation final DATA result. Qualify access, diagnostics and
retention at the broker, worker, relay and database. Disable spooling,
capture and dumps. Keep only bounded opaque settlement coordinates and fixed
outcomes under their protected retention rules. Discard raw results,
addresses, message text and transient credentials at the private boundary.

This change adds no configuration or dependencies. The repository uses
AGPL-3.0-or-later. The existing transport pin and notices are documented in
[ADR 0076](decisions/0076-signing-smtp-client.md).
[T98 delivery](signing-delivery.md) ·
[T105 clock qualification](signing-clocks.md) ·
[T119 mail](signing-mail.md) ·
[T126 relay](signing-smtp-qualification.md)
