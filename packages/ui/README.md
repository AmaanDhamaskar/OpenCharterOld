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

Run browser keyboard and layout tests with `pnpm --filter @opencharter/ui test:e2e` after installing Chromium via Playwright. The workspace's `pnpm test` runs the contrast checks.
