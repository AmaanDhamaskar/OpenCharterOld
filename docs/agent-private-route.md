# Private worker assistant route

The worker serves `POST /agent/run` on the existing loopback listener. The web
server uses its configured `VAULT_WORKER_ORIGIN` with literal loopback HTTP for
local use or a deployment-controlled private HTTPS proxy. The route requires
HTTP/1.1. Keep the endpoint and broker credentials server-side. Disable request,
header and payload logging, caching, compression and proxy retries.

## Broker request

Send the exact [T39 request](agent-wire.md) returned by
[T82 registration](agent-web-run.md) as `application/json`. Send the following
server-originated headers once each.

| Header | Value |
| --- | --- |
| `Authorization` | `Bearer` followed by the current Supabase access token for the initiating Auth session |
| `X-OpenCharter-Worker-Secret` | The existing deployment `WORKER_SECRET` |
| `X-OpenCharter-Agent-Session` | The initiating Auth session UUID from the verified broker context |
| `X-OpenCharter-Agent-Mode` | `start` for the initial dispatch or `recover` for an interrupted read or draft |
| `X-OpenCharter-Agent-Selection` | Compact JSON for an independently authorized Compliance obligations selection, omitted for other commands |

The Compliance selection is `{"kind":"list"}` with an optional `status` of
`open` or `completed`, or an `exact` selection with `obligationId`, positive
`revision` and `status`. The header accepts at most 256 ASCII characters.
The trusted broker constructs the command, bindings and selections after
checking the current workspace and user intent. The shared transport secret
authenticates that broker. The worker checks the current bearer and live grant,
then calls [T116 registration verification](agent-run-authority.md#confirm-the-original-registration)
with the original request and run IDs. This read-only check binds both IDs to
the original Auth session and exact company, actor, membership, workspace and
task. A mismatch rejects dispatch.

The original command, Compliance selection and session UUID come from the same
broker registration on retry. Retain them in trusted server context and obtain
a current bearer for the original session. The graph binds its checkpoint
input to that command and selection. T78 verifies ownership and the originating
session before graph work. [Assistant graph](worker-assistant-graph.md) ·
[Invocation guard](agent-invocation-guard.md)

## Response and recovery

The route bounds the request to 8 KiB and its lifetime to 25 seconds, including
body upload and response delivery. Disconnects and deadlines cancel the
invocation. The response uses `Cache-Control: no-store`. A rejected preflight
returns a fixed HTTP status with an empty body. Successful transport uses
`application/x-ndjson; charset=utf-8`. The worker validates T39 binding, order,
framing and size before forwarding. A final result needs a complete stream
from the graph, confirmed settlement or a durable human pause, and a fresh
check of the original actor's grant and run status via `read_agent_run`. A
malformed stream or a failed final authorization after progress closes the
stream without a data result.

T88 handles reads and drafts with authorized readers and current citation
checks. T91 handles deliberate closure requests with the exact selected
obligation revision and evidence version. Its only HTTP result with data is a
`pending_action` proposal receipt awaiting a human decision. Repeat a closure
request with its original registration after a lost final reply to recover
the same durable pause. An interrupted read or draft can recover while its run
is active. Initial dispatch and recovery require a queued or running
registration less than 15 minutes old, measured from run creation by the
database. If settlement succeeded and its final reply was lost, this route
denies redispatch of that terminal run. The broker must also validate the
stream through clean EOF and recheck authority before releasing a browser
projection. The T39 correlation envelope stays on the server. The browser
receives the permitted projection and authorized citations.
[Closure integration](worker-closure.md) · [Browser stream](assistant-browser-stream.md)

## Activation

Set `WORKER_AGENT_RUN_ENABLED=1` on the private worker after verifying the
[T78 commit-only gateway](agent-invocation-guard.md#verify-the-deployment-gateway).
Configure the same random `WORKER_SECRET` on the worker and trusted broker,
using 32 to 128 Base64url characters. Use the existing Supabase URL, public key,
service-role JWT and `APP_ENCRYPTION_KEY` on the worker. The private route
requires an authority-bound resolver for the company's pre-provisioned wrapped
key. Migration 00700 denies its current direct read of `company_keys` to the
service role. See the [disposable gateway probe](worker-assistant-graph.md#disposable-gateway-verification).
The web server forwards the user's bearer and the transport secret. The master key, service-role key
and any [model configuration](agent-model-settings.md) stay in the worker.
Financing drafts use the existing offline M2 interpreter from the workspace
checkout.

Missing configuration leaves the route unavailable. Verify both denial and
success with fictional data and mock providers before enabling the proxy path.
The route adds no dependencies. OpenCharter uses AGPL-3.0-or-later, and its
existing Zod and LangGraph dependencies use MIT.
