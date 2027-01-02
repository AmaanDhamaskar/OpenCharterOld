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

Derive the exclusive monotonic cutoff using the earliest local point in the
database read bracket, the database check time, the exact dispatch deadline
and the qualified uncertainty. The receiver also checks the independently
qualified upper bound on current database time at admission and observation.
The configured transport budget must fit strictly inside both windows. A
fresh read can shorten the cutoff. Keep T105 continuity and trusted
invalidation live through closure, including on revocation, profile change,
custody loss and suspend or clock uncertainty.

After the initial checks, the credential adapter transfers one transient
buffer for the original slot. The receiver clears the buffer immediately
after the single T119 preparation and discards any remaining custody at
termination. The final check repeats the trusted observations. The transport
then rechecks pinned configuration, custody, the clock and cancellation
immediately before entering its one connection and again before entering the
message send. Hold the composed message only for this connection. Close it on
completion, expiry, cancellation or failure and abandon delayed work.
A local deadline can prevent later writes but cannot retract a previously
buffered message.

## Relay observations and settlement

The private result contains only the exact bounded invocation coordinates
and the fixed `accepted` or `unknown` status, or a fixed `denied` before
connection admission. Only the original qualified transport callback after
admitted submission can supply the exact result T119 classifies as accepted.
A lost, ambiguous or unqualified reply leaves the invocation terminal. Use a
separate bounded historical observation if this exact result arrives after the
current window closes. The receiver accepts that callback once, retaining its
classifier for at most five seconds after a terminal unknown. Preserve the
original uncertainty when journaling subsequent acceptance.

T148 and T175 independently attest and commit the observation, evidence and
journal event. Current authorization and exact receipt recovery are required
for any subsequent live result. Relay acceptance supplies evidence of the
handoff only. Delivery, verification, guest access and durable settlement all
require separate evidence. Reconciliation provides no send slot.

## Qualification and retention

The isolated T126 tests use an ephemeral TLS listener on loopback and
synthetic mail. They exercise both mail kinds, implicit TLS and STARTTLS,
one connection and message, denial before SMTP, expiry at admission,
cancellation during delayed work and after DATA, crossed identities,
custody replacement and replay, configuration changes, a late qualified
reply, ambiguous replies and closure. These observations qualify the test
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
