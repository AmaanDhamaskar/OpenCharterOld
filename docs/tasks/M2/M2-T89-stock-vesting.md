# M2-T89 Reconcile restricted stock and inherited vesting evidence

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T89-stock-vesting |
| Base | milestone/M2 |
| Depends on | T16, T18, T75 |
| Requirements | EQ-3, EQ-4, EQ-7, EQ-9, EQ-10, EQ-17 |
| Security-sensitive | yes |

## Goal

Give T20 and T21 exact stock vesting and restriction evidence without counting stock twice.

## Scope

Internal packages/equity stock vesting module, tests, goldens and docs/stock-vesting.md. Reuse T16 stock and T75 early exercise evidence. Small extraction of shared T75 scheduling and guard helpers permitted with regression tests. No public API changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Report restricted stock issuances, including direct RSA vesting and T75 early exercise. Connect each current lot to original evidence. Preserve source, date and vested and unvested quantities with exact split adjustments where supported. Distinguish original amounts from current balances after movements. Keep ambiguous allocations explicitly unresolved, never infer release. Retain historical triggers after disposition for T21. Bound aggregate schedule and lineage work and preserve exact quantities.
- [ ] Verify Lumen RSA, fractional and dated vesting with acceleration, early exercise, full and partial dispositions, successor chains, split and transfer, uncertain allocations and work limits. Check every current quantity against stock replay. Document how T20 consumes results and T21 identifies potential 83(b) reviews.
- [ ] Handle split adjustments against each applicable T18 precision policy. Cover terms-only cumulative rounding (10 shares, two-for-one, then 3 accelerated), fractional terms and explicit rows. Preserve original evidence, T16 quantities and valid legacy rounding. Resolve exact supported amounts and identify unsupported precision explicitly with the movement ID. Do not turn unrelated invalid or excessive transactions into successful calculations.
- [ ] For a terms-only FRACTIONAL grant of 10 shares, a three-for-one split then one accelerated share yields 1/3 vested and 29/3 unvested at issuance scale and 1 vested and 29 unvested at current scale. Distinguish a materialized schedule even when legacy terms coexist. Keep the retired-lot and unsupported precision tests.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T16, T18, T75.

- in_progress — Executor assigned stock restrictions, inherited evidence and bounded reconciliation against T16, T18 and T75.

- in_review — PR #170 at 62d1ba2. Hosted run 49465571239 passed. Fresh independent review assigned.

- changes_requested — A partial movement from a consolidation can prove the vesting totals without proving the source for each share.

- changes_requested — Fix 1 assigned. Separate exact vesting from unresolved origin allocation and preserve uncertainty through successor chains including consolidations with ordinary stock.

- in_review — PR #170 at 401fe8f. Hosted run 49467779100 passed. Round 2 assigned after an unrelated development server timeout cleared on retry.

- changes_requested — Acceleration after a split can be scaled twice. Use the share basis at the transaction date.

- changes_requested — Fix 2 assigned for dated acceleration units. Cover pre-split, same-day and subsequent changes, reverse splits and exact or explicitly unsupported normalization.

- in_review — PR #170 at 43c1efb. Hosted run 49470946970 passed. Round 3 assigned to verify dated split and acceleration amounts.

- changes_requested — Review 3. Orchestrator decision after reading the full diff — Revise the legacy schedule boundary. A whole-share T18 schedule can reject the fractional equivalent of a valid later acceleration, which currently removes the whole position from review.

- changes_requested — Revised task assigned at 43c1efb. Keep the legacy precision fix internal to stock vesting.

- in_review — PR #170 at 1a08750. Hosted run 49473642245 passed. Round 4 assigned to verify legacy tranche rounding, acceleration quantities and precision limits across stock splits.

- changes_requested — Review 4. Orchestrator decision after reading the full diff — The unconditional ten-place test loses exact FRACTIONAL legacy results. T18 permits rational quantities for these terms. Retain the correct donor projection while preserving unsupported precision for limited schedules and missing basis for retired lots.

- changes_requested — Revised task assigned at 1a08750. Apply the schedule-specific T18 precision policy and verify the three-for-one split cases.

- in_review — PR #170 at 85da9c0. Hosted run 49475815997 passed. Round 5 assigned. Verify the exact FRACTIONAL case, coexistence with materialized rows, and prior evidence and split cases.

- in_review — APPROVE. Hosted run 49475815997 passed. Round 5 verified 1 vested and 29 unvested after the three-for-one split, legacy rounding, historical and uncertain origins and Lumen’s 25,000 vested RSA shares.

- done — PR #170 squash-merged at c299003. Round 5 verified 1 vested and 29 unvested after the three-for-one split, legacy rounding, historical and uncertain origins and Lumen’s 25,000 vested RSA shares.
