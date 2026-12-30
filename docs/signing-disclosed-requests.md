# Disclosed guest requests

After the committed notice arrives, the initiating document can submit one of
these fixed same-origin POST requests. Send the compact JSON exactly in the
shown member order.

| Path | Body |
| --- | --- |
| `/signing/guest/preview` | `{"flowId":"00000000-0000-4000-8000-000000000001","ordinal":1}` |
| `/signing/guest/download` | `{"flowId":"00000000-0000-4000-8000-000000000001","ordinal":1}` |
| `/signing/guest/consent` | `{"flowId":"00000000-0000-4000-8000-000000000001","version":1,"accepted":true}` |

Replace the sample flow ID with the originating lowercase UUIDv4. The document
ordinal is the recipient-local position in the notice. Use decimal digits for
an integer from 1 through the T229 reviewed PDF limit, currently 8. Use
the reviewed electronic consent version 1 and send literal `true` only as
the signer's explicit acceptance of that notice. The actual signature requires
separate confirmation.

Use `Content-Type: application/json`, the initiating document's `gt1` proof
in `X-OpenCharter-Guest-Tab` and the exact command's `gc1` proof in
`X-OpenCharter-CSRF`. The browser sends its
`__Secure-oc-guest-session-<flowId>` cookie with the canonical T13 `gs1`
value. The T192 authority, Origin, Fetch Metadata, header uniqueness,
cookie-field, body and framing rules apply. The selected flow must have one
canonical session cookie across all Cookie fields. A pending cookie for that
same flow or a duplicate makes the request ambiguous. Other valid flow
cookies stay in their own lanes. Each denial ends the request with the
fixed unavailable result and no private input in the response or diagnostics.
[Verified session ingress](signing-browser-requests.md#verified-session-commands)

## Handoff and release

Dispatch the frozen handoff once on the authenticated private hop. It
contains the path-selected `command` and a frozen T189 `request` with
`{ origin, flowId, cookie, tab, proof }`. The origin comes from broker
configuration. Preview and download carry one additional top-level field,
`ordinal`. Consent carries `version` and `accepted`. Keep the handoff in
transient private custody through dispatch and discard it on completion or
abort. The broker checks the wire and credential spelling. The handoff
conveys the requested action for verification.

The worker independently resolves the live session, assignment, exact review
and single active committed disclosure under the required locks. Invoke T229
with the handoff's `request` and an exact target of `{ command, ordinal }`
for a document or `{ command: "consent" }` for consent. Resolve the actual
document version and permissions from the locked review. Preview-only grants
allow only the audited preview. Download has a distinct release route and
requires its own exact grant, proof and committed audit before releasing bytes.
Qualified artifact issuance and completed PDF downloads use their own release
checks. A consent proof is issued to an eligible signer. Before recording
consent, require separate live authority and commit the affirmative evidence
for the exact reviewed version and assigned documents. Signature confirmation
has its own authority and commit.
[Notice proofs and authorization](signing-guest-notice.md#next-command-proofs) ·
[Artifact release](signing-pdf.md#bind-each-download-to-authorized-issuance)

The admission module uses the existing T154 broker origin and key configuration
and the existing Node.js and Zod runtime. T13 and T120 worker key settings
are retained. The repository licence is AGPL-3.0-or-later and Zod is MIT.
The change adds zero dependencies, configuration settings or enabled endpoints.
