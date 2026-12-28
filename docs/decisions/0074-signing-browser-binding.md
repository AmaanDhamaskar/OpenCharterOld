# 0074 Bind guest signing requests to the initiating browser

| Field       | Value                                                                                                                                                                       |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status      | proposed                                                                                                                                                                    |
| Date        | 2026-12-28                                                                                                                                                                  |
| Proposed by | M4-T120 executor                                                                                                                                                            |
| Task        | [M4-T120](../tasks/M4/M4-T120-signing-browser-binding.md)                                                                                                                   |
| Related     | [ADR 0034](0034-guest-credentials.md), [ADR 0059](0059-signing-service-authority.md), [ADR 0068](0068-signing-delivery-protocol.md), [ADR 0072](0072-signing-deployment.md) |

## Context

The signing mail link authenticates an invitation under a one-way worker verifier. An opaque
challenge selector locates a row. The browser must prove continuity from an explicit redemption
through any challenge replacement and exact verification. A committed verification outcome can
outlive its authorizing state and the connection that performed it.

## Decision

Use the T109 canonical same-origin broker and inert `/s` and `/v` landings. Clear
the fragment into transient browser memory. The first explicit action obtains a distinct
short-lived, HttpOnly pre-verification cookie and tab-local proofs with a private POST.
Use fixed same-origin fetch targets with `mode: "cors"`, `credentials: "same-origin"`
and `no-referrer`. Require the configured Origin and permit one broker dispatch per
admitted request. Only the guest worker can bind the proof set to the live scope and
operation. Bind the flow to its exact immutable invitation and verified purpose, reviewed
recipient, decision, grant, approved contact, applicable attempt and current challenge.
T118 legacy invitations keep their storage lifecycle. Guest redemption or resend that
would create new delivery work requires a non-null issuance ID. Keep private flow state
behind the qualified worker role and enforce its transitions under the signing transaction
locks.

A resend replaces the challenge and rotates its proofs. Issue a separate continuation
proof before redemption or resend. Retain its one-way verifier for the exact committed
issuance across rotations of the resulting code-entry bundle, including after a lost
continuation reply. Retire it on successor admission, invalidation or expiry. Only the
original worker can reconcile an uncertain issuance commit through the exact private
receipt procedure. Issue distinct pending-stage `logout` proofs at start and with each
code-entry bundle and retire them on stage or proof rotation. Verification retires all
pre-verification authority and issues the T36 session cookie with new session-scoped
proofs, including a distinct `logout` proof. Logout revokes the bound flow and its
applicable challenge or session under lock. Exact resources, authorities and current
state govern every protected operation and audited release.
[Browser contract](../signing-browser-requests.md)

Reserve T112 verification receipt recovery for the original worker's exact pinned operation
after T113 uncertainty. Recover under the fixed scope on the qualified primary, including
after the fifth failure or a replacement. The receipt never reinstalls an earlier eligibility
state. A lost successful response discards the transient cookie. Starting again after an
unusable session requires an eligible administrator's separate T98 authorization, a fresh
invitation and verification. An old query, opaque selector or code supplies no replay authority.
Keep assignment-level T42 budgets independent of ingress limits.

## Consequences

Only active same-origin tab state can continue a bound browser flow. A lost tab proof,
device change after redemption, or failed cookie delivery can require a new authorized
invitation. Separate flow cookie names prevent one tab from replacing another tab's
cookie. Keep the new proof keys separate from T13 credentials and provision them only
for a qualified deployment. Implement and independently verify the browser, database
and isolated mailbox tests before activation. This decision adds no executable code,
dependencies or licence changes.

## Alternatives considered

An invitation or challenge selector reused as the resend credential would give the mailbox
link or a lookup value authority over the current browser's stage. An encrypted browser
ticket containing the entire flow would still need private single-use state to fence
resends and resolve commit uncertainty. A server-side exact flow and a separate
browser proof provide that fence and minimize the state exposed to the browser.
