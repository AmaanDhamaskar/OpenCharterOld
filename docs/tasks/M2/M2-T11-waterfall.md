# M2-T11 Allocate liquidation proceeds by class and seniority

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T11-waterfall |
| Base | milestone/M2 |
| Depends on | T02 |
| Requirements | EQ-12, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Compute deterministic exit proceeds under participating and nonparticipating preferred terms, including caps.

## Scope

Internal packages/equity waterfall module, tests, golden cases and docs/liquidation-waterfall.md. No changes to shared exports, storage or simulation UI.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use exact amounts, explicit preference multiples, seniority tiers and pari passu allocation, optional conversion, participating distributions and cumulative participation caps. Reallocate proceeds when a participant reaches a cap. Return traceable per-class results and residuals. Bound complexity and reject unsupported or inconsistent choices, negative terms and mixed currencies.
- [ ] Cover low, medium and high exits, optional conversion breakpoints, caps, pari passu shortfalls, senior tiers, ties, zero and rounding. Hand-compute expected outcomes and assert conservation and deterministic ordering.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T02.

- in_progress — Executor assigned the internal liquidation waterfall. Model pari passu shortfalls, higher OCF stock class seniority first, participation caps and explicit conversion choices with traceable residuals.

- in_review — PR #109 at 901bc6a. Fresh independent review assigned.

- changes_requested — PR #109 round 1 found changing inputs, an iterator bypass of the 256-class limit and unused cap arithmetic overflowing on an exhausted 103-class shortfall. Fix queued for the next executor.

- changes_requested — Fix 1 assigned. Snapshot bounded indexed values, skip the exhausted residual pass and include targeted regressions for all three findings.

- in_review — PR #109 at 12c97d3. Fix 1 covers bounded reads and changing inputs, plus the exhausted 103-class shortfall. Independent second review assigned.

- changes_requested — Round 2 confirmed correct results and the three previous fixes. Vitest object equality skips private ExactValue amounts in the golden assertions.

- changes_requested — Fix 2 assigned. Compare exact scalar values and project nested values for complete golden, conservation, trace and determinism coverage. Retain independent expectations.

- in_review — PR #109 at 0769c99. Fix 2 tests actual scalar and nested exact quantities, traces and conservation for all 15 golden cases. Independent third review assigned.

- in_review — APPROVE. Hosted run 49274250607 passed. All 15 golden cases and 1,005 additional cases independently reproduced. Exact trace and conservation tests passed.

- done — PR #109 squash-merged. Bounded liquidation waterfall and exact payment, tier and residual comparisons.
