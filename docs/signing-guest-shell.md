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
in-memory proof references and disables the action on navigation,
visibility loss or history restoration.

## Qualification and remaining gates

The browser checks intercept every request in a dedicated context using a
reserved synthetic HTTPS origin. They exercise both landing paths, browser
history, keyboard, touch, exact request spelling, cookie transport, loss and
cancellation. The Chromium history check requires a persisted `pageshow`
on the original document. The continuation checks exercise repeated loss,
out-of-order replies, simultaneous flow cookies, held keyboard and pointer
presses across successive offers, trusted activation without a pointer,
clock rollback and teardown. The synthetic browser fixture checks that the winning bundle
and original tab proof remain in memory after acceptance and that the source
continuation has been released. The tests retain only data-free assertions
and disable the snapshot, trace, screenshot and video capture paths. Run
with transport debugging off.

The shell stages the accepted code-entry proofs in memory. Code input,
verification, resend, logout and protected document operations require
their own qualified browser flows. Before deployment, qualify authenticated
ingress, same-exchange single-dispatch worker transport, and the continuation
transaction's committed correlation, sequence and proof rotation. Verify the
response projection and cookie handling on each supported hosting profile
and exercise the isolated mailbox journey. Prove the guest scope is free of
controlling service workers, and turn off credential-bearing capture at the
browser, proxy, broker and worker. See the
[T120 qualification plan](signing-browser-requests.md#qualification-plan).

This change uses existing platform APIs and Zod. The local assets follow
[OpenCharter's design roles](DESIGN.md#2-tokens). The repository's
AGPL-3.0-or-later licence applies.
