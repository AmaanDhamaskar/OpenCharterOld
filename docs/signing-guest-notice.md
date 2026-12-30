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

This internal helper uses the existing Node and Zod dependencies under
AGPL-3.0-or-later. It adds no runtime configuration or dependency licences.

[Signing notices](signing.md#guest-credentials-and-evidence-privacy) ·
[Reviewed terms](signing-review-terms.md#policy-versions) ·
[Committed stages](signing-stages.md#committed-history-projection) ·
[Verified session commands](signing-browser-requests.md#verified-session-commands) ·
[Live session resolution](signing-verified-flow.md#verify-a-subsequent-request)
