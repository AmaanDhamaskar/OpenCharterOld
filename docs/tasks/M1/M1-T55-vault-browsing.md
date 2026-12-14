# M1-T55 Workspace document browsing and version links

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T55-vault-browsing |
| Base | milestone/M1 |
| Depends on | T32, T41, T45 |
| Requirements | REC-3, REC-4, ROLE-2, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Split the read-only workspace UI from T16. Build the catalog, scoped links and version history on T41, leaving the mutation and download controls and real worker integration to T16.

## Scope

Vault pages, workspace entry links and local helpers in apps/web, tests and authenticated browser specs. Keep T32 changes. No permission broadening, SQL or worker changes. Coordinate Playwright discovery with T47.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Replace the empty Record vault at /vault and provide a scoped entry from each other authorized workspace including Legal and Compliance. Preserve the existing role navigation sets and Record-only access to /vault. Check effective workspace membership and session on every route. Use T41 to browse folder categories and paged metadata with tags, privileges and exact version history. Provide stable link construction for an authorized document and a historical version, enforcing tenant, scope and parent identity. Never put titles or content in URLs. No privileged item in unauthorized views or search.
- [ ] Use shared UI and the existing shell, keyboard navigation and responsive layout. Distinguish empty, loading, unavailable and invalid states. Escape all metadata and avoid stale cross-session data. Provide integration points and route documentation for T16 through T22.
- [ ] Browser-test entry points, direct denials, role navigation and responsive keyboard access in the disposable authenticated runner. Test paging, historical links and version mismatches with synthetic fixtures. T16 adds the end-to-end scenarios with real uploads, mutations and original downloads.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T32, T41, T45.

- in_progress — Executor assigned scoped browsing, folder and version navigation, preserving T32. T16 will connect upload, editing and download. Reserve changes to authenticated browser discovery for this task until integrated.

- in_review — PR #62 at 4af94f3. Fresh independent review assigned.

- changes_requested — First fix assigned for exact cursor grammar and maximum-length tags at 360px. All 49 browser checks and hosted run 49101564976 passed.

- in_review — PR #62 at a77f2ae. Second review assigned for strict catalog cursors and mobile badge wrapping. Require an independent clean browser rerun after an unexplained outer shell exit despite three passing stages.

- in_review — APPROVE. Hosted run 49115345843 passed. 858 unit and 49 browser tests passed. All three browser stages and the combined rerun exited cleanly. Cleanup left no disposable Auth resources.

- done — PR #62 squash-merged. Scoped vault browsing and exact version links verified at desktop and compact widths. T16 will add writes and downloads.
