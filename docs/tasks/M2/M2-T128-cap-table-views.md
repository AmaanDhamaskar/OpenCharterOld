# M2-T128 Render exact cap tables by holder and class

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T128-cap-table-views |
| Base | milestone/M2 |
| Depends on | T20 |
| Requirements | EQ-3, EQ-9 |
| Security-sensitive | yes |

## Goal

Separate the reusable cap table presentation from T35 authorization, company record integration and dashboard navigation.

## Scope

Server-rendered, route-independent web components under apps/web/components/equity/cap-table, scoped styles, their tests and docs/cap-table-views.md. Consume the existing successful T20 result on the server only. No package API, arithmetic, client data copy, route, shell, global CSS or data access.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Present both holder and class groupings, distinct gross issued, outstanding, as-converted and fully diluted values with the correct units, percentage denominators and totals. Show unresolved instruments, reserve, unknown and unavailable cases without inventing values. Keep duplicate display names distinct. Use exact strings from T20. Follow docs/DESIGN.md with semantic headers, keyboard-scrollable narrow tables, frozen first column, quiet percentage indicators, legible dark mode and text equivalents. No float conversion or client calculations.
- [ ] Exercise the real T20 result in render tests with Lumen and independent expected totals, fractions, empty or incomplete data, reserve, duplicate and hostile labels. Verify safe output including omission of unrelated OCF fields. Describe integration with T35, which owns the date control, access checks, real route and browser tests.
- [ ] Display the stable identifier with each actual holder and class, independently of the name. Retain human-readable names, normalized for display. Use reversible plain text for identifiers, escaping backslashes, whitespace, non-ASCII and controls without normalizing the ID. Keep synthetic rows distinct. Cover composed and decomposed Café as both names and IDs, escaped literals, invisible characters and the earlier mixed-unit cases.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Split the grouped table and rendering tests from the dashboard to keep the security review of T35 focused.

- in_progress — Assigned the T20 cap table views and independent render tests. Keep server data out of client props. T35 owns the protected route and shell.

- in_review — PR #211 at ba0a1c6. Hosted run 49523564205 passed. Fresh independent review assigned.

- changes_requested — Round 1 requires individual amounts for incompatible reporting classes and distinct labels when a holder name matches a reserve. Fix queued for next available executor.

- changes_requested — Fix 1 assigned at ba0a1c6. Preserve available individual positions without combining reporting units. Disambiguate synthetic labels in both axes.

- in_review — PR #211 at b76d68e. Hosted run 49526929234 passed. Round 2 assigned. Verify individual positions on incompatible bases and stable IDs for reserved labels.

- changes_requested — Round 2 passed mixed units and exact name collisions. Whitespace-equivalent and blank names still need distinct labels.

- changes_requested — Fix 2 assigned at b76d68e. Handle normalized and empty labels with stable readable identifiers, including differences in whitespace within the IDs themselves. Preserve mixed-class checks.

- in_review — PR #211 at 9112902. Hosted run 49530522496 passed. Fresh round 3 assigned for mixed units, reserved or blank names and whitespace-safe identifiers.

- changes_requested — Review 3. Orchestrator decision after reading the full diff — Whitespace handling is fixed. Canonically equivalent Unicode names can still hide distinct holdings. Use stable, reversible identifier text for each holder and class so identity does not depend on rendered names.

- changes_requested — Revised task assigned at 9112902. Preserve exact ID identity across Unicode spellings on both axes.

- in_review — PR #211 at 271f3ce. Hosted run 49535435194 passed. Fresh round 4 assigned for all holder and class IDs and Unicode regressions.

- in_review — APPROVE. Hosted run 49535435194 passed. Round 4 verified 9,356,000 gross issued and 10,000,000 diluted equivalents, separate reporting units and reversible identifiers for every holder and class.

- done — PR #211 squash-merged at f059ac9. Round 4 verified 9,356,000 gross issued and 10,000,000 diluted equivalents, separate reporting units and reversible identifiers for every holder and class.
