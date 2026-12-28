# Private signing SMTP qualification

[T125](tasks/M4/M4-T125-signing-smtp-pin.md) identified the support and
advisory issues in the original web pin. [T152](tasks/M4/M4-T152-signing-smtp-upgrade.md)
qualifies the replacement dependency and preserves the existing enrollment
profile. Keep signing email delivery disabled pending private authentication
and relay qualification.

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
2. T153 must build the exact private handler using
   `SMTPConnectionCustomAuthContext` from `nodemailer/lib/smtp-connection`.
   The pin supplies `ctx.method`, `ctx.auth.credentials`, `ctx.authMethods`
   and the callback overload of `ctx.sendCommand`. The registered custom
   method runs before the built-in mechanisms. Returning a promise can
   settle authentication automatically. The handler must return no promise
   and resolve only for the exact one-line reply beginning with `235` and
   an ASCII space and carrying numeric status 235. Use bounded RFC 4616
   credentials with an empty authorization identity, one command at most
   and fixed diagnostics. The context exposes no TLS-verification flag.
   The transport and its isolated qualification establish verified TLS
   and post-TLS PLAIN advertisement on that same connection.
   [Bundled custom authentication types](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-connection/index.ts#L140-L197) ·
   [Pinned handler dispatch](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-connection/index.ts#L1121-L1248) ·
   [Custom authentication API](https://nodemailer.com/smtp/customauth) ·
   [RFC 4616](https://www.rfc-editor.org/rfc/rfc4616.html#section-2) ·
   [RFC 4954](https://www.rfc-editor.org/rfc/rfc4954.html#section-4)
3. T126 must qualify one fresh unpooled connection against the isolated TLS
   relay. Use explicit relay settings, mandatory TLS with certificate and
   relay name verification, paired credentials, `forceAuth: true` and the
   matching `auth.method: "X-SIGNING-PLAIN"` and `customAuth` entry.
   The transport can skip login when its authentication object is absent,
   even with `forceAuth`. Validate the profile and credentials before
   invoking it. Exercise implicit TLS and required STARTTLS and require
   the qualified 235 before `MAIL FROM`. Include missing PLAIN,
   rejected AUTH, TLS failure, cancellation, socket closure and uncertainty
   after DATA. Apply the [T98 deployment rules](signing-delivery.md#configured-transport)
   for logging, resource restrictions, authorization, expiry and settlement.
   [Pinned login gate](https://github.com/nodemailer/nodemailer/blob/64c22c11db250cd3ccbe07c9c1b97cb7e2baacb4/src/smtp-transport/index.ts#L360-L387) ·
   [Signing deployment qualification](signing-deployment.md)
