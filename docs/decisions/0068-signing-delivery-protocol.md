# 0068 Use one fenced SMTP handoff per signing delivery

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T98 review](../reviews/tasks/M4-T98.md) |
| Task | [M4-T98](../tasks/M4/M4-T98-signing-delivery-protocol.md) |
| Related | [T12 provider](../signing-provider.md), [T88 service](../signing-service.md), [T95 decisions](../signing-decisions.md) |

## Context

Signing invitations and verification codes require a recorded human authorization
and a current exact recipient binding. T13 stores one-way verifiers. A worker
can recover authoritative issuance and delivery state after a crash, but it
cannot recover a raw credential from those records. A mail relay can accept a
message without the application receiving its reply.

## Decision

Use the built-in signing provider and the existing Nodemailer SMTP transport with
one recipient, one message and one unpooled submission per dispatch. Reuse the
existing application origin and SMTP configuration in a qualified private
delivery process. Use Nodemailer's custom authentication hook to require the
RFC 4954 `235` reply to SASL PLAIN on every verified TLS send connection before
the envelope is submitted. Keep delivery disabled until the adapter and the
configured profile are qualified. Permit unauthenticated submission only
through an explicitly approved restricted relay. Commit a single-use dispatch
authorization before invoking the transport. Use a separate exact acceptance
receipt and require fresh authorization and credentials for a replacement
after an ambiguous handoff. Plain SMTP supplies neither authoritative later
lookup nor idempotent submission. A client Message-ID provides correlation only.

The initial T95 decision authorizes the reviewed signing send or viewer share.
Once all individual signatures are recorded and the sealed candidates are
pinned, a separate administrator decision authorizes delivery for that exact
attempt. Commit it with its audit evidence and per-signer invitation intents.
Each replacement attempt requires its own delivery decision. After the required
signers confirm the pinned set, the administrator separately authorizes sealing.

The database serializes authorization, credential issuance, dispatch admission
and revocation. The transport runs outside the database transaction. The SMTP
end-of-DATA terminator is the point after which the sender must assume a message
can be accepted. The transport call starts an interval in which revocation and
handoff can race. Stop the stream when possible and invalidate its credentials
even if mail arrives. Explicit, successful code verification is the evidence
of mailbox control.

## Consequences

Outbox rows and receipts survive a crash. Raw invitations and codes live only
in the issuing and sending processes for one bounded dispatch. A pre-dispatch
crash can require a new credential. A lost SMTP reply can leave a permanently
uncertain attempt. The UI can show that uncertainty and allow only an eligible,
explicit replacement. The private service continues to guard every subsequent
action and release.

The [delivery protocol](../signing-delivery.md) specifies the state transitions,
deployment profile, failure handling and isolated qualification. This decision
adds documentation only. The existing deployment settings, dependencies and
AGPL-3.0-or-later repository licence apply.
