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

## Closed field-plan replies

The private T267 broker owns the original T235 consent and T248 field-plan
requests. Apply the same-origin and single-request controls above. In its
successful standard-signer consent reply, it adds only
`fieldPlanProof` to `{"status":"recorded"}`. Sealed signing and the internal
T235 worker continue to use the acknowledgement alone. If the consent is
acknowledged and issuance fails while the HTTP request is live, the broker
returns only the acknowledgement. Keep the new proof in the initiating
document's transient memory and use it for the deliberate field-plan POST.

The successful field-plan reply is the closed object
`{"fields":[[1,1,"signature",100,100,200,80]],"submitDraftProof":"gc1.…"}`.
The first member is the T248 ordered plan and the second proof authorizes only
the submit-draft command. All replies are private JSON with no-store,
no-referrer, a restrictive CSP and nosniff. The fixed unavailable reply is
`{"error":"Unable to continue."}` with status 400. Prepare the full response
before writing headers and release it only to the original transport while
its cancellation and absolute, exclusive deadline remain live. The private
entry points take a writer bound to that exchange. The writer checks the
guard immediately before writing headers and body bytes, links its abort
signal to closing the response even during a blocked write, and releases
its listeners when the transport settles. It resolves only after the
original transport reports the full response write complete. A stream
pull or local buffer acceptance does not complete delivery. On failure or
uncertain completion, close the response and discard buffered bytes. The
worker retires the unreachable issuance and sends no second reply after
invoking the writer. A returned response is the plain acknowledgement or
denial for the same exchange, provided the HTTP request remains live.
Credentials, row identifiers, field values and diagnostics stay out of URLs,
persistent browser storage and logs. The broker and browser require a new
deliberate action for every request and have no automatic replay.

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
   `{"status":"recorded"}` for the acknowledged consent. T267 takes
   transient proof custody inside that original continuation and holds it
   until the transport write completes. If proof preparation expires while
   the original HTTP request is live and before the writer is called, send
   the consent acknowledgement alone. A copied acknowledgement or guessed
   identifier cannot open a continuation.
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

## Commit and retire the current issuance

[Migration 05775](../supabase/migrations/20261201005775_signing_draft_issuance.sql)
adds the private invoker storage boundary. Work on an authenticated T113
connection at Read Committed. Independently read the committed T224 and
T234 records, T206 state, approved T04/T79 review, ordered grants and
T10/T116 history. Acquire the full chain and verify it with T248 outside
the accepting transaction's locks. The reviewed scope and authenticated
journal must agree with the independent projection. An intervening
change requires fresh authorization.

Assign a new operation to the exact worker-owned request and obtain the
accepting connection's physical transaction identity. The T248 verdict
identifies the admitted command, expected predecessor, original consent
operation and physical transaction, active projection digest, current
authenticated login and execution role, workload and response deadline.
Disclosure, consent and draft issuance use the same authenticated guest
login and can have distinct effective execution roles.
Submit that verdict and the T248 durable token to
`apply_signing_draft_issuance`. Use the original consent handoff's request
ID and exclusive bound for the field-plan proof. Each later issuance uses
the initiating admitted command's `reply` and binds its new transaction.
The confirmation token carries the fresh draft version and the exclusive
checked page-set deadline from T248. The writer matches both against the
requested draft before spending the submission proof. The page and value
bindings stay in the scoped T248 verifiers.

The writer takes the company row and exact applicable membership locks in
T51 order via T206. It checks current versions and authority, current
approved standard-signer review, live scoped session and committed
disclosure in fresh statements, then matches the pending consent and
current journal to the independently verified verdict. It replaces the
exact active predecessor in the same transaction. The restricted
append-only audit stores private transition, request, consent and draft
identifiers, role and transaction identity, and the acceptance deadlines.
The current slot stores only its associated scoped verifiers and times.
The protected write validates the executor and checks the resulting slot.
The deferred commit guard checks the physical transaction, authenticated
login and exclusive deadline using the transition row. It can finish
under the execute-only login after the protected writer returns.
Retiring the slot removes the verifiers and preserves transition history.
The writer accepts one bootstrap for each committed consent and one
transition for each predecessor.

Discard tentative custody on cancellation or rollback. For a committed
slot, the private worker retires the exact issuance on terminal
cancellation, editing, replacement or known revocation. Use the T248
holder's `retireCommitted` with the original commit acknowledgement.
The private adapter sends its scoped cleanup request to
`retire_signing_draft_issuance` on a fresh exchange for the same session
and authenticated workload. Keep original commit verification separate
from retirement timing. Inside the retirement statement, add the request's
relative window to the database's current clock in epoch milliseconds. T255
requires the resulting deadline to be in the future and at most 30 seconds
from its own clock check, including when the clock rolls back. An edit
retires the version even when the same values are restored. Authority
changes close subsequent locked lookups immediately. Cleanup removes the unreachable slot and records
the terminal event. A stale cleanup leaves any successor intact. Leave the deadline constraint deferred and
submit the original `COMMIT` next. The qualified T87 boundary uses
fixed private SQL diagnostics.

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

## Qualify the private T267 adapter

The broker requires independent, fresh Read Committed authority reads on
each side of the accepting transaction. Normalize the T255 projection into
the T248 context, including the T206 locked session, T224 disclosure, T234
receipt and independently checked T79/T231 review inputs. Take the
`scopeDigest` and deadline from that same T255 read. Observe the active slot
and its exact transition together under trusted scope. Join the transition
to its consent receipt for the session ID. Use the configured guest login
and dedicated issuance execution role. The T235 consent executor can be
different. The broker fixes the scope, request, operation and exclusive
response deadline before sending the verdict. The T255 writer matches that
verdict against the fresh locked predecessor and returns only its
operation ID and active slot.

Bind the accepting connection to its physical transaction before applying
the verdict. Call both guards immediately before the respective protocol
writes. After a successful apply submit only the original COMMIT, with the
T255 deadline check deferred. The adapter must obtain the exact COMMIT tag
and idle readiness from that exchange and report the same request and
transaction. The second independent read must show the exact active token
and transition, including predecessor, physical transaction, request,
roles and deadlines, under a fresh verified scope. Check each historical
disclosure and predecessor deadline against its own committed record.
Accept a renewed lease for the same workload principal when the effective
guest authority cap is unchanged. Require the current lease deadline on
the fresh scope, the verdict and its committed transition. Synchronize
the service and database clocks for millisecond comparison. Bound the
response through completion of the original transport write by the
earliest live authority, transition, original response and T120 custody
deadlines. A later database observation can establish historical state.

On rollback, interruption or an ambiguous result, clear transient custody.
If the exact original commit is known and the reply fails, use its
acknowledgement to retire the unreachable slot under the same authenticated
session and workload. The adapter uses T255 scoped cleanup on a fresh
exchange and leaves any successor intact. An unobservable commit may
require private operational cleanup. Never reconstruct or replay its proof.
Transport qualification must also cover disconnects after the response
starts, body cancellation, exception sanitization and prohibition of
request or response capture. No production adapter is enabled by T267.
The worker uses the existing T120, T13 and T154 configuration and
adds no dependencies. Code is AGPL-3.0-or-later and uses built-in Node APIs
and the existing MIT-licensed Zod.

## Checked submit-draft exchange

The private T269 broker claims the admitted submit-draft handoff before
reading current authority. It checks the committed submission predecessor
and validates the complete T17 draft in assigned field order. The independent
current read includes one committed T241 rendered-preview release and its
T240 preparation per granted document, in assigned order. Match the tenant,
workload principal, session, signer, review, grant and normalized rendition.
Check each release against its original preparation, historical deadline and
viewed event in the authenticated T231 prefix. A historical transfer receipt
establishes authorization to transfer that preview. T239 verifies actual
presentation of the new checked draft.

The broker creates a new T238 draft identity for the T248 version and runs
the whole-set writer, readback and pixel checks outside the accepting T255
transaction.
The renderer uses a fresh runtime and request binding. For each checked
document, the adapter independently authorizes and spends a write and a
readback release. Those receipts are distinct from the original T241 guest
preview releases. T238 also requires separate releases for clearance inputs.
The adapter treats clearance-only inputs as private worker data. Only the
assigned document set can enter display custody.

After rendering, the broker reads the exact predecessor and current
authority again. Keep the same committed T241 evidence through rotation,
independent readback and the later confirmation. The broker gives T248 the genuine T238 lease's ordered page
digests, both releases for every displayed document, current review and
journal identities, and exact T17 values. The checked deadline is
exclusive and bounded by the submission exchange, predecessor authority,
T238 lease and every observed release. Convert the remaining monotonic
budget to an epoch deadline using a synchronized trusted clock and round
down. Each lease check also compares the monotonic clock with the
earliest release deadline, including releases used only for clearance.
The broker then uses the T267 issuer to perform the exact T255 rotation
and verify the original T113 COMMIT, idle readiness and fresh independent
committed readback. It rechecks the lease when the response stream
enqueues the proof and throughout the original T120 response write.

The private no-store response is
`{"pages":[2,1],"confirmDraftProof":"gc1.…"}`. Each entry is the page
count for the corresponding document in assigned order. The projection
is bounded by the checked document and page limits and the T120 metadata
ceiling. The trusted writer receives a separate, single-use private
display handoff for the initiating tab. It can attach one T239 display
and transfer each authorized PDF once while the lease is live. Keep this
handoff in the original authenticated exchange and its tab's transient
display state. The JSON contains no document, release, session or draft
identifiers, page digests, or field values. Use the same fixed denial as
the field-plan broker before the transport starts.

The later confirm-draft POST must carry the exact rotated proof in its
own admitted T248 request. The broker verifies the tab, active operation
and live checked scope on an independent current read. The locked session
state and durable T189 proof projection must both match the checked draft's
authority. A rejected read or mismatched scope retires the pending preview
and the exact committed confirmation slot. T239 must still report readiness
for the same display, job and full authorized page set after that read. The
result is a private authorization verdict for the selected version and operation. T249 owns the later locked consumption
and signature transaction.

Retire the handoff, display and exact committed slot on edit, cancellation,
replacement, revoked authority, failed delivery or expiry. The cleanup
uses the database-relative retirement window even if the current clock
precedes issuance. An edit back to the original values still retires the
version. Link the tab lifetime and every render resource to cancellation,
with the T238 reservation held through resource drain or confirmed
shutdown. If the original commit acknowledgement was lost, suppress the
proof and discard the preview. Private operational cleanup may reconcile
that slot.

Qualification still requires an authenticated same-tab transport and
display adapter, T92 job observations for the exact T239 display, a
synchronous current-scope fence wired to authority invalidation, fresh
reads of the committed T240 and T241 rows joined by exact trusted scope,
trusted single-use release records tied to the renderer job, and
independent T238 renderer observations and resource shutdown. Use the same T267
transaction and deadline guarantees for confirmation issuance. Update
the private scope fence or cancel the job immediately when authority,
the current draft, or the associated tab changes. Use the existing
signing proof keys, deadlines and renderer budgets. There are no new
dependencies or configuration settings. The code is AGPL-3.0-or-later
and uses the existing Node, Zod and T238 renderer dependencies.

## Rendering and the separate signature transaction

T238 owns the checked renderer, lease and page releases. T239 owns
display readiness and the deliberate confirmation control. For T249,
independently authorize that confirmation with T248 and lock the exact
committed operation and private version using
`lock_signing_draft_confirmation`. The `consume` verdict removes that
proof once in the same transaction as the future signature receipt so a
rollback restores both. T255 records only private proof transitions.
The qualified production adapter, browser delivery and signature effect
have separate gates.

The disposable T241 harness uses committed synthetic consent records
through T235, real T248 request handoffs, and synthetic T238 page
descriptors. It exercises stale and competing rotations, crossed draft
versions and deadlines, committed terminal retirement, a distinct login
and executor, late commit, lost acknowledgement and forced RLS. It
verifies that a rollback restores the confirmation proof and that a
committed consume retires it exactly once. Use the existing T120, T13 and T154 key
configuration. The migration adds no configuration or dependencies.
The code is AGPL-3.0-or-later and uses built-in Node crypto and the
existing MIT-licensed Zod dependency.
