# Open an assistant source

T43 can wrap the panel with `AssistantSourceViewer` from
`apps/web/components/agent/source` and pass
`useOpenAssistantCitation()` from a descendant to the panel's
`onOpenCitation`. Give the viewer a new
`contextKey` when the authorized workspace, session or released result
changes. The key controls only local component state. Closing the dialog
returns keyboard focus to the citation. Closing or changing context
cancels a pending read and discards late replies.

Create one `createAssistantBrowserTransport()` from
`apps/web/lib/agent/browser-transport.ts` for each authorized panel context.
Pass its `transport` to the panel and its `loadSource` to the viewer.
Keep the instance stable for ordinary renders. Call `reset()` when
discarding the instance, including on shell context changes. The panel
also invokes the transport reset on clear, cancel and unmount. Starting a
submission aborts the previous request and forgets its reference.
Starting a source read aborts a pending source read. Late replies from
superseded work are discarded.

The successful assistant HTTP response carries an opaque
`X-OpenCharter-Result-Reference` header. The browser transport uses it
only when the existing T79 reader verifies a successful final event and
clean EOF. It sends `{ reference, locator }` to `POST /api/agent/source`
when the user opens a citation. The endpoint requires the configured
`APP_URL` origin, matching host and same-origin Fetch Metadata when
present. It accepts uncompressed UTF-8 JSON of at most 2 KiB with a
strict typed locator. Responses are private and uncached. A source
request has a ten-second deadline and returns the display projection
or a fixed unavailable response.

The broker binds the reference to the original registered T39 request
and result at final release, after clean worker EOF and successful T115
and T82 rechecks. The private handoff stores SHA-256 digests of the
256-bit random reference and original bearer. The source route verifies
a fresh session, matches the exact actor, company and bearer digest,
and passes only the freshly verified bearer with that request and
result to `readAssistantSource`. The reference can open citations
from its own result repeatedly while live.

The handoff holds up to 64 results for two minutes in the Node web
process. Both routes must reach the same running web process and
JavaScript realm. Use one web process or route both requests for the
same browser session to the same process. Route bundles in that realm
share the same process memory. A timer started with the Node web instance
removes expired entries every second. Lookups enforce the deadline even
when cleanup is delayed. Process restarts, eviction, expiry and
routing to a different process make the citation unavailable. Keep
response headers and request bodies out of logs and disable caching,
buffering and retries on both routes. The handoff uses no durable or
shared storage. See the
[reference and bearer decision](decisions/0022-assistant-source-reference.md).

Before opening a source and again before showing it, the reader verifies
the original company, actor, bearer and exact live workspace grant. T82's
read-only `read_agent_run` check enforces the database session cutoff and
confirms the exact interactive run. It must have succeeded or be a
running closure proposal awaiting the human decision.
The typed locator must exactly identify a citation in the released
result. Ledger citations use T115's bound snapshot reader and the
original inclusive cutoff. They show the exact OCF row with its posting
revision and line. An obligation opens at its cited revision through
the existing Compliance reader. An evidence version opens at the pinned
nonprivileged version and links to its existing Vault page.

A document span uses the audited current-only Vault review. It checks the
current, extractable version and matches the half-open UTF-16 offsets
against the original page text. The dialog highlights the cited text and
identifies its version, page and offsets. The reader verifies the Vault
head again after the audited operation. Titles, rules, quotes and OCF
values render as text. No private bindings, bearer, question, diagnostics
or result-provided URLs enter the response or its links.

The existing [T115 gateway configuration](assistant-evidence.md) applies
to current-only reads, including worker verification of durable audit
receipts. There are no new configuration settings, migrations or
dependencies. The feature uses AGPL-3.0-or-later OpenCharter code and the
existing MIT-licensed React and Zod dependencies. Tests use fictional
records and no live models.
