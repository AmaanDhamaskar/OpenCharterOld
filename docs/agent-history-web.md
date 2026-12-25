# Private run detail on the web server

T50 can call `readAgentHistoryDetail({ companyId, workspace, task, runId }, signal)`
from `apps/web/lib/agent/history/detail/index.ts` in a Node.js server component
or server handler. Pass the caller's cancellation signal and treat the
selection as untrusted input. T132 verifies the initiating viewer's session,
selected company and exact interactive grant before the first worker call
and rechecks them after that reply reaches clean EOF.

The server sends the T132 selection over the [private history contract](agent-history-contract.md)
to the T131 endpoint. The worker verifies the viewer independently and uses
T106 to check source access and confirm the required audit. After the web
recheck, the server requests a fresh worker projection with the same
selection and bearer. T133 checks the live session, exact grant, sources,
confirmed audit and journal head together on that read. The server validates
the framing and selection binding through clean EOF for both replies, checks
that the bearer remains live and requires the projections to match. It
returns the fresh `AgentHistoryDetail` projection. It can have `history: null`
for a status-only result. Render its text as escaped data and authorize any
citation navigation separately. Keep the detail out of shared caches.

The operation throws `AgentRunError` with a fixed code: `invalid_request`,
`unauthenticated`, `forbidden`, `unavailable`, `cancelled` or `timeout`.
Map these to fixed UI messages. Worker 401 and 403 replies surface as
`forbidden` only after the server verifies an empty response through clean
EOF. Failed transport or invalid replies surface as `unavailable`.
Credential and grant data, private bindings and underlying errors stay on
the server.

## Configuration

Set `WEB_AGENT_HISTORY_ENABLED=1` on the web server and configure the same
32–128 character Base64url `WORKER_SECRET` on the web and private worker.
Use the existing `VAULT_WORKER_ORIGIN`, either literal loopback HTTP
(`127.0.0.1`) or deployment-controlled private HTTPS. The server opens a
separate HTTP/1.1 connection for each worker request, requests
`Connection: close`, and waits for clean peer EOF after the exact response
length. Configure the private proxy to honor that close and to preserve the
[contract headers](agent-history-contract.md) with caching, compression,
redirects, retries and request, header and body logging disabled. Complete
T131's activation and gateway verification before enabling web history. A
disabled or invalid web configuration fails closed.

The shared contract limits the request to 8 KiB, the response to 144 KiB and
the whole operation, including both worker requests and the web recheck,
to 90 seconds. An earlier caller cancellation or bearer expiry takes
precedence. T132 also applies its own bounded session and grant checks.

This change adds no dependencies and uses OpenCharter's AGPL-3.0-or-later
licence and the existing MIT-licensed Zod dependency.

[Discovery and session checks](agent-history-discovery.md) ·
[Worker route task](tasks/M3/M3-T131-history-route.md)
