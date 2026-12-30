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

1. Admit the exact T192 open-notice command. Verify the live T13 session
   cookie and T189 tab and command proofs against the original T206
   locked state. The service checks current workload and recipient
   authority, the exact approved send, source access, grants, review
   selection, any linked director contact and all deadlines and
   revocations. Hold the required locks through the audit transaction.
2. Independently load the immutable review and stored T04 commitment.
   Verify the complete T116 receipt and committed event set against the
   locked journal head and count, including each signature's exact
   committed consent. Supply the exact locked terms expiry and a fresh
   database time. The service owns receipt provenance and completeness.
3. Bind successful preparation to the original request, session,
   assignment and review in the required disclosure audit. Confirm the
   audit commit and the original response deadline before returning the
   notice on that request with private, no-store response headers. Deny
   an uncertain commit or a crossed, stale or cancelled response.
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

The private helper uses Node platform cryptography and the existing
T120 `APP_SIGNING_GUEST_PROOF_KEY` configuration and generation rules.
T13 retains its separate `APP_SIGNING_GUEST_KEY`. The repository's
AGPL-3.0-or-later licence and Zod's MIT licence apply. This change adds
no dependencies, configuration or runtime integration.

[Signing notices](signing.md#guest-credentials-and-evidence-privacy) ·
[Reviewed terms](signing-review-terms.md#policy-versions) ·
[Committed stages](signing-stages.md#committed-history-projection) ·
[Verified session commands](signing-browser-requests.md#verified-session-commands) ·
[Live session resolution](signing-verified-flow.md#verify-a-subsequent-request)
