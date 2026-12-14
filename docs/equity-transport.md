# Private worker Equity transport

The authenticated web server sends an Equity command to the worker using the user's existing
Supabase bearer. Web and worker Equity boundaries require Supabase Auth to verify the same user
and report `is_anonymous: false` for the exact bearer. The web server also requires a verified
non-anonymous cookie identity for the same user. An anonymous or malformed bearer claim denies
access even when Auth reports a non-anonymous user. Older authenticated bearers may omit the
anonymous claim when live Auth explicitly verifies a non-anonymous user. The local bearer claims
can deny access or shorten the session lifetime. Current authority comes from Auth and a
company- and user-scoped membership lookup using the verified bearer.

The same identity checks apply to Equity ledger reads, evidence reads and web review reads,
including the Auth rechecks before releasing results. The web ledger checks its operation's
monotonic deadline before dispatching Auth requests. The worker compares the membership UUID
and exact microsecond version against the command. An edited, revoked or replaced grant denies
the request. The worker applies
[T04 Equity permissions](equity-access.md) on every request. Admins and members with Equity scope
can propose. Only a current admin can request execution of a recorded approval.

## Deployment

Run the worker on its [existing loopback listener](worker-vault.md) at `127.0.0.1`. The web
server uses the configured `VAULT_WORKER_ORIGIN` for `/equity` as well as `/vault`. For a
single host, use an explicit `http://127.0.0.1:<port>` origin. For separate hosts, use an explicit
HTTPS origin at a TLS proxy on the private network. Authenticate web-server access to the proxy
using the private network or service mesh, and keep the proxy's worker upstream on loopback.
Use an origin with an optional root slash and omit credentials, a path, query and fragment.
Forward the caller's Authorization header and preserve the worker's status and content type.
Disable redirects, request logging, header and body capture, caching, compression and automatic
retries at the proxy. Allow at most 24 MiB of request body bytes, including chunked input.
[Private transport decision](decisions/0009-vault-transport.md)

The worker reuses `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` for Auth and
the membership lookup. These requests also disallow redirects, compression and caching. The
Supabase origin follows the same HTTPS or literal IPv4 loopback rule. Invalid or missing worker
authorization configuration disables Equity. The route uses no additional credentials or
configuration variables. Its production startup registers the authorization check. Apply the [T58 membership migration](tasks/M2/M2-T58-grant-version.md)
before enabling handlers. It prevents a revoked or changed grant from regaining an earlier
identity and version. All three commands remain unavailable pending [T28 handler registration](tasks/M2/M2-T28-equity-storage-adapter.md).

## HTTP boundary

Send `POST /equity` with `Authorization: Bearer <access token>`, `Content-Type: application/json`,
and a compact UTF-8 body following the [T56 command contract](equity-wire.md). Use the bare path.
Omit cookies, request compression, trailers and `Expect` headers. The route verifies command shape
and proposal digests, then checks current authority before attempting to resolve an operation.

The 25-second worker deadline covers receiving the request, verifying authority, processing the
command and flushing the response. A disconnect aborts the request's signal, which is also
passed to the authorization requests and operation. When the deadline expires, the worker
attempts an empty 503 if the response is pending and closes a blocked connection. Set the calling
server and proxy deadlines to allow the worker response to arrive.

A success uses HTTP 200 and `application/json`, with at most 4 KiB of uncompressed receipt bytes.
The worker validates the exact reply bytes and compares the receipt to the sent command before
returning them. Every route reply uses `Cache-Control: no-store`. Failures have an empty body.
Keep body bytes, bearer tokens, lookup filters and upstream diagnostics out of operational logs.

| Status | Meaning |
| --- | --- |
| 400 | Invalid path or framing, malformed command, or incorrect submission digest |
| 401 | Missing, invalid or expired bearer, or an anonymous or unverified Equity session |
| 403 | Mismatched identity, grant or operation, or denied scope |
| 404 | Unavailable or inaccessible operation resource |
| 405 | Unsupported HTTP method, with `Allow: POST` |
| 409 | Conflicting expected ledger revision or operation state |
| 413 | Request or response exceeds its byte limit |
| 415 | Unsupported media type or content encoding |
| 503 | Unavailable operation, invalid upstream result, invalid or mismatched receipt, or deadline |

## Handler boundary

An internal handler registration selects the operation by the validated T56 command name. Its
preparation step receives the command, the verified grant and the request's abort signal.
Preparation performs only reads. It resolves the company, command, intent and expected revision
from trusted state and provides a continuation. New proposals and new posts use the authoritative
ledger head. Execution must also resolve the exact recorded approval for the deciding actor and
current grant, including its request, decision, review and batch identity. An authorized recovery
uses the already committed posting's prior revision. The route matches the prepared context to the
verified grant and exact command before invoking the continuation.

The continuation receives cancellation through the same signal and returns the compact T56
receipt bytes. The future write path must still recheck current authority and revision under
the storage lock and validate the complete proposal or approved batch. Treat a missing, invalid
or mismatched receipt as an uncertain outcome and resolve it from authoritative state before
attempting another execution. [Proposal retry rules](equity-proposals.md#identity-and-retries)
[Posting boundary](equity-storage.md#approval-and-batch-identity)

The worker uses Node.js 24 LTS and the pinned Zod 4.6.7 dependency (MIT), including the T56 schemas
in `@opencharter/core`. The implementation is AGPL-3.0-or-later. This transport adds no dependencies.
