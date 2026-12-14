# Browse the workspace vault

Record members open `/vault` from Company record or the Vault item in the shell. Equity, Legal,
Compliance, Governance and Fundraising members open `/<workspace>/vault` from the corresponding
workspace page. The folder taxonomy applies independently within each workspace. The first catalog
shows all folders in that scope. Folder links restart pagination, and subsequent pages preserve
the current folder.

| Destination | Route relative to the vault root |
| --- | --- |
| Catalog | `/` with optional `folder` and `after` |
| Document and version history | `/<documentId>` with optional `before` |
| Exact version | `/<documentId>/versions/<versionId>` with optional `page` and `decision` |

The `after` cursor consists of the last visible document's UTC creation timestamp in
`YYYY-MM-DDTHH:mm:ss.ffffffZ` format, one tilde and its UUID.
The `before` cursor carries the last visible version number.
`vaultCatalogPath` and `vaultHistoryPath` build those URLs from returned cursors. For links from
other features, use `vaultPath(scope, { documentId, versionId? })` in
`apps/web/lib/vault/paths.ts`. Link to a document for its current metadata and history. Supply
both IDs to link to a specific version. IDs in an exact link never change when a newer version
is added. URLs omit the tenant, titles, tags and content.

The route authorizes the session for the workspace and passes its verified default company as
`expectedCompanyId` to the metadata reader. If the reader's fresh session selects a different
company, it denies the request before querying. Supabase RLS continues to authorize every read,
including Legal privilege. Exact reads require both IDs to match within that tenant and scope.
A missing, inaccessible or mismatched record uses the same unavailable page. Metadata fetches
skip caching and the app disables prefetch for vault links. The catalog and version history
display metadata. Opening a nonprivileged exact version also opens its audited review.
The version badge and review controls use the head status from the same successful review read,
including on the first render. The badge shows the latest known status if the review is unavailable.

- **T16 and T17.** The shared catalog, history and exact-version views live in
  `apps/web/app/(workspace)/_vault/`. Their server-rendered data comes from the [metadata
  readers](vault-listing.md). Use the displayed head ID and revision for writes, and the displayed
  exact version ID for audited downloads and review. [Vault actions](vault-actions.md)
- **T18.** Build links from authorized, nonprivileged search results with
  `vaultReviewPath(scope, { documentId, versionId }, source.page)`. The review opens that page
  of the exact version. Use `prefetch={false}` on the link. [Review navigation](term-review-wire.md#exact-version-review)
- **T19 through T22.** Resolve profile, evidence and event references with `getVaultVersion` in the
  source workspace. Use its returned parent ID when an existing reference stores only a version
  ID. Build a link only after that live read authorizes it. A link to source content in a historical
  view must use the cited version ID, even when the document head has advanced. The review route
  also accepts a verified recorded decision source from T22. [Selected events](workspace-history.md#links-for-a-selected-event)

These routes use the existing Supabase Data API configuration and the repository's Next.js
16.4.6, React 19.3.1 and Zod 4.6.7 dependencies (MIT). No configuration, dependency or licence
changes are required. `pnpm test:e2e:auth` includes the vault spec on disposable Auth with synthetic
metadata. The later upload and download flows use the worker.
