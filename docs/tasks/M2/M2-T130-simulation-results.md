# M2-T130 Render simulated ownership, conversion and exit results

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T130-simulation-results |
| Base | milestone/M2 |
| Depends on | T03, T40 |
| Requirements | EQ-12, EQ-13, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Give T41, T44 and T45 one read-only presentation of a verified T40 result. Keep financing computations, confirmation and access checks outside this presentation task.

## Scope

Only route-independent server components and scoped styles in apps/web/components/equity/simulation-results, their tests and docs/simulation-results.md. No package changes, shared shell, routing, data access, actions or persistence.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Use a successful T40 SimulationResult from an authorized server caller. Show labeled hypothetical results, before, after and changes by holder and class, including the pool and totals. Explain the price and allocation basis, conversion quantities and residuals, and exit payouts when present. Use engine-supplied display strings and make exact values inspectable. Keep inputs and payloads out of client props. No arithmetic, assumed values or mutation paths.
- [ ] Render real production T40 output for the T03 Series A case and a changed input, checking exact independently calculated quantities. Test priced, note and liquidation examples, hostile labels and omitted optional data. Use accessible tables and keyboard-friendly disclosure, narrow and dark layouts, reduced-motion support and the existing design tokens. Document T41 integration and the separate recipient authorization required by T45.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Split read-only result tables from T41 entry controls and T44 comparison for separate verification.

- in_progress — Assigned the reusable T40 results view and independent T03 render checks. T41 retains the live controls and route.

- in_review — PR #214 at 9ddec2a. Hosted run 49528037725 passed. Fresh independent review assigned.

- changes_requested — Round 1 requires correct post-conversion capitalization labeling and fully diluted change details on both axes.

- changes_requested — Fix 1 assigned at 9ddec2a. Reuse exact engine contributions in both footers without arithmetic in the UI. Check the actual participation copy.

- in_review — PR #214 at 0758aee. Hosted run 49531080634 passed. Independent round 2 assigned for post-conversion capitalization and exact ownership change components.

- in_review — APPROVE. Hosted run 49531080634 passed. Round 2 independently confirmed 11,764,705 fully diluted shares after SAFE conversion and 7,946,273 and 8,086,273 increases for two Series A inputs.

- done — PR #214 squash-merged at 806d5d8. Round 2 independently confirmed 11,764,705 fully diluted shares after SAFE conversion and 7,946,273 and 8,086,273 increases for two Series A inputs.
