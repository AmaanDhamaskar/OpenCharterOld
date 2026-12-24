# Open an assistant source

T43 can wrap the panel with `AssistantSourceViewer` from
`apps/web/components/agent/source` and pass
`useOpenAssistantCitation()` from a descendant to the panel's
`onOpenCitation`. Give the viewer a new
`contextKey` when the authorized workspace, session or released result
changes. The key controls only local component state. Closing the dialog
returns keyboard focus to the citation. Closing or changing context
cancels a pending read and discards late replies.

The viewer calls its `loadSource(locator, signal)` prop on demand. The
authenticated transport in T43 should send the typed locator in a request
body and keep the response out of caches. Resolve it with
`readAssistantSource(released, locator, signal)` from
`apps/web/lib/agent/source`. Provide `released` from trusted server
state for the active result. It contains the original registered T39
request, the final result after T115 evidence and T82 access checks, and
the original verified bearer. Keep that state on the server, associate it
with the exact released result and current panel context, and discard it
when the result is invalidated. The browser supplies only locator data.
Forward request cancellation and return only the display projection or
the fixed unavailable state.

Each read verifies the original company, actor, bearer and exact live
workspace grant before reading the cited record and again before release.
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
