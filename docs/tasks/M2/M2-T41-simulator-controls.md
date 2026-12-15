# M2-T41 Build the interactive Equity simulator

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T41-simulator-controls |
| Base | milestone/M2 |
| Depends on | T03, T35, T40, T130, T134 |
| Requirements | EQ-12, EQ-13, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Run the real engine from the Equity workspace, compare ownership and reproduce the published example interactively.

## Scope

Simulator route, controls, result views, Equity workspace link, focused Playwright tests and docs/simulator.md. Own this shell while active. No independent math or transaction path.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Let users enter round size, pre- or post-money valuation, option pool target or fixed increase, investor allocations and instrument terms. Use a labeled fictional preset for the T03 exit case containing inputs only. Show assumptions, validation failures, exact before and after rows by stakeholder and class with traceable conversions and liquidation output. Keep scenarios visually separate from approved records.
- [ ] Test the published SAFE example with exact production output and edits that change the result. Check keyboard and mobile operation, readable alternatives and reduced motion. Exercise live authorization and prove no ledger mutation, including after a failed simulation.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T03, T35, T40.

- todo — Use T130 to present authorized T40 results. Own the controls, live authorization, date and revision, input-only published preset, navigation and browser verification.

- todo — Use T134 for exact authorized simulation and the published input-only preset. Render through T130. T41 owns the controls, simulator route, dashboard link and production browser verification.

- in_progress — Assigned simulator controls and confirmation with T134 and T130. Own the dashboard link and simulator route. Verify the production SAFE result and changed input while keeping the ledger read-only.

- in_review — PR #223 at 799cc60. Hosted run 49550941564 passed. Independent review assigned. Verify both T03 production browser totals before and after the changed round.

- changes_requested — Round 1 requested exact decimal principal inputs, preservation of valid pool timing across route changes and a pool target and explicit allocation browser case. First fix queued.

- changes_requested — First fix assigned at 799cc60. Use existing exact Equity decimal formatting, preserve supported pool timing and verify the real pool target and allocation controls.

- in_review — PR #223 at a9317c1. Hosted run 49556717623 passed. Round 2 assigned. Verify both fractional principal inputs, preserved pool timing and independent browser evidence for the target and explicit allocation.

- in_review — APPROVE. Hosted run 49556717623 passed. Round 2 verified 17,946,273 shares and 18,394,930 after the edit. Both USD 100.50 instruments converted, the 12.5% target added 10 shares and the explicit buyer received 4. Ledger unchanged.

- done — PR #223 squash-merged at ebc03f9. Round 2 verified 17,946,273 shares and 18,394,930 after the edit. Both USD 100.50 instruments converted, the 12.5% target added 10 shares and the explicit buyer received 4. Ledger unchanged.
