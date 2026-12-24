# Assistant result views

T42 can render `AssistantResults` from `apps/web/components/agent/results`.
Pass the `result` from the final event yielded by
[the T79 browser reader](assistant-browser-stream.md). Mount the view for
the active response and clear it when that response or its authorization
context changes. T42 owns progress, cancellation and live announcements.

The view displays ledger amounts and financing assumptions directly from the
wire strings. It groups digits without numeric conversion and preserves
fractions, decimal precision, reporting basis and snapshot revision.
Reporting bases, ledger sources and holder or share class fallbacks show
OCF identifiers containing only printable ASCII with the label “ID ·”
when their spaces display as written. Identifiers with non-ASCII
characters, controls or spaces that would collapse show a labeled sequence
of Unicode code points in order. Canonically equivalent spellings have
distinct labels. Ledger source buttons pass the exact OCF identifier from
the browser frame.

Vault excerpts show their original text. Recorded reviews show their own
confirmation or correction, with a citation to the original span. Every
document citation shows the stored title, pinned public version ID, page
and UTF-16 offsets. Every obligation citation shows its ID and revision.
Obligation answers also show the stored title. These references are visible
in read-only results. Drafts and incomplete answers disclose
evidence gaps and retain available excerpts.
A pending closure shows the proposed effect, expiry, obligation ID and
revision, and pinned evidence document version ID. These references
remain visible without a citation handler. The approvals inbox handles
the decision.

## Integration

Pass `onOpenCitation` to enable keyboard-operable source buttons. Without
a handler, citations appear as plain labels. The callback receives an
`AssistantCitationLocator` with only the data needed to resolve the source.

- `document_span` identifies an exact document version, 1-based page and
  half-open UTF-16 offsets in the original page text. Offsets do not refer
  to the text rendered in the card or to a corrected value.
- `document_version` identifies the version attached to a proposal.
- `ledger_line` identifies an immutable ledger row by row ID, OCF ID,
  posting revision and position in the cited snapshot and cutoff.
- `obligation` identifies one obligation at its exact revision.

T43 reauthorizes each locator in the current workspace and opens the exact
record. Treat locator fields as data and resolve routes through authorized
record readers. Labels, titles, quotes, corrections and identifiers never
supply a URL or an executable action.

Financing drafts always show the confirmation requirement. An optional
`onConfirmSimulatorHandoff` receives the exact proposal only after the
user opens the confirmation dialog and confirms it. The callback can hand
the draft to the editable simulator form. The simulator owns input
validation, live authorization and confirmation to run the calculation.

## Verification

No deployment settings or new packages or licences are required. The
view uses the existing React and OpenCharter UI components. Playwright
component tests run in the existing UI browser suite with fictional T79
frames. The view uses no model or remote service.
