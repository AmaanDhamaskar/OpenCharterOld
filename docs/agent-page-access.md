# Agent history and findings page access

The Agent run history, workspace findings inboxes and posted Equity finding
source authorize their page reads with a request-local Agent Supabase transport.
The existing server session client uses it for Auth, any token refresh, the
default company lookup and membership filtered to the verified user and company.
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
[the verified session client](agent-session-transport.md). On dedicated Agent
requests, the proxy uses the verified transport for Auth user checks and
cookie refresh. The workspace layout uses it to verify the user and company
membership before rendering. The protected entry paths
are Agent run history, workspace findings and their source pages, and
Compliance obligation details opened in proposal mode (`?mode=propose`).
The proxy and layout each have a ten-second deadline, with checks at
dispatch and after asynchronous work. The proxy replaces any incoming copy
of its routing header and forwards the header only on those paths. The
layout uses it to choose the transport and verifies membership independently.
Page and action authorization continues to use live session, scope and
role checks.

General workspace pages, including ordinary Compliance detail and
standalone Equity, continue to use the shared Auth and layout flows.
Standalone Equity reads use the standalone ledger adapter.

Focused route tests use synthetic cookie sessions and a mocked Supabase
endpoint. They exercise redirects, role and tenant checks, private-view
restrictions, and dispatch refusal before Auth and between ledger and evidence
pages. They also cover navigation and prefetch paths, cookie rotation, protected
layout rendering, successful source opens and independent workspace reads.
The existing isolated Supabase and browser suites cover RLS and browser
navigation to a posted citation and a Compliance closure proposal. This change adds no dependencies, licences or
configuration settings.
