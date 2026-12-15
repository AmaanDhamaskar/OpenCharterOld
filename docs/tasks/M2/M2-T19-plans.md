# M2-T19 Calculate equity plan commitments and reserves

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T19-plans |
| Base | milestone/M2 |
| Depends on | T17, T18, T79 |
| Requirements | EQ-6, EQ-7, EQ-8, EQ-9, EQ-17 |
| Security-sensitive | yes |

## Goal

Reconstruct each plan’s authorized pool, grants, returns and remaining balance by date.

## Scope

Internal packages/equity plan replay module, tests, golden files, docs/equity-plans.md. Keep the simulation pool logic and OCF ledger replay separate.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Reconcile plan amendments, issued awards, exercises, cancellations and explicit pool returns against T17. Define exactly when reservations change. Preserve grant identity and vesting links. Expose overdraws with the first offending date and references. Do not obscure negative balances.
- [ ] Golden checks must cover amended reserves, partial returns, simultaneous operations, plans with similar names, future cutoffs and no double counting of exercise or cancellation.
- [ ] Compare a classless return with each possible known source under identical terms. If every candidate is eligible and establishes the same exact credit, accept it even when older split histories differ. Otherwise report uncertainty. Preserve partial credits and bound comparisons. Test matching, overlapping and incompatible destination classes and compare with separately named sources.
- [ ] For a classless award under a plan consider only classes effective on the original grant date, inclusive. Retain that date through successors. Preserve uncertainty if no such class is established. Compare named and classless returns at date boundaries, including a class approved after issuance, before or after the return, and an entirely unresolved source plan. Bound candidate work.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T17, T18.

- todo — Use T79 for plan and class continuity when following transfer and cancellation balances.

- in_progress — Executor assigned dated plan commitments, explicit returns and overdraw history including both awards and issued stock. T75 owns vesting and exercise eligibility separately. Use T17 for movement quantities.

- in_review — PR #154 at 945a909. Fresh independent review assigned.

- changes_requested — Review 1 confirmed the golden balances and found reverse and forward splits could mix units and misstate plan availability.

- changes_requested — Fix 1 assigned. Use exact comparable share units for reserves, charges and credits when established, otherwise return a typed error. Verify forward and reverse splits, multi-class effects and preserved history.

- in_review — PR #154 at e6a0649. Second independent review assigned for forward and reverse splits, explicit credit units, unresolved quantities and full reconciliation.

- changes_requested — R2 requires compatible class units for a destination plan approved on or after a split and a common factor for classless awards with identical class histories.

- changes_requested — Fix 2 assigned. Compare destination units independently of approval date and determine unambiguous classless disposal factors, including full and excess returns.

- changes_requested — Fix 2 reassigned on PR #154 at e6a0649 after the workspace interruption. Cover post-split plan approval and full and excess classless returns.

- in_review — PR #154 at 5adb8ba. Hosted run 49456785293 passed. Third independent review assigned for return units across split dates, original classes and multi-class plans.

- changes_requested — Review 3. Orchestrator decision after reading the full diff — Rewrite return eligibility around the result for each possible source class. The common historical factor check in 5adb8ba rejects a valid 10-share credit to a second plan accepting both classes after one split. Keep the PR open until the invariant holds.

- changes_requested — Revised task assigned at 5adb8ba. Keep all earlier regressions. Verify candidate equivalence with independent expected credits.

- in_review — PR #154 at 63dbf3d. Hosted run 49459059802 passed. Fourth independent review assigned under the revised class eligibility criterion.

- changes_requested — Review 4. Orchestrator decision after reading the full diff — Clarify the revised eligibility criterion before integration. In 63dbf3d the list comes from all plan classes. I checked T15 and T17. An explicitly named class must already be effective at grant, even if the plan refers to future classes. Keep this same condition for classless awards.

- changes_requested — Revised date criterion assigned at 63dbf3d. Use the original grant date for possible source classes. Preserve signed pool balances and the work guard.

- in_review — PR #154 at b49f1a2. Hosted run 49461219755 passed. Round 5 assigned to a fresh independent reviewer.

- in_review — APPROVE. Hosted run 49461219755 passed. Round 5 verified grant-date eligibility, partial returns and 450,000 available Lumen shares.

- done — PR #154 squash-merged at 123b2c1. Round 5 verified grant-date eligibility, partial returns and 450,000 available Lumen shares.
