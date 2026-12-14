# M1-T70 Resolve authorized search results to current vault versions

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T70-search-client |
| Base | milestone/M1 |
| Depends on | T15, T28, T41, T48, T55 |
| Requirements | REC-4, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give T18 one server-only call for a bounded T15 search window, including exact authorized workspace links for each version. T15 returns locators without workspace names. Recheck the current head and authority before exposing snippets or titles.

## Scope

New server-only search helper, tests and related docs in apps/web/lib/vault. Reuse the existing worker transport, T41 metadata client and T55 path builder. No UI, route, core package, worker, SQL or search ranking changes.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Validate input and response through T15’s shared schemas and binding check with the verified actor, company and requested cursor. Never accept an origin or credentials from the caller. Use no caching, logging of private data or redirects. Preserve the worker deadline and caller cancellation. Enforce the bounded candidate count and avoid one request per passage.
- [ ] Resolve each unique document through scoped RLS metadata with the same verified identity and explicit company and ID filters. Verify head version, workspace and nonprivileged status before returning the exact T55 version path and page locator. Suppress every result for lost access, privileged documents or superseded versions. Preserve continuation even on an empty window. Fail closed on malformed, ambiguous or unavailable data without misrepresenting it as an empty search.
- [ ] Test cross-tenant and stale identities, role changes, privilege, head replacement, wrong receipts, empty windows, repeated hits, failures, cancellation and exact source links. Document the T18 handoff, including same-origin invocation, continuation, ranking of loaded results, safe query handling and fresh authorization on navigation. No live model calls.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T15, T28, T41, T48, T55.

- in_progress — Executor assigned the server search helper using T15 and the T41 metadata transport. Limit lookups to unique documents, verify current scope and head, and preserve continuation on empty windows. Include a link to the search contract in docs/worker-vault.md.

- in_review — PR #79 at e439ffe. Fresh independent review assigned.

- changes_requested — First fix queued. Include the continuation in the window’s distinct ID limit and reject a version shared across document IDs at both the worker response and metadata boundaries.

- changes_requested — First fix assigned for the distinct ID count including the continuation, and the unique parent for each immutable version throughout the result and metadata checks.

- in_review — PR #79 at bfd012e. Fresh second review assigned for the search continuation bound and unique version ownership across worker and metadata responses.

- in_review — APPROVE. Hosted run 49181775100 passed. Independent checks passed with 2,081 tests. Five new regressions cover the candidate count and immutable version ownership.

- done — PR #79 squash-merged. Round 2 approved. Search verifies current nonprivileged versions before navigation. T18 owns browser coverage.
