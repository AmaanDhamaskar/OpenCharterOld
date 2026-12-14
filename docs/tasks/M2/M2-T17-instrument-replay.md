# M2-T17 Replay grants, warrants and convertible instruments

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T17-instrument-replay |
| Base | milestone/M2 |
| Depends on | T16, T63 |
| Requirements | EQ-3, EQ-4, EQ-9, EQ-11, EQ-17 |
| Security-sensitive | yes |

## Goal

Account for non-stock securities and their transitions to issued shares.

## Scope

Internal packages/equity instrument replay module and related tests, golden files and docs/instrument-replay.md. Coordinate any change to T16 separately. No new public API.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Support options, RSA treatment, warrants, SAFEs and notes. Process applicable issuances, exercises, transfers, cancellations, conversions and linked resulting securities without double counting. Preserve unconverted monetary obligations separately and never guess a conversion price. Track dated holdings and residual quantities per OCF identity, including partial operations.
- [ ] Test representative instruments independently, conservation across linked exercise and conversion, expiration and cutoffs, overspending and unsupported structures. Hand-check expected results and document any explicit constraints.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T16.

- todo — Implement awards and warrants. Compose T63 convertible history and T16 issued shares to prove reconciliation without duplicating their calculations.

- todo — T74 now owns warrants and T20 composes them. T17 focuses on award and option transitions, RSA treatment and reconciliation with T16 and T63.

- in_progress — Executor assigned award and option replay. Reconcile stock results and principal using T16 and T63. T74 handles warrants separately. Preserve exact quantities and reject unsupported terms.

- in_review — PR #140 at c835f67. Fresh independent review assigned.

- changes_requested — Round 1 verified all five golden totals. Node import, same-day consumption order and equivalent class and price representations need correction.

- changes_requested — Fix 1 assigned. Support native Node 24, order retained quantities before retirement and compare effective class and exact same-currency prices while preserving raw terms.

- in_review — PR #140 at cdf9703. Second independent review assigned after fixing native imports, same-day movements and exact price and class comparisons. T79 covers the reverse representation in the T15 validator.

- changes_requested — Review 2 found inconsistent option subtype equivalence and missing approval date checks on inferred classes.

- changes_requested — Fix 2 assigned. Resolve effective subtype and enforce dates for inherited classes in the T17 replay with regressions. Leave T15 successor validation to T79.

- in_review — PR #140 at 45bc6f2. Third independent review assigned after the second fix. Orchestrator read the full diff and subtype and approval date changes. T79 retains T15 successor checks.

- in_review — APPROVE. Hosted run 49336539575 passed. Native Node 24 plus 32 independent award cases, five golden cutoffs and four Lumen snapshots passed.

- done — PR #140 squash-merged. Confirmed effective option terms and class approval dates. T79 handles successor class validation and T75 checks vesting and exercise eligibility.
