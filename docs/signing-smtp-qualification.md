# Private signing SMTP qualification

[T125](tasks/M4/M4-T125-signing-smtp-pin.md) identified the support and
advisory issues in the original web pin. [T152](tasks/M4/M4-T152-signing-smtp-upgrade.md)
qualifies the replacement dependency and preserves the existing enrollment
profile. Keep signing email delivery disabled pending private authentication
and relay qualification on a verified connection.

## Current pin and distribution

Both workspace importers pin `nodemailer@11.4.1`. The web app installs it
as a runtime dependency. The worker installs it only for development and
private tests. The package ships TypeScript declarations alongside its CJS
and ESM exports, so the web importer no longer needs `@types/nodemailer`.
The npm archive requires Node 20.0.0 or later, ships one MIT-0 `LICENSE`
with the Andris Reinman copyright and has zero runtime, optional or peer
dependencies. Keep that notice with the distribution. The workspace uses
Node 24.23.0 and pnpm 12.25.1.
[ADR 0076](decisions/0076-signing-smtp-client.md) ·
[Registry metadata](https://registry.npmjs.org/nodemailer/11.4.1) ·
[Upstream manifest](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/package.json) ·
[Upstream licence](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/LICENSE)

The public metadata check matched the npm latest tag, package metadata and
downloaded tarball SHA-512 to the pnpm lock resolution. The job checked the
shipped licence, install hooks and declaration paths. The generated diff
changes both importers and replaces the runtime package and snapshot,
removing the superseded declaration package and its snapshot. The existing
release-age and SPDX allowlist policies apply.
[Dependency resolution receipt](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52380008534) ·
[Workspace lockfile](../pnpm-lock.yaml) ·
[Licence allowlist](../.github/ci/allowed-licenses.txt)

The enrollment mailer supplies explicit host and port, uses implicit TLS on
port 465, and requires STARTTLS on other ports outside the exact loopback
development exceptions. It keeps paired optional credentials, the default
port 587, the three 10-second timeouts, and the independent file and URL
access restrictions. Its existing server action requires recorded approval
and administrator authority and passes one validated mailbox. It keeps
the seven-day fragment link and maps transport rejection to the existing
mail-failure notice. The v11 address changes apply to the parsing boundary.
The enrollment and signing profiles supply separately validated plain mailbox
values. The v11.4.0 transport options changes preserve the explicit options
object with a numeric port and Boolean TLS flags.
[Enrollment mailer](../apps/web/lib/auth/invitation-mail.ts) ·
[Enrollment input validation](../apps/web/lib/auth/access-inputs.ts) ·
[11.0.0 address behavior](https://github.com/nodemailer/nodemailer/releases/tag/v11.0.0) ·
[11.4.0 transport configuration](https://github.com/nodemailer/nodemailer/releases/tag/v11.4.0)

## Release and advisory evidence

Nodemailer published 10.6.6 on 2026-12-09 and 10.6.11 on 2026-12-22
before releasing 11.0.0. At the 2026-12-28 check, the latest upstream
release was 11.4.1, published 2026-12-27. The current security policy
supports only 11.x and states that security fixes are never backported
to older majors.
[10.6.6 release](https://github.com/nodemailer/nodemailer/releases/tag/v10.6.6) ·
[10.6.11 release](https://github.com/nodemailer/nodemailer/releases/tag/v10.6.11) ·
[11.4.1 release](https://github.com/nodemailer/nodemailer/releases/tag/v11.4.1) ·
[Upstream security policy](https://github.com/nodemailer/nodemailer/blob/v11.4.1/SECURITY.md#supported-versions)

CVE-2026-160626 lists releases below 11.4.1 as affected by a STARTTLS
security issue in SMTP service presets. The enrollment mailer supplies
explicit host and port options. T98 also calls for explicit relay
settings and mandatory TLS for authenticated signing. Version 11.4.1 includes the fix. Version 10.6.6 was unsuitable for private
delivery because its major is out of support.
[CVE record](https://www.cve.org/CVERecord?id=CVE-2026-160626) ·
[Vendor advisory](https://github.com/nodemailer/nodemailer/security/advisories/GHSA-66j7-cqp9-q65m) ·
[GitHub advisory](https://github.com/advisories/GHSA-cg7g-g8c5-mgf5)

Nodemailer 11.3.1 fixed SMTP connection URL handling advisories. Both
profiles require explicit host and port options. The current pin includes
the fixes.
[11.3.1 release and advisories](https://github.com/nodemailer/nodemailer/releases/tag/v11.3.1)

The CRAM-MD5 denial-of-service advisory GHSA-6jq5-7362-344c affects
Nodemailer versions `>=3.0.0 <11.2.0`, including 10.6.6.
With both SMTP credentials configured, the web mailer leaves the mechanism
unset, so Nodemailer can select CRAM-MD5 from the relay's advertised
mechanisms. Without credentials the web mailer supplies no authentication.
The proposed T98 profile fixes authentication to SASL PLAIN through a private
handler on a verified TLS connection and permits no mechanism fallback.
The supported pin includes the CRAM-MD5 fix.
[11.2.0 release and advisory summary](https://github.com/nodemailer/nodemailer/releases/tag/v11.2.0) ·
[Enrollment mailer](../apps/web/lib/auth/invitation-mail.ts) ·
[Pinned method selection](https://github.com/nodemailer/nodemailer/blob/v10.6.6/src/smtp-connection/index.ts#L1121-L1139) ·
[T98 authenticated profile](signing-delivery.md#authenticated-profile-admission)

The recipient-address parsing notices also apply to the 10.6.6 package.
Version 10.6.7 fixed GHSA-2rr7-3r8j-j22f and GHSA-7j7x-qp4q-rwj3.
Releases 10.6.8 through 10.6.10 added further parser fixes. Version 10.6.11
fixed GHSA-ppgq-hq5v-jvjg. These notices cover malformed address strings
that different parsers can resolve to different mailboxes. Version 11.0.0
changed how Nodemailer validates whole address values and reports refusals.
The web enrollment action trims and lowercases the recipient, checks a
254-character limit and uses Zod's email validation before sending one
recipient string. This restricts input to a mailbox and excludes display
names, comments and address lists. T98 similarly specifies one reviewed
envelope recipient bound to the approved mailbox. Its authentication
restriction is independent of address parsing. T98 also requires the relay
result to report the exact recipient as accepted and no rejections.
[Enrollment input validation](../apps/web/lib/auth/access-inputs.ts) ·
[T98 configured transport](signing-delivery.md#configured-transport) ·
[10.6.7 release](https://github.com/nodemailer/nodemailer/releases/tag/v10.6.7) ·
[10.6.8 release](https://github.com/nodemailer/nodemailer/releases/tag/v10.6.8) ·
[10.6.9 release](https://github.com/nodemailer/nodemailer/releases/tag/v10.6.9) ·
[10.6.10 release](https://github.com/nodemailer/nodemailer/releases/tag/v10.6.10) ·
[10.6.11 release](https://github.com/nodemailer/nodemailer/releases/tag/v10.6.11) ·
[11.0.0 release](https://github.com/nodemailer/nodemailer/releases/tag/v11.0.0)

## Private authentication and relay gates

1. T152 verifies the [T119 message and result contract](signing-mail.md)
   against the supported pin. The classifier still requires exact envelope,
   exact accepted recipient, client Message-ID and a qualified final DATA
   reply. The library supplies a per-message `signal` and reports
   `EABORT`. A pre-aborted message requests no socket. During the unpooled
   send, the abort handler closes that connection and completes once.
   The isolated relay must verify actual closure and preserve uncertainty
   after any possible handoff.
   [Mailer cancellation](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/mailer/index.ts#L448-L505) ·
   [Unpooled send cancellation](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-transport/index.ts#L225-L265)
2. [T153](tasks/M4/M4-T153-signing-smtp-auth.md) implements the
   [private handler](../apps/worker/src/signing/signing-smtp-auth.ts) using
   `SMTPConnectionCustomAuthContext` from `nodemailer/lib/smtp-connection`.
   The pin supplies `ctx.method`, `ctx.auth.credentials`, `ctx.authMethods`
   and the callback overload of `ctx.sendCommand`. The handler belongs to
   one connection and requires its verified TLS state and exact `PLAIN`
   advertisement. It validates descriptor-safe, bounded credential and reply
   field projections with Zod. Both credentials must be nonempty, well-formed
   UTF-8 values up to 255 bytes each, with no embedded NUL. The entire AUTH
   line is limited to 512 bytes with CRLF. The handler sends at most one
   initial response with an empty authorization identity. It returns void
   and accepts only a single bounded reply line beginning with `235` and
   an ASCII space and carrying numeric status 235.

   The pin registers its reply action before scheduling the socket write.
   Before dispatch, the handler arms a fresh write observation for the exact
   AUTH command on the verified connection. The check must start false.
   At the first callback it can confirm success only if the complete command
   was written to that socket before any bytes of the reply arrived. If
   buffered input or socket state makes that ordering uncertain, deny the
   login. Confirmation cannot come from the command callback or from merely
   scheduling the write. The reply text supplies no authority. Cancellation
   and callback failure deny admission. Later callbacks cannot settle again.
   The denial carries a fixed message and discards the pin's reply-derived
   diagnostic fields. Keep the command and replies in memory only and
   contain any other transport exceptions and diagnostics.
   [In-memory tests](../apps/worker/src/signing/signing-smtp-auth.test.ts) ·
   [Bundled custom authentication types](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-connection/index.ts#L140-L197) ·
   [Pinned handler dispatch](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-connection/index.ts#L1121-L1248) ·
   [Pinned error decoration](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-connection/index.ts#L1643-L1677) ·
   [Custom authentication API](https://nodemailer.com/smtp/customauth) ·
   [RFC 4616](https://www.rfc-editor.org/rfc/rfc4616.html#section-2) ·
   [RFC 4954](https://www.rfc-editor.org/rfc/rfc4954.html#section-4)
3. The frozen-install tests use the pin's shipped declarations and SMTP
   implementation. Synthetic EHLO and AUTH replies exercise STARTTLS
   dispatch, post-TLS capability selection, the command writer and the login
   callback using an in-memory socket. PLAIN announced before the simulated
   upgrade does not admit AUTH, and denial does not fall back to LOGIN.
   A complete reply before the deferred write is denied, as is a reply that
   begins before the write and completes afterward. The simulated upgrade
   supplies no certificate evidence. The direct login tests leave socket
   closure to T126's transport-level checks.
   [Pinned options](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-transport/index.ts#L62-L81) ·
   [Pinned EHLO and upgrade handling](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-connection/index.ts#L2339-L2519) ·
   [Pinned socket write](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-connection/index.ts#L1978-L2003)
4. [T126](tasks/M4/M4-T126-signing-smtp-loopback.md) must qualify separate
   TLS and login gates on one fresh, unpooled connection to the isolated
   relay. Explicitly configure the host, port and relay name. Set
   `tls.rejectUnauthorized: true` with the qualified trust store. Use
   `secure: true` on port 465, or `secure: false`, `requireTLS: true`,
   `ignoreTLS: false` and `opportunisticTLS: false` for required STARTTLS.
   The custom context has no TLS-verification flag. Bind the handler's TLS
   check and the write observation to the same verified socket. Qualify
   post-TLS EHLO, the exact AUTH write and receipt ordering on that socket.
   Prove no credentials go out when TLS or PLAIN is missing.
   Validate both credentials before transport construction and set
   `forceAuth: true`, `auth.method: "X-SIGNING-PLAIN"` and the matching
   `customAuth` entry. With an absent auth object, the pin can skip login
   even when `forceAuth` is set. Require the qualified 235 on the very same
   connection before allowing `MAIL FROM`. Supply the same abort signal to
   the handler and transport. Exercise both TLS modes, rejected AUTH,
   cancellation, socket closure and uncertainty after DATA. Disable
   `logger`, `debug` and `transactionLog`. Enable `disableFileAccess`
   and `disableUrlAccess`. Apply the remaining
   [T98 deployment rules](signing-delivery.md#configured-transport)
   for authorization, expiry and settlement. Keep signing delivery disabled
   until the real loopback checks and deployment gates pass.
   [Pinned login gate](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-transport/index.ts#L360-L387) ·
   [Signing deployment qualification](signing-deployment.md)

## Isolated loopback qualification

T126 exercises one invitation over implicit TLS and one code over required
STARTTLS using the pinned `SMTPConnection` and `MailComposer` APIs. Each
case uses a new connection to a disposable IPv4 loopback listener on an
OS-assigned port. The tests take no relay settings, user data or credentials
from the environment. The fixture runs the host's OpenSSL to generate a
short-lived synthetic certificate with a fixed DNS name. OpenSSL writes the
certificate and private key only to a captured pipe. The fixture keeps them
in memory and suppresses process diagnostics. The fixtures require no new
package or licence changes.

The client supplies explicit TLS settings, fixture trust and the expected
server name. Both modes require TLS and reject failed EHLO without HELO
fallback. STARTTLS discards the cleartext capabilities and requires PLAIN in
the renewed EHLO. The test transport always calls login with the validated
credential pair and the T153 method before it can call send. It composes only
T119's fixed one-recipient message, disables file and URL access, and disables
the client's logging. One abort signal covers authentication and connection
closure, including an absolute monotonic deadline for a stalled session.

The pin's documented public `SMTPConnection._socket` is the TLS socket
handed to the client after the upgrade. The Node identity check installs a
read observer there before SMTP input. The authentication gate also requires
Node's `authorized` state on that same socket. This observer checks the
complete fixture greeting and EHLO bytes before arming. On receipt of the
first reply bytes it checks evidence from the matching peer socket. The
loopback relay records the exact AUTH command including its final CRLF only
after receiving all bytes, and records whether any reply bytes had already
been sent. This provides independent ordering evidence for the controlled
peer. It denies admission when bytes arrive early or evidence is unavailable,
even when the client receives an otherwise eligible 235. The split-write case
arms the observer and sends only the fixed `AUTH PLAIN` prefix. The relay
sends the first byte of a 235 while the line is incomplete. The client records
that byte before releasing the remainder of the command. The relay sends
the rest of the reply after receiving the complete AUTH line. The client
receives the full 235 and closes the connection with zero envelope commands.

The transport passes the client's actual final DATA result to T119, with the
composer's envelope and Message-ID attached as in the pinned unpooled SMTP
transport. The fixture checks connection and command counts, the message
identity and template content, and actual closure. It reports an aggregate
count of buffered input at socket closure and the STARTTLS boundary. A separate
interrupted AUTH write verifies that an incomplete line contributes to that
count. The denial checks require zero partial input unless the case deliberately
interrupts a write. Rejected recipients,
cancellation after DATA, a lost final reply and a final 251 leave settlement
unknown. A qualified 250 records only relay acceptance of this one synthetic
submission. The fixture has no retry or durable delivery state.

The socket and relay witnesses are qualified only together. Nodemailer's
high-level SMTP transport creates its connection internally and does not
expose the upgraded socket through its custom auth context. The low-level
test uses a cooperating relay's complete-command receipt; a deployed relay
cannot be assumed to provide that callback or evidence. A deployable
connection owner still needs an independent write and inbound-byte
observation with fail-closed ordering. The JavaScript deadline and socket
closure do not qualify worker process termination or bound a stalled event
loop. Production authority and durable dispatch fencing, credential custody,
relay identity and configuration, retention, retry reconciliation, Mailpit
workflow and browser qualification remain deployment gates. Signing email
delivery remains disabled.
[Node TLS](https://nodejs.org/docs/latest-v24.x/api/tls.html) ·
[Pinned socket contract](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-connection/index.ts#L489-L498) ·
[Delivery gates](signing-delivery.md#handoff-revocation-and-reconciliation)
