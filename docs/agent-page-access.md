# Agent page access

The shared company inbox, Agent run history, workspace findings inboxes,
posted Equity finding source and Agent-capable financing question authorize their
page reads with a request-local
Agent Supabase transport. The server session client uses it for Auth, any token
refresh, the default company lookup and membership filtered to the verified user
and company.
These reads share the Agent run deadline of ten seconds. The pages retain their
sign-in and company redirects, workspace and role checks, and the
`WEB_AGENT_HISTORY_ENABLED=1` requirement for history.

Opening a posted Equity transaction still requires a same-origin, non-prefetch
private view request with an empty query string. The server action creates its
own transport and binds the live session to the user and company chosen on the
page. The ledger deadline of ten seconds covers the session, membership, ledger
pages, posted evidence pages and final authority checks. A refusal anywhere
makes the complete source unavailable. Only the selected posted transaction is
rendered. The action captures the user, company and row identifiers.

The existing [verified HTTPS transport](agent-https.md) uses the configured
Supabase origin, with certificate and hostname verification on each new HTTPS
connection. Local development supports `http://127.0.0.1`. Protected dispatch
requires safe Node TLS settings and refuses
[network diagnostics](agent-privacy.md#network-diagnostics) before sending
credentials. Shared session transport wiring comes from
[the verified session client](agent-session-transport.md). On protected page
requests, the proxy uses the verified transport for Auth user checks and cookie
refresh. The workspace layout uses it to verify the user and company membership
before rendering. Protected routes include the shared company inbox (`/inbox`),
Agent run history, workspace findings and their source pages, Compliance
obligation details opened in proposal mode (`?mode=propose`), and the
Agent-capable financing question (`/equity/simulator/question`). Protection for
the inbox and financing question covers normal navigation, framework prefetches
and server action requests.
The proxy and layout each have a ten-second deadline, with checks at
dispatch and after asynchronous work. The proxy overwrites the routing header
with its server-selected route mode. The layout verifies membership independently
and defaults to the verified transport when a routing marker is missing or
unrecognized.
Page and action authorization continues to use live session, scope and role
checks. The inbox page makes its own verified membership read before selecting
what to show. Company administrators can see pending approvals. The Findings tab
uses the current workspace grants.

General workspace pages, including ordinary Compliance detail and
standalone Equity, continue to use the shared Auth and layout flows.
Standalone Equity reads use the standalone ledger adapter.

## Financing question

A deployment with a configured `VAULT_WORKER_ORIGIN` uses the verified Agent
transport for the financing question's Auth refresh, independent layout and page
membership, input proposal and confirmation. That transport applies even when
the user chooses offline interpretation. Selecting the Agent option still
requires valid worker configuration. A refusal from the verified transport makes
the request unavailable. The proposal's session and ledger reads and the
confirmation each have a ten-second deadline, checked against a monotonic clock
before dispatch and after awaited work. Authorized Agent interpretation keeps its
separate 45-second deadline. Confirmation rechecks the authorized session and
uses the deterministic simulator. A change in deployment mode requires a fresh
proposal before confirmation makes any requests.

A deployment with no `VAULT_WORKER_ORIGIN`, or with
`WEB_FINANCING_QUESTION_OFFLINE_ONLY=1` set in its server environment, offers
offline interpretation only. Its proxy refresh, layout and page membership,
proposal, and confirmation use the [standalone verified Supabase transport](agent-https.md#offline-only-financing).
It verifies the certificate and hostname on a fresh HTTPS connection for every
request, including the ledger snapshot reads and authority rechecks. Local
development can use the configured `http://127.0.0.1` gateway.
This transport can operate without procfs and checks Node network diagnostics
and TLS key logging before dispatch. See the linked transport documentation
for startup configuration and limits on platforms without procfs.
The financing entry and actions also refuse `NODE_TLS_REJECT_UNAUTHORIZED=0`
during the request, including on loopback. The server refuses a submitted
Agent option in offline mode before any network request. Permission checks,
review and confirmation apply in both modes. Financing questions never write
to the ledger.
The change adds no dependencies and uses the repository's AGPL-3.0-or-later
licence.

## Verification

Focused route tests use synthetic cookie sessions and a mocked Supabase
endpoint. They exercise redirects, role and tenant checks, private-view
restrictions, and dispatch refusal before Auth and between ledger and evidence
pages. They also cover navigation, prefetches, inbox action requests, cookie
rotation, the separate layout and inbox membership reads, approval visibility
by role, and successful source opens. Financing question tests cover verified
offline Auth without procfs, strict Agent Auth, scoped membership and ledger
reads, and refusals before dispatch and between Supabase requests.
The existing isolated Supabase and browser suites cover RLS and browser
navigation to a posted citation and a Compliance closure proposal. The inbox
uses the existing Supabase configuration and dependencies under the project's
AGPL-3.0-or-later licence.
