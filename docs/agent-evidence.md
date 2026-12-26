# Shared Vault and Compliance evidence reads

Trusted web server callers can supply `checkBeforeFetch` and `requestFetch`
in the existing controls for `getVaultVersion`, `getObligation` and
`listObligations`, and in the current-only options for `readVaultTermReview`.
Keep these functions with the original verified bearer, tenant, user and
caller signal. The server chooses both functions for the request.

The synchronous check runs before the shared
[session client's requests](agent-session-transport.md) for Auth, refresh,
default company and membership. It also runs before Vault metadata,
Compliance membership and obligation requests, and the audited private
Vault review request. The adapters check again before returning evidence.
A failed check stops the read with a fixed failure. The request-local
`typeof fetch` implementation handles Supabase calls with redirect refusal,
no-store and deadline signals. The private worker client uses its native
Node transport and verifies certificates explicitly on HTTPS connections.

Ordinary Vault and Compliance callers use the existing server fetch and the
configured Supabase origin. Configure `VAULT_WORKER_ORIGIN` with a trusted
HTTPS origin or literal `127.0.0.1` HTTP for local deployments. HTTPS
connections require a certificate trusted by the web server. See
[assistant evidence](assistant-evidence.md) for current-only worker
deployment and audit verification.

There are no new configuration settings, migrations or dependencies.
The shared adapters use OpenCharter code under AGPL-3.0-or-later and
the existing Zod dependency under MIT.
