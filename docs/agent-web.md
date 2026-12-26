# Authenticated web assistant route

The browser posts JSON to `/api/agent` with the selected `workspace`, the
typed T39 `command`, and `complianceSelection` for a Compliance obligations
command. The selection is an explicit list or exact obligation filter.
A `compliance_close` command carries the displayed obligation revision
and both canonical evidence IDs. Send the server action's
`closureConfirmation` alongside that command in the JSON body. The
broker consumes it once for the exact command, live session and workspace
grant before registering the run. The worker can then record a proposal
for separate human approval.

Serve the confirmation action and broker POST from the same Node web
process. The confirmation expires after 60 seconds and is lost on process
restart. Keep it out of URLs and logs.
[Closure confirmation decision](decisions/0023-closure-confirmation.md)

Send a same-origin POST from the configured `APP_URL` and keep questions
in the body. The web server checks the exact `Origin` and `Host` and the
Fetch Metadata site when present. It accepts uncompressed, UTF-8 JSON of
up to 8 KiB on a URL without query parameters. Body and selection validation
reject duplicate keys, extra authority fields and invalid commands.

The web server verifies the current interactive identity, company, selected
workspace grant and deliberate resource selection with
[T115](assistant-evidence.md). The accepted selection registers the exact
run with [T82](agent-web-run.md). The broker freshly verifies the original
bearer, derives its Auth session UUID and binds the same registration to
the [T40 private request](agent-private-route.md). Each submission dispatches
once. The browser never receives a private worker URL, token or binding.

The worker response must be an uncached, identity-encoded, complete HTTP/1.1
NDJSON response within the [T39 limits](agent-wire.md). The web server
projects only [T79 browser events](assistant-browser-stream.md). After clean
worker EOF, it verifies the returned evidence and any proposal receipt with
T115 and rechecks the original live session, grant and run through T82.
Only authorized data is released. Denials and failures before streaming
use fixed HTTP codes and a JSON error code. Stream failures yield a fixed
failure event when possible or fail the stream, withholding the final data.

The request deadline is 60 seconds from the start of body processing
through stream completion, including final evidence and authority checks.
Individual adapters retain their shorter deadlines. Disconnecting or
cancelling the response cancels the upstream read. Keep proxy buffering,
caching, compression and retries disabled for the assistant path. Requests
and responses can contain private company data. Keep payload and header
logging disabled. Browser responses always use `Cache-Control: private, no-store`.

Set the existing `VAULT_WORKER_ORIGIN` to the deployment-controlled private
HTTPS origin or literal loopback HTTP and set `WORKER_SECRET` on the broker
and worker to the same 32 to 128 character Base64url value. Follow the
worker activation and gateway verification steps before enabling the path.
The broker verifies the HTTPS certificate chain and matches the certificate
to the configured worker hostname or IP address before sending credentials.
Use a certificate trusted by Node and valid for that host. Loopback HTTP is
available at `127.0.0.1` for local development.

The web Agent uses the existing Supabase public settings and the verified
user bearer. [The verified fetch](agent-https.md) opens a fresh authenticated
HTTPS connection for each Agent request to Supabase Auth or the Data API.
Use an HTTPS Supabase origin or literal `http://127.0.0.1` for local
development. The same transport serves [session verification](agent-session-transport.md)
and [Vault and Compliance evidence reads](agent-evidence.md). This includes the
closure proposal's document and version pages and an administrator's approval
review, including its replacement evidence pages. Each invocation binds a
server-verified session and deadline, and rechecks the displayed obligation
or the exact pending review before returning evidence. The server action's
serialized state carries identifiers and review context. The bearer, transport
and dispatch check stay inside the server invocation.

Supabase requests and audited private Vault reviews check process settings at
dispatch. They refuse `NODE_TLS_REJECT_UNAUTHORIZED=0` and unsafe Node
network diagnostics. Run the web process with TLS verification enabled and
keep network debug and TLS key logging disabled. The diagnostics guard also
checks the Linux process startup environment.

No new application dependencies are required. OpenCharter is
AGPL-3.0-or-later and the existing Zod dependency is MIT. Tests use fictional
records and mocked services. The TLS test uses the `openssl` command to
generate and discard an ephemeral certificate and key for a loopback peer.
