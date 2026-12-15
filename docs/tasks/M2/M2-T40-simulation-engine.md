# M2-T40 Compose deterministic dilution and exit scenarios

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T40-simulation-engine |
| Base | milestone/M2 |
| Depends on | T07, T08, T09, T10, T11, T20, T49, T50, T93, T97, T100, T101, T105, T120 |
| Requirements | EQ-12, EQ-13, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Expose a single pure simulation path for complete financing scenarios with traceable outputs.

## Scope

packages/equity simulation input contracts, orchestration and exports, golden tests and docs/equity-simulation.md. No persistence or network.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Connect the exact calculators, capitalization choices and holder/class balance changes to an immutable baseline. Support both valuation bases, round size, pool targets or fixed increases, investor allocations, MFN elections, notes, pro rata and optional waterfall. Show the exact price, conversion and allocation trace with assumptions and residuals. Guard mixed currencies, unsatisfiable terms and unsupported interactions.
- [ ] Run every hand-verified case including both published T03 cases through production functions. Compare every expected share and price, conservation, immutable before and after snapshots and deterministic order. Expose display strings including ownership percentages without floats in the UI. No clock, I/O, model or ledger writes.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T07, T08, T09, T10, T11, T20.

- todo — Use T49 for exact note prices and T50 for the combined SAFE and priced financing path. Verify every ownership snapshot.

- todo — Use T93 for reconciled ownership after each supported financing stage. Keep changes and assumptions visible for each calculator.

- todo — Use T97 for exact preferred issue prices from the simulated financing. Derive eligible outstanding shares independently from diluted balances. Do not pay the available pool or silently round issue prices.

- todo — Use T100 for priced pool scenarios, including the difference between rounded allocations and assumed aggregate issuance. Keep the fixed SAFE route through T50.

- todo — Use T101 for notes when the confirmed quote is independent of note issuance. Expose assumptions, supported combinations and exact residuals.

- todo — Use T105 for the SAFE ownership route with T50 and T93. Preserve all intermediate results and trace evidence in the end-to-end golden examples.

- todo — Derive approved ledger openings through T120. Keep separate explicit hypothetical openings for published examples. Validate the full scenario and expose exact traces.

- in_progress — Exclusive equity API assignment. Compose verified T120 openings and explicit example openings with the confirmed financing calculators. Use strict JSON contracts for T41 and T44. Preserve exact values and reject unsupported combinations.

- in_review — PR #201 at 0ce5a59. Hosted run 49507004664 passed. Confirmed the T102 versioned envelope shape. Assigned independent review of golden outputs, reconciliation and rejected terms.

- changes_requested — PR #201 round 1 requires ledger cutoff and class-kind enforcement and full holder, class and price trace assertions. Queued for the next executor slot.

- changes_requested — Assigned fix 1 on 0ce5a59. Correct ledger cutoff and class checks and test both note traces.

- in_review — PR #201 at 722ad68. Hosted run 49510747113 passed. Independent review 2 assigned. Check ledger cutoff, recorded exit class kinds and full note allocation traces.

- in_review — APPROVE. Hosted run 49510747113 passed. Round 2 reproduced both published SAFE cases, note balances, class prices, pool targets and payouts. Verified the conversion cutoff and recorded preferred class type.

- done — PR #201 squash-merged at 750e6c4. Round 2 reproduced both published SAFE cases, note balances, class prices, pool targets and payouts. Verified the conversion cutoff and recorded preferred class type.
