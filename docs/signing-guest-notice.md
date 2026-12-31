# Guest access notice

The private signing service can call `buildGuestNotice` to prepare the
initial notice for one eligible signer or secure-send viewer. The helper
accepts the complete immutable review, the independently loaded T04 review
row and commitment, the exact committed T116 history, and a closed locked
access projection. It verifies the review once with T79 and evaluates T116
from that same snapshot.

The locked access projection contains `scope`, `expiresAt` and
`checkedAt`. Take `scope` from the original challenge binding of the
verified T206 session after checking the T189 command proofs. It carries
`companyId`, `envelopeId`, `reviewRevisionId`, `assignmentId`, `purpose`
(`sign` or `view`) and `attemptId` (null for this initial notice). The
immutable revision GUID selects the exact review, whose revision number and
mode are checked against T04 by T79. Both the assignment's reviewed role
and its current T116 stage must agree with the session purpose. A signer
must be outstanding and currently eligible under the reviewed routing.
Viewer-only access requires an empty signature projection. Candidate
confirmation and completed access have their own workflows.

Take `expiresAt` from the independently locked T77 terms and `checkedAt`
from trusted database time. Pass UTC text carrying the full microseconds,
including on expiry comparison. The T206 millisecond value serves the
proof lifetime checks. Canonicalize equivalent UTC spellings to six
fractional digits. Require the exact committed expiry and a strictly
earlier operation time. T79 resolves disclosure and access logging v1,
electronic consent v1 for signing, and the exact immutable retention
version and positive day count keyed to the review's company, purpose and
mode. Secure send has no consent or private signing retention reference.

## Display

On success, the frozen `notice` holds the purpose, mode, exact reviewed
expiry, fixed access logging notice and the recipient's document grants.
Labels start at **Document 1** in the recipient's own set, preserving
the reviewed document order. Permissions distinguish preview-only from
preview and download. Signing adds the versioned electronic consent
affirmation and a private evidence notice covering what is recorded, the
authorized audience, the reviewed number of days, the start of that
period and applicable holds. Sealed signing also explains authorized
browser custody, the designated assembler and the visibility of rendered
marks. Only the `notice` is intended for display. Each failure returns
the same `notice_unavailable` code. The display contains only the
listed fields. An ordinal is a display label.

## Private release and later operations

1. The private `loadGuestNoticeWorker` consumes the exact T192 open-notice
   handoff once. Its adapter resolves the T206 session on the original
   T113 physical connection using Read Committed and the T224 prepare
   call. T206 checks the current workload and recipient authority, exact
   approved send, source access, grants, review selection, any linked
   director contact, deadlines and revocations. The worker authenticates
   the T13 cookie and both T189 proofs against that locked projection.
2. Read the immutable review and T04 commitment separately from the T224
   projection. Check the full T10 chain and reconcile T116 receipts and
   committed consents with T231. Match the independently checked
   checkpoint, eligible assignment, review identity, policies, ordered
   document grants and exact UTC expiry to T224. Use the T222 display and
   the T229 holder from those same inputs. Pass the closed T224 verdict
   and the holder's keyed verifiers to finish on the original connection.
3. Keep the T206 and T224 locks through commit. The adapter must confirm
   the original connection's exact `COMMIT` tag followed by idle
   ReadyForQuery. Independently load the unique committed audit and
   re-resolve fresh T206 authority, review and T231 journal inputs.
   Match the audit to the original operation, workload, session, review,
   roles, physical connection, deadlines and exact verifiers. Release
   only while the original request is live and the authenticated scope,
   session and checkpoint still match. A later journal change ends this
   exchange. The original request's deadline is also bounded by the
   existing 30-second custody window.
4. Each document preview, download, consent and signature requires
   separate live authority checks and its own committed audit or receipt
   before release or effect. Resolve actual document versions and grants
   in the private service. Record separate explicit electronic consent
   bound to the versioned notice and exact assigned document set before
   accepting a separate signature confirmation. Viewer-only access
   permits only separately authorized viewing and downloads. Sealed
   candidate confirmations, issuance and artifact release use their own
   checks and commits.

## Next-command proofs

Use the private `loadGuestProofs(settings).verifiedFlow(keyVersion).notice`
helper. Pass the T192 handoff's exact normalized `request` to
`prepare(request, current, operationId, now, responseExpiresAt, signal)`.
The worker allocates a fresh UUIDv4 `operationId` for this notice. Pass the
trusted worker clock, the original exchange's exclusive response deadline
in epoch milliseconds and its cancellation signal.

The `current` object has exactly these fields.

| Field | Source |
| --- | --- |
| `locked` | Independent T206-style live result with `checkedAt`, `state` and `durable`. The current route supplies its own authorization decision and keeps the required locks through commit. |
| `review`, `storedReview`, `history` | The complete reviewed inputs, separately loaded T04 row and complete committed T116 signature and consent projection used by T222. |
| `access` | The same T222 `scope`, exact approved `expiresAt` and full UTC `checkedAt` from a fresh database clock sample under the same locks. At millisecond precision this sample must fall between the T206 lock check and the trusted worker time. |

T229 verifies the T13 cookie and the exact T189 tab and `open-notice`
proof before reading the review. The same checked review produces the
display and the ordered recipient-local grants. T229 binds the verified
flow, session, assignment and tab verifier, purpose, current authority
deadline, exact review commitment and approved expiry, worker notice
operation and ordered permissions. Each document proof binds its command,
recipient-local ordinal and reviewed document version. The signer gets
a separate proof for the explicit electronic consent action. The
original cookie, tab proof, logout proof and session lifetimes carry
over without extending their deadlines.

Write only the holder's frozen `verifiers` with the exact operation
and disclosure audit. Its closed shape is
`{ binding, documents: [{ preview, download }], consent }`.
The binding and each present command verifier are canonical 43-character
base64url HMAC values. The one-based position in the array is the ordinal.
`download` is null for preview-only grants, and `consent` is null for
secure send. The array is bounded by the reviewed PDF document limit.
The private audit stores trusted correlation and scope separately.
Keep a single unambiguous active disclosure receipt for each verified
session. A duplicate or ambiguous active receipt fails closed.

After confirming the original transaction with T113, use the original
holder's `takeTransient(receipt, current, now)` once. The receipt is the
closed `{ operationId, verifiers }` projection independently loaded
from that committed T224 disclosure audit. Recheck the live session and
notice scope with fresh `current` and the trusted clock. The holder
consumes its presentation even when the receipt or recheck fails.
Call `discard` when the original exchange ends without a handoff,
including cancellation, expiry, rollback, commit uncertainty and lost
correlation. An abort clears the holder immediately. The exchange owns
the response timer and discards the holder at timeout. Only the original
confirmed response may receive the returned frozen `{ notice, proofs }`.
The separate `proofs` object is
`{ documents: [{ preview, download }], consent }` with the same order
and null positions as the verifiers. Each present proof is an
independent 32-byte random value encoded as a T120 `gc1` proof.
Only the initiating document keeps the bundle in transient memory.

For a later request the worker independently resolves the authorized
tenant and its exact current verified flow, T36 session, assignment and
purpose under the T206-style locks. Look up the single active committed
disclosure for that private scope and take the operation ID and verifiers
from its qualified audit. The guest sends only the applicable proof,
existing tab proof and flow-scoped session cookie, plus the bounded
ordinal for a document command. The service selects the command. It
takes no receipt or document version ID from the browser. Missing or
ambiguous commits, replaced notices and crossed scopes are unavailable.

Call `verify(receipt, current, request, target, now, signal)` with the
fresh independent authorization inputs and the closed T189-shaped
`{ origin, flowId, cookie, tab, proof }` request. The worker-selected
target is `{ command: "preview" | "download", ordinal }` or
`{ command: "consent" }`. The verified session and the disclosed grant
must still be current. A change to the bound authority deadline denies
use even if the new deadline is still in the future. The check stops at
an exclusive review, authority or session deadline. The original
response deadline governs delivery of the bundle. Subsequent commands
use their own authorization and request deadlines within the session
lifetime. A positive proof verdict qualifies only the selected
command. Before any release or consent effect, independently authorize
it under those locks and commit its own exact access audit or explicit
consent receipt. Signature confirmation remains a separate operation.

## Worker response and qualification

Success returns HTTP 200 and the closed JSON object `{ notice, proofs }`.
The worker keeps command proofs separate from the display. It sets the
existing private, no-store, no-referrer and restrictive security headers.
All denied, cancelled, expired, crossed or uncertain exchanges return
HTTP 400 with `{"error":"Unable to continue."}` and the same headers. The
worker gives each request a single response opportunity and discards
pending presentation on failure. An audit recovered after an uncertain
commit establishes status only. Session credentials and cookies remain
with the original T13 and T189 flow.

The worker reuses the existing workload, origin, key version, role and
deadline settings. The private helper uses Node platform cryptography
and the existing T120 `APP_SIGNING_GUEST_PROOF_KEY` configuration and
generation rules. T13 retains its separate `APP_SIGNING_GUEST_KEY`.
OpenCharter uses AGPL-3.0-or-later. Zod retains its MIT licence.

The synthetic worker checks and disposable T199 PostgreSQL checks
exercise the worker boundary and the underlying SQL independently.
Before activation, qualify the production adapter on the pinned T113
driver with its login and execution roles, forced RLS, TLS and bounded
diagnostics. Verify the same physical transaction, independent audit
visibility and fresh authority during cancellation, lock contention,
revocation, expiry and lost acknowledgements. Exercise the original
HTTPS exchange, per-tab proof custody and private response headers in
the guest browser before enabling the route.

[Signing notices](signing.md#guest-credentials-and-evidence-privacy) ·
[Reviewed terms](signing-review-terms.md#policy-versions) ·
[Committed stages](signing-stages.md#committed-history-projection) ·
[Verified session commands](signing-browser-requests.md#verified-session-commands) ·
[Live session resolution](signing-verified-flow.md#verify-a-subsequent-request)
