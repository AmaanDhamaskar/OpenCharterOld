# M2-T35 Show as-of cap tables, checks and completed financings

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T35-equity-dashboard |
| Base | milestone/M2 |
| Depends on | T20, T21, T25, T29, T73, T128 |
| Requirements | EQ-3, EQ-5, EQ-8, EQ-9, EQ-11, REC-1 |
| Security-sensitive | yes |

## Goal

Connect complete Equity history to the working cap table and the company record.

## Scope

Equity dashboard pages, workspace links, company record share display, tests and docs/equity-dashboard.md. Coordinate shell changes. No engine math or database policy changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Show as-of date, frozen first column, stakeholder and class grouping, issued and fully diluted amounts, ownership percentages and totals, unresolved instruments, financing details, checks and authorized source links. Surface class authorizations on the company record only with current Equity access. Keep incomplete and unavailable states distinct. All math and formatting must come from the deterministic library.
- [ ] Verify dashboard values against independent fixtures, keyboard, narrow and dark views, changed date, cross-scope denial, identical names and navigation to reviewable evidence. Avoid speculative downloads and no ledger writes.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T20, T21, T25, T29.

- todo — Show T73 authorized exact evidence and individual missing-link findings. Keep the whole view unavailable on incomplete reads.

- todo — Own the common Equity entry point. Link authorized users to /equity/download with prefetch disabled and the T29 review page. Coordinate import, setup and simulator links with the respective routes. Keep T73 evidence checks and withhold incomplete data.

- todo — Render T128 from a current T80 read with T73 evidence. T35 owns as-of control, live checks, financing, company record, navigation and browser tests. Link /equity/review and /equity/download without prefetch.

- todo — Keep the Equity heading and existing workspace guards. Include authorized links to /equity/review and /equity/download without prefetch. Add /equity/import, /equity/setup and admin /equity/holder-access when available. T41 owns the simulator route.

- in_progress — Assigned dashboard, date control, T128 views, T73 and T80 evidence checks, financings and company record. Include authorized links to merged routes. Keep shared navigation in one place for subsequent integrations.

- in_review — PR #219 at e8bb340. Hosted run 49541924736 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49541924736 passed. Round 1 verified the dated 60 and 80 share totals, 75% and 25% ownership, exact earlier document version, and scope withdrawal. T133 will integrate remaining navigation.

- done — PR #219 squash-merged at fb76f41. Round 1 verified the dated 60 and 80 share totals, 75% and 25% ownership, exact earlier document version, and scope withdrawal. T133 will integrate remaining navigation.
