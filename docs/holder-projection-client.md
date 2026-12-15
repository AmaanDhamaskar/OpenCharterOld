# Web holder projection client

Call `readHolderProjection(selection, signal?)` from a Node.js server component,
server action or route handler in T39. Build the selection from the current
authenticated workspace and exact membership. Supply `company_id`, `actor_id`,
`membership_id`, `membership_updated_at` and the inclusive Gregorian `as_of`
date in `YYYY-MM-DD` form. Preserve the membership timestamp's UTC spelling
and microseconds. The site may accept a date from the viewer and validate it.
Resolve the company, actor and grant on the server. The adapter verifies them
independently and accepts no stakeholder, recipient or mapping selector.
[Membership versions](membership-versions.md)

The adapter verifies the exact session and uses its original bearer to perform
a T81 self-lookup through the T94 transport. T81 proves the same grant for
holders with any workspace scopes, including administrators. The adapter then
sends one [T107 POST](holder-transport.md) with the original bearer and checks
the complete response shape, exact cutoff, confirmed mapping UUID and
stakeholder row UUID. T107 and T96 bind the OCF ID to that row in the worker.
The adapter verifies the same session again and repeats the self-lookup under
the same exact grant. A missing, revoked or replaced assignment or grant
withholds the result. A company-wide admin revision can advance while the
holder's exact assignment stays current.

The result contains `asOf`, `stock`, `awards`, `pendingDeliveries`, `warrants`
and `convertibles`. Render the exact whole numbers and ratios as strings,
preserve the distinction between absent and unresolved vesting, and encode
the security and class IDs for their display context. The adapter withholds
the private mapping identifiers, holder OCF ID and all connection details.
A caller receives no document authority from this view. T39 uses T114's
independent current holder and instrument version checks, including at
delivery of a separately authorized and audited M1 vault download.
[Holder document transport](tasks/M2/M2-T114-holder-document-transport.md)
[Vault download](vault-download.md)

## Deployment and failures

Use the existing server-only `VAULT_WORKER_ORIGIN` and runtime Supabase project
configuration. Match the web and worker deployments to the response contract
with the confirmed UUIDs. Configure literal IPv4 loopback for local HTTP or
the T57 private HTTPS proxy with HTTP/1.1, one explicit content length and
graceful TLS shutdown. Response headers are limited to 16 KiB and the
uncompressed JSON body to 1 MiB. A shared 30-second monotonic deadline and
optional abort signal cover session checks, lookups, dispatch and validation.
The client sends a single uncached worker request and refuses redirects. It
uses fixed errors for denied or unavailable reads, timeouts and cancellation.
[Private transport configuration](equity-client.md)

The implementation uses the existing Node.js 24 runtime, Zod 4.6.7 (MIT),
`server-only` 0.0.1 (MIT), Supabase SSR 0.12.7 and Supabase JS 2.120.0 (MIT),
and the repository's AGPL-3.0-or-later server code. There are no new
dependencies or configuration settings.
