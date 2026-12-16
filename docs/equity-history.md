# Equity and My holdings in browser history

The Equity dashboard (`/equity`) and My holdings (`/holdings`) send a page
heading and a loading status on navigation. The page opens its private content
through a same-origin Server Action after it becomes active. Prefetching does
not open the private view. The dashboard action rechecks the current company
against the workspace shell and rechecks Equity permissions before using the
existing bound ledger read. It uses the committed route query and resolves the
current UTC date at each open when the URL omits a date. Holdings uses the
current session and holder mapping through the existing holder view read.
Holder document downloads still require a separate, authorized and audited POST.

An outgoing document clears its private content on `pagehide`. A document
restored from the browser's back/forward cache opens the view again on
`pageshow`. Next.js can retain route trees for same-document Back and Forward.
The view clears prior content on history traversal and waits for the committed
pathname and query before reopening. This also covers jumps between separate
visits with the same URL. Once the authorized dashboard renders, it returns
focus and scroll to the transaction evidence fragment when the target exists.
The view discards late responses after a newer open or departure. History
traversal only opens the private view for reading.

Restoration requires JavaScript and a successful request. While a read is
pending or denied, the page displays a status. A signed-out holder can follow
the link to sign in. This check runs when the view opens or is restored. It
does not continuously monitor access while the page stays open or reclaim
content that was already delivered to an authorized user.

There is no configuration change. This uses the existing Next.js and React
dependencies, both MIT licensed.

The disposable Supabase browser suite runs
`apps/web/e2e/equity-history.equity.spec.ts` through `pnpm test:e2e:auth`.
It exercises Next.js Back and Forward on Equity, including a delayed return
to a transaction evidence fragment, keyboard focus and scroll on fragment
traversal, and dated and undated entries. It jumps between separate visits
to the same Equity URL after scope revocation and checks that a late
authorized response stays hidden. It exercises document Back and Forward for
holdings with continued access, a different account and a revoked holder
mapping. The production holdings document and its open response both specify
`Cache-Control: no-store`. Chromium
can decline to restore that combination. The test checks both headers and
observes whether Back restores the existing document or requests a fresh one.
The suite explicitly enables the back/forward cache in headless Chromium.
A loopback proxy in a second browser context holds the fresh holdings POST
before forwarding it for authorization. The test uses Playwright (Apache-2.0)
to select the prior Chromium history entry and waits for the exact top-level
navigation and same-origin POST. The waits use the existing test timeout and
are cancelled if traversal fails. The test requires a persisted `pageshow`
and checks that holdings stay absent throughout the delay. If the production
document requires a fresh request, the proxy changes the cache header on the
disposable HTML shell for that test.
[Chromium's no-store behavior](https://developer.chrome.com/docs/web-platform/bfcache-ccns).

A unit test reopens the same Equity shell across a UTC date rollover.
