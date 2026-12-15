# Equity and My holdings in browser history

The Equity dashboard (`/equity`) and My holdings (`/holdings`) send a page
heading and a loading status on navigation. The page opens its private content
through a same-origin Server Action after it becomes active. Prefetching does
not open the private view. The dashboard action rechecks the current company
against the workspace shell and rechecks Equity permissions before using the
existing bound ledger read. Holdings uses
the current session and holder mapping through the existing holder view read.
Holder document downloads still require a separate, authorized and audited POST.

An outgoing document clears its private content on `pagehide`. A document
restored from the browser's back/forward cache opens the view again on
`pageshow`. Next.js can retain route trees for same-document Back and Forward.
The view clears prior content before paint when it becomes active again and
reopens on history traversal. It discards late responses after a newer open or
departure. No history handler submits a date form, downloads a document, or
changes an approval or the ledger.

Restoration requires JavaScript and a successful request. While a read is
pending or denied, the page displays a status. A signed-out holder can follow
the link to sign in. This check runs when the view opens or is restored. It
does not continuously monitor access while the page stays open or reclaim
content that was already delivered to an authorized user.

There is no configuration change. This uses the existing Next.js and React
dependencies, both MIT licensed.

The disposable Supabase browser suite runs
`apps/web/e2e/equity-history.equity.spec.ts` through `pnpm test:e2e:auth`.
It exercises Next.js Back and Forward on Equity, including a held read and
revoked scope. It exercises document Back and Forward for holdings with
continued access, a different account and a revoked holder mapping. The
browser test enables the back/forward cache and also checks when the browser
chooses a new document request.
