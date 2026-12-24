# Assistant browser stream v1

T41 projects a private worker response with `projectAssistantBrowserStream` from
`apps/web/lib/agent/stream/server.ts`. T42 reads the authenticated web response body
with `readAssistantBrowserStream` from `apps/web/lib/agent/stream/browser.ts`.

## Server authority

T41 constructs the expected T39 request from the verified session, current company,
exact grant and authorized selections. It registers the exact run through T82 and
authenticates the private worker transport. Pass that exact request and the private
response body to the projector. The projector uses T39 to validate the private
binding, command, event and completion before it considers a final result.

T41 supplies a mandatory final recheck. The callback receives the validated private
result and the cancellation signal. Before returning true, verify the live session,
workspace, exact grant and run through T82. Check the authority and provenance of the
exact returned evidence and any proposal receipt through the trusted record adapters.
Verify document and version associations, page and UTF-16 spans, ledger snapshot and
row references, obligation revisions and action receipt as applicable. A well-formed
locator or matching run binding alone does not confer access. Have the callback
honor cancellation and run it under the route deadline. False gives a fixed denied
outcome. A failed recheck gives a fixed unavailable outcome. Existing worker failures
carry only a fixed code. Progress contains only the current step.

## Public frames

The public body uses UTF-8 newline-delimited JSON with one LF after every frame.
Each frame carries `version`, `streamId`, `sequence` and `event`. The web server
generates a fresh public stream ID independently of the private IDs. The reader
locks onto that ID for the response. T42 owns associating each response body with
its submission and discarding it when identity or context changes.

The stream starts with accepted progress and may advance through working and
verifying. A failure can arrive before any progress. Sequences start at zero with
one final event. The reader checks the public shape and order independently and
holds the final event until clean EOF. Malformed UTF-8, missing or additional
frames, unexpected members and noncanonical JSON fail with `invalid_stream`.
Cancellation withholds the final event and releases the reader. Pass the route
signal to the server adapter and the active submission signal to the browser
reader. Cancel the web response body when abandoning it to stop the private read.

Each frame allows 128 KiB before LF, the stream allows 256 KiB including delimiters,
and the stream contains at most four frames. These bounds match the T39 framing
limits. The public codec uses the shared T39 event validators for typed facts.
The private command, run and request IDs, tenant and actor binding, grant version
and internal diagnostics stay on the server.

## Rendering and navigation

Ledger results preserve exact share strings, posting references and the reporting
basis. Vault evidence preserves the exact document and version, title, page, quote
and half-open UTF-16 offsets, including sparse and reviewed spans. Obligation
answers carry exact revisions. Keep draft and incomplete status visible, including
evidence returned with a partial record. Financing drafts always require explicit
confirmation. A pending action describes a recorded proposal that needs its own
approval flow.

Render labels, titles and evidence as plain text, including literal markup and
URLs. Build navigation from typed citation data in T42 and reauthorize access at
the destination. Authorization on stream delivery and navigation are separate
checks. Verify exact versions before highlighting passages.

This module adds no deployment configuration, network calls or dependencies. It
uses the existing Zod 4.6.7 (MIT) and standard Node.js 24 and browser stream APIs.
OpenCharter code is AGPL-3.0-or-later. Tests use fictional results and no model.
