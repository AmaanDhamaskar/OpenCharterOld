# Equity client for the web server

Call `sendEquityCommand(command, signal?)` from a Node.js server action or route handler. It accepts a
typed [T56 command](equity-wire.md#commands) and returns the matching `EquityResponse`. Choose the
command in trusted server code and use the expected prior revision from the authoritative workflow.

| Command | Intent | Inputs in addition to company, actor, exact grant and expected revision |
| --- | --- | --- |
| `propose_native` | `post_native` | Stable submission ID, original native batch bytes in Base64url, evidence links and submission SHA-256 |
| `propose_import` | `import_ocf` | Stable submission ID, original file names and Base64url bytes, evidence links and submission SHA-256 |
| `execute_approved` | `post_native` or `import_ocf` | Recorded request ID, decision ID, review SHA-256 and batch SHA-256 |

Use `equitySubmissionSha256` to bind proposal inputs to the selected operation and grant. The client
verifies the exact request cookie bearer with Supabase Auth and uses it to read the default company
and the actor's current membership under RLS. It compares the command's company, actor, membership
ID and PostgreSQL UTC grant timestamp with those fresh results. Timestamp comparisons preserve
microseconds. A member with Equity scope or an admin can submit a proposal. An admin can relay an
execution request using the separately recorded decision. The worker independently verifies the
grant, approval and revision before any posting. [Equity access](equity-access.md)

Set the existing server-only `VAULT_WORKER_ORIGIN` to the worker's private HTTPS origin or the literal
`http://127.0.0.1` with the local listener's port. Cross-host deployment requires a private TLS proxy
with a trusted certificate and request logging disabled. Use an HTTPS origin with an optional
numeric port and no surrounding whitespace. Vault also accepts an empty HTTPS port delimiter,
which the URL parser normalizes to port 443. The client posts compact UTF-8 JSON to
`/equity` with the verified bearer in `Authorization` and sends `Connection: close`. Configure the
proxy's client-facing connection for HTTP/1.1 and preserve one HTTP 200 response with
`Cache-Control: no-store`, one explicit `Content-Length`, and an uncompressed UTF-8 JSON body. End
the HTTPS stream with a TLS `close_notify` alert after the body. Use a graceful TCP close for local
HTTP. Any extra bytes, transfer encoding or trailing fields leave the result unconfirmed. Requests
are limited to 24 MiB. Response headers are limited to 16 KiB and response bodies to 4 KiB. The
client confirms a receipt only when the stream ends at exactly the declared body length. A
30-second monotonic deadline and the optional abort
signal apply to session verification, dispatch and receipt validation. Credentials, source bytes,
receipts and raw errors stay out of URLs and logs. Follow
the [T26 deployment instructions](equity-transport.md#deployment). Production handlers stay disabled
until [T28 registers them](tasks/M2/M2-T28-equity-storage-adapter.md). Apply the
[T58 membership migration](tasks/M2/M2-T58-grant-version.md) before enabling the handlers.

`EquityWorkerError.code` identifies fixed validation, authority, availability, timeout and cancellation
errors before dispatch. After attempted dispatch, a timeout, cancellation, transport failure or
missing, malformed or mismatched acknowledgement produces `uncertain`. An HTTPS connection that
closes without authenticated shutdown also produces `uncertain`, even after a complete-looking
receipt. Resolve that outcome from authoritative state using the original proposal or recorded
decision before another attempt. Retain
the same submission ID and exact inputs for a permitted proposal retry. Resolve execution through
the authorized posting result for the original request and decision. The client sends a single POST
per call. [Proposal retries](equity-proposals.md#identity-and-retries) · [Posting receipts](equity-storage.md#approval-and-batch-identity)

The client uses Node 24 TCP, TLS and Web Crypto, Zod 4.6.7 (MIT) and the workspace's existing Supabase
SSR 0.12.7 and Supabase JS 2.120.0 packages (MIT). The implementation is AGPL-3.0-or-later. There are
no new runtime dependencies or configuration variables. The loopback TLS test uses the local
OpenSSL 3 CLI (Apache-2.0) to generate a one-use certificate and key in memory.
