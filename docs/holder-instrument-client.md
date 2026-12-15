# Web holder instrument client

Call `listHolderInstrumentChoices(selection, signal?)` in T39's Node.js server
code. Resolve the current workspace, signed-in actor and exact membership from
trusted server context. Supply `company_id`, `actor_id`, `membership_id` and
`membership_updated_at`. Preserve the canonical UTC timestamp, including its
fractional seconds and offset. The adapter uses the original Supabase bearer
for T94 self-lookups and T114 requests. Discovery verifies the entire T114
receipt and checks the live bearer, exact grant and self-mapping again. After
the final self-mapping lookup, it verifies the original bearer and current
workspace once more before returning any choices.
[Membership versions](membership-versions.md)
[T114 transport](holder-instrument-transport.md)

The result exposes `choices` as opaque random IDs in posting and issuance
order. Each ID represents one issuance, including when two issuances cite the
same version. Render only these opaque IDs for navigation and form submission.
Keep the result object and its `download` function in request-owned server
state or in bounded per-session server memory accessible to the download
handler. Expire that state by `expiresAt` (Unix milliseconds) or sooner.
Each choice resolves only in the discovery that generated it. Rediscover after
state expiry or loss. Keep the original bearer, grant, mapping, stakeholder and
exact reference in server memory and out of serialization, URLs and logs.

In the download handler, resolve the current selection again and call
`discovery.download(selection, choice, signal?)` on the original server-held
result. The adapter rechecks the exact original bearer and self-mapping under
the exact grant, then confirms the issuance, security, document and version
with T114. The M1 vault client checks that its own live session uses the same
original bearer, company and actor before requesting the exact document
version. The vault independently authorizes the read and records its audit.
The adapter holds the original bytes in memory, repeats the live checks and
confirms the same tuple again. It checks the original bearer and current
workspace again after that confirmation before returning the bytes. Instrument
authority is current at the final confirmation transaction. Send the bytes with
`Cache-Control: no-store` and encode any download filename for its context.
[M1 audited vault download](vault-download.md)

## Deployment and failures

Use the existing `VAULT_WORKER_ORIGIN` with literal IPv4 loopback HTTP or the
trusted private HTTPS proxy. Preserve uncompressed HTTP/1.1 instrument
responses with one explicit content length, `Cache-Control: no-store` and
graceful shutdown, including TLS `close_notify` on HTTPS. Disable proxy
caching, redirects, retries and capture of authorization or bodies. Apply
T99's database prerequisites and the T108 migration, and run the T114 and M1
handlers for the same Supabase project. Require PostgREST's commit-only
transaction mode for audited RPCs. Configure the worker with its existing
service role and M1 encryption key. The web server uses its existing Supabase
public configuration and the original user's session.
[Private worker configuration](equity-client.md)
[T99 prerequisites](holder-replay-reader.md#configuration-and-limits)

Each discovery or delivery gets one 30-second monotonic budget for all steps
and an optional cancellation signal. The adapter refuses redirects. It
bounds discovery requests to 1 KiB, discovery receipts to 10,616,832 bytes and
5,000 references, and confirmation requests and receipts to 394,240 bytes.
Instrument response headers are limited to 16 KiB. M1 bounds the original to
8 MiB. An unavailable audit, incomplete or mismatched response, denial,
session change, cancellation or timeout withholds the result. Map
`HolderInstrumentError.code` to fixed user-facing errors and keep retries
explicit. A successful audited read can still have an audit entry when a
later confirmation prevents delivery.

There are no new dependencies or settings. The implementation uses existing
Node.js 24, Zod 4.6.7 (MIT), `server-only` 0.0.1 (MIT), Supabase SSR 0.12.7
and Supabase JS 2.120.0 (MIT), and repository code (AGPL-3.0-or-later).
