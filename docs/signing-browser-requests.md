# Guest signing browser requests

[Accepted ADR 0074](decisions/0074-signing-browser-binding.md) defines the browser boundary
for signing, viewing and sealed final confirmation. This is an implementation and qualification
contract for the [same-origin broker](signing-deployment.md#routing-and-process-boundaries).
Enable the guest lane only after the controls and tests below are qualified.

## Neutral landing and first request

1. The configured mail service sends the canonical HTTPS `APP_URL` plus `/s#<gi1>` for a
   signer or `/v#<gi1>` for a viewer. Signing and sealed final confirmation both use `/s`.
   Paths and response titles are generic. The ingress rejects queries and alternate path
   spellings. GET and HEAD can serve only the neutral shell or its headers. They create no
   binding, consume no invitation, set no cookies, queue no mail and read no signing state.
   Scanners, previews and prefetches have the same behavior. Serve the shell outside the
   workspace layout and Next.js router.
2. The shell's first script copies the one bounded fragment into a closure and immediately
   calls `history.replaceState(null, "", "/s")` or its `/v` equivalent. Use the exact
   path of the shell. Clear malformed and oversized fragments too. If replacement throws,
   discard the input and keep the action disabled. Do this before loading further resources,
   enabling the button or initiating any request. A reload, navigation, history restore or
   failed initialization clears the closure. A page with no fragment shows the same neutral
   instructions and a generic unavailable state when applicable. Display the first action
   as **Send verification code** in both lanes.
3. Only an explicit keyboard, touch or pointer activation of that button can dispatch the
   first same-origin operation, `POST /signing/guest/start`. Send the short-lived shell
   proof and a closed landing-family command. This request carries no invitation or code.
   Validate the shell proof, route, Origin, Host and ingress limits. Establish a fresh
   server-verified browser binding. Return a tab proof and separate `redeem`, `continue`
   and `logout` CSRF proofs scoped to that pending redemption stage. The start operation
   cannot access an invitation or any mailbox or document.
4. As part of that same explicit action, after a successful start response, use
   `POST /signing/guest/redeem` with the fragment value, binding and redemption proof.
   Clear the fragment from application memory once the bounded request is dispatched, even
   if its result is lost. Use only an in-memory request buffer for the invitation. A new
   click needs an admissible state from the server. Script evaluation, hydration, focus,
   restoration, prefetch and background sync perform neither POST. A scanner with only
   the link or shell can retrieve no protected data. Request proofs and a live session
   remain required on every subsequent operation.
5. The worker binds the configured company and the route's allowed purposes before
   processing `gi1`. On the `/v` branch only T13 verification for `view` can succeed.
   On the `/s` branch apply T13 to the closed set `sign` and `final-confirmation` and
   require exactly one authenticated purpose. Allow no invitation lookup until the worker
   has verified signature, canonical values, key generation, company, expiry and purpose.
   A browser-supplied purpose or decoded claim alone cannot select an operation. The worker
   pins the matched purpose and null-safe attempt in trusted state for every later command.
   A viewer credential fails in the signer lane and a signer credential fails in the viewer
   lane. Individual signer credentials cannot confirm a sealed candidate.

[URI fragments](https://www.rfc-editor.org/rfc/rfc3986.html#section-3.5) ·
[HTML history replacement](https://html.spec.whatwg.org/multipage/nav-history-apis.html#dom-history-replacestate-dev) ·
[T13 credentials](decisions/0034-guest-credentials.md)

## Broker and browser proofs

The Compose and Vercel profiles use the same exact public HTTPS origin. The first ingress
checks TLS and the canonical HTTP authority, including the configured port, before routing.
Require a single, exact configured authority and reject mismatches among Host, HTTP/2 or
HTTP/3 authority, and the TLS hostname where applicable. Use the configured origin to
construct URLs and compare the single serialized Origin on every guest POST. Reject missing,
`null`, multiple, cross-origin and sibling origins. If Fetch Metadata is present, require
`Sec-Fetch-Site: same-origin` for commands and reject speculative or navigation requests to
command paths. Fetch Metadata supplements Origin and the request proof. Ingress strips all
client forwarding, identity and internal authorization headers, substitutes its own trusted
authority and bounded address provenance on the authenticated hop, and rejects ambiguous
framing, encoded route aliases, redirects and direct upstream access. Broker checks the
configured origin and authority again and authenticates the guest worker using T109 mTLS.
Reject CORS preflights and omit cross-origin access headers. Suppress redirects and automatic
retries on all hops. A request without a trusted ingress observation can record only the
prescribed unavailable IP evidence.

Require a closed POST schema per command. Cap metadata-only requests at T109's
64 KiB ceiling and reject fields beyond their tighter per-field bounds. Send `gl1` on start and
`gc1` thereafter in `X-OpenCharter-CSRF`. Send the tab proof in
`X-OpenCharter-Guest-Tab` after start. Send only the selectors and inputs required for
the command in its private body. Reserve fixed `/signing/guest/verify`,
`/signing/guest/resend`, `/signing/guest/continue`, `/signing/guest/logout` and
`/signing/guest/open-notice` POST paths. Continue resolves only a bound redemption
or resend. It has no code- or session-receipt mode. The worker derives the expected purpose and stage of later
commands from the authenticated flow and the route's closed operation allowlist.
Fetch only fixed same-origin command URLs. Set `mode: "cors"`, `credentials: "same-origin"`,
`redirect: "error"`, `cache: "no-store"` and `referrerPolicy: "no-referrer"`. With these
settings a POST from the landing document carries its serialized Origin and omits the Referer
header. Reject duplicate fields, unexpected content types, malformed proofs or oversized
bodies before private work. Use T109's distinct framed artifact route and
budgets when a guest operation carries document bytes. Protected reads, including preview
and download, use POST and pass the same checks before the exact release audit. The shell and
static assets are the only guest GET/HEAD surface.

### Broker admission primitives

The private signing package can issue a neutral shell proof and classify an admitted
POST. Enable the shell only after the ingress, browser and worker integrations pass
qualification.

The shell proof is `gl1.<key-version>.<family>.<expiry-ms>.<nonce>.<tag>`.
Use `signer` for `/s` and `viewer` for `/v`. The positive key version and
nonnegative UTC epoch milliseconds are canonical decimal safe integers. The 32-byte
random nonce and HMAC tag each use 43 characters of canonical unpadded base64url.
The proof is at most 132 ASCII bytes. Issue and verify only when the exclusive
expiry is in the next 300,000 milliseconds according to the trusted broker clock.
The HMAC-SHA-256 input is this UTF-8 JSON array with fixed positions and no
inter-element whitespace:

```text
["opencharter:signing:guest-landing","gl1",keyVersion,origin,"start",family,expiryMs,nonce]
```

Use numeric values for `keyVersion` and `expiryMs`. The configured `origin` is the
exact serialized HTTPS origin from `APP_URL`, at most 512 characters, with any
non-default port and without a path or trailing slash. Provision an independent
32-byte random key as canonical padded base64 in the broker's
`APP_SIGNING_GUEST_LANDING_KEY` secret. Configure the active key version with the
origin. Give the broker only its own key, and give the worker separate T13 and
flow-proof keys. Rotate the key and its version together across the broker fleet
and stop accepting the retired version. The expired or retired shell requires a
fresh neutral landing. Keep proofs, keys and inputs out of diagnostics.

The adapter calls the gate only after authenticating the ingress hop and checking
the original TLS hostname and HTTP authority, including Host and any HTTP/2 or
HTTP/3 authority. Construct the observation on that hop, independently of
browser-supplied forwarding or identity. Supply the validated effective authority,
the original request method and target, and whether a redirect occurred. Preserve
the original path spelling before any URL parse or route rewrite. Reject duplicate
pseudo-headers, Host and ambiguous framing before reconciliation. Provide the
selected header values as arrays of their original occurrences under lowercase
names before any comma joining or duplicate removal. For HTTP/2 and HTTP/3 the
effective authority may come from `:authority` alone. Host, if present, must match
it exactly. Reject direct upstream requests and any ambiguity that prevents building
this observation. Monitor only bounded, data-free outcomes.

The gate matches ten literal guest command paths, including the three
[disclosed requests for preview, download and consent](signing-disclosed-requests.md).
It requires POST and one
exact Origin, checks optional Fetch Metadata against the shipped fetch settings,
and denies navigation and speculation indicators. The start request must carry
one `X-OpenCharter-CSRF` shell proof and a body with one literal JSON field,
`{"family":"signer"}` or `{"family":"viewer"}`, with optional JSON whitespace.
Use one exact `Content-Type: application/json` field. Cap the uncompressed start
body at 64 bytes and pass its raw text for inspection before JSON parsing. No tab
proof belongs on start. Do not forward guest cookies on start. The other commands
require the canonical `gc1` and `gt1` header spellings and pass their bodies
through separate bounds and schema checks before dispatch.

Enforce the T109 64 KiB metadata-only ceiling on counted bytes, plus finite header,
connection, time and concurrency limits at ingress. Apply independent request and
start-abuse limits even when a shell proof is repeated. The proof grants admission
only and is reusable within its narrow window. The metadata classifier returns the path command and, for start, the landing family.
Use the complete request gate for dispatch and to identify the logout stage. The worker must still establish the
unassigned flow under its separate quotas, verify the cookie and tab binding and
command proofs, and check live authority, assignment budgets and release policy
under the T88 locks. The browser must still clear the fragment, dispatch only on
explicit activation and tear down sensitive state. Each admitted request can be
dispatched only once. Qualify the real HTTPS ingress and browser fetch behavior
before enabling the lane.

| Proof or credential | Format and custody                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shell proof         | `gl1.<key-version>.<family>.<expiry-ms>.<nonce>.<tag>`. Only the broker signs the fixed version, configured origin, `start` command, landing family and exclusive expiry, using a fresh 256-bit nonce and a domain-separated HMAC-SHA-256 tag. Embed it in the neutral response, keep it in memory and accept it only for start for at most five minutes. Start has no guest authority even if its shell proof is repeated. |
| Browser binding     | `gb1.<flow-uuid>.<256-bit-secret>` in the `__Secure-oc-guest-pre-<flow-uuid>` cookie. Issue it on explicit start. The flow UUID is a lookup selector. The private guest lane stores only the keyed verifier and bounded flow metadata.                                                                                                                                                                                      |
| Tab and CSRF proofs | `gt1.<256-bit-secret>` and `gc1.<256-bit-secret>`, respectively. Return the tab proof and the command-specific CSRF proof in bounded responses. Keep both in the initiating document's memory. The worker fixes the proof context to the configured origin, exact flow, binding generation, tab, command, stage, purpose, challenge or session and expiry, when established. Separate the tab and CSRF verifier domains.    |
| Verified guest      | T13 `gs1` in `__Secure-oc-guest-session-<flow-uuid>`. The worker keeps the session locator and its T36 verifier in their existing custody and binds the successful session to the flow and tab in private state. Use fresh session-stage CSRF proofs. Scope cookie and binding to the same exclusive session expiry.                                                                                                        |

Use canonical lowercase UUIDs, unpadded base64url for all fixed 32-byte values and canonical
integer versions and UTC milliseconds where used. Use platform randomness, distinct MAC
domains and constant-time comparison of canonical fixed-size authenticators. Use a separate
deployment secret and active generation for the shell proof in the broker and for the flow
and request proof verifiers in the guest lane. Keep these keys outside database dumps and
outside the browser, distinct from `APP_SIGNING_GUEST_KEY` and provider keys. Use a closed
canonical MAC encoding. Validate proof versions and bind their metadata to the stored scope.
Keep raw proofs, nonce secrets, invitations, codes and session bearers out of private flow
records. The worker's bounded, private in-memory request state can retain only the material
needed for an admitted in-flight request. Expire it at the earliest applicable deadline.
Discard the transient code on completion, failure or uncertainty.

For both cookies require `Secure; HttpOnly; SameSite=Strict; Path=/signing/guest/`, omit
`Domain`, and cap `Max-Age` by the corresponding server deadline. Clear with the same
name and path and zero lifetime. Only the named HttpOnly pending cookie can retain its
binding bearer, and only the named HttpOnly session cookie can retain its session bearer.
The browser can persist each cookie for its bounded lifetime. Keep all other proofs,
invitations and codes transient. Limit flow and header counts, reject duplicate credential
cookie names and match the cookie name, body flow selector and authenticated flow before use.
Treat the cookie path as a delivery constraint and verify the proof set on every
use. A domain cookie supplied by a sibling host has no matching verifier and tab
proof. Strip guest cookies on any non-guest broker or application upstream leg, including Vercel,
member operations and static assets. Always use HTTPS in qualification. Each new tab flow
receives a distinct selector, cookie name and memory-only proof. Parallel tabs cannot select
one another's binding from the shared cookie jar. A stale response or cookie cannot change
another flow. A copied selector, a duplicate tab, a reloaded page or a changed device cannot
resume a flow without its original proof set. A different device can start with an unused link.

The absolute pre-verification window is at most 15 minutes from start and is further bounded
by live review, assignment, decision, envelope and attempt deadlines once known. The server
checks time after locks and rejects expiry equality. Redemption also requires the invitation
to be unexpired. After consumption, the challenge has its own at-most-ten-minute verification
window, bounded by the remaining binding and live deadlines. A `verify` proof ends at that
window's deadline. Pending redemption proofs, `resend` and pending `logout` proofs end at
the applicable flow deadline and are valid only in their own command generation. A `resend`
or `logout` proof can address an expired or exhausted current challenge while the bound flow
and its parents remain live. Continuation has the narrower deadline specified below.

A resend rotates the challenge and its ordinary command proofs within the original binding
window. Keep the original pre-verification cookie through a resend so a delayed response
cannot overwrite it. Rotate the verifier and proof context on a new flow. Verification
success atomically retires all pre-verification authority and installs a fresh session locator
and secret. The original successful response issues fresh session-stage command proofs,
including a separate `logout` proof. Each expires at the T36 session deadline or an earlier
live authority deadline. The session has no sliding refresh and expires within 15 minutes of
issuance and by the live deadlines. It can outlive the pre-verification window and the
original redemption deadlines. Key generation changes close admission, drain operations and
invalidate the affected proofs, bindings or T13 credentials. A securely authorized
replacement uses fresh verification.

[Fetch Origin handling](https://fetch.spec.whatwg.org/#append-a-request-origin-header) ·
[Fetch Metadata](https://www.w3.org/TR/fetch-metadata/) ·
[HTTP cookie scope and attributes](https://httpwg.org/http-extensions/draft-ietf-httpbis-rfc6265bis.html)

### Private command handoff

Call the broker boundary's `readGuestCommand` once with the authenticated ingress
observation and the trusted clock. Use the observation's original method, path, effective
authority, redirect status and arrays of header occurrences. Include the complete,
uncompressed body as an exact `Uint8Array` view. The adapter must count and finish
reading the message and reject broken framing, truncation, surplus bytes and compression
before handing it off. Preserve any original `Content-Length` as one field and require
its exact canonical decimal spelling to agree with the byte count. A correctly framed
request can omit it. Supply one exact `Content-Type: application/json` field for every
command. Reject `Content-Encoding` on these routes. Start accepts the existing
single-field layout, including JSON whitespace, up to 64 bytes. The other commands
have the 64 KiB metadata ceiling as well as their field bounds. Copy the observed
bytes and decode strict UTF-8. The parser rejects a byte order mark.

Use compact JSON and the field order shown below for the five pending commands.
Write each field once with its literal spelling. Use unescaped ASCII strings,
literal `null` where specified and plain decimal for the continuation sequence.

- Redeem sends `flowId`, then `invitation` with the opaque canonical T13 `gi1`.
- Verify sends `flowId`, `challengeId`, then `code` as eight digits in a string.
- Resend sends `flowId`, then the exact current `challengeId`.
- Continue sends `flowId`, `sourceChallengeId`, then `sequence`. The source is
  `null` for a lost redemption reply or the exact pre-resend challenge UUID for a
  lost resend reply. The sequence is a JSON integer from 1 to 4,294,967,295 inclusive.
- Pending logout sends `flowId`, then `challengeId` with `null` before redemption
  or the exact current challenge UUID at code entry.

Use lowercase UUIDv4 flow selectors and lowercase canonical challenge UUIDs. The
command body has no company, purpose, mailbox, operation identifier or authority fields.
The broker checks the invitation's wire spelling. The worker alone authenticates its
claims and derives the private scope.

Preserve split `Cookie` fields as separate occurrences. Allow at most eight fields,
8,192 total value bytes and 16 distinct guest flow selectors per request. Reject
duplicate guest credential names across all occurrences. For each pending credential
the name suffix and embedded `gb1` selector must agree. The five pending commands
require a pending cookie named for the body selector and reject a session cookie
for that selector. A well-formed pending and session pair for an unselected flow
counts as one flow and is discarded with every other unselected cookie. Start allows
well-formed pairs within the same cookie bounds and sends no cookie onward.

A successful start yields a frozen record with `command`, `origin` and `family` for
worker start. Pending records carry the normalized `command` from the fixed route and
its frozen T155 `request` containing exactly `origin`, `flowId`, `challengeId`,
`cookie`, `tab` and `proof`. The tab and command proofs retain their original
header values. The request's challenge selector is null for redeem and initial logout.
For continue it is the original source selector, and the record carries `sequence`
separately. Only redeem adds `invitation` and only verify adds `code` to the record.
Forward the record once on the authenticated private hop and retain it only for
the in-flight request. The worker passes the admitted route and exact proof request
to T155 with independently obtained state and checks T13, the live T88 locks and
the committed correlation and sequence rules before effects or release.

### Verified session commands

Send `POST /signing/guest/open-notice` to open the access notice and
`POST /signing/guest/logout` to end the verified flow. Both use a compact body
with exactly one literal field, `{"flowId":"<lowercase-uuidv4>"}`. Use
the same Origin, authority, Fetch Metadata, content type, framing and byte
limits as for pending commands. Send the fresh session tab proof in
`X-OpenCharter-Guest-Tab` and the exact session command's proof in
`X-OpenCharter-CSRF`. The browser sends the existing
`__Secure-oc-guest-session-<flowId>` cookie with the canonical T13
`gs1.<session-uuid>.<256-bit-secret>` value.

The exact body shape selects the stage on the shared logout URL. Pending logout
still sends `flowId` followed by `challengeId`. Open-notice accepts only the
session shape. Require the selected flow's sole canonical credential for the
selected stage, including across split Cookie fields. An accompanying pending
cookie for the selected verified flow makes the request ambiguous. A denial ends
admission without another route or stage attempt. Other flows may still have both
types of cookie within the request bounds.

The frozen private handoff has `command` and a frozen T189 `request` with exactly
`origin`, `flowId`, `cookie`, `tab` and `proof`. The origin comes from broker
configuration. The command is `open-notice` or `session-logout`, which the worker
maps to T189 `open-notice` or `logout` respectively. Dispatch once on the
authenticated private hop and release the handoff and the observation on
completion or abort. The broker checks only the bearer and proof spelling. The
worker independently loads the live session and flow under the T88 locks, verifies
the exact T13 session and both T189 proofs, and checks current parent, grant and
resource authority. Commit the required access audit or exact logout revocation
before responding. [T189 verified request checks](signing-verified-flow.md#verify-a-subsequent-request)

A failed check returns the same unavailable result, with no header, body, selector
or proof echoes. Send the generic response below. Keep request and proof values out
of caches, logs, persistent state and diagnostic payloads. Continue to use T154's
configuration for the broker and reserve the existing T13 and T155 keys for the
worker. The handoff module uses AGPL-3.0-or-later. It uses the existing Node.js
runtime and Zod dependency.
Qualify the ingress adapter, mTLS dispatch and live worker locks and commit handling.
Run isolated HTTPS browser, database and mailbox journeys for both deployment
profiles, including session-cookie installation, pending-cookie clearing, parallel
tabs, stale proofs and lost logout replies before enabling the lane.

### Confirmed verified logout

The private T208 worker accepts the T192 session logout once on the original
exchange. It reads the T13 locator from the admitted cookie and uses the
configured company, origin, active key versions, workload principal, original
sign or view purpose, and workload deadline. The T207 prepare call acquires the
T206 locks on that exact flow and T36 session. T189 authenticates the T13 cookie,
tab proof and logout proof against the locked state. The worker gives the
adapter the exact T207 proof check with its positive verdict. Browser secrets
stay in the worker. The same Read Committed transaction finishes the revocation
under the original login and execution role. The session may outlive the pending
binding.

The broker accepts the exact pinned result only with the original connection's
T113 `COMMIT` tag and idle readiness. It observes cancellation and the shortest
live deadline through dispatch, finish, commit and response, with T190's
30-second custody limit. The confirmed response is an empty HTTP 204. It sends
separate `Set-Cookie` fields for the initiating flow's session and pending
cookies, each with an empty value and
`Secure; HttpOnly; SameSite=Strict; Path=/signing/guest/; Max-Age=0`. Both cookies
are host-only. Every unconfirmed path has the same fixed HTTP 400 with no cookie
fields. The replies use private no-store, no-referrer and the restrictive
verification response headers.

The worker uses the existing T13 and T189 key settings under AGPL-3.0-or-later.
See the [isolated logout qualification](#isolated-logout-qualification) for
the cases covered by the fixture and the remaining deployment checks.

### Confirmed pending logout

The private T216 worker consumes the original T166 logout exchange. An explicit
null challenge selects the unassigned start. A challenge UUID selects code entry
for that exact challenge. The configured workload fixes the company, HTTPS
origin, active key generations, principal and deadline. The configured sign or
view purpose also fixes the expected signer or viewer family for the unassigned
start. A request selects one stage and has one attempt on that stage.

The worker checks the pending cookie, initiating tab and logout proof using T155
against the stage-specific private hint. It checks them again against the exact
fresh T215 projection under lock, with the database check time and trusted time
after the wait. Code entry uses the current generation, including a rotated
bundle. Challenge expiry or exhaustion still permits logout while the current
binding, logout deadline and parent authority hold.

The private adapter owns the original qualified Read Committed connection. Use
the [unassigned start pair](signing-guest-start.md#end-the-exact-unassigned-start)
or the [code-entry pair](signing-code-entry.md#end-the-exact-pending-code-entry).
Finish receives the exact SQL proof check with its positive verdict. The browser
proofs and cookie stay in worker custody until authentication finishes or the
exchange ends. Match the original connection's T113 `COMMIT` tag and idle
readiness before the broker returns the same empty HTTP 204 and two flow-specific
cookie expirations as the verified logout. Rollback, cancellation, expiry and
lost commit confirmation deliver the fixed HTTP 400 without cookie fields.
T205 clears the initiating tab and presents the same local exit after a lost
response.

This wiring uses the existing T155 settings under AGPL-3.0-or-later.

### Isolated logout qualification

The T199 invitation suite exercises both signer and viewer with real disposable
PostgreSQL and the checked browser request gate, broker responses and workers.
It proves original-exchange revocation for the unassigned start, the current
code proof rotated by continuation and a verified session issued after retry.
A separate observer reads committed state before and after logout. A second verified flow
in the same company can still present its own cookie and proofs to T206 and
T189 after the first flow ends. A rollback-only dispatch probe succeeds before
the pending challenge is revoked. The dispatch attempt is fenced after
revocation while the earlier dispatch, verification receipts, journal, attempts
and charges remain intact.

A known rollback and a commit with suppressed acknowledgement both produce the
same unavailable response without cookie changes. The fixture also checks
crossed or superseded proofs and fresh and original replays. The intercepted
HTTPS shell tests exercise the generic local exit after a lost verified logout
reply while another verified tab remains usable.

Run the database fixture with
`bash scripts/db/agent_run_authority_race.sh --signing-invitation-claims` and
the intercepted shell with `pnpm exec playwright test signing-guest-shell.spec.ts`.
The database fixture uses the pinned network-free container, a Unix socket and
bounded `psql` pipes under the disposable owner role. It discards SQL diagnostics
and releases only fixed failures, source locations and SQLSTATE. Its ordered
commit marker stands in for protocol readiness in this fixture. Its temporary
keys and guest material are synthetic, and it sends no mail. The tests add no
dependency, configuration variable or licence.

Before enabling the lane, qualify the least-privilege workload roles, audited
T87 diagnostics, trusted clocks and the T113 driver on the deployed direct
primary. Exercise authority changes during lock waits, disconnects before and
after commit and loss of protocol idle readiness. The two production HTTPS
profiles still need full browser, database and mailbox journeys including
cookie expiry, tab isolation, local exit after response loss and dispatch
fencing.

## Authority, issuance and replay

A browser binding is a distinct pre-verification credential with its own verifier. Use
private guest-lane state to join it to an exact command and to enforce a single pending
slot per flow stage. Neither a T118 issuance UUID, a challenge UUID, a session locator,
a tab selector nor an operation sequence confers authority. Require the named cookie,
tab proof and purpose- and command-bound CSRF proof before a selector enters preflight.
Broker checks request admission and forwards only normalized input to an authenticated
guest lane. The lane verifies the proof set independently. Neither broker nor browser
receives T13 verifiers, the operation UUID, the bound recovery tuple or SQL access.

The guest lane owns bounded flow state that survives request and SQL connection
turnover. Before redemption it binds the configured company and landing family only.
On admission, pin the authenticated invitation row, issuance reference where present,
exact assignment and principal role, envelope, review, purpose and null-safe attempt,
the live [T95 decision](signing-decisions.md) and exact grant version, approved contact revision, command and flow
generation. Bind the active challenge and required parent states for each later command.
For sealed final confirmation also pin the attempt delivery authorization, candidate
manifest, frozen signing prefix and certificate assignment. Use only trusted rows to
populate those bindings. The issuance reference is an internal exact join and never
replaces the invitation verifier. T118 preserves null issuance IDs and the storage
lifecycle for legacy invitations. Under the invitation lock, reject a null issuance ID
before admitting any redemption or resend that would write new code delivery work.
Return the generic unavailable response with no invitation consumption, T42 issuance
charge, challenge, outbox row or mail. A fresh invitation needs the applicable T98 human
authorization. Preserve existing historical records and their retirement rules.

Require an independently reviewed private state transition and fixed least-privilege
functions for this flow state. Use company-scoped rows, forced RLS, scoped fixed functions
and exact tenant-qualified joins. Keep the existing T88 order of company, live authority
and source, envelope, review, assignment, invitation, challenge and session locks. Check
or change the exact flow generation under the company lock and retain the row lock through
commit, before metering and effects. No path may take flow locks and then acquire ordered
authority or credential locks. For start, bound unassigned flow creation and expiration
independently of the assignment meter. Durable state can fence an admitted stage across
process loss. Keep the T88 code-recovery correlation only in the credential worker's
pinned in-flight state. After loss of that state, close the affected slot and require
fresh authorized recovery. The flow store provides no new recovery principal or public
receipt projection.

For redemption, check the unconsumed, unrevoked and unsuperseded exact invitation, active
credential versions and eligible signing order or viewing grant under lock. Resolve the
approved mailbox from that review and contact version. The T98 transaction consumes the
invitation, charges T42 issuance, inserts the T35 challenge, binds it to the same flow,
and commits its delivery work together. The raw code exists only in transient credential
and delivery custody. After commit use T98's fenced dispatch and terminal SMTP handling.
Send a code to the reviewed address only. A resend may name only the exact current
challenge from the same pending flow, even when its verification window or five-attempt
limit has closed. Compare the supplied selector with the expected flow stage before
preflight and again under lock. A resend requires an unconsumed, unrevoked current
challenge and an eligible redeemed parent and live decision. A consumed invitation's
earlier redemption expiry does not itself end the independent challenge window.
Meter and revoke that challenge, fence pending old mail, and create the replacement
and its delivery record in one transaction. Any losing or stale submission retains its
old target and fails closed. Expired or superseded unredeemed links and replay by another
binding return the same generic unavailable response.

The broker dispatches an admitted browser request to the guest lane at most once. For a
duplicate redemption or resend, the original binding, stage, command proof and pinned
authority can identify only its one issuance in the original admitted slot. Retire the
ordinary source command proofs on success. The browser uses explicit continuation after
a lost issuance reply. On uncertain database commit, only the original worker can resolve
the exact issuance receipt on a fresh qualified primary session under T98 and T88. Use
the fixed T112 and T113 procedure below for code verification. Resolve SMTP handoff
uncertainty through T98 before any new delivery effect.

### Explicit continuation of code issuance

Issue an independent `continue` proof in the start response for the potential redemption.
Each code-entry bundle contains independent `verify`, `resend`, `logout` and `continue`
proofs for its exact current challenge and generation. The code-entry `continue` proof
covers only a potential resend from that stage. Bind its keyed verifier to the fixed
`continue` route, pre-verification binding generation, tab, source stage and sole source
command. Pin it to the exact authenticated scope and issuance slot on admission of that
redeem or resend. Store only the keyed verifier and the private correlation to the source
operation and resulting challenge. The issuing document keeps the source proof in memory
until it installs the resulting bundle or ends the flow.

After a confirmed issuance commit, retain that source verifier separately from the
resulting challenge's ordinary command proofs and next `continue` proof. Allow at most
one retained source verifier per flow. Verify it under lock with the original cookie and
tab proof. Match the pinned issuance, its confirmed commit, exact current resulting
challenge and all live scope and parent checks. Its exclusive deadline is the earliest
applicable binding, live authority or resulting challenge expiry, also capped for redemption
by the original invitation expiry. For redemption recheck the original authenticated
capability from pinned state. For resend preserve the exact source challenge binding.
A pending, absent or mismatched issuance supplies no next step. A `redeem`, `resend` or
`verify` proof grants no continuation, and continuation has no verification-receipt mode.

Each accepted continuation rotates the resulting challenge's code-entry bundle, including
`logout` and the next unbound `continue` proof. Retain the source verifier and its original
deadline through those rotations, including when a continuation response is lost.
Retire it under the flow lock on admission of a valid successor `verify`, `resend` or
`logout` for that result, or on flow or bound authority invalidation or expiry. Retire an
unbound source proof when its own generation closes without admitting its issuance. Remove
retired verifiers from admission even if an admitted successor subsequently fails. A new
bundle's `continue` proof can become a retained source verifier only through admission and
commit of its own exact issuance.

The tab sends a strictly increasing unsigned 32-bit sequence for explicit continuation
attempts on that source stage, starting at one and never wrapping. Under lock reject a
sequence at or below the last accepted one. Record the accepted sequence and new bundle
generation together. Return the bundle only after confirmed commit. The sequence orders
responses and provides no authority. Once the tab requests continuation it ignores delayed
original replies and applies a reply only if it matches the newest sent sequence and its
still-pending source. Every command other than the retained-source continuation verifies
the current generation under lock. Continue can only return fresh proofs for the committed
current result.
It sends no mail, charges no meter, sets no cookie and returns no prior proof, code or
session. Loss of the cookie, tab proof or trustworthy correlation requires a fresh
admissible invitation.

Count ingress independently for all traffic, including invalid operations and landings.
Use short-lived privacy-preserving source and browser quotas, global limits, body and
header ceilings, timeouts and concurrency caps. Keep raw addresses, credentials and
private selectors out of limiter and diagnostic records. T42 separately meters three
issuances per fifteen minutes with a sixty-second cooldown and ten eligible failed
comparisons per thirty minutes per reviewed assignment across purposes, attempts,
and replacement credentials. T35 independently stops verification at five failures on
one challenge. T42 charge and credential transitions commit atomically. Agent, browser,
`service_role` and unrelated worker roles have no access to the private flow or receipts.

[T34–T36 and T42 lifecycle](signing-guest-storage.md#issuance-redemption-and-replacement-contract) ·
[T98 delivery](signing-delivery.md#guest-verification-and-replacements) ·
[T118 issuance identity](signing-guest-storage.md#invitations)

## Code verification and lost responses

1. The guest enters the eight-digit code and submits explicitly. Post the code in a
   bounded private request with the current challenge selector, browser and tab proofs,
   and the code-verification CSRF proof for that slot. Discard the input and request
   material when processing ends. Allow pasting and the browser's transient code-entry
   assistance. Disable app-side persistence of the field. Never use the code to derive
   a client submission identifier.
2. After proof checks, perform T88's route-scoped selector preflight in the configured
   company. It only supplies private lookup and derivation hints. The worker generates
   the private operation UUID for the admitted slot. On a checked physical connection,
   prepare rechecks every live parent and the exact browser slot under lock and runs
   T42 `check_verification`. Use the bounded local T13 comparison and pair finish on
   the same connection. A malformed, expired or stale request or rejected comparison
   can spend ingress capacity only. A completed unequal comparison can increment the
   challenge and assignment failure counters and insert one T112 `metered_denial`
   receipt. On equality, consume the challenge, create one verified session, commit
   the verification evidence and bind the session to the exact flow, and insert one
   `session_created` receipt. No cookie or protected data can leave on a tentative result.
3. A repeated verify submission for an already admitted slot cannot start another
   comparison or consume another failure. Coalesce in-flight copies only when the
   worker can match the entire admitted command without persisting a code or any
   code-derived value. Reject conflicting copies. A finished slot remains closed.
   If a confirmed denial leaves the flow and challenge current, the original response can
   issue a fresh code-entry bundle, including a fresh `logout` proof and `resend` authority
   subject to the issuance checks. Enable another explicit verification attempt only while
   eligible. A confirmed rollback can admit a fresh operation only with fresh eligibility
   and a new server-issued slot.
4. T113 requires a real `COMMIT` command tag and idle ReadyForQuery before releasing
   a result. When commit is uncertain, close the connection and use only T88/T112's
   fixed recovery command on a fresh qualified primary session. The credential worker
   matches its pinned command, operation UUID, authenticated database login, company,
   envelope, review, assignment, purpose, null-safe attempt and challenge. Acquire the
   same company lock in its own statement and read the immutable receipt in a fresh
   Read Committed statement. Recovery omits the ordinary credential and meter
   eligibility filters. It resolves the original denial while attempts remain and
   after the fifth failed attempt, budget aging, challenge expiry or supersession.
   A fresh verification still requires normal preflight and live locks. Absent,
   crossed or unresolved recovery closes the slot without replay. The guest never
   receives a receipt lookup, recovery tuple, internal UUID or prior verdict.
5. A confirmed original success may set the session cookie once, in the original response,
   with new in-memory session proofs. If that reply or the cookie is lost, return no
   replacement cookie. If SQL recovery confirms `session_created`, discard the
   transient cookie. A lost body or unconfirmed installation clears the local view.
   Recovery after session creation, even after administrative supersession, is
   historical only. It cannot authorize an access, repeat a code or reset the budget.
   After lost browser proof, lost worker correlation or a consumed link without a usable
   session, ask for an authorized signed-in administrator resend. T98 requires a new
   recorded authorization anchored to the still-live original decision and, for final
   confirmation, the exact live attempt delivery authorization. A changed decision,
   contact, review or attempt requires its own current approval. Under lock invalidate
   the old invitation and all affected children even after consumption or expiry. The
   guest opens the fresh link and verifies from the beginning.

[T88 locked verification](signing-service.md#locked-guest-verification) ·
[T112 receipts](signing-code-receipts.md#qualified-insert-and-recovery) ·
[T113 commit handling](signing-driver.md#commit-and-failure-outcomes)

## Protected use, teardown and isolation

- **Sign.** Use the verified `sign` session only for independently allowed operations
  on its exact current assignment. Show the access notice first and audit each
  authorized document release. Show the private evidence notice and record explicit
  electronic consent. A separate confirmation binds the current review, documents
  and exact assigned fields before signing. Ordered stages open only after the
  preceding required confirmations commit.
- **View.** Use only a `view` session on that secure-send assignment. Present the
  access notice and release only the allowed audited preview or authorized download.
  A preview-only grant never returns original bytes. The lane offers no consent,
  signature or final-confirmation commands.
- **Confirm a sealed candidate.** Require fresh verification from the separate `/s`
  invitation for the exact live finalization attempt. Expose only the applicable
  candidate verification, review and explicit confirmation operations, with any assembly
  and release actions requiring their separate authorization. Bind the reviewed pinned
  candidate and separately committed individual signature. A superseded attempt
  invalidates its flow, staged work and session.
- **Revalidate.** On every protected POST, T88 checks the exact cookie and request
  proofs, credential parents, current decision, grant, contact, stage, explicit
  consent when required, and deadlines under lock. Honor committed read and effect
  receipts only within their authorized scope. A stale tab, revoke, grant loss,
  replaced attempt, rotated key or expired session stops all later use. Revalidate
  before displaying protected state after visibility changes. On `pagehide`, tear down
  sensitive state before any history snapshot. On history restoration, reset the page
  to the neutral state and require admissible fresh entry.
- **End the flow.** Use the current command-specific `logout` proof with the tab proof
  and the pending or session cookie. Start issues it for the unredeemed binding. Code-entry
  responses issue it for the exact pending challenge and replace it on each proof rotation.
  Verification retires all pending proofs and issues a new `logout` proof for the exact
  verified session. Session invalidation, key retirement and expiry end its authority.
  Under lock, match the current stage and exact flow, the authenticated purpose or initial
  landing family, the challenge or session if established, and live parents. Revoke that
  flow and its applicable pending challenge or session, fence pending code mail and retire
  all flow proofs, including any retained continuation. Expire the flow cookies in the
  confirmed response. Close in-flight browser jobs on exit. If the response is lost or
  revocation is unconfirmed, discard local state and show a generic local exit. Server
  expiry still applies. The guest never uses Supabase Auth, room credentials or a workspace
  logout route. Existing member sign-out paths must wire T88 signing revocation to the exact
  verified Auth session before clearing the member cookie.
- **Keep sensitive data off browser and operational storage.** Use
  `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer` and enforcing
  broker CSP on shell, private responses and errors. Use a per-response script nonce
  and explicit connection, frame and worker allowlists, with `base-uri 'none'`,
  `object-src 'none'` and `frame-ancestors 'none'`. Admit no third-party scripts,
  resources, analytics, CSP reports or service worker handling. Before enabling the
  lane, establish that no same-origin service worker scope controls it. Use the
  [sealed frame boundary](signing-browser-isolation.md#bootstrap-and-enforcing-policies)
  for PDF jobs. Strip all credentials on the frame asset path and give the opaque
  frame neither guest proofs nor a broker network path. Drop requests with opaque
  Origin. On exit, hide the view, abort jobs, clear input and memory references,
  revoke object URLs and remove the frame. Disable capture of URLs with private
  input, headers, bodies, responses, console state and transport diagnostics. Use no
  local or session storage, IndexedDB, Cache Storage, URL or history state to retain
  credentials or decrypted material. Keep committed signing and access audits in
  their existing private evidence boundary.
- **Show generic, accessible failures.** Use a bounded pending state and a plain
  message such as **We couldn't continue. Check your message or ask the sender for a
  new link.** Use an announced status region, a focusable next action and labeled
  mobile and keyboard controls. Malformed, wrong-tenant, stale, exhausted and
  revoked paths reveal no names, addresses, resource details, counts or hidden
  outcomes. Locked operations wait for the server. Display a permitted next step
  only in the verified originating flow.

The existing [web Auth configuration](../apps/web/lib/auth/config.ts) allows loopback HTTP
for local Auth. [Supabase cookie handling](../apps/web/lib/auth/supabase.ts) uses
HttpOnly and SameSite=Lax, with a configured secure flag. [Next Proxy](../apps/web/proxy.ts)
sets the workspace CSP and handles Auth refresh. The [existing sign-out endpoint](../apps/web/app/api/auth/sign-out/route.ts)
checks Origin and Host and clears local Auth state under the [member sign-out contract](agent-sign-out.md).
The dedicated guest broker owns the production HTTPS, strict guest cookie, CSP, proof
and logout boundary. Its deployment must prove the member revocation integration before activation.
[Signing and consent workflow](signing.md#review-through-export) ·
[HTML history traversal and restoration](https://html.spec.whatwg.org/multipage/browsing-the-web.html#history-traversal) ·
[CSP Level 3](https://www.w3.org/TR/CSP3/)

## Qualification plan

Run with synthetic recipients, an isolated database and mailbox, a production-mode HTTPS
ingress and broker, and a dedicated browser context per profile. Use two independent SQL
sessions and a controlled fault boundary for commit races. Exercise both T109 hosting
profiles, including alternate host and direct upstream refusal, real TLS and forwarding
configuration, and every protected role and RLS policy. Keep the live signing lane disabled
until these checks pass.

- **Browser and proxy.** Exercise GET, HEAD, scanner, prefetch, passive scripting, copied
  fragments, disabled script, replaceState failure, navigation and back/forward restoration.
  Assert zero passive mail, cookies, challenge or protected reads, and that fragment removal
  precedes every private request. Test duplicate or missing Host and Origin, sibling and
  opaque origins, forged forwarding, wrong proof and operation, blocked redirects, cookie
  scope and rotation, pending and keyboard/mobile states, new tabs, copied selectors,
  shared cookie jar, changed device and upstream or frame cookie stripping. On each
  supported browser and hosting profile, inspect the shipped POST settings at ingress.
  Check the exact configured Origin, absent Referer, same-origin credentials and refusal
  of preflight and cross-origin requests. Probe service worker control, caches, history,
  storage, referrer and capture sinks with synthetic markers. Assert no marker disclosure
  and no byte release before commit.
- **Mailbox and journeys.** Complete independent ordered and parallel signing, preview-only
  viewing and final confirmation. Confirm one dispatch to each approved synthetic mailbox
  and a distinct code for each authorized resend. Exercise stale and expired challenge,
  expired unused link, consumed link, replacement after a lost reply, superseded
  candidate, mailbox or grant change and unknown SMTP handoff. Redeem an otherwise
  eligible legacy invitation with a null issuance ID. Assert generic denial and verify
  that the invitation remains unconsumed and there is no challenge, issuance charge,
  outbox row or mail. Drop a worker reply and count one broker dispatch for the original
  request. Verify no implicit mail retry, no code exposure in captures, and no document,
  consent or signature release to the wrong purpose or before the correct audit.
- **Database and races.** Prove exact-flow redeem and resend duplicates commit one meter
  event, challenge and outbox record. Lose redemption and resend responses independently,
  then lose the first continuation response in each case. Reuse the exact retained source
  proof with a higher sequence. Check fresh proofs, unchanged cookie and zero added
  charges, challenges, outbox rows or mail. Reject crossed bindings, proofs for other
  commands, repeated sequences, expired source authority and continuations after successor
  admission or supersession. Discard delayed original and out-of-order replies.
  Exercise logout before redemption, after redemption and resend, after continuation
  rotates the bundle, at an exhausted or expired challenge in a live binding, and in the
  verified session. Reject earlier proof generations and crossed command or stage proofs.
  Verify revocation and the mail fence under lock, including races with verification,
  resend and continuation. Lose the logout response and verify local exit and safe
  handling of an unconfirmed remote revocation.
  Race two browsers redeeming the same link and concurrent requests in independent tenants.
  Inject rollback and disconnect before and after commit, including a COMMIT tag without
  ReadyForQuery. Recover the exact issuance receipt privately and exact verification denials
  on both sides of the fifth failure and after aging and supersession. Recover a lost
  session response without issuing another cookie.
  Cross the browser, tab, grant, decision, review, invitation, attempt, challenge,
  command and principal parameters one at a time. Test absent or conflicting receipts
  and worker restart. Assert that each transition commits once, with no second charge,
  session, mail, effect or release, and that T42 stays independent of ingress throttles.

The broker primitives use Node's built-in cryptography and the existing Zod dependency
under the repository's AGPL-3.0-or-later licence. Synthetic tests cover the fixed route
and proof boundary. The deployed ingress, neutral shell, worker dispatch and isolated
mailbox journey still require integration and qualification.
