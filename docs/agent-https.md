# Verified Agent Supabase requests

Use the Node-only `createAgentSupabaseFetch(origin)` export from
`@opencharter/core/server/agent-verified-fetch` for credentialed Agent requests to
Supabase Auth and the Data API. Pass the deployer's Supabase origin as a string.
The origin must use HTTPS or the `http://127.0.0.1` development endpoint, with an
optional port. Each request must use that origin and an `/auth/v1/` or
`/rest/v1/` endpoint. Discard the callback when switching Supabase origins.

The callback accepts an absolute URL string or a native `URL`. Use `GET` for
reads. For `POST`, supply a JSON string and an `application/json` content type.
Pass headers as a native `Headers` object, a plain record of strings, or an
array of string pairs. The callback copies native URL and header state directly.
It validates record properties and array entries before converting them to
headers. It accepts an optional abort signal and is assignable to the Supabase
server client's `global.fetch` option. A session adapter can forward the SDK's
inputs with its own deadline by passing `{ ...init, signal, cache: "no-store", redirect: "error" }`.
For direct Data API reads, pass the same callback a URL and the caller's
existing fetch options. Request objects, other methods, streaming uploads,
transport-controlled headers, and unsupported fetch options are refused.
Pass options in a plain object with own data properties. The callback checks
non-enumerable options and refuses inherited options and accessors. Pass an
unmodified native `AbortSignal`, such as an `AbortController` signal or
`AbortSignal.timeout()`. The callback tracks native cancellation state and
reports a fixed abort error without exposing the signal's reason.

HTTPS uses a fresh native connection with certificate and hostname verification
for every dispatch. It uses Node's trusted CAs and does not share sockets or
TLS sessions with the global fetch pool. The
[network diagnostics guard](agent-privacy.md#network-diagnostics) runs before
dispatch, and HTTPS requests also refuse `NODE_TLS_REJECT_UNAUTHORIZED=0`.
For both verified callbacks, loopback HTTP opens a fresh native connection to
`127.0.0.1` on the configured port, with the same destination and diagnostic
checks as HTTPS. The loopback connection uses a private agent with no proxy
configuration. Node's global fetch dispatcher, global HTTP agent and environment
proxy settings cannot route these requests. Requests ask for identity encoding
and disable caching.
The helper refuses redirects and unexpected response encodings. The callback
makes one request per call. When using an SDK with its own retry policy,
configure that policy separately, such as `db.retry: false` for Data API reads.

The response exposes the upstream status, status text, headers and a byte
stream. Apply the endpoint's existing deadline, body size limit and response
validation at the call site. Cancel any unconsumed body. Cancellation and abort
close the in-flight response, and an incomplete framed reply fails the stream.
The callback returns fixed errors for transport failures and aborts without
attaching the underlying error or including request details.

This helper is available for server integrations. It uses Node 24 built-ins
and adds no dependencies to OpenCharter's AGPL-3.0-or-later source. HTTPS tests
generate disposable certificates with the test runner's OpenSSL command. The
Supabase callback integration test uses the pinned Supabase SDK and SSR
packages already in the web workspace, both MIT-licensed.

## Offline-only financing

Use the Node-only `createStandaloneSupabaseFetch(origin)` export from
`@opencharter/core/server/standalone-verified-fetch` for the server-selected
offline-only financing flow. It uses the same request and response contract
and opens a fresh verified HTTPS connection for each request. The Agent
export still requires a readable Linux `/proc/self/environ` startup snapshot.

Both exports check the current diagnostic settings and active Node network
debug categories at dispatch. They also check Node command-line flags and the
original environment when available. The standalone callback can dispatch
when only the startup snapshot is unavailable, including on macOS and Windows.
On those hosts and on Linux without readable procfs, the callback cannot
detect retained TLS key logging or native diagnostics from original
environment settings that startup code erased before the guard loaded.
Follow the [diagnostics startup configuration](agent-privacy.md#network-diagnostics)
on every platform and keep TLS verification enabled. Select the standalone
callback from server configuration before constructing the session client.
Agent operations always use the strict export.

Direct loopback requests and the standalone export add no dependencies. Both use
Node 24 built-ins and share the Agent export's AGPL-3.0-or-later source.
