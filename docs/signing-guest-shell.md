# Guest access shell

[M4-T168](tasks/M4/M4-T168-signing-neutral-shell.md) implements the isolated
[T120 landing](signing-browser-requests.md#neutral-landing-and-first-request)
for signers, sealed final confirmation and viewers. The signing package
owns this private renderer for the [T109 broker](signing-deployment.md#routing-and-process-boundaries).
It has no router, listener, workspace layout or Auth dependency.

## Serving the shell

Load `loadGuestShell` with the canonical serialized HTTPS `APP_URL` origin and
the current T154 key version. It uses the broker's existing
`APP_SIGNING_GUEST_LANDING_KEY`. Package the two local browser assets with
the renderer. The renderer takes a trusted clock sample and one authenticated
ingress observation with the effective original origin, HTTP authority,
method, raw target and redirect flag. The adapter must reject ambiguous
headers, normalize no route spelling, and verify the TLS hostname and
authority before calling it. In particular the observed origin comes from
that ingress check. Navigation can omit the browser's Origin header.

Serve the same neutral page for the exact `/s` and `/v` targets. HEAD sends
headers with a fresh CSP nonce and no body. Rejected HEAD observations
also have no body. GET embeds an independent five-minute T154 start proof
in the nonce-bearing script and returns no cookie. Both use private no-store
caching and no referrer. CSP permits only the nonce-bearing script and style,
same-origin connections, and the blank data favicon. Frames, workers, forms and CSP reporting are disabled. The
shell has no external fonts, images or scripts.

## Document lifetime

The first script bounds the fragment at 329 characters and replaces the
current history entry with the literal landing path and null state before
the rest of the document is parsed. It removes its own script element
and keeps only a syntactically canonical T13 invitation in a closure. The
worker remains responsible for authenticating its purpose, scope and
deadline. Missing input, invalid spelling and failed replacement all
leave the action disabled and display the same announced message. The link
must be opened in a visible document. Leaving the page, traversing history
or hiding the document clears the input and prevents reuse. Reload needs
fresh input because the old fragment is gone.

A trusted activation of **Send verification code** makes at most one start
request, then one redeem request using the same-origin fetch settings in
[T120](signing-browser-requests.md#broker-and-browser-proofs). It sends the
T154 proof and landing family on start, then the T166 compact flow and
invitation body with the T167 tab and redeem proofs. The browser releases
its invitation reference at redeem dispatch. The pending HttpOnly cookie
travels under the browser's cookie rules.

## Interrupted redemption

The initial start and redeem share a 15-second request budget. A valid
[T176](tasks/M4/M4-T176-signing-redeem-issuance.md) response installs the
exact T155 code-entry bundle in the initiating document. The shell accepts
only the fixed JSON media type and bounded, strict UTF-8 compact JSON on
the same-origin request that produced it. It checks the exact flow, UUIDv4
challenge, and four distinct canonical verify, resend, continue and logout
proofs that differ from the source commands. The signer and viewer landing
families stay bound to their own document and start request. The worker
authenticates the invitation and determines its scope.

If the redeem reply is interrupted or times out, the shell announces the
interruption and focuses a new **Continue** button for each offer. A fresh
trusted activation sends only the [T166 continuation](signing-browser-requests.md#private-pending-command-handoff).
Mouse and touch presses must begin on the enabled button. Enter auto-repeat
and a Space release from an earlier press leave the offer idle. The button
also accepts trusted native activation without a pointer. The request
reuses the original flow, tab proof and source continue proof with a null
source challenge. Sequences start at one and increase with each attempt. The
shell allows up to three explicit continuation attempts, each with at most
15 seconds. The action and proof state expire 60 seconds after the initial
activation or at the earlier shell expiry. The shell sets its monotonic
deadline when the document starts. Later wall-clock samples can only
shorten that deadline. Worker deadlines can end eligibility sooner.

While waiting for a reply, the shell disables the action. It discards late
and superseded responses, including the original redemption reply after
its request ends. A complete invalid response ends the flow with the
generic message. The exact reply on the newest pending request replaces
the source commands in one step and preserves the original tab proof.
The shell announces acceptance once it installs that bundle. Delivery and
code arrival remain separate. Teardown aborts the pending work, clears the
in-memory proof references and restores the neutral landing instructions
and disabled **Send verification code** action on navigation, visibility
loss or history restoration.

## Enter and verify the code

The accepted code-entry bundle enables a single labeled field and a
**Verify code** button. The status region announces the next step and
focus moves to the field. The field supports paste, a numeric keyboard
and the browser's one-time-code suggestion while entry is active.
Submit exactly eight ASCII digits, including any leading zeroes. Longer
values and pasted line breaks are rejected. Typing, pasting and filling
the field have no network effect.

Each attempt takes a fresh trusted button activation or Enter press in
the field. While the original request is pending, the shell clears the
field, turns off the one-time-code hint and disables the controls. The
request uses the exact T166 body and the current tab and verify proofs
from the same flow and challenge. It has a 15-second budget capped by
the local code-entry deadline. The deadline is five monotonic minutes
from **Send verification code**, including time spent recovering the
initial reply. It is independent of the existing start and continuation
deadlines and stays fixed after an eligible denial or a wall-clock
rollback. The worker's binding, challenge and authority limits can
end the flow sooner.

The shell accepts only the bounded, exact [T190 reply](signing-verified-flow.md#project-the-original-verification-response)
for the active request. A confirmed eligible denial replaces all four
command proofs for the same flow and challenge, retains the original
tab proof and opens an empty field for another explicit attempt.
A confirmed success drops every pending proof and retains only the
original flow selector, fresh tab proof and two fresh session command proofs in the document's
closure, up to the same local deadline. The browser handles the HttpOnly
cookies. A late, lost, crossed, malformed or uncertain verification reply
ends the local flow and offers help requesting a new link. Verification
has one request per explicit attempt. Navigation, history restoration,
visibility loss and expiry cancel work, clear the field and retire local
proofs.

## Qualification and remaining gates

The browser checks intercept every request in a dedicated context using a
reserved synthetic HTTPS origin. They exercise both landing families,
browser history, keyboard, touch, exact request spelling, cookie transport,
loss and cancellation. The Chromium history checks require a persisted
`pageshow` on the original document and the same neutral landing after
initial entry, unsubmitted code entry or successful verification. For
the latter two cases, the intercepted synthetic landing uses
`private, no-cache` to allow a cached history restore after the guest
requests. Chromium can exclude a `no-store` landing after cookie changes
or a `no-store` fetch. Playwright routing disables the HTTP cache.
[Chromium cache behavior](https://developer.chrome.com/docs/web-platform/bfcache-ccns) ·
[Playwright routing](https://playwright.dev/docs/api/class-browsercontext#browser-context-route)

The continuation checks exercise repeated loss, out-of-order replies, simultaneous flow cookies, held
keyboard and pointer presses across offers, trusted native activation,
clock rollback and teardown. The verification checks exercise pasted and
invalid input, leading zeroes, eligible denial, fresh proof rotation, a
held Enter key, expired and crossed replies, navigation and visibility
loss. A synthetic fixture observes proof installation through data-free
booleans. Snapshot, trace, screenshot and video capture are disabled.
Run with transport debugging off.

Verification ends at the private T189 tab state. A subsequent explicit
open-notice action needs its own qualified session admission, live
authorization and committed audit before any protected response. Resend,
logout and protected document operations require their own qualified
flows. Before deployment, qualify authenticated ingress, same-exchange
single dispatch, continuation correlation and proof rotation, and T190
original transaction and response handling. Verify cookie installation
and isolation on each supported hosting profile and exercise an isolated
mailbox journey. Prove the guest scope is free of controlling service
workers and disable credential-bearing capture at the browser, proxy,
broker and worker. See the [T120 qualification plan](signing-browser-requests.md#qualification-plan).

The change uses the existing guest shell configuration and adds no
dependencies. The local assets follow
[OpenCharter's design roles](DESIGN.md#2-tokens). The repository's
AGPL-3.0-or-later licence applies.
