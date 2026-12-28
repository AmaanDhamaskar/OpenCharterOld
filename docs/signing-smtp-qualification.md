# Private signing SMTP qualification

The [M4-T125 task](tasks/M4/M4-T125-signing-smtp-pin.md) checked whether the
existing company-enrollment mail pin can be adopted for the private signing
worker. Keep signing email delivery disabled. The existing runtime pin is
outside upstream security support, and published advisories cover its
version. Adopting a supported release requires a separate dependency review
before the private callback can be qualified.

## Existing web dependency

The web app uses `nodemailer@10.6.6` at runtime and pins
`@types/nodemailer@8.0.2` for development. The enrollment mailer uses an
explicit host and port, selects implicit TLS on port 465 and requires
STARTTLS on other ports outside its loopback development exceptions. It
uses optional paired credentials and independent file and URL access
restrictions. Its enrollment policy is distinct from the authenticated
signing profile in T98.
[Web manifest](../apps/web/package.json) ·
[Enrollment mailer](../apps/web/lib/auth/invitation-mail.ts) ·
[T98 signing delivery](signing-delivery.md)

The existing lockfile records SHA-512 integrity for both web pins.
Nodemailer's runtime snapshot is empty. The declaration package reuses the
workspace's `@types/node` dependency chain. The worker importer has no SMTP
dependency. The available GitHub connection provided the committed
integrities and upstream source notices. Direct verification of npm registry
metadata and archive bytes and notices is pending. M4-T152 must verify
these against the resolved lock entries for its proposed replacement.
[Workspace lockfile](../pnpm-lock.yaml) ·
[Nodemailer registry metadata](https://registry.npmjs.org/nodemailer/10.6.6) ·
[Declaration registry metadata](https://registry.npmjs.org/@types%2fnodemailer/8.0.2)

The published runtime tag declares MIT-0 and carries the upstream
`LICENSE` notice, including the Andris Reinman copyright. DefinitelyTyped
licenses its definitions under MIT, with the contributor copyright and
permission notice. Both SPDX identifiers are on the workspace allowlist.
Preserve the applicable notices in distributions.
[Runtime manifest](https://github.com/nodemailer/nodemailer/blob/v10.6.6/package.json) ·
[Runtime notice](https://github.com/nodemailer/nodemailer/blob/v10.6.6/LICENSE) ·
[DefinitelyTyped notice](https://github.com/DefinitelyTyped/DefinitelyTyped/blob/master/LICENSE) ·
[Workspace licence allowlist](../.github/ci/allowed-licenses.txt)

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
settings and mandatory TLS for authenticated signing. The affected
package version and end of upstream support still block adoption of
10.6.6 for private delivery.
[CVE record](https://www.cve.org/CVERecord?id=CVE-2026-160626) ·
[GitHub advisory](https://github.com/advisories/GHSA-cg7g-g8c5-mgf5)

The CRAM-MD5 denial-of-service advisory GHSA-6jq5-7362-344c affects
Nodemailer versions `>=3.0.0 <11.2.0`, including 10.6.6.
With both SMTP credentials configured, the web mailer leaves the mechanism
unset, so Nodemailer can select CRAM-MD5 from the relay's advertised
mechanisms. Without credentials the web mailer supplies no authentication.
The proposed T98 profile fixes authentication to SASL PLAIN through a private
handler on a verified TLS connection and permits no mechanism fallback.
That profile avoids the affected authentication mechanism.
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

## Requirements for requalification

1. Review the supported replacement in M4-T152.
   Check its release status, advisories, Node 24 and workspace toolchain
   support, registry integrity, shipped licences, and compatibility with
   the web mail configuration and existing enrollment behavior. Review
   validation of the sender and exact intended recipient in both profiles and
   how invalid addresses are reported. Determine whether the package's bundled
   declarations can replace the separate declaration pin. Pin the reviewed
   version before opening the worker callback task.
   [v11 release and breaking changes](https://github.com/nodemailer/nodemailer/releases/tag/v11.0.0) ·
   [v11 migration guide](https://nodemailer.com/guides/upgrading-to-v11)
2. Recheck the replacement's `customAuth` runtime API and declarations
   in M4-T153.
   The inspected 10.6.6 source supplies `ctx.method`,
   `ctx.auth.credentials`, `ctx.authMethods` and callback-form
   `ctx.sendCommand`. It invokes the registered handler before the
   built-in mechanisms and settles returned promises. T98 requires a
   synchronous handler that returns no promise and explicitly resolves
   only for a one-line reply that begins with `235` and an ASCII space
   and has numeric status 235. Require verified TLS, a PLAIN advertisement
   from the same connection, an empty SASL authorization identity and
   bounded RFC 4616 credentials. Test denial, cancellation, duplicate settlement
   and the single-command limit with synthetic contexts. The AUTH command,
   reply and upstream errors must stay out of diagnostics.
   [Pinned callback implementation](https://github.com/nodemailer/nodemailer/blob/3b58ca545ef6fbeb01d049aaa6f6ccac52c56179/src/smtp-connection/index.ts#L1121-L1248) ·
   [Custom authentication API](https://nodemailer.com/smtp/customauth) ·
   [RFC 4616](https://www.rfc-editor.org/rfc/rfc4616.html#section-2) ·
   [RFC 4954](https://www.rfc-editor.org/rfc/rfc4954.html#section-4)
3. Before any signing activation, use M4-T126 to qualify the supported
   pin and adapter against an isolated loopback relay on an actual
   verified connection.
   Exercise fixed explicit relay options, one unpooled connection,
   mandatory TLS with certificate and relay name verification, paired
   credentials, `forceAuth: true`, and `auth.method: "X-SIGNING-PLAIN"`
   with a matching `customAuth` entry. Use implicit TLS on port 465 and
   required STARTTLS on other ports with `ignoreTLS: false` and
   `opportunisticTLS: false`. Require `tls.rejectUnauthorized: true`. Disable
   service presets, per-message auth overrides, mechanism fallback,
   file and URL access, logger, debug and transaction logging. Confirm
   that only a qualified 235 on that connection reaches `MAIL FROM`.
   Exercise TLS failure, missing PLAIN, rejected AUTH, disconnect,
   cancellation and closure before the envelope. Retain the authorization,
   expiry, redaction and ambiguous-handoff requirements in T98.
   [SMTP transport options](https://nodemailer.com/smtp/) ·
   [Transport login gate in the inspected pin](https://github.com/nodemailer/nodemailer/blob/3b58ca545ef6fbeb01d049aaa6f6ccac52c56179/src/smtp-transport/index.ts#L381-L409) ·
   [Signing deployment qualification](signing-deployment.md)
