# M1-T73 Show an exact citation on one authorized page at a time

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T73-viewer-citations |
| Base | milestone/M1 |
| Depends on | T59, T62, T63 |
| Requirements | REC-4, REC-5 |
| Security-sensitive | no |

## Goal

The shared viewer expects all pages at once and highlights the first matching phrase by default. Vault review returns a single authorized page per audited read. Give T17 a backward-compatible way to present that page and navigate exact source spans without fetching other pages in advance.

## Scope

The document viewer in packages/ui, its styles, component tests, fixtures and README only. No network, vault data access, worker or app edits. T17 remains responsible for authorization, server actions, citation validation across responses and decisions.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Provide a controlled viewer option or a shared variant that presents the actual one-based page number and total with a caller-provided navigation action. Keep page navigation, search of the loaded page, an extracted-fields side panel slot and the active page accessible at narrow widths. Clearly identify page-only search and avoid treating unloaded pages as empty matches. Preserve the existing API and behavior for documents loaded in full.
- [ ] Let the caller select and focus an exact half-open UTF-16 span with page, start, end and quote. Verify the full slice and bounds before highlighting. Never fall back to the first matching occurrence. Moving to a different page, a stale or mismatched selection, a blank page or a failed load must not highlight the wrong text. Use safe plain text and do not place content in URLs or diagnostics. No automatic reads.
- [ ] Add shared Playwright coverage for navigation, keyboard focus, the second occurrence of a repeated phrase with earlier non-BMP characters, malformed or mismatched selections, changed pages, page-only search and responsive layout. Preserve existing viewer and citation tests. Document how T17 supplies one validated page, selection and controls.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T59, T62, T63.

- in_progress — Executor assigned the shared viewer update. Preserve existing consumers and test exact focus, repeated phrases and single-page navigation with synthetic content.

- in_review — PR #86 at 05cddf4. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49197828559 passed. Independent checks passed with 2,180 unit and 29 shared UI tests. Keyboard and narrow-screen tests covered precise focus and invalid spans.

- done — PR #86 squash-merged. T17 can present one authorized page and focus the exact occurrence without preloading the entire file.
