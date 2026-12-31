# Request and confirm a standard signing draft

The private T248 boundary accepts three same-origin POST shapes for a verified
standard signer with current, committed electronic consent. The broker uses the
[T120 request boundary](signing-browser-requests.md) and
[T230 handoff model](signing-disclosed-requests.md). Send compact JSON in the
shown member order.

| Path | Body |
| --- | --- |
| `/signing/guest/field-plan` | `{"flowId":"00000000-0000-4000-8000-000000000001"}` |
| `/signing/guest/submit-draft` | `{"flowId":"00000000-0000-4000-8000-000000000001","values":["Example Signer",false]}` |
| `/signing/guest/confirm-draft` | `{"flowId":"00000000-0000-4000-8000-000000000001","confirmed":true}` |

Use the original lowercase UUIDv4 flow ID, its exact host-only
`__Secure-oc-guest-session-<flowId>` cookie, the original `gt1` tab header,
and the particular action's `gc1` proof in `X-OpenCharter-CSRF`. Require the
configured HTTPS authority and exact Origin, single headers, T120 Fetch
Metadata, and `Content-Type: application/json`. The broker applies its 64 KiB
metadata ceiling, observes actual bytes, checks Content-Length when present
and decodes strict UTF-8. Canonical JSON spelling is the compact
`JSON.stringify` of the closed schema. Extra members, duplicate keys,
alternate member order and alternate escaping fail. The frozen private
handoff is spent once when the worker checks the path-selected proof.

The field plan uses tuples of
`[documentOrdinal, page, kind, x, y, width, height]` in approved assigned
field order. Document ordinals start at 1 in the signer's disclosed
document list. Page numbers start at 1 and rectangles use T02 units.
The bounded projection fits the 64 KiB metadata limit and omits private
document, field and assignment identifiers. Submit exactly one value for
each position. The worker maps positions to its independently verified
assigned fields and runs T17, including signature (128 UTF-16 code units),
initials (16), text (1,024), civil date (`YYYY-MM-DD`) and boolean checkbox
bounds. T17 rejects empty or unsupported mark text. The full encoded body
must also fit the metadata ceiling.

Field editing retires earlier draft state, including an edit back to the
same values. The browser submits values only on deliberate activation of the
preview action. Keep the display within the current T238 lease and validate
T239 readiness from the exact active T92 job and all authorized pages before
enabling confirmation. Recheck readiness and the draft identity on deliberate
activation of the separate confirmation control. Send literal `confirmed:
true` only from that action. Electronic consent and page presentation have
their own actions and evidence.

## Worker proofs and private commit custody

Under the T51, T77 and T206 lock order, use fresh statements to check live
tenant, workload, grant, contact, invitation and session authority on a
qualified Read Committed transaction. Independently load the T79 review and
the T04 row, the T10 journal rows and checkpoint, and the T116 history. Resolve and verify
the bounded review material privately before lock acquisition when applicable.
Recheck the trusted review row, exact versions and local projection against
the fresh locked scope before using that material. T231 must identify the exact assignment as an eligible individual signer with a
pending consent. The worker compares the pending event sequence, evidence,
timestamp and digest with the independent T234 receipt. Match the exact
canonical millisecond UTC spelling of the T10 event. Read the unique
T234 receipt and T224 disclosure by trusted scope, and match the consent
operation, receipt, signer and contact, T189 session and originating
verification, ordered assigned versions and permissions, reviewed consent
version, deadlines, and disclosure. Verify the disclosure's checkpoint is
an earlier authenticated prefix. T233 requires the same database login
role and distinct physical transaction IDs for disclosure and consent.
A parallel signer's separate consent can appear in the same journal.
Viewers, sealed reviews and final-confirmation login scopes are
ineligible for these commands.

1. At the private T235 consent worker, supply the continuation owned by
   the initiating exchange. T235 consumes the admitted T230 request,
   verifies its session, tab and T229 consent proof, checks the T234
   journal transition, and requires the exact original T113 `COMMIT`
   and idle readiness. Only a confirmed standard-signer consent opens
   the continuation. It receives an opaque handoff and a worker-generated
   request ID. Pass the handoff and a fresh independent read to
   `preparePlan`. The helper consumes the handoff on the first attempt
   and compares the exact consent receipt, disclosure, verified session
   and tab verifier. Use the same request ID and cap the issuance response
   deadline by the original T235 deadline. Finish issuance and consume
   transient custody while the continuation and original exchange are
   live. T235 retires the handoff on exit and still returns exactly
   `{"status":"recorded"}` for the acknowledged consent. Keep the
   continuation and its result inside the qualified private worker
   until a broker adapter has been qualified to deliver the plan proof.
2. `authorize` verifies the exact admitted command against the
   independently loaded active issuance token. Supply the initiating
   private exchange's cancellation signal and absolute, exclusive response
   deadline in epoch milliseconds when consuming the admitted command.
   A field-plan verdict yields the minimal assigned plan and a one-use
   `prepareNext` for a separate submission proof. A submission verdict
   yields the checked T17 draft and a fresh private UUID for the version.
   Create a fresh T238 draft identity with those exact values. Tie that
   identity to the private UUID only on this submission. Each follow-on
   verdict carries a private `reply` with a fresh worker-generated request
   ID and the captured response deadline. The issuance frame and committed
   row must carry those exact values. Cancellation or reaching the
   response deadline closes preparation and transient release. The
   effective release deadline can be earlier under the original authority
   and custody bounds.
3. For the submission's `prepareNext`, independently observe the live
   checked T238 draft and its authorized result set. Provide `checkedDraft`
   with the private version, session, assignment, review and review
   commitment, exclusive deadline, verified journal prefix, exact
   checked values in assigned order and the ordered T238 display scope
   slots. Include each authorized document slot, exact document and
   rendition versions, both committed release IDs and the independently
   checked pixel digest of every page, including unmarked pages. Cap the
   epoch-millisecond deadline by the earliest T238 lease and release
   deadline, using trusted observations to translate the monotonic time
   budget. Use the qualified renderer and the T238 single-use release
   checks. Provide freshly verified scope from the same live checked
   draft at custody release and at confirmation. The worker authenticates
   the full page set and only returns a proof verdict for the affirmatively
   selected draft version.

The future private issuance writer stores an operation ID, request
correlation ID, physical transaction, command, issue and expiration times,
response deadline, and the two scoped HMAC verifiers in `durable`. Bind them
to the exact tenant, flow, session, assignment and active predecessor and
draft version where applicable. Keep proof secrets and open values in
transient credential and draft custody. Record restricted audits for each
operation. Serialize admission, retirement and spending under the original
locks so another copy of a request cannot apply the operation or rotate the
current proof twice. Retire the applicable slot on any replacement, edit,
logout, revocation or cancellation. A new submission receives a new draft
identity even when the approved values match. A later edit flow must
independently retire the server-side draft before using another proof.

After an issuance commit, require the exact T113 tag and idle state for
the original qualified transaction. Independently load the committed
issuance and current T206, T224, T234 and T231 projections. Match the
originating request, flow, active issuance, digest, transaction, service
roles and deadlines. Keep the original private exchange and cancellation
signal through commit and response. Call `takeTransient` once with the
qualified commit frame and current projection. Its response deadline is
bounded by the original exchange, live authority and the 30-second T120
custody window. The proof itself expires at the earliest bound command
deadline. Only project the proof and the corresponding authorized response
metadata to the initiating document. Use private no-store responses and
the fixed unavailable result on any denial. Discard the holder on
rollback, ambiguous outcome, cancellation or loss of the exact reply.
Historical recovery may establish state for the service's records.

These helpers provide private admission, scoped verification and one-use
issuance custody. Storage, the qualified worker and broker integration,
browser actions and renderer integration, and a separately authorized
transaction for any signature effect require their own qualification.
Exercise races, replay, edits and restoration, real browser display in
both routing modes, correlation loss and expiry during those suites.
Existing notice and logout continue through their established paths.
The configuration uses the existing T120, T13 and T154 keys. The code is
AGPL-3.0-or-later and uses built-in Node crypto and the existing
MIT-licensed Zod dependency.
