# Private signing mail contract

[ADR 0068](decisions/0068-signing-delivery-protocol.md) defines the fenced SMTP
handoff. The worker's private `prepareSigningMail` helper renders one message
and binds a result classifier to its sender, reviewed recipient and Message-ID.
The helper performs no I/O. Its message is checked against the declarations
shipped with Nodemailer 11.4.1, which the worker installs for development.
Delivery still requires the private service and relay qualification.

## Preparing a dispatch

Call the helper only from the private delivery lane. Supply a snapshot from the
final locked T98 authority check with the committed, single-use dispatch marker
and the original invocation still in custody. The caller obtains the sender
and origin from the qualified deployment configuration. Resolve the reviewed
mailbox from the authenticated T15 copy and the current T26 contact and Record
binding where required. A browser, guest, provider or model cannot supply these
values or claim delivery authority. The helper checks the snapshot's structure
and credential binding. The private service supplies proof of authorization.

The snapshot binds the exact dispatch UUID, original claim fence, credential
row UUID, generation, kind, key version, T13 scope and expiry. The credential
lane passes the separate, transient material with the same dispatch, fence,
credential row, generation and kind. It authenticates the T13 credential and
its exact issuance before handing it off. The mail helper checks the canonical
invitation fields, including scope and expiry, or the exact eight-digit code
syntax. Credential authentication and code verification stay in the T13 lane.

Use a canonical `APP_URL` origin, with or without the root slash. Use HTTPS
for deployment and HTTP only for the exact loopback hosts in isolated setups.
`SMTP_FROM` and the reviewed recipient use the single ASCII mailbox syntax
also used by T15. Require a canonical ASCII domain for the pinned transport
so the relay envelope preserves the exact reviewed spelling. The only permitted
Message-ID is the dispatch UUID at the configured sender's domain, enclosed in
angle brackets. This ID correlates observations for a single dispatch.

The caller supplies trusted UTC milliseconds for issuance, the fresh authority
check, credential expiry, the earliest live authority deadline, the lease
deadline and send-by. The send-by is bounded by the lease, credential, live
authority and 30 seconds after issuance. Invitation lifetime is capped at
24 hours and code lifetime at ten minutes. The caller supplies a qualified
upper bound on elapsed time since the database check that accounts for clock
uncertainty and scheduling delay. The configured SMTP transport budget must fit
strictly inside the resulting remaining time. The caller must recheck the
monotonic bound and cancellation immediately before entry into SMTP and enforce
an absolute abort deadline on the actual invocation. Keep all external I/O
outside database locks.

The fixed text template uses `/v` for viewing and `/s` for signing and sealed
final confirmation. The invitation is only in the URL fragment. Code mail
contains the code, expiry and generic instructions. The message carries no
custom headers, attachments, HTML, document or company details or query
parameters. Preparation returns `undefined` on denial. Keep the message in
the original private invocation and discard it after use or cancellation.

Both boundaries inspect only enumerable own data properties of closed records
and arrays. They reject accessors and proxies without reading their values or
running traps. They check primitive types and bounds before passing the copied
inputs to Zod. Malformed inputs and exceptions yield only the boundary's fixed
result: `undefined` for preparation or `unknown` for classification.

## Interpreting the SMTP result

Pass the exact successful callback or fulfilled promise result from the
original qualified unpooled Nodemailer 11.4.1 invocation. With the promise
API pass `null` as the error argument on successful completion. Classify a
transport error, timeout, abort or missing result as `unknown`. The mailer also reports locally refused addresses in
`rejected` and `rejectedErrors`, alongside the SMTP recipient projection.
A success
requires the pinned result shape, exact envelope and client Message-ID, one
exact accepted address, an empty rejection list and a complete final DATA
`250` reply. The callback must omit `rejectedErrors`. When present, `ehlo` must
be a nonempty list of trimmed, printable extension lines within the
classifier's size limits.

A leading enhanced status on any reply line or the `ENHANCEDSTATUSCODES`
EHLO keyword requires the same canonical `2.x.y` status on every reply line.
The EHLO keyword is case-insensitive. Each component after the class has
one to three decimal digits with no leading zeroes. The classifier checks
the first token after optional extra spaces. A leading digit-and-dot prefix
with a malformed or non-success status, a missing required status or a
conflicting status yields `unknown`. Plain `250` replies qualify when EHLO
has no such keyword and no reply line has that prefix. Synthetic tests cover
these cases, including enhanced replies with and without the advertised
extension. [RFC 2034 §4](https://www.rfc-editor.org/rfc/rfc2034.html#section-4) ·
[RFC 3463 §2](https://www.rfc-editor.org/rfc/rfc3463.html#section-2)

The pin derives an Outlook server Message-ID from recognized reply text.
When that form appears, the result must contain the exact derived value.
Host-dependent identifiers, including the pin's SES form, remain `unknown`
when supplied because the helper has no trusted connection hostname. These
fields supply no independent acceptance evidence. The classifier returns
only `accepted` or `unknown`.
[Unpooled transport result](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-transport/index.ts#L294-L355) ·
[Connection result and DATA completion](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-connection/index.ts#L1348-L1384) ·
[Pinned EHLO and rejection fields](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-connection/index.ts#L2848-L2861) ·
[Final DATA reply](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-connection/index.ts#L2864-L2877) ·
[Refused addresses](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/mailer/index.ts#L54-L92) ·
[Pinned server Message-ID parsing](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-connection/server-message-id.ts) ·
[SMTP reply format](https://www.rfc-editor.org/rfc/rfc5321.html#section-4.2)

The composer fixture checks that the pin preserves the original
sender, recipient and Message-ID for every prepared invitation and code.
The pre-abort fixture checks `EABORT`, zero socket requests and an `unknown`
classification. The bounded SMTP reply fixtures exercise the narrower
T98 rule even though Nodemailer accepts other 2xx replies to DATA.

Qualify verified TLS, the same-connection `235` authentication gate or an
explicitly approved restricted relay, one fresh connection per message, and
closure on timeout or abort. Disable plugins, fallback, spooling, tracking,
file and URL access, and SMTP logging. The relay must qualify its access,
retention and diagnostics. Exclude addresses, text, credentials, headers,
transport replies and exceptions from diagnostics at every hop, including dumps
and test output. [Delivery profile and relay checks](signing-delivery.md#configured-transport)

Relay acceptance leaves mailbox verification, access, consent, signatures and
local settlement to separate checks. Record historical evidence against the exact
original dispatch and fence in a new short transaction and confirm the committed
receipt independently. Recheck current eligibility separately for any live
transition. An uncertain handoff remains pending reconciliation. A replacement
needs a new authorized operation and fresh credential under the T98 rules.
[Handoff and reconciliation](signing-delivery.md#handoff-revocation-and-reconciliation)

The repository licence is AGPL-3.0-or-later. Preserve the notices for the
supported transport as described in [ADR 0076](decisions/0076-signing-smtp-client.md).
