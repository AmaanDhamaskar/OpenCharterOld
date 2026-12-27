# Signing invitation and code delivery

[Proposed decision 0068](decisions/0068-signing-delivery-protocol.md) defines the
built-in mail path for SIG-1, SIG-2, SIG-5, SIG-7, SIG-9 and SIG-10. Delivery
activation requires the implementation and isolated qualification below.

## Configured transport

Product INT-8 specifies SMTP. The existing
[company invitation mailer](../apps/web/lib/auth/invitation-mail.ts) uses
Nodemailer and [origin validation](../apps/web/lib/auth/config.ts). Reuse its
transport and configuration conventions in the private T88 delivery lane.
The web helper itself sends enrollment mail with a different route and lifetime.
[Development configuration](../.env.example) already defines `APP_URL`,
`SMTP_HOST`, `SMTP_PORT` (default 587), `SMTP_FROM`, and the paired optional
`SMTP_USER` and `SMTP_PASSWORD`. Supply these through the deployment secret store
and configure the guest key in the credential lane as in
[ADR 0034](decisions/0034-guest-credentials.md). Supabase Auth has separate
sign-in mail settings. For tests, the repository's Supabase profile exposes
Mailpit SMTP on loopback port 54325.

Use one unpooled SMTP connection per message, exactly one reviewed envelope
recipient and a fixed text template. Require implicit TLS on port 465 or
verified STARTTLS everywhere else in deployment. Validate the configured
server name and certificate using the qualified trust store. Require a
configured authenticated relay, or an explicitly approved relay restricted
to the effect workload by the deployment. Plaintext loopback is restricted to
isolated fixtures. Disable URL and file access, pools, alternate transports,
fallback relay selection, automatic retries, plugins, tracking or link
rewriting, SMTP logging, transaction logging and debug logging. Keep signing
relay credentials and allowed egress in the delivery lane. Fail closed when
settings, policy or relay qualification are missing. A relay may see and queue
the submitted address and credential mail. Qualify its access, diagnostics,
retention and link handling as part of deployment.

Nodemailer 10.6.6 is pinned in the web workspace. Its SMTP transport supports
STARTTLS, phase timeouts and a per-send abort signal. Its unpooled transport
sets the result envelope and Message-ID and resolves after the server's final
response to the DATA stream. That response and accepted/rejected recipient
arrays are private adapter inputs. The adapter accepts only an exact one-recipient
match with the expected client Message-ID, no rejections and the qualified
relay's final SMTP 250 reply. Discard the raw result after classification. Use
the existing transport's timeouts plus an absolute abort deadline before the
short dispatch window ends. Qualify that abort closes the socket and that the
worker can be terminated if it stalls. A timeout or abort supplies no proof
that the relay discarded DATA. Use a fresh deployment-qualified connection for
the next operation.
[Official SMTP options](https://nodemailer.com/smtp/) ·
[Pinned transport](https://github.com/nodemailer/nodemailer/blob/3b58ca545ef6fbeb01d049aaa6f6ccac52c56179/src/smtp-transport/index.ts#L244-L395) ·
[Pinned DATA handling](https://github.com/nodemailer/nodemailer/blob/3b58ca545ef6fbeb01d049aaa6f6ccac52c56179/src/smtp-connection/index.ts#L2815-L2880) ·
[SMTP handoff and responsibility](https://www.rfc-editor.org/rfc/rfc5321.html#section-4.2.5)

## Durable identity and authority

The outbox is the authority for work. A wake-up carries only the tenant and
opaque delivery ID. Poll committed rows to recover missed wake-ups. Use private
T88 execute-only lanes, operation-specific commands, protected contexts, forced
RLS, tenant-qualified foreign keys and T87 diagnostics. The shared
[Agent job code](../apps/worker/src/agent/jobs/index.ts) illustrates lease
ownership. Its queue, service credential, approvals and invocation receipts
supply no signing authority. The Agent has no role in approval, recipient
selection, dispatch or status recovery.

Future schema and commands must enforce these typed records and relationships.

| Record | Immutable scope and transition data |
| --- | --- |
| Authorization | Read the T95 decision, its action, audit reference, both review identities, exact T04/T79 commitment, purpose, mode, T77 terms and original administrator's user, membership and full version. Record any new human resend authorization and its exact predecessor and grant as separate immutable evidence. Reference the applicable T56 consent link, consent revision, and its relevant grants. |
| Per-recipient delivery operation | Company, operation UUID, envelope, immutable review and review number, decision ID, assignment ID, recipient role, credential purpose, exact sealed attempt or null, kind (`invitation` or `code`), generation, authorizing action reference and principal, predecessor or null, and exact credential row identity once issued. Bind the T15 reviewed delivery version and, for directors, the person, appointment, T26 contact record, current contact revision and evidence version. Persist only opaque references to any protected rows. |
| Claim and dispatch | Delivery ID, worker instance, monotonically increasing claim fence, lease deadline, issued/send-by times, private custody owner, and single-use dispatch marker bound to fence and credential generation. A separate append-only disposition records fixed reason and time for cancellation, expiry or proven nonacceptance. |
| Transport observation and local receipt | Exact delivery ID, credential generation, SMTP dispatch ID and originating fence, observation kind, trusted UTC settlement time and journal evidence reference. A single immutable accepted receipt per dispatch binds that exact observation. An unknown observation can coexist with later authoritative evidence from the original invocation. These records carry no address, response text or credential. |

Give future T34 invitations an immutable, tenant-unique opaque issuance UUID
for outbox and receipt joins. T34 currently keys the invitation by its verifier.
Keep that verifier confined to the credential tables and credential lane. Old
rows without an issuance UUID cannot supply delivery work. T35 already has an
opaque challenge UUID. Resolve both in fixed scoped commands.

Use one current generation for each tenant, review, assignment, purpose,
nullable attempt and kind. Enforce uniqueness even when the attempt is null.
Serialize invitation and challenge changes on the same assignment and enforce
the T34/T35 single-active credential rules. Derive idempotency from an internal
command UUID bound to its authenticated principal, immutable scope, exact
inputs and generation. Replays resolve the same operation and receipt after
authorization. Changed input under the same identity fails closed. A new
authorized replacement gets a new operation UUID and generation linked to
its predecessor. Use the opaque dispatch UUID for a stable SMTP Message-ID at
an approved sender domain. Store no Message-ID received from a relay.

Under T88 and T95, recheck the exact current review, T79 commitment, reviewed
source versions and T16 grants, recipient role, eligible serial or parallel
stage, T77 policies and strict deadlines, mode and attempt, and the current
accounts and grants on which the decision depends. Resolve the same-company
T56 link and current consent, reviewer and author authority where required.
For directors, authenticate the independent T15 delivery copy and latest
active T26 contact against the expected wrappers, key and evidence versions,
then check mailbox equality against the authoritative appointment and binding.
[Contact history](signing-contact-history.md) applies even when a new contact
revision has the same text address. A withdrawal or version change invalidates
the old binding and needs a fresh review and decision. For other roles use the
exact reviewed T15 copy and any current Record binding required by the plan.
Open the mailbox only in the audited private lanes. Never accept a destination
from an authenticated browser, guest input or provider response.

## Transactions and credential custody

1. **Authorize.** Authenticate the live administrator through the T88 member
   lane. In Read Committed, take the company lock, then exact applicable
   memberships in ID order, then the remaining T88 account, authorization,
   review, source, stage and assignment locks. Use fresh statements after lock
   waits. Recheck all live bindings under lock and commit T95 decision,
   `send_authorized` and per-recipient invitation intents atomically. Stage
   ordered intents until preceding required signature receipts commit. A
   view intent requires `approve_share`. Individual signing requires
   `approve_send`. A sealed final-confirmation intent also requires the
   authorized, pinned candidate manifest, frozen prefix and certificate
   assignment after individual signatures. Bind its distinct attempt ID at
   creation. A replaced attempt retires all its work and credentials.
2. **Claim and issue.** In a short transaction, recheck the scope and
   increment a fenced lease on eligible work. Verify current grant and
   deployment state before releasing any protected mailbox preparation with
   its audit. Prepare outside database locks. Generate a fresh T13 invitation
   or code in the credential lane. In a fresh transaction acquire the same
   authority and assignment locks, affected invitation, challenge and
   session locks in that order, the T42 meter as applicable, then the affected
   delivery rows in stable order. Recheck authoritative rows, prepared mailbox
   provenance, exact claim and generation under lock. Insert the verifier
   and its parent transition, bind it to the exact outbox row, and commit
   the custody owner, issuance deadline, audit and receipt together. Guest
   issue and resend use the same transaction to reserve the work and hold
   custody as described below. A known rollback permits a transaction retry
   with the same command identity only after fresh checks. On an uncertain
   commit, use a fresh physical session and the exact T88/T87 receipt lookup.
   Only the original live custody owner with the original material and a
   confirmed exact receipt may continue. An absent or contradictory receipt
   stops the effect until the original outcome is known.
3. **Arm one SMTP invocation.** Resolve mailbox and credential material only
   after confirmed issuance. The credential process may pass it directly to
   the pinned delivery worker over the dedicated authenticated private hop.
   Bind the handoff to the exact dispatch, worker, fence and deadlines, use
   a single bounded in-memory buffer and require confirmation of current
   custody. The common T12 provider contract carries an operation reference
   only. Repeat locked authority, recipient binding, deadline, credential
   eligibility, claim and custody checks immediately before dispatch. Write
   the single-use marker and attempted evidence in one transaction. Record the
   marker even if a later network call never happens. Require proof of its
   exact commit before any SMTP call. Only the live instance holding the
   original invocation slot and material can use it, once. A restarted
   process or successor fence can reconcile it but cannot consume it. If
   commit confirmation is lost, the same live instance may continue only
   after exact receipt recovery, when its slot is still unused and a fresh
   locked check confirms the same current fence and authority. If that
   check fails, discard material and record the applicable disposition.
4. **Send and settle.** Release every database lock before network I/O. Invoke
   `sendMail` once and within the conservative remaining dispatch window.
   A lease expiry or loss of eligibility stops local work and triggers abort.
   The worker verifies its authenticated, exact SMTP response in memory and
   submits a fixed observation to an independent short transaction. Resolve
   it by exact immutable dispatch and original fence. Keep observation
   handling narrowly scoped to historical fact. It cannot change current
   eligibility, restore a superseded credential, advance a signer stage or
   settle another operation. A successful current transition also needs a
   fresh live-eligibility check and current fence. Commit transport evidence,
   accepted receipt if substantiated, and the applicable T10 event atomically.
   Public or provider success requires independent lookup of that committed
   receipt under current read authority.

Use trusted database time after locks and fail closed at expiry equality.
Pin T13 invitation expiry no later than the eligible review, envelope,
assignment and attempt deadlines, with a proposed 24-hour invitation ceiling.
Cap code expiry at ten minutes and session expiry at fifteen minutes as in
[T34–T36](signing-guest-storage.md), further bounded by applicable live
deadlines. A consumed invitation's expiry governs its redemption. The
resulting challenge and session have independent windows under that parent.
Set a short absolute dispatch window, initially at most 30 seconds after
credential commit and bounded by the credential and live deadlines and lease.
Use a qualified database-to-worker time bound and monotonic time, and refuse
SMTP if a safe remaining window cannot be proved. Relay queues can deliver
later. Expired or invalidated mail gives no guest access.

Use a fixed sender and purpose-specific plain text. Invitation mail carries
only the `APP_URL` landing and fragment bearer plus expiry and generic
instructions. Use `/v` for viewers and `/s` for signers. In the latter lane the
server selects the independently verified signing or final-confirmation
operation. Code mail carries its code and expiry, with no bearer link.
Omit attachments, document or company titles and guest identity from
message subjects and bodies. Keep routing addresses, mail content, raw
credentials, verifiers, cryptographic keys, replies, SMTP error fields and
headers out of jobs, logs, traces, core dumps, heap snapshots and diagnostics.
Keep T13 verifiers only in their private credential tables and keep existing
protected contact evidence under its own retention rules. Discard transient
buffers and references when the operation ends, and disable durable spooling,
body capture and process dumps. Keep SMTP metadata classification closed.
Under [T87](signing-sql-privacy.md) qualify logs of the database, driver,
workers, broker, tracing stack, relay and recovery paths using synthetic
markers before enabling the lane.

## Guest verification and replacements

The neutral landing removes the fragment from history and keeps the bearer in
transient browser memory. The guest must explicitly POST under T88 origin,
host, CSRF, purpose and ingress checks. A GET, prefetch or scanner creates
neither a challenge nor mail. The credential lane verifies the invitation
for the configured company and expected purpose before lookup. Under locks,
match its exact T13/T34 row and current review, stage, decision, purpose,
attempt, recipient and mailbox version. Run T42 `issue`, consume the
invitation, insert the T35 challenge and commit the code delivery operation
in one transaction. Send only after that commit and the dispatch gate.
Return generic guest responses. An exact replay can resolve the original
command's committed state under its original capability and expiry. It
cannot create another challenge or recover its code.

Before verification succeeds, a guest can explicitly request a code resend
using a short-lived server-issued pre-verification browser binding scoped to
the redeemed invitation and current challenge, a CSRF token and the original
purpose. The credential worker verifies the binding and exact current
challenge selector before checking live authority. A request cannot name
another mailbox or grant. With a new challenge UUID, meter once and atomically
revoke the previous challenge, invalidate its pending mail, and commit a new
challenge and delivery operation. A stale command cannot target the
replacement. A replacement after a lost session or consumed verification
requires an eligible administrator to explicitly authorize a new invitation
and the guest to verify from the beginning. Replacing an invitation also
requires a new recorded, scoped human resend authorization anchored to the
still-live original decision. Supersede the old invitation and revoke its
descendant challenges and sessions, even if it was consumed or expired.
A changed review, mailbox, or decision requires a new review and approval
where the original binding is stale. An attempt replacement uses fresh
attempt-specific authorization and credentials.

T42 limits code issuance to three in fifteen minutes with a sixty-second
cooldown. It separately limits failed comparisons to ten in thirty minutes
and T35 permits at most five failures per challenge. Limits span resends,
replacement invitations, all purposes and sealed attempts in the same
assignment. Charge issuance in the verifier and outbox transaction even if
no message reaches SMTP. Loss or replacement gives no refund or reset.
Independently bound deployment ingress per source and browser and across the
service, including invalid requests, resends, verify attempts and landings.
Use the trusted proxy configuration and a bounded short-lived limiter,
request-size ceilings and concurrency caps. Keep IPs and private selectors
out of delivery and meter records. Bound administrator resend and outbox
capacity separately. Readiness requires qualification of configured ingress
and worker limits. Use fixed responses for denial, including budget
exhaustion.

Verify the code only with T88's locked comparison against the exact challenge
and current authority. Consume a match once and record committed mailbox
verification and the T36 session before setting its cookie. Failure counts
and command recovery follow T88. No SMTP status confers mailbox control,
electronic consent, signature authority, receipt of a document, or closure
of an approval.

## Handoff, revocation and reconciliation

The SMTP handoff becomes potentially irreversible when the final
`<CRLF>.<CRLF>` is handed to the socket. A relay that processes the terminator
can accept the message even if its reply is lost. Connection establishment,
an accepted `RCPT TO` and the `354` DATA invitation supply no acceptance
evidence. The unpooled `sendMail` API does not expose a transactional gate at
the terminator. The committed dispatch marker is the application's earlier
fence. From entry into `sendMail`, treat a lost or incomplete result as
possibly past the handoff point unless qualified negative evidence proves
otherwise.
[Pinned terminator writer](https://github.com/nodemailer/nodemailer/blob/3b58ca545ef6fbeb01d049aaa6f6ccac52c56179/src/smtp-connection/data-stream.ts#L92-L112) ·
[Official abort tests](https://github.com/nodemailer/nodemailer/blob/3b58ca545ef6fbeb01d049aaa6f6ccac52c56179/test/smtp-transport/abort-signal-test.ts)

A revocation, timeout, supersession or grant change that wins under the
dispatch locks prevents the marker or its reuse. After the marker, check the
local abort/deadline state before entering SMTP, signal the owning worker
promptly after any invalidation, and abort the connection if possible.
A grant or cancellation can still commit between the final database check and
the handoff, including while the connection is being established. A signal
or closed socket cannot retract buffered bytes or a completed SMTP relay
submission. Invalidation under the same scope locks immediately makes all
affected credential and release checks fail. Cancel queued work and retain
the marker, receipts and historical transport evidence. A late acceptance
after cancellation is attributable only to the original dispatch. The UI
uses the independent live authorization state for access and operation status.

| Evidence | Durable disposition and action |
| --- | --- |
| No committed dispatch marker | Pre-effect work with no possible SMTP invocation. Recover or reclaim the expired lease under a higher fence. If issuance committed but custody was lost, close it as undispatched, retire the unusable verifier and require the normal authorized replacement, including the code budget. Retain the original evidence. |
| Committed marker and live invocation | `attempted`, lookup only. A second worker or replay never receives another send slot. |
| Qualified proof of no submission or definitive SMTP refusal | Close as undispatched or failed. Accept only a closed, tested local no-invocation verdict, or an exact structured protocol rejection proving the sole recipient or message was rejected by the qualified relay. A transport error label alone supplies no proof. Append `delivery_failed` for definitive failure. A replacement is a fresh command and credential with applicable authorization, deadlines and budget. |
| Verified final SMTP 250 for the exact dispatch | `accepted` by relay. Append `delivery_accepted` and write the local handoff receipt. T12 `committed` names that receipt only after independent scoped recovery. The transport provides no evidence for a `delivered` event. |
| Lost response, crash after marker, unrecognized result, or timeout without qualified proof | `unknown`, append `delivery_unknown` once and reconcile locally. A proven late response through the original invocation can append a new exact transport observation and receipt while preserving uncertainty history. Treat loss of settlement acknowledgment as a database receipt-recovery problem, with no SMTP repeat. |

After a worker dies, recover only from the exact committed local receipt or
observation. The supported SMTP transport has no application status lookup,
cancellation, or idempotency API. SMTP queue identifiers, client Message-ID,
mailbox search, bounce messages and absence of an event cannot reconcile
acceptance on their own. Preserve unresolved attempts as unknown even after
expiry or an explicit, newly authorized replacement. A replacement can cause
two messages to arrive. Retire the previous credential first and assure that
only the newly issued one can be used. Transport settlement does not move the
routing order. Use separate deduplicated journal evidence for the recorded
send authorization, the disposition, and later guest and document actions.
Keep worker claim and attempt evidence in the private operation history and
tie T10 outcome events to its exact reference and review commitment.
[Provider retries and receipts](signing-provider.md#outcomes-and-retry-behavior) ·
[Signing journal](signing-journal.md)

## Journeys and qualification

- **Ordered consent.** An administrator separately reviews the exact PDFs,
  two directors' assignments and authoritative contact versions, pending
  Governance link and terms, then records the decision. Only director A's
  invitation can dispatch. A explicitly redeems, receives the separate code,
  verifies it, views the audited review, consents electronically and confirms
  their own signature. That committed signature receipt enables director B's
  invitation. Repeat the scoped verification, consent and signature for B.
  After both, the T88 finalization path independently checks the complete
  artifact set and closes only the exact linked approval once. A signed grant
  observes the separate [Equity handoff](signing.md#linked-governance-and-equity-records).
- **Parallel and secure send.** Independent assignments can dispatch after the
  same human decision. Race duplicate claims for A while B succeeds. A's
  uncertainty leaves B's operation intact. Both signatures are required for
  finalization. For secure send, a separate `approve_share` and `view`
  credential allow only the granted, audited document release after verification.
  There is no consent, signing or finalization from the viewer role.
- **Sealed final confirmation.** After all individual signatures and pinning,
  each signer receives a new attempt-specific invitation, code and session under
  the same assignment budget. Require exact browser candidate confirmation and
  retain the separate sealing authority in T88. Change the candidate set or
  certificate and prove all old attempt credentials and late mail settlement
  leave the new attempt inaccessible until its own authorized flow completes.
- **Implementation and isolated tests.** Add private, migration-backed
  operation, claim, resend and receipt commands under T88 and T87 before
  connecting the built-in T12 provider. Test all SQL roles, exact foreign
  keys and receipt projections, unavailable cross-tenant recovery, immutable
  bindings, outbox restart and duplicate/exact/conflicting commands. Race
  claims, lock waits, revocation, same-role grant edits, contact withdrawal,
  source changes, lease takeover, challenge resend and code verification.
  Prove atomic meters and retirement, stale-challenge denial, superseded
  invitation and session denial and expiry at equality.
- **SMTP and browser tests.** In disposable Supabase with synthetic inboxes,
  use isolated Mailpit to count messages per recipient and inspect fragment
  links, code-only mail, and old-credential invalidation. Add a scripted
  loopback SMTP peer to reject before DATA, stall before the terminator,
  accept and drop the reply, emit 250 and interrupt local settlement, and
  deliver late after revocation. Include TLS failures and aborts, an
  observed timeout before SMTP invocation, a timeout before the terminator
  with and without conclusive negative evidence, and a timeout after it.
  Assert both local history and exact mail counts, including retry, lease
  expiry and crashes before and after issuance and the marker. In Playwright,
  exercise scanner GET, explicit redemption, code resend, stale code and
  link, success once, secure send and both director routes on keyboard and
  mobile. Confirm no credential data in captured diagnostics and no Agent
  or general worker access. Run only with isolated services and offline
  models. No live relay is required to develop or run these suites.

No settings, dependency or licence change is introduced by this
specification. Future wiring uses the existing Nodemailer version and needs
the deployment to qualify the SMTP profile and enable its private workload.
The upstream [package metadata](https://github.com/nodemailer/nodemailer/blob/3b58ca545ef6fbeb01d049aaa6f6ccac52c56179/package.json#L151)
declares MIT-0 and the distribution includes an
[MIT notice](https://github.com/nodemailer/nodemailer/blob/3b58ca545ef6fbeb01d049aaa6f6ccac52c56179/LICENSE).
Preserve the supplied notice. The repository licence is AGPL-3.0-or-later.
