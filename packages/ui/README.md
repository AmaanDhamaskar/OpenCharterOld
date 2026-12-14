# OpenCharter UI

Import components from `@opencharter/ui` and load the Tailwind theme once in your application's global stylesheet.

```css
@import "tailwindcss";
@import "@opencharter/ui/theme.css";
```

Use Tailwind 4 to process the stylesheet. The theme follows the system preference. Put `data-theme="light"` or `data-theme="dark"` on the document root to choose a theme for the page and its portals.

`WorkspaceLayout` provides the toolbar, compact drawer, collapsible sidebar and slots for an inspector and agent panel. Supply only navigation entries the member is allowed to see. Access checks belong in the app and database. Mount one `CommandPalette` in the toolbar. Wrap tooltip and toast consumers with `TooltipProvider` and `ToastProvider` as needed.

`ApprovalCard` and `FindingCard` await the supplied callbacks and surface failures in the confirmation. Use those callbacks to call the server, which owns authority checks and persists the result. `FileDropzone` checks name and MIME hints for feedback. Validate content and size at the upload boundary.

`DocumentViewer` accepts rendered thumbnails and optional page renderers from the app. Supply plain text or a safe page rendering. Link citation chips to a viewer URL that resolves `initialPageId` or `initialFieldId`. Set the viewer's `id` to expose the displayed page as a fragment link target. Extracted fields appear as suggestions until their `status` is `confirmed`.

`CapTable` consumes display-ready, precomputed ownership values and delegates date changes to the application. Equity calculations live in `packages/equity`. Use `PageHeader`, `Tabs`, `Sheet` and `WorkspaceLayout` for the shared list and detail patterns.

### Authorized vault pages

T17 can use `SinglePageDocumentViewer` with one authorized page and the document's total page count. Pass the current one-based page number as `page` and the validated response as `loadedPage={{ page: response.page, text: response.pageText }}` when page text is available. Pass `loadedPage={null}` while awaiting a read or after a failed or denied read. Show any processing status or retry control in the app. Use a React `key` scoped to the exact document version to reset the viewer's local search when the review target changes. Retain only the page payload bound to the latest authorized request.

Handle `onPageChange(page)` through the app's audited read and validate the request and response identity before displaying the result. The viewer calls this handler only when the user activates an available page control. Search reports matches within the loaded page. It stays unavailable while page text is missing or blank.

Pass proposal and decision controls in `fields`. When a user activates a citation, pass its validated `{ page, start, end, quote }` as `selection` and request its page through the same audited action if necessary. Offsets use half-open UTF-16 positions within the original page text. A valid selection highlights, scrolls to and focuses that exact passage. Increment `focusRequest` to focus the same selection again, and clear `selection` when leaving its review context. Keep the page and quote in component state and use only permitted identifiers and page numbers for navigation URLs. Authorization, response validation and saved decisions belong to the app.

`focusSelection` defaults to `true`. Pass `false` to highlight the verified selection in place while preserving keyboard focus and scroll position. For example, preserve focus when a user tabs away from the citation button before its page arrives.

This API uses the existing UI package dependencies and licence. It requires no configuration or dependency changes.

### Tests

Run browser keyboard and layout tests with `pnpm --filter @opencharter/ui test:e2e` after installing Chromium via Playwright. The workspace's `pnpm test` runs the contrast checks.
