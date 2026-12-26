# Private interactive history contract

T131 and T135 use the shared history contract from `@opencharter/core`.
The worker releases the T106 projection after checking the original run,
current viewer authority, source eligibility and confirmed audit. The web
server uses T132 to authorize the selection and recheck its live viewer
and grant immediately before releasing the detail.

## Private HTTP exchange

Send `POST /agent/history` over HTTP/1.1 on the existing private worker
listener. Use the deployment-controlled loopback HTTP or private HTTPS
origin from the [private assistant route](agent-private-route.md). Enable
history explicitly on both adapters and verify the worker's commit-only
gateway before activation. Keep the path and broker credentials server-side.

- `Authorization` carries `Bearer` and the current Supabase access token
  from T132, limited to 8,192 ASCII characters for the token.
- `X-OpenCharter-Worker-Secret` carries the existing `WORKER_SECRET`,
  32 to 128 Base64url characters.
- `Content-Type` is `application/json; charset=utf-8`.
- `Content-Length` is the exact UTF-8 body length in decimal bytes.

Use one instance of each header. T131 authenticates the broker secret and
independently verifies the viewer bearer. Use the two credentials on this
route. The worker reads the original session and registration from its own
authorized sources. Reject cookies, query strings, invocation session,
mode and selection headers, trailers, transfer encodings and compression.
Set `Cache-Control: no-store` on all responses. Disable redirects, retries,
caching and request, header and body logging on the adapters and proxy.

Send one nonempty UTF-8 JSON object, using the spelling produced by
`JSON.stringify`. The request body is exactly `{ run, runId }` as returned
in T132's `getWorkerInput().selection`. The `run` object is the existing
interactive grant selection with company, actor, membership, membership
version, kind, workspace and task. Supply the exact lowercase run UUID and
the six-digit UTC membership version. Only the authorization headers
carry credentials. The selection describes the requested run. T106
decides whether the viewer can read it.

A successful response is HTTP 200 with the request's media type, the exact
response `Content-Length` and `X-Content-Type-Options: nosniff`. Its single
JSON object contains `version: 1`, `binding` and
`detail`. The private `binding` echoes the exact request. `detail` carries
the public projection. Validate and encode the complete response after the
worker's final checks, then send it as one body. Read through clean EOF
and confirm the declared length before releasing data. Reject malformed
UTF-8, BOM, duplicate members, unknown fields, trailing bytes and
unsupported versions. Each response carries one object through EOF.

Use the existing empty private error responses. Use 400 for malformed
requests, 401 for missing or invalid transport authentication, 403 for
denied reads, 405 for other methods, 413 for oversized requests, 415 for
unsupported media types and 503 for unavailable or disabled history. Treat
an interrupted response as a failed read. Return fixed errors at the web
boundary.

## Limits and adapters

The request limit is 8 KiB. The response limit is 144 KiB, which covers a
128 KiB assistant result frame plus the original input, tool and history
envelope. Enforce `agentHistoryLimits` on declared lengths and while
reading, before decoding. Use a 90-second HTTP deadline across upload,
verification and response delivery. Respect an earlier caller deadline,
bearer expiry or disconnect, including during a response read. Clear
sensitive byte buffers when finished. Handle the broker secret and viewer
token in server memory.

T135 calls `encodeAgentHistoryRequest(selection)` and sends the resulting
bytes to `agentHistoryPath`. T131 calls `parseAgentHistoryRequest(bytes)`
and supplies that selection and the independent bearer to T106. It calls
`encodeAgentHistoryResponse(selection, detail)` on the result. T135 calls
`parseAgentHistoryResponse(bytes, selection)` with the original selection.
The decoder checks every binding field and returns only the public detail.
These helpers return `undefined` on invalid input. The adapters own HTTP
framing, live authorization, deadline and cancellation. T135 awaits T132's
`recheck(signal)` and verifies the bearer expiry at release.

## Public detail

The detail contains `runId`, `workspace`, `task`, `status` and `history`.
Status-only detail has `history: null` when there is no authorized
projection. An assistant prefix carries its accepted command, any
Compliance selection and optional selected tool. A succeeded assistant
projection carries the completed tool and the compatible browser result,
including any validated citations. A closure projection carries its
original command and up to 32 ordered actions with evidence, status,
decision, replacement and execution provenance. The schema checks the
action chain and timestamp relationships at microsecond precision.
A cancelled action on a run that has not been cancelled carries the approval
decision for its cancelled continuation job.
Render text and citation content as escaped data and authorize source
navigation independently.

Session and grant data stay in the server-side context. Request IDs,
claims, service records, raw receipts, job identifiers, checkpoints and
journal references stay in the worker. This task adds no runtime settings,
dependencies or migrations. OpenCharter uses AGPL-3.0-or-later and the
existing Zod dependency uses MIT.

[Worker history](agent-history-worker.md) ·
[Web discovery](agent-history-discovery.md) ·
[Assistant wire protocol](agent-wire.md)
