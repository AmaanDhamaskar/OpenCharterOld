# M1-T18 Document search and source navigation

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T18-search-ui |
| Base | milestone/M1 |
| Depends on | T15, T17, T70 |
| Requirements | REC-4, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Connect scoped search to the vault and workspace toolbar.

## Scope

apps/web search, vault and workspace navigation, server integration and Playwright tests only.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Support full-text and semantic queries with accessible result status, paging, title and snippet. Open the cited version and relevant page. Validate server inputs and identity, do not leak queries or results into telemetry or logs.
- [ ] Exercise scope denial, same-term privileged and ordinary documents, no results, navigation by keyboard, loading and invalid input. Verify no privileged match appears even for administrators.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T15, T17.

- todo — Use T70 to resolve exact version links with live authority. Merge loaded windows by the T15 comparator and distinguish no matches so far from a completed search, including a continuation on an empty window.

- in_progress — Executor assigned the workspace toolbar, vault catalog search entry and search page with dedicated tests. Use T70 and T17. Keep timeline and workspace content files with T22. Update docs/vault-search.md.

- in_review — PR #94 at 382d0c8. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49236909966 passed. Independent checks passed with 2,327 unit and 88 browser tests. Search excluded privileged documents for admins and opened the exact page and version.

- done — PR #94 squash-merged. Verified session-bound search, window ranking and source navigation. Revisit the initial Auth lookup deadline during M9 hardening.
