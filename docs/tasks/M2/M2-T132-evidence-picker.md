# M2-T132 Select exact instrument and consent versions for native proposals

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T132-evidence-picker |
| Base | milestone/M2 |
| Depends on | T24, T77, T80 |
| Requirements | EQ-4, EQ-5, EQ-8, ROLE-3 |
| Security-sensitive | yes |

## Goal

Provide T33 and T34 with one reusable evidence picker and server-side verification path. Keep instrument and corporate consent evidence distinct from an administrator’s approval to post.

## Scope

Only server-side web helpers and route-independent components under apps/web/lib/equity and apps/web/components/equity for evidence selection, related tests and docs/equity-evidence-picker.md. For the mounted keyboard test only, isolated fixture files under packages/ui/e2e may use its existing Vite and Playwright harness. Keep production packages independent of apps/web. No SQL, worker, shell, route or package changes. Leave browser integration with real submission to T33.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the current T80 selection and authenticated session to offer bounded, paged choices of eligible nonprivileged Equity document versions in the current company. Include older accessible versions. Distinguish identical titles by stable identity and version. Support keyboard selection, independent absence and explicit removal for each kind. Keep all selections, document names and references out of URLs and logs. Never fetch document bytes.
- [ ] Validate inputs, recheck authority and exact pairs on the server and produce T77 evidence for the server-provided transaction identity. Never silently drop an invalid selection, substitute a newer version or treat a read failure as a missing link. Leave final validation to the existing worker and database. Document use with one and multiple proposed transactions.
- [ ] Test wrong actor, grant, revision, tenant, privilege, scope, denied reads, stale selections, duplicated titles, version mismatch, paging and a valid older version, each independent omission and the exact T77 output. Test the component without adding a test-only route.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Split repeated evidence selection and authorization out of T33 and T34 so it can be reviewed separately.

- in_progress — Assigned bounded evidence selection and exact version checks for T33 and T34. No route, shell, SQL or worker changes.

- in_review — PR #218 at a2cae94. Hosted run 49539164543 passed. Fresh independent review assigned.

- changes_requested — Round 1 requested capped PostgREST paging and browser assertions on the mounted controlled picker. First fix queued while T30, T32, T35 and T39 occupy the four executor slots.

- changes_requested — First fix queued. Allow a mounted picker fixture in the existing loopback UI test harness. No shipped test routes or package dependencies. Verify page boundaries when PostgREST returns fewer rows than requested.

- changes_requested — First fix assigned at a2cae94 on PR #218. Cover capped pages and controlled interaction with the existing Vite and Playwright harness.

- in_review — PR #218 at 69970ed. Hosted run 49543789000 passed. Round 2 assigned for capped windows and mounted keyboard tests in the Vite harness.

- in_review — APPROVE. Hosted run 49543789000 passed. Round 2 verified exact older versions under simulated row caps of 7 and 20, mounted keyboard interaction and separate omissions. T33 owns live integration.

- done — PR #218 squash-merged at cb7fc55. Round 2 verified exact older versions under simulated row caps of 7 and 20, mounted keyboard interaction and separate omissions. T33 owns live integration.
