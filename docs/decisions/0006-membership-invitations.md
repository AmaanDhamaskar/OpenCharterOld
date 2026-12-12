# 0006 Membership invitations and session handling

| Field | Value |
| --- | --- |
| Status | proposed |
| Date | 2026-12-12 |
| Decided by | orchestrator |

## Decision

Use Supabase JS 2.120.0 and `@supabase/ssr` 0.12.7 for verified server-side sessions and
PKCE email links. Allowlist the app's `/auth/confirm` callback in Supabase Auth and configure
its own email transport. An invitee requesting a sign-in link authorizes new account creation
through the app when the pending invitation and recipient address match.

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
