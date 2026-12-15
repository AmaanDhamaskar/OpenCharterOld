# M2-T10 Compute pre-money and post-money pool top-ups

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T10-pool-top-up |
| Base | milestone/M2 |
| Depends on | T02 |
| Requirements | EQ-6, EQ-12, EQ-13, EQ-16, EQ-17 |
| Security-sensitive | yes |

## Goal

Solve for additional unallocated shares required to meet an explicit percentage target.

## Scope

Internal packages/equity pool calculation module, its tests, golden cases and docs/pool-top-up.md. No changes to the package public API, other formulas or persistence.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Distinguish reserved, granted and available shares, and define the denominator and timing. Cover a pool included in round pricing and a pool increased after investment. Reconcile the price, new issuance and dilution with exact arithmetic and explicit whole-share rounding. Reject infeasible, ambiguous, negative and unbounded input.
- [ ] Hand-check both timing choices, an existing surplus, a nonintegral target, zero, an impossible percentage and a value above the safe integer range. Assert minimality and holder plus pool conservation at the stated boundary.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T02.

- in_progress — Executor assigned the internal option pool top-up solver. Cover both timings, exact price, minimal whole-share top-up and financing rounding.

- in_review — PR #105 at fea6fad. Fresh independent review assigned.

- changes_requested — PR #105 round 1 verified 4,000 synthetic cases. Re-reading a changing timing or rounding field can violate the target and budget.

- changes_requested — Fix 1 assigned. Use a consistent snapshot for every term, exercise changing properties and verify the ownership fractions individually.

- in_review — PR #105 at b2aeaaa. Fix 1 captures every term once and verifies all ownership fractions and both timing cases. Independent second review assigned.

- in_review — APPROVE. Hosted run 49265959498 passed. Local checks and 6,000 independent comparisons passed. Invalid live terms and individual ownership regressions covered.

- done — PR #105 squash-merged. Pre-money 250 and post-money 235 golden top-ups verified.
