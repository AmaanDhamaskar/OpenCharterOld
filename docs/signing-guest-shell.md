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

A single 15-second deadline bounds the two requests. The document accepts
bounded, strict UTF-8 compact JSON from the original requests only. It checks
the closed T167 start shape, proof spellings and distinct commands. A
successful initial redeem reply for future integration uses the T155
code-entry tab shape with the same flow, a challenge and fresh verify,
resend, continue and logout proofs. This is the expected browser projection
for qualification. The shell discards it after validation and shows that
the verification request was accepted. Delivery and code arrival are
separate. Failures show the same generic message and the document does not
retry. Teardown aborts the request signal and ignores late responses. A
committed binding or issuance still follows its server-side lifecycle.

## Qualification and remaining gates

The browser checks intercept every request in a dedicated context using a
reserved synthetic HTTPS origin. They exercise both landing paths, browser
history, keyboard, touch, exact request spelling, cookie transport, loss and
cancellation. The Chromium history check requires a persisted `pageshow`
on the original document. The navigation checks leave while each broker
reply is held and verify both the abort signal and request cancellation.
The tests retain only data-free assertions and disable the snapshot, trace,
screenshot and video capture paths. Run with transport debugging off.

The shell ends at the private redemption boundary. Code-entry rendering,
explicit continuation after loss, verification, resend, logout and protected
document operations require their own qualified browser flows. Before
deployment, qualify authenticated ingress and single-dispatch worker
transport, database commit evidence, the response projection and cookie
handling on each supported hosting profile, and the isolated mailbox
journey. Prove the guest scope is free of controlling service workers, and
turn off credential-bearing capture at the browser, proxy, broker and
worker. See the [T120 qualification plan](signing-browser-requests.md#qualification-plan).

This change uses existing platform APIs and Zod. The local assets follow
[OpenCharter's design roles](DESIGN.md#2-tokens). The repository's
AGPL-3.0-or-later licence applies.
