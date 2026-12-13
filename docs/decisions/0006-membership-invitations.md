# 0006 Membership invitations and session handling

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-12 |
| Decided by | orchestrator |

## Decision

Use Supabase JS 2.120.0 and `@supabase/ssr` 0.12.7 for verified server-side sessions and
PKCE email links. Allowlist the app's `/auth/confirm` callback in Supabase Auth and configure
its own email transport. An invitee requesting a sign-in link authorizes new account creation
through the app when the pending invitation and recipient address match.

## Credential ownership at enrollment

Keep the email provider and **Confirm email** enabled. In the local configuration this is
`auth.email.enable_confirmations = true`. For self-hosted Auth, set
`GOTRUE_MAILER_AUTOCONFIRM=false`. The invitation flow needs `signInWithOtp` to create an account
when there is a matching pending invitation. Use a dedicated project with email as the enrollment
provider and keep anonymous sign-ins, phone sign-ins, and external identity providers disabled.
Existing confirmed users can use their password or request a sign-in link.
[Supabase email sign-in](https://supabase.com/docs/guides/auth/auth-email-passwordless)

Supabase CLI 3.5.0 runs Supabase Auth v2.199.0 locally. Use the sign-in link requested from
OpenCharter and open it in the requesting browser to complete PKCE. When the email address has
an unconfirmed Auth identity, the provider's magic-link handler removes the password before
issuing the new verification email. For a new identity, the provider generates a temporary
password internally. Disposable browser tests cover both invitation enrollment paths.
[Pinned magic-link handler](https://github.com/supabase/auth/blob/v2.199.0/internal/api/magic_link.go)

Migration `20261201000400_first_email_confirmation.sql` installs a PostgreSQL trigger on
`auth.users` that clears `encrypted_password` in the same row update that first sets
`email_confirmed_at`. This applies to ordinary signup confirmation and invitation enrollment.
The trigger runs with the caller's rights and modifies only the row Auth is already writing.
A trigger error aborts the confirmation write.
After verification, the recipient can use an authenticated Auth session to establish a password.
The disposable tests cover ordinary confirmation, new password sign-in and company access.
[Pinned verification handler](https://github.com/supabase/auth/blob/v2.199.0/internal/api/verify.go)

Apply all migrations before enabling admissions. The migration role needs permission to create
the trigger on `auth.users`. The policy relies on Supabase Auth updating `email_confirmed_at`
from null when email enrollment is verified and accepting a null `encrypted_password` for
passwordless users. Use the pinned self-hosted release or verify the same behavior on the deployed
Auth version before enabling admissions and after upgrades. Use the standard Auth schema with
the OpenCharter trigger in place. Reserve operations that insert already-confirmed users for
trusted administration with independent mailbox and credential verification.
[Supabase guidance on Auth user triggers](https://supabase.com/docs/guides/auth/managing-user-data)

The migration creates the trigger without rewriting existing rows. For an existing Auth project,
pause admissions and review mailbox ownership and credential provenance for previously confirmed
identities before restoring access. Include identities created with public signup, auto-confirmation
or privileged imports, and account for existing sessions. Use a fresh dedicated project and reissue
invitations when prior identity or credential provenance cannot be established.
[Supabase session behavior](https://supabase.com/docs/guides/auth/sessions)

## Invitation and session safeguards

The Supabase `/auth/v1/verify` query carries a one-time token, and the app's `/auth/confirm`
query carries a one-time authorization code. Configure deployed gateways, load balancers and
other request logging to omit or redact query values on both routes. Apply the same rule to
diagnostic logs and recorded redirect headers that can include these URLs. The local launcher
disables Kong request logging and verifies that a synthetic token stays out of its logs.

Start the local web app with `pnpm dev` at the repository root or
`pnpm --filter @opencharter/web dev`. Both use the web package's loopback-only command with
telemetry and trace uploads disabled. The Next.js configuration excludes `/auth/confirm` from
incoming request logs. Separately, the launcher sets `NEXT_TRACE_SPAN_THRESHOLD_MS` before Next.js
loads. In the pinned Next.js 16.4.6 (MIT) `next/dist/trace/trace.js`, `Span.stop` bounds the
duration in microseconds and only sends spans to reporters or saves them when the duration exceeds
the configured threshold in milliseconds. The launcher sets the threshold to `9007199254740991`
milliseconds, above every duration that can pass that check. The direct `recordTraceEvents` path
is used by the webpack build worker during production builds. Shutdown flushes only spans that
have reached the reporter.

Raw `next dev` can write complete callback URLs to `apps/web/.next/dev/trace` even with the
incoming request log exclusion in place. Use raw framework commands and extra tracing or debug
options only in credential-free projects with synthetic requests. Stop older development servers
and remove their local trace files when they are no longer needed. Handle retained copies as
sensitive and exclude them from shared logs and support bundles.

After any Next.js upgrade, check the pinned trace writer and any direct reporters, then run
`pnpm test scripts/dev-traces.test.ts` after the frozen install. The test uses a clean copy of the
workspace, no Auth settings and synthetic callback values. It checks that each documented
development command reaches `/auth/confirm` and keeps those values out of process output and trace
and log files before and after shutdown.

Enforce a Content Security Policy on app pages with a fresh 128-bit nonce generated by Node.js
for each request. Next.js uses the request policy to nonce its initial scripts. The browser keeps
the policy for client navigation, including sign-out to sign-in. Development allows script
evaluation and inline styles for Next.js tooling. [Next.js Content Security Policy guide](https://nextjs.org/docs/app/guides/content-security-policy#nonces)

Create a separate 256-bit invitation token with `node:crypto` and store its SHA-256 digest in
PostgreSQL. Send the invitation URL through the configured SMTP transport using Nodemailer
10.6.6 (MIT-0). The token travels in the URL fragment so the initial browser request does not
include it. An explicit continue action places it in a short-lived HttpOnly cookie. Membership
acceptance requires a verified session for the invited address and a valid invitation. Mail
clients should preserve the URL fragment when rewriting links.

Company admin forms record explicit approvals in the append-only audit log. The database checks
the approval and current admin authority in the transaction that changes access. Accepting an
invitation rechecks that its approving admin retains authority. An SMTP failure leaves an
issued invitation that the admin can revoke and reissue. Agent-proposed actions use the separate
M3 lifecycle. Guests use purpose-specific links in the features that manage those resources.
