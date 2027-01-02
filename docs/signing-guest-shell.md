# Guest access shell

[M4-T168](tasks/M4/M4-T168-signing-neutral-shell.md) implements the isolated
[T120 landing](signing-browser-requests.md#neutral-landing-and-first-request)
for signers, sealed final confirmation and viewers. The signing package
owns this private renderer for the [T109 broker](signing-deployment.md#routing-and-process-boundaries).
It has no router, listener, workspace layout or Auth dependency.

## Serving the shell

Load `loadGuestShell` with the canonical serialized HTTPS `APP_URL` origin and
the current T154 key version. It uses the broker's existing
`APP_SIGNING_GUEST_LANDING_KEY`. Package `client.js`, `notice.js`,
`document.js`, `field-editor.js` and `shell.css` with the renderer. The renderer
takes a trusted clock sample and one authenticated ingress observation with
the effective original origin, HTTP authority, method, raw target and redirect
flag. The adapter must reject ambiguous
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

## Show the access notice

After verifying a signing or secure-send invitation, the shell focuses
**Show access notice**. A fresh trusted keyboard, mouse or touch
activation sends one [T192 open-notice POST](signing-browser-requests.md#verified-session-commands)
using the exact current flow, verified tab proof and open-notice proof.
The request uses the existing T120 transport and the browser's HttpOnly
session cookie. It has up to 15 seconds within the original five-minute
local code deadline. The shell disables notice and exit commands while
the reply is pending. Final confirmation uses a separate workflow.

The shell checks the [T225 response](signing-guest-notice.md#worker-response-and-qualification)
on its original active exchange. It requires the same-origin response URL,
HTTP 200, private no-store, no referrer and the exact JSON media type. It
reads at most 4 KiB of strict UTF-8 compact JSON. Closed T222 display
fields must match the verified purpose and reviewed document order. Each
T229 command proof must have canonical spelling, be distinct from the
other proofs and match its document's permissions or the signer-only
consent field. The private service binds the projection to its exact
flow and committed audit on the original exchange.
The notice and proof bundle stay in the initiating document. The shell
discards the used open-notice proof and keeps the verified logout proof.

The display shows the reviewed permissions in order, with the exact
expiry in UTC to six fractional digits. Signing includes the separate
electronic consent disclosure and private signing evidence, including
the authorized audience, retention period and holds. Sealed signing
also explains authorized browser custody and visible fields. The shell
renders the display as text, announces its arrival and focuses the
heading. **Exit guest access** remains available.

An unavailable, malformed, crossed or late reply retires the local
flow and offers the same help. Navigation, history traversal, loss of
visibility, guest exit and expiry abort pending work and clear the
private display and proof bundle. The display ends at the earlier
local code deadline or the reviewed expiry, using the worker's
millisecond cutoff. The shell uses the original document's clock reference
for the reviewed expiry. An expired reply installs neither the notice nor
its proof bundle.

## Preview or download an assigned document

After the access notice, standard signer and viewer screens offer **Preview**
for each assigned document and **Request download** where the reviewed grant
permits it. The actions follow the notice's recipient order. Sealed
documents await their own qualified browser flow. A fresh trusted mouse,
touch or keyboard activation sends one [T230 POST](signing-disclosed-requests.md)
from the original document, with its verified tab proof, the selected
command's proof and the compact body containing `flowId` and the exact
one-based `ordinal`. The shell spends the selected proof on dispatch.
One request runs at a time. **Exit guest access** can cancel a transfer
and send the verified logout request.

The initiating document checks the entire [T242 response](signing-document-worker.md#t256-response-framing)
on that exchange. It requires the exact same-origin URL, status 200,
private no-store, no referrer, the fixed response CSP and nosniff. The
media type and disposition must match the requested representation.
The shell bounds the stream using its canonical declared length and
checks the complete SHA-256 Content-Digest before displaying or offering
anything. The 15-second request budget respects the original code deadline,
notice expiry and the response's exclusive release deadline. The shell
uses trusted landing issuance as an upper bound on wall time at navigation
start. It adds the monotonic time since navigation began, which includes
transit before the script runs and protects against an initially slow
browser clock. The shell retains any higher browser clock offset it observes,
including after a rollback. An interrupted, malformed, expired or uncertain
transfer gives generic help and retires its action.

A preview-only grant receives checked OCGP raster pages. Only one page is
drawn at a time, with a page count, an accessible page label and previous
and next buttons. The shell checks the framing and dimensions of every
page before showing the first one. Raster previews carry no searchable
text layer. A successful permitted download offers **Save document**.
On activation the shell copies the checked PDF into a Blob and prepares a
detached link with the fixed name `document.pdf`. Immediately before
handing the file to the browser, the shell checks that the original view
and tab are still live and that the code, notice and release deadlines
are still open. An expired or invalidated save clears the pending view
and revokes its temporary object URL without starting a download. A
successful handoff retires the URL after dispatch.

The shell clears its canvas, temporary buffers and pending save on expiry,
exit, visibility loss, navigation, history restoration or replacement by
another transfer. Private state stays in the initiating document until
teardown. The browser controls the file the recipient explicitly saves.
The shell retains independent unused commands while the notice is live.

## Electronic consent

The verified signer sees the exact affirmation and its version on the
current access notice. The notice also explains the separate signature
confirmation. A fresh keyboard, mouse or touch activation of **Accept
electronic consent** is required. Opening the notice and passive activity
leave the consent action idle. Viewers only receive their reviewed access
notice and permissions.

The initiating tab sends one [T230 consent POST](signing-disclosed-requests.md)
with its current verified tab proof, the separate T229 consent proof, and
the compact body containing `flowId`, the displayed `version`, and
`accepted: true` in that order. The browser supplies the scoped HttpOnly
session cookie. The shell retires the consent proof on dispatch and
disables both actions while the exchange is pending. The 15-second request
budget ends earlier if the original T191 code deadline or reviewed notice
cutoff arrives first.

The consent announcement stays pending until the original live request
returns the [T235 acknowledgement](signing-electronic-consent.md#private-worker-exchange).
The shell requires HTTP 200 from the exact same-origin consent URL with
the exact JSON media type, private no-store, no referrer, the fixed deny-all response CSP and
nosniff. The browser accepts the exact 21-byte UTF-8 acknowledgement
`{"status":"recorded"}`. For a standard signer, the original live
exchange can instead include one fresh `fieldPlanProof` after
`status`, with a matching declared length. The broker keeps the
acknowledgement-only reply for sealed signing and for confirmed consent
when plan proof issuance fails. The broker and worker confirm the
original consent commit before issuing either reply.

On confirmation, the shell announces **Electronic consent recorded**.
An unavailable or uncertain response gives generic help without a retry
action. While the session remains live, both outcomes retain the reviewed
document permissions and **Exit guest access**. Navigation, history
restoration, visibility loss, expiry and exit clear the notice and all
remaining proofs. No receipt, proof or consent state is stored in the URL,
history state or browser storage. Actual signing still requires its own
review and explicit signature confirmation.

## Enter assigned signing fields

A standard signer who receives the
[T267 continuation](signing-draft-requests.md#closed-field-plan-replies)
gets an **Enter assigned fields** action. A fresh trusted keyboard,
mouse or touch activation spends the proof on one same-origin
`POST /signing/guest/field-plan` with the original verified tab proof
and compact `{"flowId":"…"}` body. The shell keeps exit available.
An interrupted or rejected plan retires that action and leaves the
separate document grants available until the session ends.

The shell accepts the exact compact UTF-8 response on the original
live exchange. It checks the same response headers as consent and
bounds the declared and observed length at 64 KiB. It requires
`fields` followed by one fresh `submitDraftProof`. Each tuple
contains a disclosed document ordinal, a bounded page number, a
supported field kind and a nonoverlapping rectangle in T02 units.
The editor displays fields in the T248 order. Each label includes the field's
assigned position, document and page. T267 decides the recipient's assigned
fields, approved order and exact page counts. The browser checks disclosed positions and
PDF limits because the closed notice and plan omit private IDs and
individual document page counts.

Signature, initials and text keep the exact entered characters,
including valid leading or trailing spaces. They apply the T17
UTF-16 limits and reject unsupported or empty mark text. The calendar
control uses the browser's localized picker and exposes an ISO civil
date. The checkbox starts unchecked and represents a boolean. Every
edit stays local. The editor bounds the combined compact JSON size
with the T120 UTF-8 limit and rejects an edit that would exceed it.
The checked draft uses these entries as input to a separate preview request.

The original document alone holds the entries and submission proof.
Exit, deadlines, visibility loss, navigation and cached restoration
clear the input values and proof and abort pending requests. The
editor uses unnamed controls outside a form and requests disabled
autocomplete, spelling correction and capitalization. Browser
extensions, operating-system keyboards and native input services
control their own retention. The shell clears its references and
buffers but cannot erase browser-managed copies or JavaScript
strings. Plan replies carry no client-visible proof expiry. The
browser applies its original local code, reviewed notice and request
deadlines. T267 enforces its own exclusive custody and delivery bounds.

## Review and confirm one checked draft

A broker with a qualified private display adapter can package the
`createGuestDraftReview` parent with its local browser adapter. It passes
the trusted packaged expression to `loadGuestShell` at startup. The
expression becomes part of the existing nonce-bearing signer script and
runs only after the original verified field-plan reply. The neutral shell uses its existing CSP, and the default shell has no
checked draft action. Configure an adapter only after qualification.

After opening a live ordinary preview for each assigned document, a
standard signer can activate **Review checked draft** with a valid field
set. The opening previews satisfy the original document access step.
A failed optional download leaves review available while those previews
are live, the field values are valid and the submission proof is unused.
One [T269 request](signing-draft-requests.md#checked-submit-draft-exchange)
submits the exact assigned values along with its own one-use proof and
tab header. The acknowledgement carries the page counts and a rotated
confirmation proof. The trusted adapter supplies the separate projection
from the original exchange and independently verified binding and page
facts for the corresponding T92 job.

The [T270 parent](signing-browser-isolation.md#standard-draft-delivery-to-the-trusted-guest-parent)
matches the projection and submitted values to the accepted job, then
opens a checked page and shows its assigned values as accessible text.
Previous and next controls cover every page in the granted set, including
pages without assigned fields. The controls stack when space is limited
and their labels wrap. The parent checks the original job's
acknowledgements and current visible review, and enables **Confirm
signature** only after the complete set has been presented. A separate
trusted activation rechecks the same presentation and dispatches one
[T271 request](signing-standard-receipts.md#confirm-the-presented-draft).
The adapter binds the current display observation to that exact ingress.
Only the original live exchange's exact `{"signed":true}` response
announces **Signature recorded**. An interrupted or uncertain result
offers sender contact help and ends the attempt without replay.

Editing, including restoring a value, retires that draft's proof,
marked pane, accessible review, pending requests and job. The live
status announces retirement while focus stays in the edited field.
Replacement, exit, hiding, navigation, cached restoration and the
earliest effective deadline also retire the draft. The original document
and current review use the earliest observed T256 document expiry
together with the checked job, release and session deadlines. The shell
keeps the checked artifacts and values in transient memory. The worker
owns issuance retirement and historical reconciliation after an uncertain
commit.

## Exit guest access

The code-entry screen, including each eligible retry, and the verified
screen offer **Exit guest access** to signers and viewers. The button is
available while the current stage is idle. Every offer requires a fresh
trusted activation. It works with keyboard, mouse and touch.

The shell clears the code and retires the local flow on activation. It
removes the command controls and focuses the same status for every result.
It sends at most one [T120 logout POST](signing-browser-requests.md#broker-and-browser-proofs)
with the current stage's tab and logout proofs. At code entry, the compact
[T166 body](signing-browser-requests.md#private-command-handoff)
contains `flowId` followed by the exact current `challengeId`. After
verification, the [T192 body](signing-browser-requests.md#verified-session-commands)
contains only `flowId` and the request uses the new verified proofs.
The browser supplies HttpOnly cookies under its normal rules.

The request gets up to 15 seconds within the original local code-entry
deadline. The shell discards every response body. An unconfirmed reply
leaves the same local exit message. Navigation, hiding the document and
history traversal abort the outstanding request and restore the neutral
landing. A late reply cannot restore local access. Each tab owns its own
flow. The broker and worker are responsible for confirming server
revocation and expiring the selected flow's cookies.

## Qualification and remaining gates

The browser checks intercept every request in a dedicated context using a
reserved synthetic HTTPS origin. They exercise both landing families,
browser history, keyboard, touch, exact request spelling, cookie transport,
loss and cancellation. The Chromium history checks require a persisted
`pageshow` on the original document and the same neutral landing after
initial entry, unsubmitted code entry, verification, the access notice,
electronic consent, a document preview or guest exit. Every history case that sends a guest request serves the intercepted
synthetic landing with `private, no-cache` to allow the cached restore.
Production landings use `private, no-store`. Chromium can exclude a
`no-store` landing after cookie changes or a `no-store` fetch. Playwright
routing disables the HTTP cache.
[Chromium cache behavior](https://developer.chrome.com/docs/web-platform/bfcache-ccns) ·
[Playwright routing](https://playwright.dev/docs/api/class-browsercontext#browser-context-route)

The continuation checks exercise repeated loss, out-of-order replies, simultaneous flow cookies, held
keyboard and pointer presses across offers, trusted native activation,
clock rollback and teardown. The verification checks exercise pasted and
invalid input, leading zeroes, eligible denial, fresh proof rotation, a
held Enter key, expired and crossed replies, navigation and visibility
loss. The notice checks use genuine synthetic T222 projections for standard
signing, sealed signing and secure send. They check the one-shot request,
keyboard and touch, response and proof shape, exact expiry, held activation,
logout, visibility loss and history restoration. The consent checks cover
versioned disclosure, keyboard and mobile touch, viewer denial, exact
request bytes and cookie scope, pending and confirmed announcements, and
verified logout. They exercise malformed and delayed acknowledgements,
their original tabs, visibility loss, both deadlines and cached history
restoration. Document checks use the T242 response writer with synthetic
blank pages, multi-page frames and a PDF. They exercise exact requests,
keyboard and touch, permitted save, crossed responses and representations,
malformed headers and framing, an initially slow browser clock with elapsed
navigation time, clock rollback before and after dispatch, expiration during
a read and during the PDF copy for Save, worker revocation after a partial
body, cancellation, replacement and cached restoration. The exit checks exercise both
landing families, pending and verified
request bytes, rotated proofs, keyboard and touch, overlapping trusted
pointer clicks while the first logout reply is held, separate tabs, failed
and confirmed replies, request deadlines and teardown. Field editor checks cover all input kinds, T17 limits, exact order,
combined byte bounds, trusted keyboard and touch, reduced motion,
rejected and crossed replies, partial reads, deadline and visibility
loss, exit, cached restoration and separate tabs. Synthetic fixtures
observe proof installation and retirement through data-free booleans.
The checked draft cases intercept submit and confirm at the same reserved
HTTPS origin. They simulate issuance and signature replies and the
trusted T92 job and transport, use real message ports with synthetic
painted pages, and run the T270 parent in the initiating document. They
exercise keyboard, compact touch and reduced motion, blank pages, crossed
and incomplete presentation, retirement and lost acknowledgement. At 320 px
with 200% text, the touch test checks that both navigation labels fit inside
their buttons and both directions work. The fixtures keep browser capture
disabled.

Snapshot, trace, screenshot and video capture are disabled.
Run with transport debugging off.

The notice is a disclosure. Document preview and download each require
their own explicit command, fresh authorization and committed access audit.
Signing requires separate explicit electronic consent bound to the reviewed
notice and assigned documents, followed by a separately confirmed signature.
Production document delivery, signature confirmation, resend and final
confirmation require their respective qualified workflows. For checked
drafts, qualify the packaged parent, actual renderer and independent
page measurements, same-exchange authenticated T269 and T271 transport,
live retirement and worker recovery with a lost reply. Qualify pane
visibility, keyboard, touch, memory limits and expiry after suspend on
supported targets. Before deployment, qualify
authenticated ingress, same-exchange single dispatch, continuation
correlation and proof rotation, T190 verification handling, T225 notice
dispatch and committed release, T235 consent dispatch and acknowledgement,
and the pending and verified logout transactions. Qualify T242 byte and
header preservation at ingress, abort and live revocation through the
protected reader and worker, browser memory at the declared limits, and
save and expiry behavior on supported browsers, including mobile. In
separate runs with an initially slow browser clock, open a preview or
prepare a pending save, then suspend the device past the worker cutoff.
Check on resume that the preview clears and the save cannot hand off a
file. Include resumes without a visibility transition where possible,
since some platform monotonic clocks stop during suspension. Record
results by browser and operating system before enabling document delivery.
[Chromium clock implementation](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/base/time/time_now_posix.cc)

On each supported hosting profile, verify cookie installation, isolation and expiry
after confirmed logout. Exercise
an isolated mailbox journey and check server expiry after a lost logout
reply. Prove the guest scope is free of controlling service workers and
disable credential-bearing capture at the browser, proxy,
broker and worker. See the [T120 qualification plan](signing-browser-requests.md#qualification-plan).

The change uses the existing guest shell configuration and adds no
dependencies. The local assets follow
[OpenCharter's design roles](DESIGN.md#2-tokens). The repository's
AGPL-3.0-or-later licence applies.
