# Open an assistant source

T43 can wrap the panel with `AssistantSourceViewer` from
`apps/web/components/agent/source` and pass
`useOpenAssistantCitation()` from a descendant to the panel's
`onOpenCitation`. Give the viewer a new
`contextKey` when the authorized workspace, session or released result
changes. The key controls only local component state. Closing the dialog
returns keyboard focus to the citation. Closing or changing context
cancels a pending read and discards late replies.

The viewer calls its `loadSource(locator, signal)` prop on demand. T43
uses the authenticated transport from T119 to submit the opaque result
reference and typed locator in an uncached request. T119 keeps the
original registered T39 request, the final result released after T115
and T82 checks, and only a digest of the original bearer in its private
handoff. It verifies the bearer for each source request and compares it
with that digest before calling `readAssistantSource(released, locator,
signal)` from `apps/web/lib/agent/source`. The reader receives the
freshly verified bearer for that call alongside the trusted request and
result. Forward cancellation and return only the display projection or
the fixed unavailable state.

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
