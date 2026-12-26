# Verified web session transport

Trusted server callers can pass a synchronous before-dispatch check and a request-local
`typeof fetch` implementation to `getVaultSession`, `getPrivateWorkerSession`,
`getEquityWorkerSession` and `getEquityLedgerSession`. The signal is the first argument,
the check is the second and the fetch implementation is the third. The Equity helpers require
the check. An omitted fetch implementation uses the existing server fetch.

The same Supabase client uses the supplied transport for Auth user verification, token refresh,
verification of the exact bearer, default-company discovery and any membership read that the
helper performs. It binds the supplied signal and sets `cache: "no-store"` and
`redirect: "error"` at each dispatch. The transport must honor those options.
The check runs synchronously immediately before each dispatch and can throw to refuse it.
The client retains its selected transport if a check or request fails. Cookies, identity
verification and tenant scopes continue to come from the existing server-side session flow.

Pass only server-controlled functions. The transport is selected per helper invocation and
uses the existing Supabase URL, public key and cookie configuration. Agent callers bind their
dedicated transport in their own integrations.

This binding uses the existing Supabase dependencies and carries the project's
AGPL-3.0-or-later licence.
